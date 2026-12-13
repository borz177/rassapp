const crypto=require('node:crypto'),path=require('node:path');
const {createStorage}=require('../contractSigning/storage');
const {isPortalToken,customerPortalUrl}=require('../../shared/customerPortal.js');
const {numberCacheSchema,createNumberCache}=require('./numberCache');
const {project,eligible}=require('./projection');
const {portalPaymentMethods,validatePortalPaymentMethods,legacyPortalPaymentFields}=require('../../shared/portalPayments.js');
const fail=(status,message)=>Object.assign(new Error(message),{status});
function createCustomerPortal({pool,publicOrigin='https://rassrochka.pro',directory=path.resolve(__dirname,'../.private/customer-portal-files'),keyFile=process.env.CUSTOMER_PORTAL_KEY_FILE||path.resolve(__dirname,'../.private/customer-portal.key'),key,now=()=>Date.now()}){
 let ready;const numberCache=createNumberCache({pool,now});
 const storage=createStorage({directory,keyFile,key,hasRecords:async()=>!!(await pool.query('SELECT 1 WHERE EXISTS(SELECT 1 FROM customer_portal_links) OR EXISTS(SELECT 1 FROM customer_portal_settings) OR EXISTS(SELECT 1 FROM customer_portal_documents) OR EXISTS(SELECT 1 FROM customer_portal_requisites)')).rowCount});
 const ensure=()=>ready||=(async()=>{const db=await pool.connect();try{await db.query('BEGIN');await db.query('SELECT pg_advisory_xact_lock(1843212,0)');await db.query(`CREATE TABLE IF NOT EXISTS customer_portal_links(
  id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,customer_id TEXT NOT NULL REFERENCES data_items(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,box TEXT NOT NULL,revoked BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at TIMESTAMPTZ NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(owner_id,customer_id));
 CREATE TABLE IF NOT EXISTS customer_portal_settings(owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,box TEXT NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE IF NOT EXISTS customer_portal_requisites(owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,customer_id TEXT NOT NULL REFERENCES data_items(id) ON DELETE CASCADE,box TEXT NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(owner_id,customer_id));
 CREATE TABLE IF NOT EXISTS customer_portal_documents(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,customer_id TEXT NOT NULL REFERENCES data_items(id) ON DELETE CASCADE,sale_id TEXT NOT NULL,
  source_hash TEXT NOT NULL,pdf_hash TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(owner_id,sale_id));`);await db.query(numberCacheSchema);await db.query('COMMIT');}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}})().catch(e=>{ready=null;throw e;});
 async function context(db,owner,customerId,light=false,saleId=null,identityOnly=false,seed=null){
  const [users,customerRows]=seed?[{rows:[seed.user]},{rows:[{data:seed.customer}]}]:await Promise.all([
   db.query('SELECT id,name,phone,role,blocked FROM users WHERE id=$1',[owner]),
   db.query("SELECT data FROM data_items WHERE user_id=$1 AND type='customers' AND id=$2",[owner,customerId])]);
  const user=users.rows[0],customer=customerRows.rows[0]?.data;
  if(!user||user.blocked||!['manager','admin'].includes(user.role)||!customer||String(customerId).startsWith('system_'))throw fail(404,'Кабинет недоступен.');
  if(identityOnly)return {user,customer};
  const [saleRows,settingRows,numbers]=await Promise.all([
   db.query("SELECT data FROM data_items WHERE user_id=$1 AND type='sales' AND data->>'customerId'=$2"+(saleId?' AND id=$3':''),saleId?[owner,customerId,saleId]:[owner,customerId]),
   db.query("SELECT jsonb_build_object('companyName',data->'companyName','sellerPhone',data->'sellerPhone','showCents',data->'showCents') AS data FROM data_items WHERE user_id=$1 AND type='settings' ORDER BY id LIMIT 1",[owner]),
   numberCache.get(owner,db)]);
  return {user,customer,sales:saleRows.rows.map(r=>r.data),settings:settingRows.rows[0]?.data||{},numbers};
 }
 async function settings(owner){await ensure();const row=(await pool.query('SELECT box FROM customer_portal_settings WHERE owner_id=$1',[owner])).rows[0],value={transferNumber:'',paymentDetails:'',sellerPhone:'',...(row?await storage.unbox(owner,'portal-settings',row.box):{})};return {...value,paymentMethods:portalPaymentMethods(value)};}
 function paymentFields(input,existing={}){
  if(Object.hasOwn(input,'paymentMethods')){
   let methods;try{methods=validatePortalPaymentMethods(input.paymentMethods);}catch(e){throw fail(400,e.message);}
   return {paymentMethods:methods,...legacyPortalPaymentFields(methods)};
  }
  const transferNumber=input.transferNumber===undefined?existing.transferNumber||'':input.transferNumber;
  if(typeof input.paymentDetails!=='string'||input.paymentDetails.length>1500||typeof transferNumber!=='string'||transferNumber.length>60)throw fail(400,'Проверьте реквизиты для оплаты.');
  const value=transferNumber.trim();if(value&&(!/^[+\d\s()-]+$/.test(value)||!/^\d{10,20}$/.test(value.replace(/\D/g,''))))throw fail(400,'Укажите номер карты или телефон СБП: от 10 до 20 цифр.');
  const result={paymentDetails:input.paymentDetails.trim(),transferNumber:value};
  if(existing.paymentMethods?.length>1){if(result.paymentDetails!==existing.paymentDetails||result.transferNumber!==existing.transferNumber)throw fail(409,'Добавлено несколько способов оплаты. Обновите приложение для редактирования.');return {...result,paymentMethods:existing.paymentMethods};}
  return result;
 }
 async function paymentOverride(owner,customerId){
  const row=(await pool.query('SELECT box FROM customer_portal_requisites WHERE owner_id=$1 AND customer_id=$2',[owner,customerId])).rows[0];
  const value=row?{...await storage.unbox(owner,'portal-requisites:'+customerId,row.box),enabled:true}:{enabled:false,transferNumber:'',paymentDetails:''};return {...value,paymentMethods:portalPaymentMethods(value)};
 }
 async function saveRequisites(owner,customerId,input){
  await ensure();await context(pool,owner,customerId,true,null,true);
  if(!input||typeof input.enabled!=='boolean'||Object.keys(input).some(k=>!['enabled','transferNumber','paymentDetails','paymentMethods'].includes(k)))throw fail(400,'Проверьте реквизиты клиента.');
  if(!input.enabled){await pool.query('DELETE FROM customer_portal_requisites WHERE owner_id=$1 AND customer_id=$2',[owner,customerId]);return {enabled:false,transferNumber:'',paymentDetails:'',paymentMethods:[]};}
  const value=paymentFields(input,await paymentOverride(owner,customerId));if(!value.transferNumber&&!value.paymentDetails)throw fail(400,'Добавьте номер для перевода или реквизиты клиента.');
  await pool.query('INSERT INTO customer_portal_requisites(owner_id,customer_id,box) VALUES($1,$2,$3) ON CONFLICT(owner_id,customer_id) DO UPDATE SET box=EXCLUDED.box,updated_at=NOW()',[owner,customerId,await storage.box(owner,'portal-requisites:'+customerId,value)]);
  return {...value,paymentMethods:portalPaymentMethods(value),enabled:true};
 }
 async function saveSettings(owner,input){
  await ensure();if(!input||Object.keys(input).some(k=>!['paymentDetails','sellerPhone','transferNumber','paymentMethods'].includes(k))||typeof input.sellerPhone!=='string'||input.sellerPhone.length>30)throw fail(400,'Проверьте реквизиты и телефон продавца.');
  const {normalizePhone}=require('../phone-utils');const phone=input.sellerPhone.trim()?normalizePhone(input.sellerPhone).phone:'';
  if(input.sellerPhone.trim()&&!phone)throw fail(400,'Укажите телефон продавца с кодом страны.');
  const fields=paymentFields(input,await settings(owner));
  const value={...fields,sellerPhone:phone};
  await pool.query('INSERT INTO customer_portal_settings(owner_id,box) VALUES($1,$2) ON CONFLICT(owner_id) DO UPDATE SET box=EXCLUDED.box,updated_at=NOW()',[owner,await storage.box(owner,'portal-settings',value)]);return {...value,paymentMethods:portalPaymentMethods(value)};
 }
 async function ownerView(owner,customerId){
  await ensure();await context(pool,owner,customerId,true,null,true);
  const [rows,common,individual]=await Promise.all([
   pool.query('SELECT * FROM customer_portal_links WHERE owner_id=$1 AND customer_id=$2',[owner,customerId]),settings(owner),paymentOverride(owner,customerId)]);
  const row=rows.rows[0],active=row&&!row.revoked&&new Date(row.expires_at).getTime()>now();
  // Нулевые метаданные оставлены для старых оболочек приложения; PDF не читаются.
  return {documents:{ready:0,total:0},contracts:[],active:!!active,url:active?customerPortalUrl(publicOrigin,(await storage.unbox(row.id,'portal-link',row.box)).token):null,expiresAt:row?.expires_at||null,settings:common,paymentOverride:individual};
 }
 async function issue(owner,customerId,rotate=false){
  await ensure();const db=await pool.connect();
  try{await db.query('BEGIN');await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);await context(db,owner,customerId,true,null,true);
   const old=(await db.query('SELECT * FROM customer_portal_links WHERE owner_id=$1 AND customer_id=$2 FOR UPDATE',[owner,customerId])).rows[0];
   if(!rotate&&old&&!old.revoked&&new Date(old.expires_at).getTime()>now()){await db.query('COMMIT');return ownerView(owner,customerId);}
   const id=old?.id||crypto.randomUUID(),token=crypto.randomBytes(16).toString('base64url'),expiresAt=new Date(now()+90*864e5);
   const box=await storage.box(id,'portal-link',{token});
   await db.query(`INSERT INTO customer_portal_links(id,owner_id,customer_id,token_hash,box,revoked,expires_at) VALUES($1,$2,$3,$4,$5,FALSE,$6)
    ON CONFLICT(owner_id,customer_id) DO UPDATE SET token_hash=EXCLUDED.token_hash,box=EXCLUDED.box,revoked=FALSE,expires_at=EXCLUDED.expires_at,updated_at=NOW()`,[id,owner,customerId,storage.hash(token),box,expiresAt]);
   await db.query('COMMIT');return ownerView(owner,customerId);
  }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
 }
 async function revoke(owner,customerId){await ensure();await pool.query('UPDATE customer_portal_links SET revoked=TRUE,updated_at=NOW() WHERE owner_id=$1 AND customer_id=$2',[owner,customerId]);return {active:false};}
 async function revokeOwner(owner){await ensure();await pool.query('UPDATE customer_portal_links SET revoked=TRUE,updated_at=NOW() WHERE owner_id=$1',[owner]);}
 async function resolve(token,light=false,saleId=null,identityOnly=false){
  await ensure();if(!isPortalToken(token))throw fail(404,'Ссылка недоступна или срок её действия истёк.');
  const row=(await pool.query(`SELECT l.*,jsonb_build_object('id',u.id,'name',u.name,'phone',u.phone,'role',u.role,'blocked',u.blocked) AS portal_user,c.data AS portal_customer
   FROM customer_portal_links l JOIN users u ON u.id=l.owner_id
   JOIN data_items c ON c.id=l.customer_id AND c.user_id=l.owner_id AND c.type='customers'
   WHERE l.token_hash=$1 AND NOT l.revoked AND l.expires_at>$2 AND NOT COALESCE(u.blocked,FALSE) AND u.role IN('manager','admin')`,[storage.hash(token),new Date(now())])).rows[0];
  if(!row)throw fail(404,'Ссылка недоступна или срок её действия истёк.');return {row,ctx:await context(pool,row.owner_id,row.customer_id,light,saleId,identityOnly,{user:row.portal_user,customer:row.portal_customer})};
 }
 async function view(token,summary=false){
  const {row,ctx}=await resolve(token,summary),common=await settings(row.owner_id);
  if(summary)return project({...ctx,portalSettings:{sellerPhone:common.sellerPhone},summary:true});
  const individual=await paymentOverride(row.owner_id,row.customer_id);
  return project({...ctx,portalSettings:individual.enabled?{...common,paymentDetails:individual.paymentDetails,transferNumber:individual.transferNumber,paymentMethods:individual.paymentMethods}:common});
 }
 async function contract(token,saleId){
  const {row,ctx}=await resolve(token,false,saleId),sale=ctx.sales.find(s=>s.id===saleId&&eligible(s,row.customer_id));if(!sale)throw fail(404,'Договор недоступен.');
  const scoped={...ctx,sales:[sale]};return project(scoped).contracts[0];
 }
 async function requisites(token){
  const {row}=await resolve(token,true,null,true),common=await settings(row.owner_id),individual=await paymentOverride(row.owner_id,row.customer_id);
  return {paymentMethods:portalPaymentMethods(individual.enabled?individual:common)};
 }
 // Старые вкладки не должны открывать прежние файлы после удаления PDF из кабинета.
 async function document(token,saleId){
  const {row,ctx}=await resolve(token,true,saleId);
  if(!ctx.sales.some(s=>s.id===saleId&&eligible(s,row.customer_id)))throw fail(404,'Документ недоступен.');
  throw fail(410,'PDF больше не доступны в кабинете клиента. Обновите страницу.');
 }
 return {ensure,ownerView,issue,revoke,revokeOwner,settings,saveSettings,saveRequisites,view,contract,requisites,document,storage};
}
module.exports={createCustomerPortal};
