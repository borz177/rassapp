const crypto=require('node:crypto');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {createStorage}=require('./storage');
const {signatureStrokes}=require('./pdf');
const {validatePdfTask,signedPdfTask}=require('./pdfTasks');
const {signingMessage}=require('./message');
const {normalizePhone}=require('../phone-utils');
const problem=(status,message)=>Object.assign(new Error(message),{status});
const shared=()=>import(pathToFileURL(path.resolve(__dirname,'../../shared/contractSigning.js')).href);
function createSigningService({pool,directory=path.resolve(__dirname,'../.private/contract-signing-files'),keyFile=process.env.CONTRACT_SIGNING_KEY_FILE||path.resolve(__dirname,'../.private/contract-signing.key'),key,publicOrigin='https://rassrochka.pro',waTransport,buildSignedPdf=signedPdfTask}) {
  let ready;const busy=new Set();
  const storage=createStorage({directory,keyFile,key,hasRecords:async()=>!!(await pool.query('SELECT 1 FROM contract_signing_requests LIMIT 1')).rowCount});
  const ensure=()=>ready||=(async()=>{
    const present=(await pool.query("SELECT to_regclass('contract_signing_requests') AS name")).rows[0];
    if(present.name)return;
    const db=await pool.connect();try{await db.query('BEGIN');await db.query('SELECT pg_advisory_xact_lock(1843210,0)');
      await db.query(`CREATE TABLE IF NOT EXISTS contract_signing_requests(
        id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,sale_id TEXT NOT NULL,
        version INTEGER NOT NULL,operation_key TEXT NOT NULL,source_hash TEXT NOT NULL,original_sha TEXT NOT NULL,signed_sha TEXT,
        box TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','signed','revoked')),
        signed_at TIMESTAMPTZ,expires_at TIMESTAMPTZ NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),wa_job_id TEXT,
        UNIQUE(owner_id,operation_key),UNIQUE(owner_id,sale_id,version));
        CREATE INDEX IF NOT EXISTS contract_signing_sale ON contract_signing_requests(owner_id,sale_id,version DESC);
        CREATE TABLE IF NOT EXISTS contract_signing_reviews(
          secret_hash TEXT PRIMARY KEY,request_id TEXT NOT NULL REFERENCES contract_signing_requests(id) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL,used_at TIMESTAMPTZ);
        CREATE TABLE IF NOT EXISTS contract_signing_events(
          id BIGSERIAL PRIMARY KEY,request_id TEXT NOT NULL REFERENCES contract_signing_requests(id) ON DELETE CASCADE,
          action TEXT NOT NULL,at TIMESTAMPTZ NOT NULL DEFAULT NOW());`);
      await db.query('COMMIT');
    }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
  })().catch(e=>{ready=null;throw e;});
  const fingerprint=async source=>storage.fingerprint((await shared()).stableSigningJson(source));
  async function source(db,owner,saleId,lock=false) {
    const sale=(await db.query(`SELECT data FROM data_items WHERE user_id=$1 AND type='sales' AND id=$2 ${lock?'FOR SHARE':''}`,[owner,saleId])).rows[0]?.data;
    if(!sale)throw problem(404,'Договор не найден. Дождитесь синхронизации, если он только что создан.');
    const rows=(await db.query(`SELECT type,id,data FROM data_items WHERE user_id=$1
      AND (type='customers' AND id=$2 OR type='settings' AND id=$3) ORDER BY type,id ${lock?'FOR SHARE':''}`,
      [owner,sale.customerId,`settings_${owner}`])).rows;
    const customer=rows.find(r=>r.type==='customers')?.data;
    if(!customer)throw problem(409,'Клиент договора не найден.');
    const settings=rows.find(r=>r.type==='settings')?.data||{};
    return {sale,customer,settings,value:(await shared()).signingSource(sale,customer,settings)};
  }
  async function isCurrent(db,row,lock=false) {
    try{return await fingerprint((await source(db,row.owner_id,row.sale_id,lock)).value)===row.source_hash;}
    catch(e){if([404,409].includes(e.status))return false;throw e;}
  }
  async function metadata(row) {return storage.unbox(row.id,'metadata',row.box);}
  const expires=row=>new Date(row.status==='signed'?new Date(row.signed_at).getTime()+7*86400000:row.expires_at).getTime()<=Date.now();
  async function view(row,current=true,owner=false) {
    const meta=await metadata(row);
    const state=row.status==='revoked'?'revoked':row.status==='signed'?'signed':!current?'outdated':expires(row)?'expired':'pending';
    return {id:row.id,saleId:row.sale_id,version:row.version,status:state,current,signedAt:row.signed_at,expiresAt:row.expires_at,
      createdAt:row.created_at,number:meta.number,customerName:meta.customerName,companyName:meta.companyName,
      originalSha256:row.original_sha,signedSha256:row.signed_sha,method:'personal_link_drawn',phoneVerified:false,
      ...(owner?{url:`${publicOrigin.replace(/\/$/,'')}/sign#${meta.token}`,hasGuarantor:!!meta.source.sale.guarantorName}:{}),
    };
  }
  async function rowForToken(db,token,lock=false) {
    if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))throw problem(404,'Ссылка недоступна.');
    const row=(await db.query(`SELECT * FROM contract_signing_requests WHERE token_hash=$1 ${lock?'FOR UPDATE':''}`,[storage.hash(token)])).rows[0];
    if(!row||row.status==='revoked')throw problem(404,'Ссылка недоступна или отозвана.');
    if(expires(row))throw problem(410,'Срок ссылки истёк. Попросите продавца прислать новую.');
    if(row.status!=='signed'&&!await isCurrent(db,row))throw problem(409,'Условия договора изменились. Попросите продавца прислать новую версию.');
    return row;
  }
  async function enqueue(row,retryFailed=false) {
    if(row.status!=='pending'||expires(row)||!waTransport)return;
    if((await source(pool,row.owner_id,row.sale_id)).settings.contractSigning?.manualShareWhatsApp===true)
      return {status:'manual',message:'Выбрана ручная отправка через чат WhatsApp.'};
    if(row.wa_job_id){
      const previous=await delivery(row);
      // Неизвестный результат может означать уже доставленное сообщение.
      // Явный повтор разрешён только после подтверждённого отказа/пропуска.
      if(!retryFailed||!['failed','skipped'].includes(previous?.status))return previous;
    }
    const settings=(await pool.query('SELECT whatsapp_settings FROM users WHERE id=$1',[row.owner_id])).rows[0]?.whatsapp_settings;
    if(!settings?.enabled)return {status:'not_connected',message:'Ссылка создана. WhatsApp выключен — скопируйте ссылку или подключите интеграцию.'};
    const meta=await metadata(row),phone=meta.source.customer.phone;
    try{
      const job=await waTransport.sendText(row.owner_id,settings,phone,
        `Договор ${meta.number} готов к подписанию.`,
        '',{operationKey:`contract-signing:${row.id}${row.wa_job_id?':retry:'+row.wa_job_id:''}`,signingRequestId:row.id,waitMs:0,expiresAt:row.expires_at});
      if(job.jobId)await pool.query('UPDATE contract_signing_requests SET wa_job_id=$2 WHERE id=$1 AND wa_job_id IS NOT DISTINCT FROM $3',[row.id,job.jobId,row.wa_job_id||null]);
      return {status:job.state||'failed',message:job.reason||null};
    }catch{ return {status:'enqueue_failed',message:'Ссылка создана, но поставить сообщение в очередь не удалось. Повторите отправку из карточки подписи.'}; }
  }
  async function delivery(row) {
    if(!row.wa_job_id)return null;
    if(!(await pool.query("SELECT to_regclass('wa_outbox') AS name")).rows[0].name)return null;
    const job=(await pool.query('SELECT state,reason FROM wa_outbox WHERE id=$1 AND user_id=$2',[row.wa_job_id,row.owner_id])).rows[0];
    return job?{status:job.state,message:job.reason}:null;
  }
  async function create({owner,saleId,source:expected,number,operationKey,pdf,sendWhatsApp=false}) {
    await ensure();
    if(typeof operationKey!=='string'||!/^[-\w]{16,100}$/.test(operationKey)||typeof number!=='string'||!number.trim()||number.length>80)throw problem(400,'Не удалось определить номер или идентификатор отправки.');
    if(busy.has(owner)||busy.size>=2)throw problem(429,'Другой документ уже готовится. Повторите через несколько секунд.');
    busy.add(owner);let db;
    try {
      db=await pool.connect();await validatePdfTask(pdf);await db.query('BEGIN');await db.query('SET LOCAL lock_timeout=\'8s\'');
      await db.query('SELECT pg_advisory_xact_lock(1843211,hashtext($1))',[owner+':'+saleId]);
      const current=await source(db,owner,saleId,true),{stableSigningJson}=await shared();
      if(stableSigningJson(current.value)!==stableSigningJson(expected))throw problem(409,'Данные на устройстве отличаются от сохранённого договора. Обновите данные и отправьте заново.');
      let row=(await db.query('SELECT * FROM contract_signing_requests WHERE owner_id=$1 AND operation_key=$2',[owner,operationKey])).rows[0];
      if(row){if(row.sale_id!==saleId||row.original_sha!==storage.hash(pdf)||row.source_hash!==await fingerprint(expected))throw problem(409,'Эта отправка относится к другому документу. Начните новую отправку.');}
      else{
        const id=crypto.randomUUID(),token=crypto.randomBytes(32).toString('base64url');
        const version=Number((await db.query('SELECT COALESCE(MAX(version),0)+1 AS version FROM contract_signing_requests WHERE owner_id=$1 AND sale_id=$2',[owner,saleId])).rows[0].version);
        await storage.write(id,'original',pdf);
        const box=await storage.box(id,'metadata',{token,number:number.trim(),customerName:current.customer.name,companyName:current.settings.companyName||'Компания',source:current.value});
        // Подписанные версии остаются в истории. Новая ссылка отзывает только неподписанные.
        await db.query("UPDATE contract_signing_requests SET status='revoked' WHERE owner_id=$1 AND sale_id=$2 AND status='pending'",[owner,saleId]);
        row=(await db.query(`INSERT INTO contract_signing_requests(id,owner_id,sale_id,version,operation_key,source_hash,original_sha,box,token_hash,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW()+INTERVAL '72 hours') RETURNING *`,[id,owner,saleId,version,operationKey,await fingerprint(current.value),storage.hash(pdf),box,storage.hash(token)])).rows[0];
        await db.query("INSERT INTO contract_signing_events(request_id,action)VALUES($1,'created')",[id]);
      }
      await db.query('COMMIT');
      const sent=sendWhatsApp?await enqueue(row):null;return {...await view(row,true,true),delivery:sent||await delivery(row)};
    }catch(e){if(db)await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db?.release();busy.delete(owner);}
  }
  async function status(owner,saleId) {
    await ensure();const rows=(await pool.query('SELECT * FROM contract_signing_requests WHERE owner_id=$1 AND sale_id=$2 ORDER BY version DESC LIMIT 10',[owner,saleId])).rows;
    return {items:await Promise.all(rows.map(async row=>({...await view(row,await isCurrent(pool,row),true),delivery:await delivery(row)})))};
  }
  async function publicInfo(token) {await ensure();const row=await rowForToken(pool,token);return view(row,row.status==='signed'?await isCurrent(pool,row):true);}
  async function document(token,signed=false) {
    await ensure();const row=await rowForToken(pool,token);
    if(signed&&row.status!=='signed')throw problem(409,'Документ ещё не подписан.');
    const bytes=await storage.read(row.id,signed?'signed':'original');
    if(storage.hash(bytes)!==(signed?row.signed_sha:row.original_sha))throw problem(503,'Контрольная сумма документа не совпала.');
    return bytes;
  }
  async function review(token,documentHash) {
    await ensure();const db=await pool.connect();
    try{
      await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='8s'");
      const row=await rowForToken(db,token,true);
      if(row.status!=='pending'||documentHash!==row.original_sha)throw problem(409,'Версия документа изменилась. Откройте ссылку заново.');
      await db.query('DELETE FROM contract_signing_reviews WHERE request_id=$1 AND expires_at<NOW()',[row.id]);
      if(Number((await db.query('SELECT COUNT(*) AS n FROM contract_signing_reviews WHERE request_id=$1 AND used_at IS NULL',[row.id])).rows[0].n)>=10)
        throw problem(429,'Слишком много открытых подтверждений. Вернитесь к уже открытой странице или повторите позже.');
      const nonce=crypto.randomBytes(32).toString('base64url');
      await db.query(`INSERT INTO contract_signing_reviews(secret_hash,request_id,expires_at)VALUES($1,$2,NOW()+INTERVAL '30 minutes')`,[storage.hash(nonce),row.id]);
      await db.query('COMMIT');return {nonce};
    }catch(error){await db.query('ROLLBACK').catch(()=>{});throw error;}finally{db.release();}
  }
  async function sign(token,input,client) {
    await ensure();const {SIGNING_CONSENT_VERSION,SIGNING_CONSENT}=await shared();
    if(input?.consent!==true||input.consentVersion!==SIGNING_CONSENT_VERSION)throw problem(400,'Подтвердите согласие с условиями договора.');
    const strokes=signatureStrokes(input.strokes);
    if(busy.size>=2)throw problem(429,'Сейчас подписываются другие документы. Повторите через несколько секунд.');
    const workId=crypto.randomUUID();busy.add(workId);let db;
    try{
      db=await pool.connect();await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='8s'");const row=await rowForToken(db,token,true);
      if(row.status==='signed'){await db.query('COMMIT');return view(row,await isCurrent(pool,row));}
      if(input.documentHash!==row.original_sha||typeof input.nonce!=='string')throw problem(409,'Откройте сохранённую версию договора перед подписанием.');
      const checked=(await db.query('SELECT * FROM contract_signing_reviews WHERE secret_hash=$1 AND request_id=$2 AND used_at IS NULL AND expires_at>NOW() FOR UPDATE',[storage.hash(input.nonce),row.id])).rows[0];
      if(!checked)throw problem(409,'Время подтверждения истекло. Откройте документ заново.');
      const meta=await metadata(row),signedAt=(await db.query('SELECT NOW() AS at')).rows[0].at;
      const proof={id:row.id,version:row.version,number:meta.number,customerName:meta.customerName,companyName:meta.companyName,
        signedAt:signedAt.toISOString(),originalSha256:row.original_sha,consent:SIGNING_CONSENT,consentVersion:SIGNING_CONSENT_VERSION,
        method:'personal_link_drawn',phoneVerified:false,strokes,ip:String(client.ip||'').slice(0,80),userAgent:String(client.userAgent||'').slice(0,500)};
      const original=await storage.read(row.id,'original');if(storage.hash(original)!==row.original_sha)throw problem(503,'Не удалось проверить исходный документ.');
      const signed=await buildSignedPdf(original,proof);
      // Тяжёлая обработка PDF не блокирует платежи. Короткую блокировку берём
      // только для финальной сверки условий и сохранения результата.
      if(!await isCurrent(db,row,true))throw problem(409,'Условия договора изменились во время подписания. Попросите новую ссылку.');
      await storage.write(row.id,'signed',signed);
      const box=await storage.box(row.id,'metadata',{...meta,proof});
      const done=(await db.query("UPDATE contract_signing_requests SET status='signed',signed_at=$2,signed_sha=$3,box=$4 WHERE id=$1 AND status='pending' RETURNING *",[row.id,signedAt,storage.hash(signed),box])).rows[0];
      await db.query('UPDATE contract_signing_reviews SET used_at=NOW() WHERE secret_hash=$1',[storage.hash(input.nonce)]);
      await db.query("INSERT INTO contract_signing_events(request_id,action)VALUES($1,'signed')",[row.id]);
      await db.query('COMMIT');return view(done);
    }catch(e){if(db)await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db?.release();busy.delete(workId);}
  }
  async function ownerDocument(owner,id,kind) {
    await ensure();const row=(await pool.query('SELECT * FROM contract_signing_requests WHERE id=$1 AND owner_id=$2',[id,owner])).rows[0];
    if(!row||kind==='signed'&&row.status!=='signed')throw problem(404,'Документ не найден.');
    const bytes=await storage.read(id,kind);if(storage.hash(bytes)!==(kind==='signed'?row.signed_sha:row.original_sha))throw problem(503,'Не удалось проверить документ.');
    return {bytes,saleId:row.sale_id};
  }
  async function revoke(owner,id) {
    await ensure();const row=(await pool.query("UPDATE contract_signing_requests SET status='revoked' WHERE owner_id=$1 AND id=$2 AND status='pending' RETURNING *",[owner,id])).rows[0];
    if(!row)throw problem(409,'Ссылку нельзя отозвать: она уже подписана или отозвана.');return {success:true};
  }
  async function retrySend(owner,id) {
    await ensure();const row=(await pool.query('SELECT * FROM contract_signing_requests WHERE owner_id=$1 AND id=$2',[owner,id])).rows[0];
    if(!row||row.status!=='pending'||!await isCurrent(pool,row)||expires(row))throw problem(409,'Создайте актуальную ссылку.');
    return {delivery:await enqueue(row,true)||await delivery(row)};
  }
  async function prepareDelivery(owner,id) {
    await ensure();
    const row=(await pool.query('SELECT * FROM contract_signing_requests WHERE id=$1 AND owner_id=$2',[id,owner])).rows[0];
    if(!row||row.status!=='pending'||expires(row)||!await isCurrent(pool,row))return {skip:'Ссылка на подписание больше не актуальна'};
    const current=await source(pool,owner,row.sale_id);
    if(current.settings.contractSigning?.manualShareWhatsApp===true)return {skip:'Выбрана ручная отправка через чат WhatsApp'};
    const meta=await metadata(row);
    // Персональная ссылка раскрывается только непосредственно перед HTTP-отправкой.
    // В wa_outbox остаётся идентификатор, а не ключ доступа к договору.
    return {message:signingMessage(meta,publicOrigin)};
  }
  async function manualShare(owner,id) {
    await ensure();const db=await pool.connect();
    try{
      await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='8s'");
      // Согласуем смену способа отправки с тем же замком, что использует очередь.
      const locked=(await db.query('SELECT pg_try_advisory_xact_lock(1843201,hashtext($1)) AS locked',[owner])).rows[0].locked;
      if(!locked)throw problem(409,'Сейчас выполняется отправка WhatsApp. Повторите через несколько секунд.');
      const row=(await db.query('SELECT * FROM contract_signing_requests WHERE owner_id=$1 AND id=$2 FOR UPDATE',[owner,id])).rows[0];
      if(!row||row.status!=='pending'||expires(row)||!await isCurrent(db,row))throw problem(409,'Создайте актуальную ссылку для подписания.');
      const meta=await metadata(row),phone=normalizePhone(meta.source.customer.phone).phone;
      if(!phone)throw problem(400,'Проверьте телефон в карточке клиента и создайте актуальную ссылку.');
      let warning='';
      if(row.wa_job_id){
        const job=(await db.query('SELECT state FROM wa_outbox WHERE user_id=$1 AND id=$2 FOR UPDATE',[owner,row.wa_job_id])).rows[0];
        if(job?.state==='sending')throw problem(409,'Ссылка уже отправляется. Дождитесь результата и проверьте чат.');
        if(job?.state==='queued')await db.query("UPDATE wa_outbox SET state='skipped',reason='Выбрана ручная отправка через чат WhatsApp' WHERE user_id=$1 AND id=$2 AND state='queued'",[owner,row.wa_job_id]);
        if(job&&['sent','unknown'].includes(job.state))warning='Проверьте чат: эта ссылка могла быть отправлена ранее.';
      }
      const message=signingMessage(meta,publicOrigin);
      await db.query('COMMIT');
      return {message,phone,customerName:meta.customerName,number:meta.number,warning,chatUrl:`https://wa.me/${phone}?text=${encodeURIComponent(message)}`};
    }catch(error){await db.query('ROLLBACK').catch(()=>{});throw error;}finally{db.release();}
  }
  async function summaries(owner,ids) {
    await ensure();
    const requests=(await pool.query(`SELECT DISTINCT ON(sale_id) * FROM contract_signing_requests
      WHERE owner_id=$1 AND sale_id=ANY($2::text[]) ORDER BY sale_id,version DESC`,[owner,ids])).rows;
    if(!requests.length)return {items:[]};
    const data=(await pool.query(`SELECT type,id,data FROM data_items WHERE user_id=$1 AND
      (type='sales' AND id=ANY($2::text[]) OR type='settings' AND id=$3 OR type='customers' AND id IN
        (SELECT data->>'customerId' FROM data_items WHERE user_id=$1 AND type='sales' AND id=ANY($2::text[])))`,[owner,ids,`settings_${owner}`])).rows;
    const sales=new Map(data.filter(r=>r.type==='sales').map(r=>[r.id,r.data]));
    const customers=new Map(data.filter(r=>r.type==='customers').map(r=>[r.id,r.data]));
    const settings=data.find(r=>r.type==='settings')?.data||{},helper=await shared();
    const items=[];
    for(const row of requests){const sale=sales.get(row.sale_id);if(!sale)continue;const current=row.source_hash===await fingerprint(helper.signingSource(sale,customers.get(sale.customerId),settings));
      const state=row.status==='signed'?'signed':row.status==='revoked'?'revoked':!current?'outdated':expires(row)?'expired':'pending';
      items.push({saleId:row.sale_id,status:state,current,version:row.version,signedAt:row.signed_at});}
    return {items};
  }
  return {ensure,source,create,status,summaries,publicInfo,document,review,sign,ownerDocument,revoke,retrySend,prepareDelivery,manualShare,storage};
}
module.exports={createSigningService};
