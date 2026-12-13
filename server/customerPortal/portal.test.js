const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {Pool}=require('pg'),express=require('express'),{PDFDocument}=require('pdf-lib');
const {createCustomerPortal}=require('./service'),{registerCustomerPortalRoutes}=require('./routes');
const {signingSource}=require('../../shared/contractSigning.js');
const {customerPaymentSchedule}=require('../../shared/customerPortal.js');
const {canManageCustomerPortal}=require('../../shared/customerPortalAccess.js');
let ownerPlan='STANDARD',ownerExpired=false;
const url=process.env.DATABASE_URL||'postgres://postgres:postgres@127.0.0.1:5434/finuchet';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname));
let pool,admin,schema,dir,portal,server,base,pdf,time=Date.now();
const customer={id:'client',name:'Тестовый Клиент',phone:'79000000000',passportNumber:'PASSPORT_SECRET',notes:'PRIVATE_NOTE',documents:[{url:'PRIVATE_UPLOAD'}]};
const settings={id:'settings_owner',companyName:'Тестовая компания',sellerPhone:'79000000001',showCents:true,contractTemplate:'MODERN',whatsapp:{apiTokenInstance:'WA_SECRET'}};
const sale={id:'sale',customerId:'client',type:'INSTALLMENT',status:'ACTIVE',accountId:'PRIVATE_ACCOUNT',productName:'Телефон',startDate:'2026-10-01',buyPrice:987654321,totalAmount:120000,downPayment:20000,remainingAmount:70000,
 paymentPlan:[{id:'due1',date:'2026-11-01',amount:50000,isPaid:false,isRealPayment:false},{id:'due2',date:'2026-12-01',amount:50000,isPaid:false,isRealPayment:false},{id:'paid',date:'2026-11-03',amount:30000,isPaid:true,isRealPayment:true}]};
const save=(owner,type,item)=>pool.query('INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data',[item.id,owner,type,item]);
const snapshot=async()=>(await pool.query('SELECT * FROM data_items ORDER BY id')).rows;
const token=status=>status.url.split('#')[1];
const request=(route,body,user)=>fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json',...(user?{'x-test-user':user}:{})},body:JSON.stringify(body)});
before(async()=>{
 admin=new Pool({connectionString:url});schema='portal_'+crypto.randomBytes(6).toString('hex');await admin.query(`CREATE SCHEMA ${schema}`);pool=new Pool({connectionString:url,options:`-c search_path=${schema}`});
 await pool.query(`CREATE TABLE users(id text PRIMARY KEY,name text,phone text,role text,blocked boolean DEFAULT false);
  CREATE TABLE data_items(id text PRIMARY KEY,user_id text,type text,data jsonb);
  INSERT INTO users(id,name,phone,role) VALUES('owner','Продавец','79000000001','manager'),('other','Другой','79000000002','manager'),('employee','Сотрудник','','employee'),('investor','Инвестор','','investor');`);
 await save('owner','customers',customer);await save('owner','settings',settings);await save('owner','sales',sale);
 await save('owner','customers',{id:'another-client',name:'Тестовый Клиент',phone:customer.phone});
 await save('owner','sales',{...sale,id:'another-sale',customerId:'another-client'});
 await save('other','customers',{...customer,id:'other-client'});await save('other','sales',{...sale,id:'other-sale',customerId:'other-client'});
 await save('owner','sales',{...sale,id:'closed',status:'COMPLETED',productName:'Ноутбук',remainingAmount:0,paymentPlan:[{id:'old-paid',date:'2026-10-05',amount:100000,isPaid:true,isRealPayment:true}]});
 await save('owner','sales',{...sale,id:'draft',status:'DRAFT'});await save('owner','sales',{...sale,id:'cash',type:'CASH'});
 dir=await fs.mkdtemp(path.join(os.tmpdir(),'portal-test-'));portal=createCustomerPortal({pool,directory:path.join(dir,'files'),keyFile:path.join(dir,'key'),publicOrigin:'https://portal.example.test',now:()=>time});
 const app=express();app.use(express.json({limit:'256kb'}));registerCustomerPortalRoutes(app,{pool,service:portal,publicOrigin:'https://portal.example.test',getSubscriptionState:async()=>({expired:ownerExpired}),checkFeatureAccess:async(id,key)=>{assert.equal(key,'customerPortal');const user=(await pool.query('SELECT role,blocked FROM users WHERE id=$1',[id])).rows[0];return {allowed:canManageCustomerPortal({...user,subscription:{plan:ownerPlan,expiresAt:new Date(Date.now()+(ownerExpired?-864e5:864e5)).toISOString()}})};},auth:(req,res,next)=>{if(!req.get('x-test-user'))return res.sendStatus(401);req.user={id:req.get('x-test-user')};next();}});
 server=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});base=`http://127.0.0.1:${server.address().port}/api/customer-portal`;
 const doc=await PDFDocument.create();doc.addPage();pdf=Buffer.from(await doc.save());
});
after(async()=>{if(server)await new Promise(r=>server.close(r));if(pool)await pool.end();if(admin){await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();}if(dir)await fs.rm(dir,{recursive:true,force:true});});
test('одна случайная ссылка: только рассрочки этого клиента, без паспорта, закупа, внутренних счетов и чужих данных',async()=>{
 const before=await snapshot(),status=await portal.issue('owner','client');assert.match(token(status),/^[\w-]{22}$/);assert(status.url.includes('/my#'));assert.equal(status.url.includes('?'),false);
 const view=await portal.view(token(status));assert.equal(view.contracts.length,2);assert.equal(view.remaining,70000);assert.equal(view.contracts.find(s=>s.id==='sale').schedule[0].amount,20000);
 assert.equal(view.contracts.find(s=>s.id==='closed').schedule.length,0);assert.equal(view.contracts.find(s=>s.id==='sale').receipts.length,2);
 assert(!/PASSPORT_SECRET|PRIVATE_NOTE|PRIVATE_UPLOAD|WA_SECRET|PRIVATE_ACCOUNT|987654321|another-sale|other-sale/.test(JSON.stringify(view)));
 assert.equal((await portal.issue('owner','client')).url,status.url);assert.deepEqual(await snapshot(),before);
 const row=(await pool.query('SELECT * FROM customer_portal_links')).rows[0];assert(!JSON.stringify(row).includes(token(status)));assert.equal(row.token_hash.length,64);
 await assert.rejects(portal.ownerView('other','client'),{status:404});
});
test('быстрый старт получает только сводку; график, оплаты и реквизиты загружаются отдельно с теми же границами доступа',async()=>{
 const secret=token(await portal.issue('owner','client')),before=await snapshot(),full=await portal.view(secret);
 const response=await request('/public/view',{token:secret,summary:true});assert.equal(response.status,200);
 const summary=await response.json();assert.equal(summary.remaining,full.remaining);assert.equal(summary.contracts.length,full.contracts.length);
 assert(!/fullSchedule|receipts|paymentMethods|document|passport|buyPrice/.test(JSON.stringify(summary)));
 for(const brief of summary.contracts){
  const detail=await request('/public/contract',{token:secret,saleId:brief.id});assert.equal(detail.status,200);
  const original=full.contracts.find(s=>s.id===brief.id);assert.deepEqual(await detail.json(),original);assert.deepEqual(brief.nextPayment,original.schedule[0]||null);assert.equal(brief.number,original.number);
 }
 const banks=await request('/public/requisites',{token:secret});assert.equal(banks.status,200);assert.deepEqual((await banks.json()).paymentMethods,full.seller.paymentMethods);
 for(const id of ['other-sale','another-sale','draft','cash'])assert.equal((await request('/public/contract',{token:secret,saleId:id})).status,404);
 for(const endpoint of ['/public/contract','/public/requisites'])assert.equal((await request(endpoint,{token:'x'.repeat(22),...(endpoint.endsWith('contract')?{saleId:'sale'}:{})})).status,404);
 assert.equal((await request('/public/view',{token:secret,summary:'true'})).status,400);
 assert.equal((await request('/public/requisites',{token:secret,customerId:'another-client'})).status,400);
 // Повреждение сервиса подписей не должно задерживать или ломать список рассрочек.
 const quick=createCustomerPortal({pool,keyFile:path.join(dir,'key'),directory:path.join(dir,'files'),signing:{ensure:async()=>{throw Error('Подписи не должны загружаться на первом экране');}}});
 assert.equal((await quick.view(secret,true)).remaining,full.remaining);assert.deepEqual(await snapshot(),before);
});
test('повторное чтение использует общую карту номеров без чтения всех договоров, а суммы и имя остаются свежими',async()=>{
 const calls=[],tracked={query:(sql,args)=>{calls.push(String(sql));return pool.query(sql,args);},connect:pool.connect.bind(pool)},cached=createCustomerPortal({pool:tracked,keyFile:path.join(dir,'key'),directory:path.join(dir,'files')}),peer=createCustomerPortal({pool,keyFile:path.join(dir,'key'),directory:path.join(dir,'files')});
 const secret=token(await portal.issue('owner','client'));await cached.ensure();await peer.ensure();calls.length=0;
 const initial=await cached.view(secret,true),cold=calls.length;calls.length=0;await cached.view(secret,true);const warm=calls.length;
 assert(!calls.some(sql=>sql.startsWith("SELECT id,data->>")));assert(warm<cold);console.log(`Portal summary SQL: cold=${cold}, warm=${warm}; no repeated owner-wide numbering reads`);
 const version=async()=>(await pool.query("SELECT revision FROM customer_portal_number_revisions WHERE owner_id='owner'")).rows[0].revision;
 const previous=await version();
 try{
  await save('owner','sales',{...sale,remainingAmount:60000});assert.equal(await version(),previous,'Правка платежей не сбрасывает нумерацию');
  assert.equal((await cached.view(secret,true)).remaining,60000,'Остаток читается из свежего договора, а не кэша');
  await save('owner','customers',{...customer,name:'Обновлённое имя'});assert.equal(await version(),previous);assert.equal((await cached.view(secret,true)).customer.name,'Обновлённое имя');
  await peer.view(secret,true);
  await save('owner','sales',{...sale,id:'cache-earlier',startDate:'2020-01-01'});assert.notEqual(await version(),previous);
  for(const reader of [cached,peer])assert.equal((await reader.view(secret,true)).contracts.find(s=>s.id==='sale').number,String(Number(initial.contracts.find(s=>s.id==='sale').number)+1).padStart(4,'0'),'Другой экземпляр сервиса тоже замечает изменение');
  await save('owner','sales',{...sale,id:'cache-earlier',startDate:'2030-01-01'});assert.equal((await cached.view(secret,true)).contracts.find(s=>s.id==='sale').number,initial.contracts.find(s=>s.id==='sale').number,'Правка даты меняет порядок');
  await save('owner','sales',{...sale,id:'cache-earlier',startDate:'2020-01-01',customerId:'system_income'});
  assert.equal((await cached.view(secret,true)).contracts.find(s=>s.id==='sale').number,initial.contracts.find(s=>s.id==='sale').number);
 }finally{await pool.query("DELETE FROM data_items WHERE id='cache-earlier'");await save('owner','sales',sale);await save('owner','customers',customer);}
});
test('кэш нумерации не публикует незавершённую транзакцию и повторяет чтение при конкурентной перестановке',async()=>{
 const {createNumberCache}=require('./numberCache'),cache=createNumberCache({pool}),original=await cache.get('owner'),db=await pool.connect();
 try{await db.query('BEGIN');await db.query("INSERT INTO data_items(id,user_id,type,data) VALUES('cache-transaction','owner','sales',$1)",[{...sale,id:'cache-transaction',startDate:'2010-01-01'}]);
  assert.equal((await cache.get('owner',db))['cache-transaction'],'0001');assert.deepEqual(await cache.get('owner'),original);await db.query('ROLLBACK');assert.deepEqual(await cache.get('owner'),original);
 }finally{await db.query('ROLLBACK');db.release();}
 let unblock,seen;const captured=new Promise(resolve=>seen=resolve);let first=true;
 const racing={query:async(sql,args)=>{const result=await pool.query(sql,args);if(String(sql).startsWith("SELECT id,data->>")&&first){first=false;seen();await new Promise(resolve=>unblock=resolve);}return result;}};
 const concurrent=createNumberCache({pool:racing}),one=concurrent.get('owner'),two=concurrent.get('owner');await captured;
 try{await save('owner','sales',{...sale,id:'cache-concurrent',startDate:'2010-01-01'});unblock();const maps=await Promise.all([one,two]);for(const map of maps)assert.equal(map['cache-concurrent'],'0001');assert.deepEqual(await concurrent.get('owner'),maps[0]);}
 finally{unblock?.();await pool.query("DELETE FROM data_items WHERE id='cache-concurrent'");}
});
test('объём сводки не растёт вместе с историей всех рассрочек',async()=>{
 const ids=Array.from({length:20},(_,i)=>'large-'+i);
 try{
  for(const id of ids){const paymentPlan=Array.from({length:120},(_,i)=>({id:id+'-due-'+i,date:'2027-12-01',amount:1000,isPaid:false,isRealPayment:false})).concat(Array.from({length:120},(_,i)=>({id:id+'-real-'+i,date:'2026-12-01',amount:500,isPaid:true,isRealPayment:true})));await save('owner','sales',{...sale,id,paymentPlan});}
  const secret=token(await portal.issue('owner','client')),full=await portal.view(secret),summary=await portal.view(secret,true);
  const before=Buffer.byteLength(JSON.stringify(full)),after=Buffer.byteLength(JSON.stringify(summary));assert.equal(summary.remaining,full.remaining);assert(after<before*.15,`${after} / ${before}`);
  console.log(`Portal JSON with 20 long histories: full=${before} bytes, summary=${after} bytes`);
 }finally{await pool.query('DELETE FROM data_items WHERE id=ANY($1::text[])',[ids]);}
});
test('номер клиента совпадает с продавцом и печатью по всем клиентам, включая наличные и одинаковые даты',async()=>{
 const before=await snapshot();
 const rows=(await pool.query("SELECT type,data FROM data_items WHERE user_id='owner'")).rows,sales=rows.filter(r=>r.type==='sales').map(r=>r.data),customers=rows.filter(r=>r.type==='customers').map(r=>r.data);
 const compiled=await require('esbuild').build({entryPoints:[path.resolve(__dirname,'../../components/contractPrint.ts')],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent',define:{'import.meta.env':'{}'}});
 const {contractDocument}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].contents).toString('base64'));
 for(const id of ['client','another-client']){
  const current=customers.find(c=>c.id===id),view=await portal.view(token(await portal.issue('owner',id)));
  for(const contract of view.contracts){const sale=sales.find(s=>s.id===contract.id);assert.equal(contract.number,contractDocument({sale,sales,customers,appSettings:settings}).number);}
 }
 assert.equal((await portal.view(token(await portal.issue('owner','client')))).contracts.find(s=>s.id==='sale').number,'0005','В кабинете клиента номер не начинается заново с 0001');
 assert.deepEqual(await snapshot(),before);
});
test('подбор идентификатора договора/платежа и изменение тела запроса не расширяют доступ',async()=>{
 const secret=token(await portal.issue('owner','client'));
 for(const id of ['another-sale','other-sale','draft','cash'])assert.equal((await request('/public/document',{token:secret,saleId:id,kind:'receipt',paymentId:'paid'})).status,404);
 assert.equal((await request('/public/document',{token:secret,saleId:'sale',kind:'receipt',paymentId:'old-paid'})).status,410);
 assert.equal((await request('/public/view',{token:secret,ownerId:'other'})).status,400);
 assert.equal((await request('/public/view',{token:'A'.repeat(22)})).status,404);
 const response=await request('/public/view',{token:secret});assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);assert.equal(response.headers.get('referrer-policy'),'no-referrer');
 const cross=await fetch(base+'/public/view',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://evil.example'},body:JSON.stringify({token:secret})});assert.equal(cross.status,403);
 for(const user of ['employee','investor','other'])assert([403,404].includes((await request('/customers/client/link',{},user)).status));
});
test('после удаления платежа история, долг и график сразу совпадают с сохранённым учётом',async()=>{
 const compiled=await require('esbuild').build({entryPoints:[path.resolve(__dirname,'../../src/salePlan.ts')],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'}),{reconcileSalePaymentPlan}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].contents).toString('base64'));
 const source={...sale,installments:2,paymentDay:1},secret=token(await portal.issue('owner','client'));await save('owner','sales',source);
 try{
  const current=await portal.contract(secret,'sale');assert(current.receipts.some(p=>p.id==='paid'));
  const removed={...reconcileSalePaymentPlan({...source,paymentPlan:source.paymentPlan.filter(p=>p.id!=='paid')}),status:'ACTIVE'};await save('owner','sales',removed);
  const detail=await portal.contract(secret,'sale'),brief=(await portal.view(secret,true)).contracts.find(s=>s.id==='sale');
  assert.equal(detail.remaining,100000);assert.equal(brief.remaining,100000);assert.equal(brief.nextPayment.amount,50000);assert(!detail.receipts.some(p=>p.id==='paid'));assert.equal(detail.schedule[0].amount,50000);assert.equal(detail.document,null);
  const noDown=reconcileSalePaymentPlan({...removed,downPayment:0});await save('owner','sales',noDown);assert(!(await portal.contract(secret,'sale')).receipts.some(p=>p.id==='sale_dp'));assert.equal((await portal.contract(secret,'sale')).remaining,120000);
  const settled={...reconcileSalePaymentPlan({...source,paymentPlan:[...source.paymentPlan.filter(p=>p.isRealPayment!==true),{id:'discounted',date:'2026-12-01',amount:90000,discountAmount:10000,isPaid:true,isRealPayment:true}]}),status:'COMPLETED'};await save('owner','sales',settled);assert.equal((await portal.contract(secret,'sale')).remaining,0);
  const reopened={...reconcileSalePaymentPlan({...settled,paymentPlan:settled.paymentPlan.filter(p=>p.id!=='discounted')}),status:'ACTIVE'};await save('owner','sales',reopened);const restored=await portal.contract(secret,'sale');assert.equal(restored.remaining,100000);assert.equal(restored.status,'ACTIVE');assert.equal(restored.schedule.length,2);assert(!restored.receipts.some(p=>p.id==='discounted'));
 }finally{await save('owner','sales',sale);}
});
test('новая рассрочка и новый платёж видны без перевыпуска ссылки',async()=>{
 const status=await portal.issue('owner','client');await save('owner','sales',{...sale,id:'new-sale'});
 assert.equal((await portal.view(token(status))).contracts.length,3);await pool.query("DELETE FROM data_items WHERE id='new-sale'");
 await save('owner','sales',{...sale,remainingAmount:60000,paymentPlan:[...sale.paymentPlan,{id:'new-paid',date:'2026-12-01',amount:10000,isPaid:true,isRealPayment:true}]});
 const view=await portal.view(token(status)),current=view.contracts.find(s=>s.id==='sale');assert.equal(current.remaining,60000);assert.equal(current.schedule[0].amount,10000);await save('owner','sales',sale);
});
test('замена, отзыв, истечение срока, блокировка владельца и удаление клиента закрывают чтение и документы',async()=>{
 const original=await portal.issue('owner','client'),next=await portal.issue('owner','client',true);assert.notEqual(original.url,next.url);
 await assert.rejects(portal.view(token(original)),{status:404});await assert.rejects(portal.document(token(original),'sale','receipt','paid'),{status:404});
 await portal.revoke('owner','client');await assert.rejects(portal.view(token(next)),{status:404});
 const timed=await portal.issue('owner','client');time+=91*864e5;await assert.rejects(portal.view(token(timed)),{status:404});time=Date.now();
 const blocked=await portal.issue('owner','client',true);await pool.query("UPDATE users SET blocked=true WHERE id='owner'");await assert.rejects(portal.view(token(blocked)),{status:404});await pool.query("UPDATE users SET blocked=false WHERE id='owner'");
 await pool.query("DELETE FROM data_items WHERE id='client'");await assert.rejects(portal.view(token(blocked)),{status:404});await save('owner','customers',customer);await assert.rejects(portal.view(token(blocked)),{status:404});await portal.revokeOwner('owner');
});
test('подписанный оригинал остаётся в приложении продавца, но кабинет больше не читает и не выдаёт PDF',async()=>{
 const signed=require('../contractSigning/service').createSigningService({pool,key:crypto.randomBytes(32),directory:path.join(dir,'signing')});
 const signing=await signed.create({owner:'owner',saleId:'sale',pdf,source:signingSource(sale,customer,settings),number:'0001',operationKey:crypto.randomUUID()});
 const secret=signing.url.split('#')[1],review=await signed.review(secret,signing.originalSha256);
 await signed.sign(secret,{...review,documentHash:signing.originalSha256,strokes:[[[.1,.6],[.15,.3],[.2,.7],[.3,.3],[.4,.6],[.55,.4],[.65,.55],[.8,.4]]],consent:true,consentVersion:require('../../shared/contractSigning.js').SIGNING_CONSENT_VERSION},{});
 const original=await signed.ownerDocument('owner',signing.id,'signed'),before=await snapshot(),requests=(await pool.query('SELECT * FROM contract_signing_requests ORDER BY id')).rows;
 const withSigning=createCustomerPortal({pool,signing:signed,directory:path.join(dir,'files'),keyFile:path.join(dir,'key')});
 const buyer=token(await withSigning.issue('owner','client'));
 assert.equal((await withSigning.contract(buyer,'sale')).document,null);
 await assert.rejects(withSigning.document(buyer,'sale','contract'),{status:410});
 assert.deepEqual((await signed.ownerDocument('owner',signing.id,'signed')).bytes,original.bytes);
 assert.deepEqual((await pool.query('SELECT * FROM contract_signing_requests ORDER BY id')).rows,requests);
 assert.deepEqual(await snapshot(),before);
});

test('реквизиты шифруются отдельно; ключ не заменяется при потере существующих данных',async()=>{
 await portal.saveSettings('owner',{paymentDetails:'CARD_CONFIDENTIAL',sellerPhone:'79000000001'});const saved=(await pool.query("SELECT * FROM customer_portal_settings WHERE owner_id='owner'")).rows[0];assert(!JSON.stringify(saved).includes('CARD_CONFIDENTIAL'));
 const secret=token(await portal.issue('owner','client'));assert.equal((await portal.view(secret)).seller.paymentDetails,'CARD_CONFIDENTIAL');
 const broken=createCustomerPortal({pool,keyFile:path.join(dir,'missing-key'),directory:path.join(dir,'files')});await assert.rejects(broken.ownerView('owner','client'),{status:503});
});
test('номер перевода копируется отдельно; общие и индивидуальные реквизиты не смешиваются между клиентами',async()=>{
 const before=await snapshot(),common={transferNumber:'2200 0000 0000 0001',paymentDetails:'Общий банк',sellerPhone:'79000000001'};
 assert.equal((await request('/settings',common,'owner')).status,200);
 const first=token(await portal.issue('owner','client')),second=token(await portal.issue('owner','another-client'));
 assert.equal((await portal.view(first)).seller.transferNumber,common.transferNumber);
 const individual={enabled:true,transferNumber:'+7 (900) 111-22-33',paymentDetails:'Индивидуальный банк'};
 assert.equal((await request('/customers/client/requisites',individual,'owner')).status,200);
 assert.equal((await portal.view(first)).seller.paymentDetails,individual.paymentDetails);
 assert.equal((await portal.view(first)).seller.transferNumber,individual.transferNumber);
 assert.equal((await portal.view(second)).seller.paymentDetails,common.paymentDetails);
 assert(!(JSON.stringify((await pool.query('SELECT * FROM customer_portal_requisites')).rows)).includes(individual.transferNumber));
 await portal.saveSettings('owner',{...common,transferNumber:'2200 0000 0000 0002',paymentDetails:'Новый общий банк'});
 assert.equal((await portal.view(first)).seller.paymentDetails,individual.paymentDetails);
 assert.equal((await portal.view(second)).seller.paymentDetails,'Новый общий банк');
 assert.equal((await portal.ownerView('owner','client')).paymentOverride.enabled,true);
 for(const actor of ['other','employee','investor'])assert([403,404].includes((await request('/customers/client/requisites',individual,actor)).status));
 assert.equal((await request('/customers/other-client/requisites',individual,'owner')).status,404);
 for(const body of [{...individual,transferNumber:'<script>'},{...individual,enabled:'true'},{...individual,ownerId:'other'},{enabled:true,transferNumber:'',paymentDetails:''}])assert.equal((await request('/customers/client/requisites',body,'owner')).status,400);
 // Пустое описание индивидуальных реквизитов не раскрывает общие реквизиты.
 await portal.saveRequisites('owner','client',{...individual,paymentDetails:''});assert.equal((await portal.view(first)).seller.paymentDetails,'');
 await portal.saveRequisites('owner','client',{enabled:false});
 assert.equal((await portal.view(first)).seller.transferNumber,'2200 0000 0000 0002');
 assert.equal((await portal.ownerView('owner','client')).paymentOverride.enabled,false);
 // Старый клиент API без нового поля не удаляет уже настроенный номер.
 await portal.saveSettings('owner',{paymentDetails:'Обновлено старым клиентом',sellerPhone:common.sellerPhone});
 assert.equal((await portal.view(first)).seller.transferNumber,'2200 0000 0000 0002');
 await portal.saveRequisites('owner','client',individual);await pool.query("DELETE FROM data_items WHERE id='client'");
 assert.equal((await pool.query('SELECT * FROM customer_portal_requisites')).rowCount,0);await save('owner','customers',customer);
 assert.deepEqual(await snapshot(),before);
});
test('несколько банков: полный список шифруется, индивидуальный список полностью заменяет общий, старый API не теряет варианты',async()=>{
 const before=await snapshot();
 const methods=[{id:'card-one',bank:'Первый банк',recipient:'Тестовый Продавец',type:'card',number:'2200 0000 0000 1234',note:'За товар'},
  {id:'sbp-two',bank:'Второй банк',recipient:'Тестовый Продавец',type:'sbp',number:'+7 (900) 111-22-33',note:''},
  {id:'account-three',bank:'Третий банк',recipient:'ООО Тест',type:'account',number:'40702810000000000001',note:'БИК 000000000'}];
 const req=await request('/settings',{sellerPhone:'79000000001',paymentMethods:methods},'owner');assert.equal(req.status,200,await req.text());
 const first=token(await portal.issue('owner','client')),second=token(await portal.issue('owner','another-client'));
 assert.deepEqual((await portal.view(first)).seller.paymentMethods,methods);
 const encrypted=(await pool.query("SELECT box FROM customer_portal_settings WHERE owner_id='owner'")).rows[0].box;
 assert(!encrypted.includes(methods[0].number));assert(!encrypted.includes(methods[1].bank));
 const common=await portal.settings('owner');
 await portal.saveSettings('owner',{paymentDetails:common.paymentDetails,transferNumber:common.transferNumber,sellerPhone:'79000000002'});
 assert.deepEqual((await portal.settings('owner')).paymentMethods,methods);
 await assert.rejects(portal.saveSettings('owner',{paymentDetails:'Попытка заменить список',transferNumber:common.transferNumber,sellerPhone:'79000000002'}),{status:409});
 const own=[{...methods[1],bank:'Личный банк'}];
 assert.equal((await request('/customers/client/requisites',{enabled:true,paymentMethods:own},'owner')).status,200);
 assert.deepEqual((await portal.view(first)).seller.paymentMethods,own);assert(!JSON.stringify((await portal.view(first)).seller).includes('Первый банк'));
 assert.deepEqual((await portal.view(second)).seller.paymentMethods,methods);
 const invalid=[null,{},Array.from({length:11},(_,i)=>({...methods[0],id:'item-'+i})),[methods[0],methods[0]],[{...methods[0],bank:''}],[{...methods[0],number:'hello'}],[{...methods[1],number:'1'}],[{...methods[2],number:'1'}],[{...methods[0],recipient:'a'.repeat(121)}],[{...methods[0],privateAccountId:'other'}]];
 for(const list of invalid){assert.equal((await request('/settings',{sellerPhone:'79000000001',paymentMethods:list},'owner')).status,400);assert.equal((await request('/customers/client/requisites',{enabled:true,paymentMethods:list},'owner')).status,400);}
 assert.equal((await request('/customers/client/requisites',{enabled:true,paymentMethods:[]},'owner')).status,400);
 for(const actor of ['employee','investor','other'])assert([403,404].includes((await request('/customers/client/requisites',{enabled:true,paymentMethods:methods},actor)).status));
 assert.deepEqual((await portal.view(first)).seller.paymentMethods,own,'Ошибочная запись не меняет реквизиты');
 await portal.saveRequisites('owner','client',{enabled:false});assert.deepEqual((await portal.view(first)).seller.paymentMethods,methods);
 await portal.saveSettings('owner',{sellerPhone:'79000000001',paymentMethods:[]});assert.deepEqual((await portal.view(first)).seller.paymentMethods,[]);
 await portal.saveSettings('owner',{sellerPhone:'79000000001',transferNumber:'2200 0000 0000 1234',paymentDetails:'Прежние текстовые реквизиты'});
 const legacy=(await portal.view(first)).seller.paymentMethods;assert.equal(legacy.length,1);assert.equal(legacy[0].number,'2200 0000 0000 1234');assert.equal(legacy[0].note,'Прежние текстовые реквизиты');
 await portal.saveSettings('owner',{sellerPhone:'79000000001',paymentMethods:legacy});assert.deepEqual((await portal.view(first)).seller.paymentMethods,legacy);
 await portal.saveSettings('owner',{sellerPhone:'79000000001',transferNumber:'40702810000000000001',paymentDetails:'Прежний счёт'});
 const legacyAccount=(await portal.view(first)).seller.paymentMethods;assert.equal(legacyAccount[0].type,'account');await portal.saveSettings('owner',{sellerPhone:'79000000001',paymentMethods:legacyAccount});assert.deepEqual((await portal.view(first)).seller.paymentMethods,legacyAccount);
 assert.deepEqual(await snapshot(),before);
});
test('общий график сохраняет прежнее распределение аванса и отсечение копеек',()=>{
 assert.equal(customerPaymentSchedule(sale)[0].amountToPay,20000);
 const fractional={...sale,totalAmount:91000,downPayment:0,remainingAmount:60667,paymentPlan:[{id:'p1',date:'2026-01-01',amount:30333.33,isPaid:false,isRealPayment:false},{id:'p2',date:'2026-02-01',amount:30333.33,isPaid:false,isRealPayment:false},{id:'r',date:'2026-01-01',amount:30333,isPaid:true,isRealPayment:true}]};
 const schedule=customerPaymentSchedule(fractional,false);assert.equal(schedule.length,1);assert.equal(schedule[0].id,'p2');assert.equal(schedule[0].amountToPay,30333);
});

test('кабинет доступен со Стандарта: тариф защищает все настройки и выдачу ссылок, отзыв доступен после понижения',async()=>{
 const before=await snapshot(),secret=token(await portal.issue('owner','client'));
 try{
  for(const plan of ['TRIAL','START','UNKNOWN']){
   ownerPlan=plan;
   for(const [route,body] of [['/settings',{}],['/customers/client/link',{}],['/customers/client/requisites',{enabled:false}],['/customers/client/documents/sale',{}]])assert.equal((await request(route,body,'owner')).status,403,plan+' '+route);
   for(const route of ['/settings','/customers/client'])assert.equal((await fetch(base+route,{headers:{'x-test-user':'owner'}})).status,403);
  }
  for(const plan of ['STANDARD','BUSINESS','BUSINESS_PRO']){
   ownerPlan=plan;ownerExpired=false;
   assert.equal((await request('/customers/client/link',{},'owner')).status,200,plan);
   assert.equal((await fetch(base+'/settings',{headers:{'x-test-user':'owner'}})).status,200);
  }
  ownerExpired=true;assert.equal((await request('/customers/client/link',{},'owner')).status,403);
  ownerPlan='START';assert.equal((await request('/public/view',{token:secret,summary:true})).status,200,'Ранее выданная ссылка остаётся доступной клиенту');
  assert.equal((await request('/customers/client/revoke',{},'other')).status,200,'Отзыв идемпотентен и ограничен владельцем');
  assert.equal((await request('/public/view',{token:secret,summary:true})).status,200,'Чужой владелец не отозвал ссылку');
  assert.equal((await request('/customers/client/revoke',{},'owner')).status,200);assert.equal((await request('/public/view',{token:secret,summary:true})).status,404);
  assert.equal((await request('/customers/client/revoke',{},'employee')).status,403);
  assert.deepEqual(await snapshot(),before);
 }finally{ownerPlan='STANDARD';ownerExpired=false;}
});
test('тарифная политика кабинета не пропускает сотрудника, инвестора, просроченный или повреждённый тариф',()=>{
 const sub={plan:'STANDARD',expiresAt:new Date(Date.now()+864e5).toISOString()};
 for(const role of ['employee','investor','unknown'])assert.equal(canManageCustomerPortal({role,subscription:sub}),false);
 assert.equal(canManageCustomerPortal({role:'admin'}),true);
 assert.equal(canManageCustomerPortal({role:'admin',blocked:true}),false);
 for(const subscription of [null,'{',{}, {...sub,expiresAt:'invalid'}, {...sub,expiresAt:'2000-01-01'}, {...sub,plan:'TRIAL'}, {...sub,plan:'START'}])assert.equal(canManageCustomerPortal({role:'manager',subscription}),false);
 assert.equal(canManageCustomerPortal({role:'manager',subscription:JSON.stringify(sub)}),true);
});

test('PDF отключены: старые загрузки/скачивание возвращают 410, суммы и архивы сохраняются',async()=>{
 const secret=token(await portal.issue('owner','client')),id=crypto.randomUUID(),before=await snapshot();
 await portal.storage.write(id,'original',pdf);
 await pool.query('INSERT INTO customer_portal_documents(id,owner_id,customer_id,sale_id,source_hash,pdf_hash) VALUES($1,$2,$3,$4,$5,$6)',[id,'owner','client','sale','legacy-source',portal.storage.hash(pdf)]);
 const rows=(await pool.query('SELECT * FROM customer_portal_documents ORDER BY id')).rows,bytes=await fs.readFile(path.join(dir,'files',id+'.original.enc'));
 const reads=[],tracked={query:(sql,args)=>{reads.push(String(sql));return pool.query(sql,args);},connect:pool.connect.bind(pool)};
 const noPdf=createCustomerPortal({pool:tracked,keyFile:path.join(dir,'key'),signing:{ensure:()=>{throw Error('Signing must not be loaded');}}});await noPdf.ensure();reads.length=0;
 noPdf.storage.read=()=>{throw Error('PDF must not be read');};
 assert.equal((await noPdf.ownerView('owner','client')).active,true);
 assert.equal((await noPdf.view(secret)).contracts.find(s=>s.id==='sale').document,null);
 assert.equal((await noPdf.contract(secret,'sale')).receipts.length,2);
 assert(!reads.some(sql=>/FROM (customer_portal_documents|contract_signing_requests)/i.test(sql)),'Чтение кабинета не обращается к PDF и подписям');
 for(const kind of ['contract','receipt']){
  const response=await request('/public/document',{token:secret,saleId:'sale',kind,...(kind==='receipt'?{paymentId:'paid'}:{})});
  assert.equal(response.status,410);assert.match(response.headers.get('content-type'),/json/);assert.match((await response.json()).error,/PDF/);
 }
 const form=new FormData();form.append('document',new Blob([pdf],{type:'application/pdf'}),'contract.pdf');
 const upload=await fetch(base+'/customers/client/documents/sale',{method:'POST',headers:{'x-test-user':'owner'},body:form});assert.equal(upload.status,410);
 assert.equal((await request('/customers/client/documents/sale',{},'other')).status,404);
 assert.equal((await request('/customers/client/documents/sale',{},'employee')).status,403);
 assert.deepEqual(await fs.readFile(path.join(dir,'files',id+'.original.enc')),bytes);
 assert.deepEqual((await pool.query('SELECT * FROM customer_portal_documents ORDER BY id')).rows,rows);
 assert.deepEqual(await snapshot(),before);
 await pool.query('DELETE FROM customer_portal_documents WHERE id=$1',[id]);
});
