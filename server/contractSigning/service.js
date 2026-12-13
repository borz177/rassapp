const crypto=require('node:crypto');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {createStorage}=require('./storage');
const {signatureStrokes}=require('./pdf');
const {validatePdfTask,signedPdfTask}=require('./pdfTasks');
const {signingMessage}=require('./message');
const {normalizePhone}=require('../phone-utils');
const {SIGNING_TOKEN_BYTES,isSigningToken,signingUrl}=require('../../shared/signingLink.js');
const problem=(status,message)=>Object.assign(new Error(message),{status});
const shared=()=>import(pathToFileURL(path.resolve(__dirname,'../../shared/contractSigning.js')).href);
function createSigningService({pool,directory=path.resolve(__dirname,'../.private/contract-signing-files'),keyFile=process.env.CONTRACT_SIGNING_KEY_FILE||path.resolve(__dirname,'../.private/contract-signing.key'),key,publicOrigin='https://rassrochka.pro',waTransport,buildSignedPdf=signedPdfTask}) {
  let ready;const busy=new Set();
  const storage=createStorage({directory,keyFile,key,hasRecords:async()=>!!(await pool.query('SELECT 1 FROM contract_signing_requests LIMIT 1')).rowCount});
  const ensure=()=>ready||=(async()=>{
    // Новые таблицы подписантов добавляются и к существующим запросам.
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
          action TEXT NOT NULL,at TIMESTAMPTZ NOT NULL DEFAULT NOW());
        ALTER TABLE contract_signing_requests ADD COLUMN IF NOT EXISTS signed_file TEXT;
        ALTER TABLE contract_signing_reviews ADD COLUMN IF NOT EXISTS signer_role TEXT NOT NULL DEFAULT 'buyer';
        CREATE TABLE IF NOT EXISTS contract_signing_guarantors(
          request_id TEXT PRIMARY KEY REFERENCES contract_signing_requests(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL UNIQUE,box TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','signed','revoked')),
          signed_at TIMESTAMPTZ,wa_job_id TEXT);`);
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
  async function party(row,role='buyer',db=pool,lock=false) {
    const meta=await metadata(row);
    if(role==='buyer')return {role,name:meta.customerName,phone:meta.source.customer.phone,token:meta.token,status:row.status,signed_at:row.signed_at,wa_job_id:row.wa_job_id,proof:meta.proof};
    const record=(await db.query(`SELECT * FROM contract_signing_guarantors WHERE request_id=$1 ${lock?'FOR UPDATE':''}`,[row.id])).rows[0];
    if(!record)return null;
    const info=await storage.unbox(row.id,'guarantor',record.box);
    return {...record,...info,role:'guarantor'};
  }
  const expires=(row,p=row)=>new Date(p.status==='signed'?new Date(p.signed_at).getTime()+7*86400000:row.expires_at).getTime()<=Date.now();
  const state=(row,p,current)=>p.status==='signed'?'signed':row.status==='revoked'||p.status==='revoked'?'revoked':!current?'outdated':expires(row,p)?'expired':'pending';
  async function view(row,current=true,owner=false) {
    const meta=await metadata(row),buyer=await party(row),guarantor=await party(row,'guarantor');
    const selected=row.signer_role==='guarantor'?guarantor:buyer;
    const completed=buyer.status==='signed'&&(!guarantor||guarantor.status==='signed');
    const parts=[buyer,guarantor].filter(Boolean);
    const ownerState=completed?'signed':row.status==='revoked'||guarantor?.status==='revoked'?'revoked':!current?'outdated':parts.some(p=>p.status!=='signed'&&expires(row,p))?'expired':'pending';
    const signedAt=owner?(completed?new Date(Math.max(...parts.map(p=>new Date(p.signed_at).getTime()))).toISOString():null):selected?.signed_at;
    return {id:row.id,saleId:row.sale_id,version:row.version,status:owner?ownerState:state(row,selected,current),current,signedAt,expiresAt:row.expires_at,
      createdAt:row.created_at,number:meta.number,customerName:meta.customerName,companyName:meta.companyName,
      signerRole:selected?.role||'buyer',signerName:selected?.name||meta.customerName,otherPartyStatus:guarantor?state(row,row.signer_role==='guarantor'?buyer:guarantor,current):undefined,completed,hasSignatures:!!row.signed_sha,
      originalSha256:row.original_sha,signedSha256:row.signed_sha,method:'personal_link_drawn',phoneVerified:false,
      ...(owner?{url:signingUrl(publicOrigin,meta.token),hasGuarantor:!!meta.source.sale.guarantorName,
        parties:await Promise.all(parts.map(async p=>({signerRole:p.role,signerName:p.name,status:state(row,p,current),signedAt:p.signed_at,
          url:signingUrl(publicOrigin,p.token),delivery:await delivery(row,p.role)})))}:{}),
    };
  }
  async function rowForToken(db,token,lock=false) {
    if(!isSigningToken(token))throw problem(404,'Ссылка недоступна.');
    let row=(await db.query(`SELECT * FROM contract_signing_requests WHERE token_hash=$1 ${lock?'FOR UPDATE':''}`,[storage.hash(token)])).rows[0];
    let role='buyer';
    if(!row){
      const g=(await db.query('SELECT request_id FROM contract_signing_guarantors WHERE token_hash=$1',[storage.hash(token)])).rows[0];
      if(g){row=(await db.query(`SELECT * FROM contract_signing_requests WHERE id=$1 ${lock?'FOR UPDATE':''}`,[g.request_id])).rows[0];role='guarantor';}
    }
    if(!row)throw problem(404,'Ссылка недоступна или отозвана.');
    const p=await party(row,role,db);
    if(!p||((row.status==='revoked'||p.status==='revoked')&&p.status!=='signed'))throw problem(404,'Ссылка недоступна или отозвана.');
    if(expires(row,p))throw problem(410,'Срок ссылки истёк. Попросите продавца прислать новую.');
    if(p.status!=='signed'&&!await isCurrent(db,row))throw problem(409,'Условия договора изменились. Попросите продавца прислать новую версию.');
    return {...row,signer_role:role};
  }
  async function enqueue(row,retryFailed=false,role='buyer') {
    const p=await party(row,role);
    if(!p||p.status!=='pending'||row.status==='revoked'||expires(row,p)||!waTransport)return;
    if((await source(pool,row.owner_id,row.sale_id)).settings.contractSigning?.manualShareWhatsApp===true)
      return {status:'manual',message:'Выбрана ручная отправка через чат WhatsApp.'};
    if(p.wa_job_id){
      const previous=await delivery(row,role);
      // Неизвестный результат может означать уже доставленное сообщение.
      // Явный повтор разрешён только после подтверждённого отказа/пропуска.
      if(!retryFailed||!['failed','skipped'].includes(previous?.status))return previous;
    }
    const settings=(await pool.query('SELECT whatsapp_settings FROM users WHERE id=$1',[row.owner_id])).rows[0]?.whatsapp_settings;
    if(!settings?.enabled)return {status:'not_connected',message:'Ссылка создана. WhatsApp выключен — скопируйте ссылку или подключите интеграцию.'};
    const phone=normalizePhone(p.phone||'').phone;
    if(!phone)return {status:'missing_phone',message:'Укажите корректный телефон '+(role==='guarantor'?'поручителя':'покупателя')+' и создайте новую ссылку. Ссылку также можно скопировать.'};
    const meta=await metadata(row);
    try{
      const job=await waTransport.sendText(row.owner_id,settings,phone,
        `Договор ${meta.number} готов к подписанию.`,
        '',{operationKey:`contract-signing:${row.id}${role==='guarantor'?':guarantor':''}${p.wa_job_id?':retry:'+p.wa_job_id:''}`,signingRequestId:row.id+(role==='guarantor'?':guarantor':''),waitMs:0,expiresAt:row.expires_at});
      if(job.jobId)await pool.query(role==='guarantor'?'UPDATE contract_signing_guarantors SET wa_job_id=$2 WHERE request_id=$1 AND wa_job_id IS NOT DISTINCT FROM $3':'UPDATE contract_signing_requests SET wa_job_id=$2 WHERE id=$1 AND wa_job_id IS NOT DISTINCT FROM $3',[row.id,job.jobId,p.wa_job_id||null]);
      if(job.jobId&&role==='buyer')row.wa_job_id=job.jobId;
      return {status:job.state||'failed',message:job.reason||null};
    }catch{ return {status:'enqueue_failed',message:'Ссылка создана, но поставить сообщение в очередь не удалось. Повторите отправку из карточки подписи.'}; }
  }
  async function delivery(row,role='buyer') {
    const p=await party(row,role);
    if(!p)return null;
    if(!p.wa_job_id){if(role==='guarantor'&&!normalizePhone(p.phone||'').phone)return {status:'missing_phone',message:'У поручителя не указан корректный телефон. Укажите его и создайте новую ссылку либо скопируйте эту ссылку.'};return null;}
    if(!(await pool.query("SELECT to_regclass('wa_outbox') AS name")).rows[0].name)return null;
    const job=(await pool.query('SELECT state,reason FROM wa_outbox WHERE id=$1 AND user_id=$2',[p.wa_job_id,row.owner_id])).rows[0];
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
      const current=await source(db,owner,saleId,true),{stableSigningJson,guarantorSigningEnabled}=await shared();
      if(stableSigningJson(current.value)!==stableSigningJson(expected))throw problem(409,'Данные на устройстве отличаются от сохранённого договора. Обновите данные и отправьте заново.');
      let row=(await db.query('SELECT * FROM contract_signing_requests WHERE owner_id=$1 AND operation_key=$2',[owner,operationKey])).rows[0];
      if(row){if(row.sale_id!==saleId||row.original_sha!==storage.hash(pdf)||row.source_hash!==await fingerprint(expected))throw problem(409,'Эта отправка относится к другому документу. Начните новую отправку.');}
      else{
        const id=crypto.randomUUID(),token=crypto.randomBytes(SIGNING_TOKEN_BYTES).toString('base64url');
        const version=Number((await db.query('SELECT COALESCE(MAX(version),0)+1 AS version FROM contract_signing_requests WHERE owner_id=$1 AND sale_id=$2',[owner,saleId])).rows[0].version);
        await storage.write(id,'original',pdf);
        const box=await storage.box(id,'metadata',{token,number:number.trim(),customerName:current.customer.name,companyName:current.settings.companyName||'Компания',source:current.value});
        // Подписанные версии остаются в истории. Новая ссылка отзывает только неподписанные.
        await db.query("UPDATE contract_signing_requests SET status='revoked' WHERE owner_id=$1 AND sale_id=$2 AND status='pending'",[owner,saleId]);
        await db.query("UPDATE contract_signing_guarantors SET status='revoked' WHERE status='pending' AND request_id IN (SELECT id FROM contract_signing_requests WHERE owner_id=$1 AND sale_id=$2)",[owner,saleId]);
        row=(await db.query(`INSERT INTO contract_signing_requests(id,owner_id,sale_id,version,operation_key,source_hash,original_sha,box,token_hash,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW()+INTERVAL '72 hours') RETURNING *`,[id,owner,saleId,version,operationKey,await fingerprint(current.value),storage.hash(pdf),box,storage.hash(token)])).rows[0];
        if(guarantorSigningEnabled(current.settings)&&String(current.sale.guarantorName||'').trim()){
          const token=crypto.randomBytes(SIGNING_TOKEN_BYTES).toString('base64url');
          const box=await storage.box(id,'guarantor',{token,name:String(current.sale.guarantorName).trim(),phone:current.sale.guarantorPhone||''});
          await db.query('INSERT INTO contract_signing_guarantors(request_id,token_hash,box)VALUES($1,$2,$3)',[id,storage.hash(token),box]);
        }
        await db.query("INSERT INTO contract_signing_events(request_id,action)VALUES($1,'created')",[id]);
      }
      await db.query('COMMIT');
      const sent=sendWhatsApp?await enqueue(row):null,guarantorDelivery=sendWhatsApp?await enqueue(row,false,'guarantor'):null;
      const result=await view(row,true,true);
      result.parties=result.parties.map(p=>({...p,delivery:(p.signerRole==='guarantor'?guarantorDelivery:sent)||p.delivery}));
      return {...result,delivery:sent||await delivery(row)};
    }catch(e){if(db)await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db?.release();busy.delete(owner);}
  }
  async function status(owner,saleId) {
    await ensure();const rows=(await pool.query('SELECT * FROM contract_signing_requests WHERE owner_id=$1 AND sale_id=$2 ORDER BY version DESC LIMIT 10',[owner,saleId])).rows;
    return {items:await Promise.all(rows.map(async row=>({...await view(row,await isCurrent(pool,row),true),delivery:await delivery(row)})))};
  }
  async function publicInfo(token) {await ensure();const row=await rowForToken(pool,token);return view(row,await isCurrent(pool,row));}
  async function document(token,signed=false) {
    await ensure();const row=await rowForToken(pool,token);
    if(signed&&(!(await party(row,row.signer_role)).proof||!row.signed_sha))throw problem(409,'Документ ещё не подписан.');
    const bytes=await storage.read(row.id,signed?(row.signed_file||'signed'):'original');
    if(storage.hash(bytes)!==(signed?row.signed_sha:row.original_sha))throw problem(503,'Контрольная сумма документа не совпала.');
    return bytes;
  }
  async function review(token,documentHash) {
    await ensure();const db=await pool.connect();
    try{
      await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='8s'");
      const row=await rowForToken(db,token,true);
      if((await party(row,row.signer_role,db)).status!=='pending'||documentHash!==row.original_sha)throw problem(409,'Версия документа изменилась. Откройте ссылку заново.');
      await db.query('DELETE FROM contract_signing_reviews WHERE request_id=$1 AND expires_at<NOW()',[row.id]);
      if(Number((await db.query('SELECT COUNT(*) AS n FROM contract_signing_reviews WHERE request_id=$1 AND signer_role=$2 AND used_at IS NULL',[row.id,row.signer_role])).rows[0].n)>=10)
        throw problem(429,'Слишком много открытых подтверждений. Вернитесь к уже открытой странице или повторите позже.');
      const nonce=crypto.randomBytes(32).toString('base64url');
      await db.query(`INSERT INTO contract_signing_reviews(secret_hash,request_id,signer_role,expires_at)VALUES($1,$2,$3,NOW()+INTERVAL '30 minutes')`,[storage.hash(nonce),row.id,row.signer_role]);
      await db.query('COMMIT');return {nonce};
    }catch(error){await db.query('ROLLBACK').catch(()=>{});throw error;}finally{db.release();}
  }
  async function sign(token,input,client) {
    await ensure();const {SIGNING_CONSENT_VERSION,signingConsent}=await shared();
    if(input?.consent!==true||input.consentVersion!==SIGNING_CONSENT_VERSION)throw problem(400,'Подтвердите согласие с условиями договора.');
    const strokes=signatureStrokes(input.strokes);
    const signatureAspectRatio=input.signatureAspectRatio;
    if(signatureAspectRatio!==undefined&&(typeof signatureAspectRatio!=='number'||!Number.isFinite(signatureAspectRatio)||signatureAspectRatio<.5||signatureAspectRatio>12))throw problem(400,'Размер поля подписи изменился. Нарисуйте подпись заново.');
    if(busy.size>=2)throw problem(429,'Сейчас подписываются другие документы. Повторите через несколько секунд.');
    const workId=crypto.randomUUID();busy.add(workId);let db;
    try{
      db=await pool.connect();await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='8s'");const row=await rowForToken(db,token,true);
      const selected=await party(row,row.signer_role,db,true);
      if(selected.status==='signed'){await db.query('COMMIT');return view(row,await isCurrent(pool,row));}
      if(selected.status!=='pending')throw problem(409,'Ссылка отозвана. Попросите актуальную версию договора.');
      if(input.documentHash!==row.original_sha||typeof input.nonce!=='string')throw problem(409,'Откройте сохранённую версию договора перед подписанием.');
      const checked=(await db.query('SELECT * FROM contract_signing_reviews WHERE secret_hash=$1 AND request_id=$2 AND signer_role=$3 AND used_at IS NULL AND expires_at>NOW() FOR UPDATE',[storage.hash(input.nonce),row.id,row.signer_role])).rows[0];
      if(!checked)throw problem(409,'Время подтверждения истекло. Откройте документ заново.');
      const meta=await metadata(row),signedAt=(await db.query('SELECT NOW() AS at')).rows[0].at;
      const proof={id:row.id,version:row.version,number:meta.number,customerName:meta.customerName,companyName:meta.companyName,
        signedAt:signedAt.toISOString(),originalSha256:row.original_sha,consent:signingConsent(row.signer_role),consentVersion:SIGNING_CONSENT_VERSION,
        method:'personal_link_drawn',phoneVerified:false,signerRole:row.signer_role,signerName:selected.name,strokes,...(signatureAspectRatio!==undefined?{signatureAspectRatio}:{}),ip:String(client.ip||'').slice(0,80),userAgent:String(client.userAgent||'').slice(0,500)};
      const original=await storage.read(row.id,'original');if(storage.hash(original)!==row.original_sha)throw problem(503,'Не удалось проверить исходный документ.');
      const other=await party(row,row.signer_role==='buyer'?'guarantor':'buyer',db);
      const proofs=[proof,...(other?.proof?[other.proof]:[])].sort((a,b)=>(a.signerRole||'buyer')==='buyer'?-1:1);
      const signed=await buildSignedPdf(original,{...proofs[0],additionalSignatures:proofs.slice(1)});
      // Тяжёлая обработка PDF не блокирует платежи. Короткую блокировку берём
      // только для финальной сверки условий и сохранения результата.
      if(!await isCurrent(db,row,true))throw problem(409,'Условия договора изменились во время подписания. Попросите новую ссылку.');
      const signedFile='signed-'+storage.hash(signed);
      await storage.write(row.id,signedFile,signed);
      let done;
      if(row.signer_role==='guarantor'){
        const info={token:selected.token,name:selected.name,phone:selected.phone,proof};
        await db.query("UPDATE contract_signing_guarantors SET status='signed',signed_at=$2,box=$3 WHERE request_id=$1 AND status='pending'",[row.id,signedAt,await storage.box(row.id,'guarantor',info)]);
        done=(await db.query('UPDATE contract_signing_requests SET signed_sha=$2,signed_file=$3 WHERE id=$1 RETURNING *',[row.id,storage.hash(signed),signedFile])).rows[0];
      }else{
        const box=await storage.box(row.id,'metadata',{...meta,proof});
        done=(await db.query("UPDATE contract_signing_requests SET status='signed',signed_at=$2,signed_sha=$3,box=$4,signed_file=$5 WHERE id=$1 AND status='pending' RETURNING *",[row.id,signedAt,storage.hash(signed),box,signedFile])).rows[0];
      }
      await db.query('UPDATE contract_signing_reviews SET used_at=NOW() WHERE secret_hash=$1',[storage.hash(input.nonce)]);
      await db.query('INSERT INTO contract_signing_events(request_id,action)VALUES($1,$2)',[row.id,row.signer_role==='guarantor'?'guarantor_signed':'signed']);
      await db.query('COMMIT');return view({...done,signer_role:row.signer_role});
    }catch(e){if(db)await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db?.release();busy.delete(workId);}
  }
  async function ownerDocument(owner,id,kind,ifNoneMatch) {
    await ensure();const row=(await pool.query('SELECT * FROM contract_signing_requests WHERE id=$1 AND owner_id=$2',[id,owner])).rows[0];
    if(!row||kind==='signed'&&!row.signed_sha)throw problem(404,'Документ не найден.');
    const etag='"'+(kind==='signed'?row.signed_sha:row.original_sha)+'"';
    if(ifNoneMatch===etag)return {notModified:true,etag,saleId:row.sale_id};
    const bytes=await storage.read(id,kind==='signed'?(row.signed_file||'signed'):kind);if(storage.hash(bytes)!==(kind==='signed'?row.signed_sha:row.original_sha))throw problem(503,'Не удалось проверить документ.');
    return {bytes,saleId:row.sale_id,etag};
  }
  async function revoke(owner,id,role='buyer') {
    await ensure();
    const row=(await pool.query('SELECT * FROM contract_signing_requests WHERE owner_id=$1 AND id=$2',[owner,id])).rows[0];
    if(!row)throw problem(404,'Подпись не найдена.');
    const changed=role==='guarantor'
      ?await pool.query("UPDATE contract_signing_guarantors SET status='revoked' WHERE request_id=$1 AND status='pending'",[id])
      :await pool.query("UPDATE contract_signing_requests SET status='revoked' WHERE owner_id=$1 AND id=$2 AND status='pending'",[owner,id]);
    if(!changed.rowCount)throw problem(409,'Ссылку нельзя отозвать: она уже подписана или отозвана.');
    if(role!=='guarantor')await pool.query("UPDATE contract_signing_guarantors SET status='revoked' WHERE request_id=$1 AND status='pending'",[id]);
    return {success:true};
  }
  async function retrySend(owner,id,role='buyer') {
    await ensure();const row=(await pool.query('SELECT * FROM contract_signing_requests WHERE owner_id=$1 AND id=$2',[owner,id])).rows[0];
    const p=row&&await party(row,role);
    if(!p||p.status!=='pending'||row.status==='revoked'||!await isCurrent(pool,row)||expires(row,p))throw problem(409,'Создайте актуальную ссылку.');
    return {delivery:await enqueue(row,true,role)||await delivery(row,role)};
  }
  async function prepareDelivery(owner,reference) {
    await ensure();
    const role=String(reference).endsWith(':guarantor')?'guarantor':'buyer',id=role==='guarantor'?reference.slice(0,-10):reference;
    const row=(await pool.query('SELECT * FROM contract_signing_requests WHERE id=$1 AND owner_id=$2',[id,owner])).rows[0];
    const p=row&&await party(row,role);
    if(!p||p.status!=='pending'||row.status==='revoked'||expires(row,p)||!await isCurrent(pool,row))return {skip:'Ссылка на подписание больше не актуальна'};
    const current=await source(pool,owner,row.sale_id);
    if(current.settings.contractSigning?.manualShareWhatsApp===true)return {skip:'Выбрана ручная отправка через чат WhatsApp'};
    if(role==='guarantor'&&!(await shared()).guarantorSigningEnabled(current.settings))return {skip:'Автоматическая отправка поручителю выключена'};
    const meta=await metadata(row);
    return {message:signingMessage({...meta,token:p.token,signerRole:role,signerName:p.name},publicOrigin)};
  }
  async function manualShare(owner,id,role='buyer') {
    await ensure();const db=await pool.connect();
    try{
      await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='8s'");
      // Согласуем смену способа отправки с тем же замком, что использует очередь.
      const locked=(await db.query('SELECT pg_try_advisory_xact_lock(1843201,hashtext($1)) AS locked',[owner])).rows[0].locked;
      if(!locked)throw problem(409,'Сейчас выполняется отправка WhatsApp. Повторите через несколько секунд.');
      const row=(await db.query('SELECT * FROM contract_signing_requests WHERE owner_id=$1 AND id=$2 FOR UPDATE',[owner,id])).rows[0];
      const p=row&&await party(row,role,db);
      if(!p||p.status!=='pending'||row.status==='revoked'||expires(row,p)||!await isCurrent(db,row))throw problem(409,'Создайте актуальную ссылку для подписания.');
      const meta=await metadata(row),phone=normalizePhone(p.phone||'').phone;
      if(!phone)throw problem(400,'Проверьте телефон '+(role==='guarantor'?'поручителя':'покупателя')+' и создайте актуальную ссылку.');
      let warning='';
      if(p.wa_job_id){
        const job=(await db.query('SELECT state FROM wa_outbox WHERE user_id=$1 AND id=$2 FOR UPDATE',[owner,p.wa_job_id])).rows[0];
        if(job?.state==='sending')throw problem(409,'Ссылка уже отправляется. Дождитесь результата и проверьте чат.');
        if(job?.state==='queued')await db.query("UPDATE wa_outbox SET state='skipped',reason='Выбрана ручная отправка через чат WhatsApp' WHERE user_id=$1 AND id=$2 AND state='queued'",[owner,p.wa_job_id]);
        if(job&&['sent','unknown'].includes(job.state))warning='Проверьте чат: эта ссылка могла быть отправлена ранее.';
      }
      const message=signingMessage({...meta,token:p.token,signerRole:role,signerName:p.name},publicOrigin);
      await db.query('COMMIT');
      return {message,phone,customerName:p.name,number:meta.number,warning,chatUrl:`https://wa.me/${phone}?text=${encodeURIComponent(message)}`};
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
    const guarantors=new Map((await pool.query('SELECT request_id,status,signed_at FROM contract_signing_guarantors WHERE request_id=ANY($1::text[])',[requests.map(r=>r.id)])).rows.map(g=>[g.request_id,g]));
    const items=[];
    for(const row of requests){const sale=sales.get(row.sale_id);if(!sale)continue;const current=row.source_hash===await fingerprint(helper.signingSource(sale,customers.get(sale.customerId),settings));
      const g=guarantors.get(row.id),completed=row.status==='signed'&&(!g||g.status==='signed');
      const status=completed?'signed':row.status==='revoked'||g?.status==='revoked'?'revoked':!current?'outdated':expires(row)&&row.status!=='signed'||g&&g.status!=='signed'&&expires(row,g)?'expired':'pending';
      const signedAt=completed?new Date(Math.max(new Date(row.signed_at).getTime(),g?new Date(g.signed_at).getTime():0)).toISOString():null;
      items.push({saleId:row.sale_id,status,current,version:row.version,signedAt,hasSignatures:!!row.signed_sha,completed});}
    return {items};
  }
  return {ensure,source,create,status,summaries,publicInfo,document,review,sign,ownerDocument,revoke,retrySend,prepareDelivery,manualShare,storage};
}
module.exports={createSigningService};
