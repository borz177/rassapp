const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {Pool}=require('pg'),express=require('express');
const {ensureSupportAttachments,registerSupportAttachments}=require('./attachments');
const {createUploadGuard,STORAGE_LIMIT,UPLOAD_LIMIT}=require('./limits');
const url=process.env.SUPPORT_TEST_DATABASE_URL||'postgresql://postgres:postgres@127.0.0.1:5434/finuchet';
if(!['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname))throw Error('Local database required');
const raw=new Pool({connectionString:url}),schema='support_limits_'+randomUUID().replaceAll('-','');let db,http,base;const held=[];
const auth=(req,res,next)=>{if(!req.headers['x-user'])return res.sendStatus(401);req.user={id:req.headers['x-user'],role:req.headers['x-user']==='admin'?'admin':'manager'};next();};
const adminAuth=(req,res,next)=>auth(req,res,()=>req.user.role==='admin'?next():res.sendStatus(403));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const wait=async condition=>{for(let i=0;i<100;i++){if(condition())return;await sleep(10);}throw Error('Test timeout');};
before(async()=>{
 await raw.query('CREATE SCHEMA '+schema);db=new Pool({connectionString:url,options:'-c search_path='+schema});
 await db.query(`CREATE TABLE users(id text primary key,name text,role text,blocked boolean default false);
 INSERT INTO users(id,name,role) VALUES('one','Первый','manager'),('two','Второй','manager'),('race','Третий','manager'),('four','Четвёртый','manager'),('five','Пятый','manager'),('admin','Админ','admin');
 CREATE TABLE support_tickets(id text primary key,user_id text,subject text,priority text,status text default 'OPEN',created_at timestamp default now(),updated_at timestamp default now(),resolved_at timestamp,assigned_admin_id text);
 CREATE TABLE support_messages(id text primary key,ticket_id text references support_tickets(id),user_id text,message text not null,is_from_user boolean,is_read boolean default false,created_at timestamp default now());`);
 await ensureSupportAttachments(db);
 const app=express();app.use(express.json());
 const authorize=async(client,req)=>{if(!(await client.query('SELECT id FROM users WHERE id=$1',[req.user.id])).rowCount)throw Object.assign(new Error('Нет доступа'),{status:403});};
 const guardA=createUploadGuard({pool:db,authorize,maxUploads:1}),guardB=createUploadGuard({pool:db,authorize,maxUploads:1});
 const guardDefault=createUploadGuard({pool:db,authorize});
 const hold=(req,res)=>held.push({path:req.path,user:req.user.id,res});
 app.post('/hold-a',auth,guardA,hold);app.post('/hold-b',auth,guardB,hold);
 app.post('/ready',auth,guardB,(req,res)=>res.json({ok:true}));
 app.post('/invalid',auth,guardA,(req,res)=>res.status(400).json({msg:'invalid'}));
 app.post('/hold-default',auth,guardDefault,hold);app.post('/ready-default',auth,guardDefault,(req,res)=>res.json({ok:true}));
 app.post('/timeout',auth,createUploadGuard({pool:db,authorize,maxUploads:1,timeoutMs:80}),hold);
 registerSupportAttachments(app,{pool:db,auth,adminAuth,rateLimitEnabled:false,storageLimitBytes:25});
 http=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});base='http://127.0.0.1:'+http.address().port;
});
after(async()=>{for(const request of held)if(!request.res.destroyed)request.res.end();if(http)await new Promise(r=>http.close(r));if(db)await db.end();await raw.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await raw.end();});
async function post(path,user,fields={},bytes=0,signal){
 let body,headers={'x-user':user};
 if(bytes||path.startsWith('/hold')||['/ready','/ready-default','/invalid','/timeout'].includes(path)){
  body=new FormData();for(const[k,v]of Object.entries(fields))body.append(k,v);if(bytes)body.append('files',new Blob([Buffer.alloc(bytes)]),'test.bin');
 }else{body=JSON.stringify(fields);headers['Content-Type']='application/json';}
 const r=await fetch(base+path,{method:'POST',headers,body,signal});return{status:r.status,data:await r.json().catch(()=>({})),retry:r.headers.get('retry-after')};
}
const ready=async user=>{let r;for(let i=0;i<100;i++){r=await post('/ready',user);if(r.status!==429)return r;await sleep(10);}throw Error('Upload slot leaked');};
const send=(user,bytes=0,fields={},path='/api/support/tickets')=>post(path,user,{subject:'Обращение',message:bytes?'':'Текст',requestId:randomUUID(),...fields},bytes);
const used=async owner=>Number((await db.query('SELECT COALESCE(SUM(f.size),0) bytes FROM support_attachments f JOIN support_messages m ON m.id=f.message_id JOIN support_tickets t ON t.id=m.ticket_id WHERE t.user_id=$1',[owner])).rows[0].bytes);

test('по умолчанию 100 МБ на пользователя и четыре общих места загрузки',async()=>{
 assert.equal(STORAGE_LIMIT,100*1024*1024);assert.equal(UPLOAD_LIMIT,4);
 const index=held.length;const pending=['one','two','race','four'].map(user=>post('/hold-default',user));await wait(()=>held.length===index+4);
 const denied=await post('/ready-default','five');assert.equal(denied.status,429);assert.equal(denied.retry,'2');
 for(const h of held.slice(index))h.res.json({ok:true});assert((await Promise.all(pending)).every(r=>r.status===200));assert.equal((await ready('five')).status,200);
});
test('одна загрузка пользователя и общий лимит действуют между экземплярами обработчика',async()=>{
 const index=held.length,pending=post('/hold-a','one');await wait(()=>held.length===index+1);
 const same=await post('/ready','one');assert.equal(same.status,429);assert.match(same.data.msg,/ваши файлы/);
 const other=await post('/ready','two');assert.equal(other.status,429);assert.match(other.data.msg,/Сервер занят/);
 // Обычный текст не занимает место загрузки и не блокируется активным multipart.
 assert.equal((await send('one')).status,200);
 held[index].res.json({ok:true});assert.equal((await pending).status,200);assert.equal((await ready('one')).status,200);
});
test('ошибка, разрыв соединения и тайм-аут освобождают место',async()=>{
 assert.equal((await post('/invalid','one')).status,400);assert.equal((await ready('one')).status,200);
 const controller=new AbortController(),index=held.length;
 const aborted=post('/hold-a','one',{},0,controller.signal).catch(()=>null);await wait(()=>held.length===index+1);controller.abort();await aborted;
 assert.equal((await ready('one')).status,200);
 const timed=await post('/timeout','one').catch(()=>null);assert(timed===null||timed.status===408);assert.equal((await ready('one')).status,200);
});
test('квота общая на все обращения: граница, повтор, ответы администратора, освобождение после удаления',async()=>{
 const first=await send('one',15);assert.equal(first.status,200);const secondBody={requestId:randomUUID()};
 const second=await send('one',10,secondBody);assert.equal(second.status,200);assert.equal(await used('one'),25);
 const repeat=await send('one',10,secondBody);assert.equal(repeat.status,200);assert(repeat.data.replayed);assert.equal(await used('one'),25);
 const count=Number((await db.query("SELECT COUNT(*) n FROM support_tickets WHERE user_id='one'")).rows[0].n);
 const over=await send('one',1);assert.equal(over.status,409);assert.match(over.data.msg,/без файлов/);
 assert.equal(Number((await db.query("SELECT COUNT(*) n FROM support_tickets WHERE user_id='one'")).rows[0].n),count);
 assert.equal((await send('admin',1,{},'/api/admin/support/tickets/'+first.data.ticketId+'/messages')).status,409);
 assert.equal((await send('admin',0,{},'/api/admin/support/tickets/'+first.data.ticketId+'/messages')).status,200);
 assert.equal((await send('one')).status,200);assert.equal((await send('two',25)).status,200);assert.equal(await used('two'),25);
 // Старые файлы остаются доступными при заполненной квоте.
 const file=(await db.query('SELECT id FROM support_attachments WHERE message_id=$1',[first.data.messageId])).rows[0];
 assert.equal((await fetch(base+'/api/support/attachments/'+file.id,{headers:{'x-user':'one'}})).status,200);
 await db.query('DELETE FROM support_messages WHERE id=$1',[first.data.messageId]);assert.equal(await used('one'),10);
 assert.equal((await send('one',15)).status,200);assert.equal(await used('one'),25);
});
test('одновременная отправка пользователем и администратором не обходит общий объём',async()=>{
 const original=await send('race',15);assert.equal(original.status,200);
 const result=await Promise.all([send('race',6),send('admin',6,{},'/api/admin/support/tickets/'+original.data.ticketId+'/messages')]);
 assert.deepEqual(result.map(r=>r.status).sort(),[200,409]);assert.equal(await used('race'),21);
});
