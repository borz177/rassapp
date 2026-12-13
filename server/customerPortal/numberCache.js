const {contractNumbers}=require('../../shared/contractNumbers.js');

// Меняется только метаинформация нумерации; суммы и paymentPlan здесь не хранятся.
const numberCacheSchema=`
 CREATE SEQUENCE IF NOT EXISTS customer_portal_number_revision_seq;
 CREATE TABLE IF NOT EXISTS customer_portal_number_revisions(
  owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  revision BIGINT NOT NULL DEFAULT nextval('customer_portal_number_revision_seq'));
 INSERT INTO customer_portal_number_revisions(owner_id) SELECT id FROM users ON CONFLICT(owner_id) DO NOTHING;
 CREATE OR REPLACE FUNCTION customer_portal_number_changed() RETURNS trigger AS $$
 DECLARE previous_owner TEXT; next_owner TEXT;
 BEGIN
  IF TG_OP='UPDATE' AND OLD.id=NEW.id AND OLD.user_id=NEW.user_id AND OLD.type=NEW.type THEN
   IF NEW.type='customers' OR NEW.type NOT IN ('sales','customers') THEN RETURN NEW; END IF;
   IF OLD.data->>'customerId' IS NOT DISTINCT FROM NEW.data->>'customerId'
      AND OLD.data->>'startDate' IS NOT DISTINCT FROM NEW.data->>'startDate' THEN RETURN NEW; END IF;
  END IF;
  IF TG_OP<>'INSERT' AND OLD.type IN ('sales','customers') THEN previous_owner:=OLD.user_id; END IF;
  IF TG_OP<>'DELETE' AND NEW.type IN ('sales','customers') THEN next_owner:=NEW.user_id; END IF;
  INSERT INTO customer_portal_number_revisions(owner_id,revision)
   SELECT id,nextval('customer_portal_number_revision_seq') FROM users
   WHERE id IN(previous_owner,next_owner) ORDER BY id
   ON CONFLICT(owner_id) DO UPDATE SET revision=EXCLUDED.revision;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
 END; $$ LANGUAGE plpgsql;
 DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='data_items'::regclass AND tgname='customer_portal_number_changed_trigger') THEN
   CREATE TRIGGER customer_portal_number_changed_trigger AFTER INSERT OR UPDATE OR DELETE ON data_items
    FOR EACH ROW EXECUTE FUNCTION customer_portal_number_changed();
  END IF;
 END $$;`;

async function readNumbers(db,owner){
 const [sales,customers]=await Promise.all([
  db.query("SELECT id,data->>'customerId' AS \"customerId\",data->>'startDate' AS \"startDate\" FROM data_items WHERE user_id=$1 AND type='sales'",[owner]),
  db.query("SELECT id FROM data_items WHERE user_id=$1 AND type='customers'",[owner])]);
 return contractNumbers(sales.rows,customers.rows);
}
function createNumberCache({pool,now=Date.now,maxOwners=128,maxNumbers=100000,ttl=300000}){
 const entries=new Map(),pending=new Map();let weight=0;
 const remove=owner=>{const old=entries.get(owner);if(old){weight-=old.weight;entries.delete(owner);}};
 const revision=async owner=>(await pool.query('SELECT revision FROM customer_portal_number_revisions WHERE owner_id=$1',[owner])).rows[0]?.revision;
 const get=async(owner,db=pool)=>{
  // Внутри записи/публикации нужен снимок именно этой транзакции, без внешнего кэша.
  if(db!==pool)return readNumbers(db,owner);
  for(let attempt=0;attempt<3;attempt++){
   const version=await revision(owner),old=entries.get(owner);
   if(version&&old?.version===version&&old.expires>now()){entries.delete(owner);entries.set(owner,old);return old.numbers;}
   remove(owner);const key=JSON.stringify([owner,version]);let work=pending.get(key);
   if(!work){work=(async()=>{const numbers=await readNumbers(pool,owner),after=await revision(owner);return {numbers,stable:version===after};})();pending.set(key,work);}
   let loaded;try{loaded=await work;}finally{if(pending.get(key)===work)pending.delete(key);}
   if(!loaded.stable)continue;
   const size=Object.keys(loaded.numbers).length;
   if(version&&size<=maxNumbers){remove(owner);entries.set(owner,{version,numbers:loaded.numbers,expires:now()+ttl,weight:size});weight+=size;while(entries.size>maxOwners||weight>maxNumbers)remove(entries.keys().next().value);}
   return loaded.numbers;
  }
  // При непрерывной смене порядка читаем свежую карту, не помещая её в кэш.
  return readNumbers(pool,owner);
 };
 return {get};
}
module.exports={numberCacheSchema,createNumberCache,readNumbers};
