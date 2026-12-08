const {test,before,after,beforeEach}=require('node:test');
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {Pool}=require('pg');
const {createSellerSignatureStore,protectSellerSignature,protectedSettingsDataSql}=require('./sellerSignature');
const {normalizeSellerSignature,sellerSignatureSvg,sellerSignatureHtml}=require('../../shared/sellerSignature.js');
const connectionString=process.env.SIGNING_TEST_DATABASE_URL||'postgres://postgres:postgres@127.0.0.1:5434/finuchet';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(connectionString).hostname));
let admin,pool,schema,store,http;
const signature=()=>({strokes:[[[.1,.6],[.2,.3],[.3,.7],[.4,.3],[.5,.6],[.6,.4],[.7,.6],[.8,.4]]],aspectRatio:3,enabled:true});
const baseline={companyName:'Синтетический магазин',contractSigning:{autoSendWhatsApp:true},theme:'BLUE'};
before(async()=>{
 admin=new Pool({connectionString});schema='seller_test_'+crypto.randomBytes(8).toString('hex');await admin.query(`CREATE SCHEMA ${schema}`);
 pool=new Pool({connectionString,options:`-c search_path=${schema}`,max:6});store=createSellerSignatureStore(pool);
 await pool.query(`CREATE TABLE users(id TEXT PRIMARY KEY,role TEXT);CREATE TABLE data_items(id TEXT PRIMARY KEY,user_id TEXT,type TEXT,data JSONB,updated_at TIMESTAMPTZ DEFAULT NOW());INSERT INTO users VALUES('owner','manager'),('other','manager'),('employee','employee'),('investor','investor')`);
 const express=require('express'),app=express();app.use(express.json());
 require('./routes').registerContractSigningRoutes(app,{pool,service:{},auth:(req,res,next)=>{if(!req.headers['x-auth-token'])return res.sendStatus(401);req.user={id:req.headers['x-auth-token'],role:'admin'};next();}});
 http=app.listen(0,'127.0.0.1');await new Promise(r=>http.once('listening',r));
});
beforeEach(async()=>{
 await pool.query('TRUNCATE data_items');await pool.query("UPDATE users SET role='manager' WHERE id='owner'");
 await pool.query("INSERT INTO data_items(id,user_id,type,data)VALUES('settings_owner','owner','settings',$1),('sale','owner','sales',$2)",[JSON.stringify(baseline),JSON.stringify({totalAmount:120000,remainingAmount:100000,paymentPlan:[{date:'2027-01-08',amount:10000}]})]);
});
after(async()=>{if(http)await new Promise(r=>http.close(r));await pool?.end();if(admin){await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();}});
test('числовой рисунок проверяется, произвольные SVG/HTML не попадают в документ',()=>{
 const dirty={...signature(),svg:'<script>alert(1)</script>',updatedAt:'bad',enabled:true};
 assert.deepEqual(normalizeSellerSignature(dirty),signature());assert(!sellerSignatureSvg(dirty).includes('script'));
 for(const input of [{},{...signature(),aspectRatio:Infinity},{...signature(),strokes:[[[0,0],[1,1],[2,2]]]}, {...signature(),strokes:Array(61).fill(signature().strokes[0])}, {...signature(),strokes:[Array(1501).fill([.5,.5])]}, {...signature(),strokes:[Array(6).fill([.5,.5])]}])assert.throws(()=>normalizeSellerSignature(input));
 assert.equal(sellerSignatureHtml({sellerSignature:signature(),isBlank:true}),'');assert.equal(sellerSignatureSvg({...signature(),enabled:false}),'');
});
test('сохранение, выключение и удаление меняют только настройку подписи; версии монотонны',async()=>{
 const sale=(await pool.query("SELECT data FROM data_items WHERE type='sales'")).rows;
 const first=await store.save('owner',signature(),0);assert.equal(first.revision,1);assert.equal(first.ownerId,'owner');assert(first.signature.updatedAt);
 assert.deepEqual(await store.read('owner'),first);assert.deepEqual((await store.read('other')).signature,null);
 const data=(await pool.query("SELECT data FROM data_items WHERE type='settings'")).rows[0].data;
 for(const [key,value]of Object.entries(baseline))assert.deepEqual(data[key],value);
 await assert.rejects(store.save('owner',null,0),e=>e.status===409);assert.deepEqual(await store.read('owner'),first);
 assert.equal((await store.save('owner',{...signature(),enabled:false},1)).signature.enabled,false);
 assert.equal((await store.save('owner',null,2)).revision,3);assert.equal((await store.read('owner')).signature,null);
 assert.deepEqual((await pool.query("SELECT data FROM data_items WHERE type='sales'")).rows,sale);
 await assert.rejects(store.save('owner',signature(),-1),e=>e.status===400);
});
test('конкурирующие сохранения не теряют подпись; старые общие настройки не стирают её',async()=>{
 const results=await Promise.allSettled([store.save('owner',signature(),0),store.save('owner',{...signature(),enabled:false},0)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.find(r=>r.status==='rejected').reason.status,409);
 const saved=await store.read('owner');
 const generic=async(type,data,id='settings_owner')=>pool.query(`INSERT INTO data_items(id,user_id,type,data)VALUES($1,$2,$3,$4) ON CONFLICT(id)DO UPDATE SET data=${protectedSettingsDataSql} WHERE data_items.user_id=$2`,[id,'owner',type,JSON.stringify(data)]);
 // Проверка до записи прошла раньше сохранения подписи. SQL всё равно берёт актуальный рисунок.
 await generic('settings',{...baseline,theme:'GREEN',sellerSignature:null,sellerSignatureRevision:0});
 assert.deepEqual(await store.read('owner'),saved);assert.equal((await pool.query("SELECT data FROM data_items WHERE id='settings_owner'")).rows[0].data.theme,'GREEN');
 await store.save('owner',null,1);await generic('settings',{...baseline,sellerSignature:signature(),sellerSignatureRevision:1});assert.equal((await store.read('owner')).signature,null,'Удалённая подпись не воскресает');
 const incoming={...baseline,sellerSignature:signature(),sellerSignatureRevision:100};protectSellerSignature(incoming,{});assert(!Object.hasOwn(incoming,'sellerSignature'));
 await generic('sales',{totalAmount:50000,paymentPlan:[]},'sale');assert.deepEqual((await pool.query("SELECT data FROM data_items WHERE id='sale'")).rows[0].data,{totalAmount:50000,paymentPlan:[]},'Для других типов UPSERT работает как прежде');
});
test('отдельный маршрут проверяет свежую роль и использует только свой аккаунт',async()=>{
 const request=(actor,body)=>fetch(`http://127.0.0.1:${http.address().port}/api/contract-signing/seller-signature`,{method:body?'POST':'GET',headers:{...(actor?{'x-auth-token':actor}:{}),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 assert.equal((await request()).status,401);
 for(const role of ['employee','investor'])assert.equal((await request(role,{signature:signature(),expectedRevision:0})).status,403);
 const response=await request('other',{signature:signature(),expectedRevision:0,ownerId:'owner'});assert.equal(response.status,200);assert.equal((await response.json()).ownerId,'other');assert.equal((await store.read('owner')).revision,0);
 await pool.query("UPDATE users SET role='employee' WHERE id='owner'");assert.equal((await request('owner',{signature:signature(),expectedRevision:0})).status,403);
});
