const {test,before,after,beforeEach}=require('node:test');
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {Pool}=require('pg');const {PDFDocument,PDFName,PDFString}=require('pdf-lib');
const {createSigningService}=require('./service');const {createStorage}=require('./storage');const {validatePdf,signatureStrokes}=require('./pdf');
const connectionString=process.env.SIGNING_TEST_DATABASE_URL||'postgres://postgres:postgres@127.0.0.1:5434/finuchet';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(connectionString).hostname),'Only local synthetic database tests are allowed');
let admin,pool,dir,service,original,helper,schema,fixture,sendCalls,sendFailure;
const key=crypto.randomBytes(32);
const drawn=[[[.1,.6],[.15,.3],[.2,.7],[.3,.3],[.4,.6],[.55,.4],[.65,.55],[.8,.4]]];
const source=()=>helper.signingSource(fixture.sale,fixture.customer,fixture.settings);
const create=(extra={})=>service.create({owner:'owner',saleId:'sale',source:source(),number:'0042',operationKey:crypto.randomUUID(),pdf:original,...extra});
const token=request=>request.url.split('#')[1];
const proof=async request=>({...(await service.review(token(request),request.originalSha256)),documentHash:request.originalSha256,strokes:drawn,consent:true,consentVersion:helper.SIGNING_CONSENT_VERSION});
const records=async()=>(await pool.query('SELECT * FROM data_items ORDER BY user_id,type,id')).rows;
async function enableGuarantor(phone='79000000001'){
 fixture.sale.guarantorName='Учебный Поручитель';fixture.sale.guarantorPhone=phone;
 fixture.settings.contractSigning={autoSendWhatsApp:true,autoSendGuarantorWhatsApp:true};
 await save('sales',fixture.sale);await save('settings',fixture.settings);
}
const forRole=(request,role)=>({...request,url:request.parties.find(p=>p.signerRole===role).url});
async function save(type,data,owner='owner'){await pool.query('INSERT INTO data_items(id,user_id,type,data)VALUES($1,$2,$3,$4) ON CONFLICT(id,user_id) DO UPDATE SET data=EXCLUDED.data',[type==='settings'?`settings_${owner}`:data.id,owner,type,JSON.stringify(data)]);}
before(async()=>{
 admin=new Pool({connectionString});schema='sign_test_'+crypto.randomBytes(8).toString('hex');await admin.query(`CREATE SCHEMA ${schema}`);
 pool=new Pool({connectionString,options:`-c search_path=${schema}`,max:12});
 await pool.query(`CREATE TABLE users(id TEXT PRIMARY KEY,role TEXT,manager_id TEXT,whatsapp_settings JSONB);CREATE TABLE data_items(id TEXT,user_id TEXT,type TEXT,data JSONB,PRIMARY KEY(id,user_id));CREATE TABLE wa_outbox(id TEXT PRIMARY KEY,user_id TEXT,operation_key TEXT,state TEXT,reason TEXT,UNIQUE(user_id,operation_key));INSERT INTO users(id,role)VALUES('owner','manager'),('other','manager'),('investor','investor')`);
 dir=await fs.mkdtemp(path.join(os.tmpdir(),'finuchet-signing-test-'));sendCalls=[];
 service=createSigningService({pool,directory:dir,key,publicOrigin:'https://synthetic.test',waTransport:{sendText:async(...args)=>{
  sendCalls.push(args);if(sendFailure){sendFailure=false;throw new Error('Synthetic enqueue failure');}
  const row=(await pool.query(`INSERT INTO wa_outbox(id,user_id,operation_key,state)VALUES($1,$2,$3,'queued') ON CONFLICT(user_id,operation_key) DO UPDATE SET operation_key=EXCLUDED.operation_key RETURNING *`,[crypto.randomUUID(),args[0],args[5].operationKey])).rows[0];
  return {jobId:row.id,state:row.state,queued:true};
 }}});
 await service.ensure();helper=await import('../../shared/contractSigning.js');
 const pdf=await PDFDocument.create();pdf.addPage([595,842]).drawText('CONTRACT 0042 - 120000 RUB - FIXED SCHEDULE');original=Buffer.from(await pdf.save());
});
beforeEach(async()=>{
 await pool.query('TRUNCATE contract_signing_requests CASCADE');await pool.query('TRUNCATE data_items,wa_outbox');sendCalls.length=0;sendFailure=false;
 fixture={sale:{id:'sale',userId:'owner',type:'INSTALLMENT',customerId:'customer',accountId:'account',productName:'Synthetic phone',totalAmount:120000,downPayment:20000,installments:10,startDate:'2026-12-06',paymentDay:6,remainingAmount:100000,paymentPlan:[{id:'p1',amount:10000,date:'2027-01-06',isPaid:false,isRealPayment:false}]},customer:{id:'customer',name:'Тестовый Клиент',phone:'79000000000',passportSeries:'0000',passportNumber:'111111'},settings:{companyName:'Синтетический магазин'}};
 await save('sales',fixture.sale);await save('customers',fixture.customer);await save('settings',fixture.settings);
 await pool.query(`UPDATE users SET whatsapp_settings='{"enabled":true,"provider":"builtin"}' WHERE id='owner'`);
});
after(async()=>{await pool?.end();if(admin){await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();}if(dir)await fs.rm(dir,{recursive:true,force:true});});
test('сохраняется точный PDF, а договор, суммы, платежи и клиент не меняются',async()=>{
 const before=await records(),request=await create(),pdf=await service.document(token(request));assert.deepEqual(pdf,original);assert.deepEqual(await records(),before);
 const row=(await pool.query('SELECT * FROM contract_signing_requests')).rows[0];assert(!JSON.stringify(row).includes(fixture.customer.name));assert(!row.box.includes(token(request)));assert(!row.token_hash.includes(token(request)));
 const stored=await fs.readFile(path.join(dir,request.id+'.original.enc'));assert(!stored.includes(Buffer.from('%PDF-')));assert(!stored.includes(Buffer.from(fixture.customer.name)));
});
test('покупатель и поручитель получают независимые короткие ключи в статусе и отправке',async()=>{
 await enableGuarantor();const r=await create({sendWhatsApp:true});
 for(const p of r.parties){assert.match(p.url,/^https:\/\/synthetic\.test\/s#[A-Za-z0-9_-]{22}$/);assert.equal(Buffer.from(token(p),'base64url').length,16);}
 assert.notEqual(token(r.parties[0]),token(r.parties[1]));
 assert.equal((await service.status('owner','sale')).items[0].url,r.url);
 for(const p of r.parties){const prepared=await service.prepareDelivery('owner',r.id+(p.signerRole==='guarantor'?':guarantor':''));assert(prepared.message.includes(p.url));}
});

async function legacyRequest(){
 await enableGuarantor();const r=await create();
 // Состояние записей предыдущей версии: исходные 32 случайных байта в зашифрованных метаданных.
 const row=(await pool.query('SELECT * FROM contract_signing_requests WHERE id=$1',[r.id])).rows[0];
 const buyer=crypto.randomBytes(32).toString('base64url'),meta=await service.storage.unbox(r.id,'metadata',row.box);
 const box=await service.storage.box(r.id,'metadata',{...meta,token:buyer});
 await pool.query('UPDATE contract_signing_requests SET box=$1,token_hash=$2 WHERE id=$3',[box,service.storage.hash(buyer),r.id]);
 const g=(await pool.query('SELECT * FROM contract_signing_guarantors WHERE request_id=$1',[r.id])).rows[0];
 const guarantor=crypto.randomBytes(32).toString('base64url'),gm=await service.storage.unbox(r.id,'guarantor',g.box);
 await pool.query('UPDATE contract_signing_guarantors SET box=$1,token_hash=$2 WHERE request_id=$3',[await service.storage.box(r.id,'guarantor',{...gm,token:guarantor}),service.storage.hash(guarantor),r.id]);
 return {buyer:{...r,url:'https://synthetic.test/sign#'+buyer},guarantor:{...r,url:'https://synthetic.test/sign#'+guarantor}};
}
test('старые 43-символьные ссылки обоих подписантов открывают и подписывают исходный PDF',async()=>{
 const {buyer,guarantor}=await legacyRequest(),before=await records();
 for(const request of [buyer,guarantor]){
   assert.equal((await service.publicInfo(token(request))).status,'pending');
   assert.deepEqual(await service.document(token(request)),original);
   await service.sign(token(request),await proof(request),{});
 }
 const status=(await service.status('owner','sale')).items[0];assert.equal(status.status,'signed');assert.equal(status.url,buyer.url);assert.equal(status.parties.find(p=>p.signerRole==='guarantor').url,guarantor.url);
 assert.deepEqual(await records(),before);
});
test('старые ссылки сохраняют ограничения срока действия и отзыва',async()=>{
 const {buyer,guarantor}=await legacyRequest();
 await pool.query("UPDATE contract_signing_requests SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",[buyer.id]);
 for(const r of [buyer,guarantor])await assert.rejects(service.publicInfo(token(r)),e=>e.status===410);
 await pool.query("UPDATE contract_signing_requests SET expires_at=NOW()+INTERVAL '1 day' WHERE id=$1",[buyer.id]);
 await service.revoke('owner',buyer.id);
 for(const r of [buyer,guarantor])await assert.rejects(service.publicInfo(token(r)),e=>e.status===404);
});
test('подпись сохраняется отдельно, исходная страница не перерисовывается',async()=>{
 const before=await records(),request=await create(),input=await proof(request),signed=await service.sign(token(request),input,{ip:'192.0.2.1',userAgent:'SYNTHETIC'});
 assert.equal(signed.status,'signed');assert.equal(signed.phoneVerified,false);assert(signed.signedAt);assert.deepEqual(await records(),before);assert.deepEqual(await service.document(token(request)),original);
 const result=await PDFDocument.load(await service.document(token(request),true)),prior=await PDFDocument.load(original);assert.equal(result.getPageCount(),2);
 const content=p=>p.node.Contents().asArray().map(ref=>p.doc.context.lookup(ref).getContents());
 assert.deepEqual(content(result.getPage(0)),content(prior.getPage(0)));
 const repeat=await service.sign(token(request),input,{ip:'192.0.2.2'});assert.equal(repeat.signedSha256,signed.signedSha256);
 assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM contract_signing_events WHERE action='signed'")).rows[0].n,1);
});
test('подпись в поле покупателя дополняет готовую страницу; оригинал и финансовые записи неизменны',async()=>{
 const {signaturePlacementKeywords}=await import('../../shared/signaturePlacement.js');
 const doc=await PDFDocument.load(original);doc.addPage([595,842]).drawText('SECOND PAGE - BUYER SIGNATURE');
 doc.setKeywords([signaturePlacementKeywords([{page:1,x:.5,y:.8,width:.4,height:.04}])]);
 const marked=Buffer.from(await doc.save()),before=await records();
 const request=await create({pdf:marked}),input={...(await proof(request)),signatureAspectRatio:3};
 const signed=await service.sign(token(request),input,{}),bytes=await service.document(token(request),true);
 assert.deepEqual(await service.document(token(request)),marked);assert.deepEqual(await records(),before);
 const result=await PDFDocument.load(bytes),prior=await PDFDocument.load(marked);
 assert.equal(result.getPageCount(),3);
 const content=p=>p.node.Contents().asArray().map(ref=>p.doc.context.lookup(ref).getContents());
 assert.deepEqual(content(result.getPage(0)),content(prior.getPage(0)),'Первая страница без поля не менялась');
 const newStreams=content(result.getPage(1));assert(newStreams.length>content(prior.getPage(1)).length,'Росчерк добавлен поверх страницы с полем');
 for(const stream of content(prior.getPage(1)))assert(newStreams.some(x=>Buffer.from(x).equals(Buffer.from(stream))),'Исходный текст сохранён');
 const repeat=await service.sign(token(request),input,{});assert.equal(repeat.signedSha256,signed.signedSha256);
});
test('повреждённые поля PDF и неверные пропорции подписи отклоняются до подписания',async()=>{
 const {SIGNATURE_PLACEMENT_PREFIX}=await import('../../shared/signaturePlacement.js');
 const doc=await PDFDocument.load(original);doc.setKeywords([SIGNATURE_PLACEMENT_PREFIX+JSON.stringify([{page:0,x:.9,y:.8,width:.5,height:.04}])]);
 await assert.rejects(create({pdf:Buffer.from(await doc.save())}),e=>e.status===400);
 assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM contract_signing_requests')).rows[0].n,0);
 const request=await create(),input=await proof(request);
 for(const signatureAspectRatio of [0,20,'3',null])await assert.rejects(service.sign(token(request),{...input,signatureAspectRatio},{}),e=>e.status===400);
 assert.equal((await service.publicInfo(token(request))).status,'pending');
});
test('покупатель и поручитель получают разные секретные ссылки и сообщения по своим телефонам',async()=>{
 await enableGuarantor();const r=await create({sendWhatsApp:true}),buyer=forRole(r,'buyer'),g=forRole(r,'guarantor');
 assert.notEqual(token(buyer),token(g));assert.equal(sendCalls.length,2);assert.equal(sendCalls[0][2],fixture.customer.phone);assert.equal(sendCalls[1][2],fixture.sale.guarantorPhone);
 assert.equal(sendCalls[1][5].signingRequestId,r.id+':guarantor');
 const first=await service.prepareDelivery('owner',r.id),second=await service.prepareDelivery('owner',r.id+':guarantor');
 assert(first.message.includes(token(buyer)));assert(!first.message.includes(token(g)));assert(second.message.includes(token(g)));assert(!second.message.includes(token(buyer)));assert.match(second.message,/как поручитель/);
 const publicG=await service.publicInfo(token(g));assert.equal(publicG.signerRole,'guarantor');assert.equal(publicG.signerName,fixture.sale.guarantorName);assert.equal(publicG.parties,undefined);assert.equal(publicG.url,undefined);
 const rows=(await pool.query('SELECT * FROM contract_signing_guarantors')).rows;assert(!JSON.stringify(rows).includes(token(g)));assert(!JSON.stringify(rows).includes(fixture.sale.guarantorName));
 await assert.rejects(service.manualShare('other',r.id,'guarantor'),e=>e.status===409);assert((await service.prepareDelivery('other',r.id+':guarantor')).skip);
});
test('согласие для покупателя нельзя использовать по ссылке поручителя и наоборот',async()=>{
 await enableGuarantor();const r=await create(),b=forRole(r,'buyer'),g=forRole(r,'guarantor');
 const bp=await proof(b),gp=await proof(g);
 await assert.rejects(service.sign(token(g),bp,{}),e=>e.status===409);
 await assert.rejects(service.sign(token(b),gp,{}),e=>e.status===409);
 assert.equal((await service.status('owner','sale')).items[0].parties.filter(p=>p.status==='signed').length,0);
});
test('обе очередности подписания дают отдельные статусы и один PDF с двумя подписями',async()=>{
 await enableGuarantor();const before=await records();
 for(const order of [['buyer','guarantor'],['guarantor','buyer']]){
  const r=await create(),first=forRole(r,order[0]),second=forRole(r,order[1]);
  const one=await service.sign(token(first),await proof(first),{});assert.equal(one.status,'signed');assert.equal(one.completed,false);
  const partial=await service.document(token(first),true);assert.equal((await PDFDocument.load(partial)).getPageCount(),2);
  const state=(await service.status('owner','sale')).items[0];assert.equal(state.status,'pending');assert.equal(state.hasSignatures,true);assert.equal(state.parties.find(p=>p.signerRole===order[0]).status,'signed');
  await assert.rejects(service.document(token(second),true),e=>e.status===409);
  const two=await service.sign(token(second),await proof(second),{});assert.equal(two.completed,true);
  const complete=await service.document(token(first),true);assert.equal((await PDFDocument.load(complete)).getPageCount(),3);assert.notDeepEqual(complete,partial);
  assert.equal((await service.publicInfo(token(first))).completed,true);assert.equal((await service.status('owner','sale')).items[0].status,'signed');assert.equal((await service.summaries('owner',['sale'])).items[0].status,'signed');
  assert.deepEqual(await service.document(token(second)),original);
 }
 assert.deepEqual(await records(),before);
});
test('одновременные подписи и повтор ответа не теряют росчерк другой стороны',async()=>{
 await enableGuarantor();const r=await create(),b=forRole(r,'buyer'),g=forRole(r,'guarantor'),bp=await proof(b),gp=await proof(g);
 await Promise.all([service.sign(token(b),bp,{}),service.sign(token(g),gp,{})]);
 const before=(await service.publicInfo(token(g))).signedSha256;
 await service.sign(token(g),gp,{});assert.equal((await service.publicInfo(token(g))).signedSha256,before);
 assert.equal((await PDFDocument.load(await service.document(token(b),true))).getPageCount(),3);
 assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM contract_signing_events WHERE request_id=$1 AND action IN('signed','guarantor_signed')",[r.id])).rows[0].n,2);
});
test('ошибка второй подписи не повреждает уже сохранённую первую копию',async()=>{
 await enableGuarantor();const r=await create(),b=forRole(r,'buyer'),g=forRole(r,'guarantor');
 await service.sign(token(b),await proof(b),{});const prior=await service.document(token(b),true),gp=await proof(g);
 let fail=true;const guardedPool={query:pool.query.bind(pool),connect:async()=>{const db=await pool.connect();return {release:db.release.bind(db),query:(sql,args)=>{if(fail&&String(sql).startsWith("UPDATE contract_signing_guarantors SET status='signed'")){fail=false;throw new Error('Синтетический обрыв после записи PDF');}return db.query(sql,args);}};}};
 const interrupted=createSigningService({pool:guardedPool,directory:dir,key});
 await assert.rejects(interrupted.sign(token(g),gp,{}),/Синтетический обрыв/);
 assert.deepEqual(await service.document(token(b),true),prior);assert.equal((await service.publicInfo(token(g))).status,'pending');
 await service.sign(token(g),gp,{});assert.equal((await service.publicInfo(token(b))).completed,true);
});
test('нет телефона поручителя — ссылка покупателя создаётся и отправляется независимо',async()=>{
 await enableGuarantor('');const r=await create({sendWhatsApp:true});assert.equal(sendCalls.length,1);
 assert.equal(r.parties.find(p=>p.signerRole==='guarantor').delivery.status,'missing_phone');
 const share=await service.publicInfo(token(forRole(r,'guarantor')));assert.equal(share.status,'pending');
 const retry=await service.retrySend('owner',r.id,'guarantor');assert.equal(retry.delivery.status,'missing_phone');
});
test('выключенный или ручной режим не создаёт вторую ссылку; новая версия отзывает только неподписанные ссылки',async()=>{
 await enableGuarantor();fixture.settings.contractSigning.autoSendGuarantorWhatsApp=false;await save('settings',fixture.settings);assert.equal((await create()).parties.length,1);
 fixture.settings.contractSigning={autoSendWhatsApp:true,autoSendGuarantorWhatsApp:true,manualShareWhatsApp:true};await save('settings',fixture.settings);assert.equal((await create()).parties.length,1);
 fixture.settings.contractSigning.manualShareWhatsApp=false;await save('settings',fixture.settings);
 const old=await create(),buyer=forRole(old,'buyer'),g=forRole(old,'guarantor');await service.sign(token(buyer),await proof(buyer),{});const prior=await service.ownerDocument('owner',old.id,'signed');
 await create();await assert.rejects(service.publicInfo(token(g)),e=>e.status===404);assert.equal((await service.publicInfo(token(buyer))).status,'signed');assert.deepEqual((await service.ownerDocument('owner',old.id,'signed')).bytes,prior.bytes);
});
test('обновление схемы сохраняет старую подписанную копию и её контрольную сумму',async()=>{
 const r=await create(),input=await proof(r);await service.sign(token(r),input,{});const bytes=await service.document(token(r),true),before=await records();
 // Имитируем установленную старую версию: прежнее имя файла и нет таблицы поручителей.
 await service.storage.write(r.id,'signed',bytes);await pool.query('UPDATE contract_signing_requests SET signed_file=NULL WHERE id=$1',[r.id]);
 await pool.query('DROP TABLE contract_signing_guarantors');await pool.query('ALTER TABLE contract_signing_reviews DROP COLUMN signer_role');
 const upgraded=createSigningService({pool,directory:dir,key});await upgraded.ensure();
 assert.deepEqual(await upgraded.document(token(r),true),bytes);assert.deepEqual(await records(),before);
 assert.equal((await upgraded.publicInfo(token(r))).status,'signed');await upgraded.ensure();
});
test('ошибка очереди покупателя не отменяет ссылку и отдельную очередь поручителя',async()=>{
 await enableGuarantor();sendFailure=true;const before=await records(),r=await create({sendWhatsApp:true});
 assert.equal(r.delivery.status,'enqueue_failed');assert.equal(sendCalls.length,2);assert.equal(r.parties.find(p=>p.signerRole==='guarantor').delivery.status,'queued');
 assert.deepEqual(await records(),before);assert.equal((await service.publicInfo(token(forRole(r,'buyer')))).status,'pending');
});
test('неверная ссылка, чужой владелец, неверный nonce и сумма отклоняются',async()=>{
 const request=await create();await assert.rejects(service.publicInfo(crypto.randomBytes(32).toString('base64url')),e=>e.status===404);
 await assert.rejects(service.ownerDocument('other',request.id,'original'),e=>e.status===404);
 assert.deepEqual(await service.status('other','sale'),{items:[]});
 const input=await proof(request);await assert.rejects(service.sign(token(request),{...input,nonce:'wrong'},{}),e=>e.status===409);
 await assert.rejects(service.sign(token(request),{...input,documentHash:'wrong'},{}),e=>e.status===409);
 await assert.rejects(create({source:{...source(),sale:{...source().sale,totalAmount:1}}}),e=>e.status===409);
});
test('нет согласия или подпись пуста — состояние остаётся неподписанным',async()=>{
 const request=await create(),input=await proof(request);
 await assert.rejects(service.sign(token(request),{...input,consent:false},{}),e=>e.status===400);
 await assert.rejects(service.sign(token(request),{...input,strokes:[]},{}),e=>e.status===400);
 await assert.rejects(service.sign(token(request),{...input,consentVersion:'other'},{}),e=>e.status===400);
 assert.equal((await service.publicInfo(token(request))).status,'pending');
});
test('редактирование условий отзывает возможность подписать старую версию',async()=>{
 const request=await create(),input=await proof(request);fixture.sale.totalAmount=130000;await save('sales',fixture.sale);
 await assert.rejects(service.sign(token(request),input,{}),e=>e.status===409);
 assert.equal((await service.status('owner','sale')).items[0].status,'outdated');
 const next=await create();assert.equal(next.version,2);await assert.rejects(service.publicInfo(token(request)),e=>e.status===404);
});
test('обычный платёж, уведомления и закуп не сбрасывают подпись',async()=>{
 const request=await create(),input=await proof(request);fixture.sale.remainingAmount=90000;fixture.sale.buyPrice=80000;
 fixture.sale.paymentPlan[0].isPaid=true;fixture.sale.paymentPlan[0].lastNotificationDay='2026-12-06';
 fixture.sale.paymentPlan.push({id:'receipt',amount:10000,date:'2026-12-07',isPaid:true,isRealPayment:true});await save('sales',fixture.sale);
 const before=await records();await service.sign(token(request),input,{});assert.deepEqual(await records(),before);
 assert.equal((await service.status('owner','sale')).items[0].current,true);
});
test('подписанная история сохраняется после изменения договора и новой отправки',async()=>{
 const request=await create();await service.sign(token(request),await proof(request),{});const preserved=await service.document(token(request),true);
 fixture.customer.name='Изменённый Тестовый Клиент';await save('customers',fixture.customer);
 const next=await create(),history=await service.status('owner','sale');assert.equal(next.version,2);assert.equal(history.items[1].status,'signed');assert.equal(history.items[1].current,false);
 assert.deepEqual(await service.document(token(request),true),preserved);
 await assert.rejects(service.revoke('owner',request.id),e=>e.status===409);
});
test('повтор создания с тем же ключом не создаёт ещё одну ссылку или отправку',async()=>{
 const operationKey=crypto.randomUUID();const a=await create({operationKey,sendWhatsApp:true}),b=await create({operationKey,sendWhatsApp:true});
 assert.equal(a.id,b.id);assert.equal(a.url,b.url);assert.equal(sendCalls.length,1);assert.equal(sendCalls[0][5].waitMs,0);
 await assert.rejects(create({operationKey,pdf:Buffer.concat([original,Buffer.from('\n% another')])}),e=>e.status===409);
});
test('без запроса WhatsApp никаких сообщений не отправляется',async()=>{await create();assert.equal(sendCalls.length,0);});
test('ручной чат без интеграции: одна ссылка, правильный телефон и текст, без очереди и изменения договора',async()=>{
 fixture.settings.contractSigning={manualShareWhatsApp:true};await save('settings',fixture.settings);
 await pool.query(`UPDATE users SET whatsapp_settings='{"enabled":false}' WHERE id='owner'`);
 const before=await records(),request=await create(),a=await service.manualShare('owner',request.id),b=await service.manualShare('owner',request.id);
 assert.deepEqual(a,b);const url=new URL(a.chatUrl);assert.equal(url.origin,'https://wa.me');assert.equal(url.pathname,'/79000000000');assert.equal(url.hash,'');assert.equal(url.searchParams.get('text'),a.message);
 assert(a.message.startsWith('✅ *Оформлена рассрочка*'));assert(a.message.includes('👤 Клиент: Тестовый Клиент'));assert(a.message.includes('📦 Товар: Synthetic phone'));assert(a.message.includes(request.url));assert(!a.message.includes('Здравствуйте'));
 assert.equal(sendCalls.length,0);assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM wa_outbox')).rows[0].n,0);
 assert.equal((await service.status('owner','sale')).items.length,1);assert.deepEqual(await service.document(token(request)),original);assert.deepEqual(await records(),before);
});
test('ручной режим блокирует автоматическую отправку даже у старого клиента',async()=>{
 fixture.settings.contractSigning={manualShareWhatsApp:true,autoSendWhatsApp:true};await save('settings',fixture.settings);
 const request=await create({sendWhatsApp:true});assert.equal(request.delivery.status,'manual');assert.equal(sendCalls.length,0);
 assert((await service.prepareDelivery('owner',request.id)).skip);assert.equal((await service.retrySend('owner',request.id)).delivery.status,'manual');assert.equal(sendCalls.length,0);
});
test('переход на ручной чат отменяет только ещё не начатую автоматическую отправку',async()=>{
 const request=await create({sendWhatsApp:true});fixture.settings.contractSigning={manualShareWhatsApp:true};await save('settings',fixture.settings);
 const before=await records();await service.manualShare('owner',request.id);
 assert.equal((await pool.query('SELECT state FROM wa_outbox')).rows[0].state,'skipped');assert.equal(sendCalls.length,1);assert.deepEqual(await records(),before);
 assert((await service.prepareDelivery('owner',request.id)).skip);
});
test('ручная подготовка не перебивает активный обработчик очереди и не заявляет об отправке',async()=>{
 const request=await create({sendWhatsApp:true}),db=await pool.connect();
 try{await db.query('SELECT pg_advisory_lock(1843201,hashtext($1))',['owner']);await assert.rejects(service.manualShare('owner',request.id),e=>e.status===409);}
 finally{await db.query('SELECT pg_advisory_unlock_all()');db.release();}
 await pool.query("UPDATE wa_outbox SET state='sending'");await assert.rejects(service.manualShare('owner',request.id),e=>e.status===409);
 for(const state of ['sent','unknown']){await pool.query('UPDATE wa_outbox SET state=$1',[state]);const share=await service.manualShare('owner',request.id);assert(share.warning);assert.equal((await pool.query('SELECT state FROM wa_outbox')).rows[0].state,state);}
});
test('ручная ссылка недоступна другому владельцу, после подписи, отзыва, истечения и изменения условий',async()=>{
 const request=await create();await assert.rejects(service.manualShare('other',request.id),e=>e.status===409);
 fixture.sale.totalAmount++;await save('sales',fixture.sale);await assert.rejects(service.manualShare('owner',request.id),e=>e.status===409);
 const next=await create();await service.revoke('owner',next.id);await assert.rejects(service.manualShare('owner',next.id),e=>e.status===409);
 const expired=await create();await pool.query("UPDATE contract_signing_requests SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",[expired.id]);await assert.rejects(service.manualShare('owner',expired.id),e=>e.status===409);
 const signed=await create();await service.sign(token(signed),await proof(signed),{});await assert.rejects(service.manualShare('owner',signed.id),e=>e.status===409);
});
test('ошибочный телефон не открывает чат другого адресата',async()=>{
 fixture.customer.phone='123';await save('customers',fixture.customer);const request=await create();await assert.rejects(service.manualShare('owner',request.id),e=>e.status===400);assert.equal(sendCalls.length,0);
});
test('отозванные, истёкшие ссылки и истёкшее подтверждение не принимают подпись',async()=>{
 const first=await create();await service.revoke('owner',first.id);await assert.rejects(service.publicInfo(token(first)),e=>e.status===404);
 const expired=await create();await pool.query("UPDATE contract_signing_requests SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",[expired.id]);await assert.rejects(service.publicInfo(token(expired)),e=>e.status===410);
 const request=await create(),input=await proof(request);await pool.query("UPDATE contract_signing_reviews SET expires_at=NOW()-INTERVAL '1 second'");await assert.rejects(service.sign(token(request),input,{}),e=>e.status===409);
});
test('две конкурентные подписи не перезаписывают друг друга',async()=>{
 const request=await create(),input=await proof(request);const results=await Promise.all([service.sign(token(request),input,{}),service.sign(token(request),input,{})]);assert.equal(results[0].signedSha256,results[1].signedSha256);
 assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM contract_signing_events WHERE action='signed'")).rows[0].n,1);
});
test('подмена защищённого файла обнаруживается',async()=>{
 const request=await create(),file=path.join(dir,request.id+'.original.enc');const bytes=await fs.readFile(file);bytes[bytes.length-1]^=1;await fs.writeFile(file,bytes);
 await assert.rejects(service.document(token(request)),e=>e.status===503);
});
test('PDF со сценариями и некорректные координаты подписи запрещены',async()=>{
 const pdf=await PDFDocument.create();pdf.addPage();pdf.catalog.set(PDFName.of('OpenAction'),PDFString.of('malicious'));await assert.rejects(validatePdf(Buffer.from(await pdf.save())),e=>e.status===400);
 for(const value of [[],[[[0,0],[1,1]]],[[[0,0],[0,NaN]]],[[[0,0],[2,1]]]])assert.throws(()=>signatureStrokes(value));
});
test('при пропаже ключа новый не создаётся поверх существующего архива',async()=>{
 const missing=path.join(dir,'missing-key');const protectedStorage=createStorage({directory:dir,keyFile:missing,hasRecords:async()=>true});await assert.rejects(protectedStorage.fingerprint('test'),e=>e.status===503);await assert.rejects(fs.stat(missing),e=>e.code==='ENOENT');
});
test('сводка статусов не раскрывает чужие договоры и убирает метку при изменении условий',async()=>{
 const request=await create();await service.sign(token(request),await proof(request),{});
 assert.equal((await service.summaries('owner',['sale'])).items[0].current,true);assert.deepEqual(await service.summaries('other',['sale']),{items:[]});
 fixture.sale.paymentPlan[0].date='2027-01-07';await save('sales',fixture.sale);
 const summary=(await service.summaries('owner',['sale'])).items[0];assert.equal(summary.status,'signed');assert.equal(summary.current,false);
});
test('очередь не получает секретную ссылку, перед отправкой проверяется актуальность',async()=>{
 const request=await create({sendWhatsApp:true});assert(!JSON.stringify(sendCalls).includes(token(request)));
 assert.equal(sendCalls[0][5].signingRequestId,request.id);
 const prepared=await service.prepareDelivery('owner',request.id);assert(prepared.message.includes(request.url));
 assert((await service.prepareDelivery('other',request.id)).skip);
 await service.revoke('owner',request.id);assert((await service.prepareDelivery('owner',request.id)).skip);
});
test('после сбоя постановки в очередь ту же ссылку можно отправить без новой версии PDF',async()=>{
 sendFailure=true;const before=await records(),request=await create({sendWhatsApp:true});
 assert.equal(request.delivery.status,'enqueue_failed');
 assert.equal((await service.retrySend('owner',request.id)).delivery.status,'queued');
 assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM wa_outbox')).rows[0].n,1);
 assert.equal((await service.status('owner','sale')).items.length,1);
 assert.deepEqual(await service.document(token(request)),original);assert.deepEqual(await records(),before);
});
test('два одновременных повтора после подтверждённого отказа создают только одну новую отправку',async()=>{
 const request=await create({sendWhatsApp:true});
 await pool.query("UPDATE wa_outbox SET state='failed',reason='Synthetic provider refusal'");
 const result=await Promise.all([service.retrySend('owner',request.id),service.retrySend('owner',request.id)]);
 assert(result.every(r=>r.delivery.status==='queued'));
 assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM wa_outbox')).rows[0].n,2);
 const latest=(await service.status('owner','sale')).items[0];assert.equal(latest.id,request.id);assert.equal(latest.delivery.status,'queued');
 assert.equal((await service.prepareDelivery('owner',request.id)).message.includes(request.url),true);
});
test('отправленное сообщение и неопределённый результат не создают дубликат при повторном запросе',async()=>{
 const request=await create({sendWhatsApp:true});
 for(const state of ['queued','sending','sent','unknown']){
  await pool.query('UPDATE wa_outbox SET state=$1',[state]);
  assert.equal((await service.retrySend('owner',request.id)).delivery.status,state);
 }
 assert.equal(sendCalls.length,1);assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM wa_outbox')).rows[0].n,1);
});
test('платёж во время обработки PDF не блокируется и не затирается подписью',async()=>{
 const {signedPdf}=require('./pdf');let entered,release;
 const started=new Promise(resolve=>entered=resolve),block=new Promise(resolve=>release=resolve);
 const parallel=createSigningService({pool,directory:dir,key,buildSignedPdf:async(...args)=>{entered();await block;return signedPdf(...args);}});
 const request=await create(),input=await proof(request),signing=parallel.sign(token(request),input,{});
 await started;let written=false;const payment=pool.query(`UPDATE data_items SET data=jsonb_set(data,'{remainingAmount}','90000') WHERE user_id='owner' AND id='sale'`).then(()=>written=true);
 await payment;assert.equal(written,true);release();await signing;
 assert.equal((await pool.query("SELECT data->>'remainingAmount' AS amount FROM data_items WHERE user_id='owner' AND id='sale'")).rows[0].amount,'90000');
});
test('HTTP: права владельца, публичная ссылка, ограничения тела и неизменность учёта',async()=>{
 const express=require('express'),http=require('node:http'),{registerContractSigningRoutes}=require('./routes');
 const app=express();app.use(express.json({type:req=>!req.url.startsWith('/api/contract-signing/public')&&req.is('application/json')}));
 registerContractSigningRoutes(app,{pool,service,auth:(req,res,next)=>{const id=req.get('x-auth-token');if(!id)return res.status(401).json({error:'Unauthorized'});req.user={id};next();},checkEmployeeWriteAccess:async()=>({ok:false,status:403,body:{msg:'No permission'}}),getSubscriptionState:async()=>({expired:false}),checkFeatureAccess:async()=>({allowed:true})});
 const server=http.createServer(app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${server.address().port}/api/contract-signing`;
 try{
  const before=await records();
  assert.equal((await fetch(base+'/sales/sale')).status,401);
  assert.equal((await fetch(base+'/sales/sale',{headers:{'x-auth-token':'other'}})).status,404);
  assert.equal((await fetch(base+'/sales/sale',{headers:{'x-auth-token':'investor'}})).status,403);
  const form=new FormData();form.append('document',new Blob([original],{type:'application/pdf'}),'contract.pdf');form.append('source',JSON.stringify(source()));form.append('number','0042');form.append('operationKey',crypto.randomUUID());form.append('sendWhatsApp','false');
  const made=await fetch(base+'/sales/sale',{method:'POST',headers:{'x-auth-token':'owner'},body:form});assert.equal(made.status,200);const request=await made.json();
  const headers={Authorization:'Bearer '+token(request)};
  const info=await fetch(base+'/public/info',{headers});assert.equal(info.status,200);assert(info.headers.get('cache-control').includes('no-store'));assert.equal(info.headers.get('referrer-policy'),'no-referrer');
  const external=await fetch(base+'/public/info',{headers:{...headers,Origin:'https://attacker.invalid'}});assert.equal(external.status,403);
  assert.equal((await fetch(base+'/public/info?token='+token(request))).status,404,'URL parameters are never authorization');
  const review=await fetch(base+'/public/review',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({documentHash:request.originalSha256})});assert.equal(review.status,200);const nonce=(await review.json()).nonce;
  const signed=await fetch(base+'/public/sign',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({nonce,documentHash:request.originalSha256,strokes:drawn,consent:true,consentVersion:helper.SIGNING_CONSENT_VERSION})});assert.equal(signed.status,200);assert.equal((await signed.json()).status,'signed');
  const download=await fetch(base+'/requests/'+request.id+'/signed',{headers:{'x-auth-token':'other'}});assert.equal(download.status,404);
  const huge=await fetch(base+'/public/sign',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({large:'x'.repeat(200000)})});assert.equal(huge.status,413);assert((await huge.json()).error);
  assert.deepEqual(await records(),before);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
test('HTTP: ручной чат требует права владельца, но не тариф подключения WhatsApp',async()=>{
 const express=require('express'),http=require('node:http'),{registerContractSigningRoutes}=require('./routes');
 const request=await create(),app=express();let expired=false;
 registerContractSigningRoutes(app,{pool,service,auth:(req,res,next)=>{const id=req.get('x-auth-token');if(!id)return res.sendStatus(401);req.user={id};next();},checkEmployeeWriteAccess:async()=>({ok:false,status:403}),getSubscriptionState:async()=>({expired}),checkFeatureAccess:async()=>({allowed:false})});
 const server=http.createServer(app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url=`http://127.0.0.1:${server.address().port}/api/contract-signing/requests/${request.id}`;
 try{
  assert.equal((await fetch(url+'/share',{method:'POST'})).status,401);
  assert.equal((await fetch(url+'/share',{method:'POST',headers:{'x-auth-token':'other'}})).status,404);
  assert.equal((await fetch(url+'/share',{method:'POST',headers:{'x-auth-token':'investor'}})).status,403);
  const response=await fetch(url+'/share',{method:'POST',headers:{'x-auth-token':'owner'}});assert.equal(response.status,200);assert(response.headers.get('cache-control').includes('no-store'));assert.equal(new URL((await response.json()).chatUrl).hostname,'wa.me');
  assert.equal((await fetch(url+'/send',{method:'POST',headers:{'x-auth-token':'owner'}})).status,403);
  expired=true;assert.equal((await fetch(url+'/share',{method:'POST',headers:{'x-auth-token':'owner'}})).status,403);
  assert.equal(sendCalls.length,0);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
test('два процесса создают один полный ключ без частично прочитанного файла',async()=>{
 const target=path.join(dir,'concurrent-key');const options={directory:dir,keyFile:target,hasRecords:async()=>false};const a=createStorage(options),b=createStorage(options);
 const fingerprints=await Promise.all([a.fingerprint('test'),b.fingerprint('test')]);assert.equal(fingerprints[0],fingerprints[1]);assert.equal((await fs.stat(target)).mode&0o777,0o600);
});
test('исходный PDF существующего jsPDF разрешён без удаления масштаба /FitH',async()=>{
 const {jsPDF}=require('../../node_modules/jspdf');const pdf=new jsPDF();pdf.text('SYNTHETIC CONTRACT',10,20);const bytes=Buffer.from(pdf.output('arraybuffer'));
 assert.equal(await validatePdf(bytes),1);const request=await create({pdf:bytes});assert.deepEqual(await service.document(token(request)),bytes);
 await service.sign(token(request),await proof(request),{});
 const signed=await PDFDocument.load(await service.document(token(request),true));assert.equal(signed.getPageCount(),2);
});
test('конкурентное открытие ограничено десятью одноразовыми подтверждениями',async()=>{
 const request=await create();const results=await Promise.allSettled(Array.from({length:12},()=>service.review(token(request),request.originalSha256)));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,10);assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.status===429).length,2);
});
test('изменённые во время обработки PDF условия не получают старую подпись',async()=>{
 const {signedPdf}=require('./pdf');let entered,release;
 const started=new Promise(resolve=>entered=resolve),block=new Promise(resolve=>release=resolve);
 const parallel=createSigningService({pool,directory:dir,key,buildSignedPdf:async(...args)=>{entered();await block;return signedPdf(...args);}});
 const request=await create(),input=await proof(request),signing=parallel.sign(token(request),input,{});
 await started;await pool.query(`UPDATE data_items SET data=jsonb_set(data,'{totalAmount}','130000') WHERE user_id='owner' AND id='sale'`);release();
 await assert.rejects(signing,error=>error.status===409);assert.equal((await service.status('owner','sale')).items[0].status,'outdated');
 assert.equal((await pool.query("SELECT status FROM contract_signing_requests WHERE id=$1",[request.id])).rows[0].status,'pending');
});

test('замена подписи продавца в настройках сохраняет ссылки, исходный и подписанный PDF',async()=>{
 const request=await create(),beforeSource=source();await service.sign(token(request),await proof(request),{});
 const originalBefore=await service.document(token(request)),signedBefore=await service.document(token(request),true);
 fixture.settings.sellerSignature={strokes:drawn,aspectRatio:3,enabled:true};fixture.settings.sellerSignatureRevision=1;fixture.settings.sellerSignatureOwnerId='owner';await save('settings',fixture.settings);
 assert.deepEqual(source(),beforeSource,'Графическая подпись не меняет условия уже созданной ссылки');
 assert.equal((await service.status('owner','sale')).items[0]?.status,'signed');
 assert.deepEqual(await service.document(token(request)),originalBefore);assert.deepEqual(await service.document(token(request),true),signedBefore);
});

test('HTTP: ETag возвращает 304 без чтения PDF только после проверки прав; подпись поручителя меняет ETag',async()=>{
 await enableGuarantor();const request=await create(),buyer=forRole(request,'buyer'),guarantor=forRole(request,'guarantor');await service.sign(token(buyer),await proof(buyer),{});const before=await records();
 const express=require('express'),http=require('node:http'),{registerContractSigningRoutes}=require('./routes'),app=express();
 registerContractSigningRoutes(app,{pool,service,auth:(req,res,next)=>{if(!req.get('x-auth-token'))return res.sendStatus(401);req.user={id:req.get('x-auth-token')};next();},checkEmployeeWriteAccess:async()=>({ok:false,status:403}),getSubscriptionState:async()=>({expired:false}),checkFeatureAccess:async()=>({allowed:true})});
 const server=http.createServer(app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url=`http://127.0.0.1:${server.address().port}/api/contract-signing/requests/${request.id}/signed`;
 const read=service.storage.read;let reads=0;service.storage.read=async(...args)=>{reads++;return read(...args);};
 try{
  const first=await fetch(url,{headers:{'x-auth-token':'owner'}});assert.equal(first.status,200);const etag=first.headers.get('etag'),bytes=Buffer.from(await first.arrayBuffer());assert.match(etag,/^"[a-f0-9]{64}"$/);const used=reads;
  const unchanged=await fetch(url,{headers:{'x-auth-token':'owner','If-None-Match':etag}});assert.equal(unchanged.status,304);assert.equal((await unchanged.arrayBuffer()).byteLength,0);assert.equal(reads,used,'304 не читает и не расшифровывает файл');assert.match(unchanged.headers.get('cache-control'),/no-store/);
  assert.equal((await fetch(url,{headers:{'If-None-Match':etag}})).status,401);
  for(const [user,status]of [['other',404],['investor',403]])assert.equal((await fetch(url,{headers:{'x-auth-token':user,'If-None-Match':etag}})).status,status);
  await service.sign(token(guarantor),await proof(guarantor),{});const changed=await fetch(url,{headers:{'x-auth-token':'owner','If-None-Match':etag}});assert.equal(changed.status,200);assert.notEqual(changed.headers.get('etag'),etag);assert.notDeepEqual(Buffer.from(await changed.arrayBuffer()),bytes);
  assert.deepEqual(await records(),before);
 }finally{service.storage.read=read;await new Promise(resolve=>server.close(resolve));}
});
