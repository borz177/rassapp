const {normalizeSellerSignature}=require('../../shared/sellerSignature.js');
const problem=(status,message)=>Object.assign(new Error(message),{status});

// Обычная синхронизация настроек, в том числе со старого устройства, не меняет
// подпись. Для изменения служит отдельная операция с проверкой версии.
function protectSellerSignature(item,previous){
  for(const key of ['sellerSignature','sellerSignatureRevision','sellerSignatureOwnerId']){
    if(Object.hasOwn(previous,key))item[key]=previous[key];else delete item[key];
  }
}
function createSellerSignatureStore(pool){
  const read=async owner=>{
    const row=(await pool.query("SELECT data FROM data_items WHERE user_id=$1 AND id=$2 AND type='settings'",[owner,'settings_'+owner])).rows[0];
    return {signature:row?.data?.sellerSignature||null,revision:row?.data?.sellerSignatureRevision||0,ownerId:owner};
  };
  const save=async(owner,input,expectedRevision)=>{
    if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)throw problem(400,'Обновите настройки подписи перед сохранением.');
    let signature;try{signature=normalizeSellerSignature(input);}catch(e){throw problem(400,e.message);}
    const db=await pool.connect();
    try{
      await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='8s'");
      await db.query('SELECT pg_advisory_xact_lock(1843212,hashtext($1))',[owner]);
      const id='settings_'+owner,row=(await db.query("SELECT data FROM data_items WHERE user_id=$1 AND id=$2 AND type='settings' FOR UPDATE",[owner,id])).rows[0];
      const previous=row?.data||{};
      if((previous.sellerSignatureRevision||0)!==expectedRevision)throw problem(409,'Подпись уже изменена на другом устройстве. Проверьте текущую подпись перед повторным сохранением.');
      if(signature)signature={...signature,updatedAt:new Date().toISOString()};
      const revision=expectedRevision+1,data={...previous,sellerSignature:signature,sellerSignatureRevision:revision,sellerSignatureOwnerId:owner};
      if(row)await db.query("UPDATE data_items SET data=$3,updated_at=NOW() WHERE user_id=$1 AND id=$2 AND type='settings'",[owner,id,JSON.stringify(data)]);
      else await db.query("INSERT INTO data_items(id,user_id,type,data)VALUES($1,$2,'settings',$3)",[id,owner,JSON.stringify(data)]);
      await db.query('COMMIT');return {signature,revision,ownerId:owner};
    }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
  };
  return {read,save};
}
// Применяется в общей записи настроек в момент UPSERT, а не только в проверке
// до записи: конкурирующий старый запрос не затирает подпись после её сохранения.
const protectedSettingsDataSql=`CASE WHEN $3='settings' AND data_items.data ? 'sellerSignatureRevision' THEN EXCLUDED.data || jsonb_build_object('sellerSignature',data_items.data->'sellerSignature','sellerSignatureRevision',data_items.data->'sellerSignatureRevision','sellerSignatureOwnerId',data_items.data->'sellerSignatureOwnerId') ELSE EXCLUDED.data END`;
module.exports={protectSellerSignature,createSellerSignatureStore,protectedSettingsDataSql};
