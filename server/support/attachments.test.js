const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {Pool}=require('pg'),express=require('express'),sharp=require('sharp');
const {ensureSupportAttachments,registerSupportAttachments,MAX_FILE,MAX_TOTAL}=require('./attachments');
const connectionString=process.env.SUPPORT_TEST_DATABASE_URL||'postgresql://postgres:postgres@127.0.0.1:5434/finuchet';
if(!['127.0.0.1','localhost','[::1]'].includes(new URL(connectionString).hostname))throw Error('Local database required');
const raw=new Pool({connectionString}),schema='support_files_'+randomUUID().replaceAll('-','');let pool,http,base,png,notified=0;
const auth=(req,res,next)=>{const id=req.headers['x-test-user'];if(!id)return res.status(401).json({msg:'Auth required'});req.user={id,role:req.headers['x-test-role']||'manager'};next();};
const adminAuth=(req,res,next)=>auth(req,res,()=>req.user.role==='admin'?next():res.status(403).json({msg:'Admin required'}));
before(async()=>{
 await raw.query('CREATE SCHEMA '+schema);pool=new Pool({connectionString,options:'-c search_path='+schema});
 await pool.query(`CREATE TABLE users(id text primary key,name text,role text,blocked boolean default false);
 INSERT INTO users(id,name,role) VALUES('one','Первый','manager'),('two','Второй','manager'),('admin','Поддержка','admin'),('blocked','Заблокирован','manager');
 UPDATE users SET blocked=true WHERE id='blocked';
 CREATE TABLE support_tickets(id text primary key,user_id text,subject text,priority text,status text default 'OPEN',created_at timestamp default now(),updated_at timestamp default now(),resolved_at timestamp,assigned_admin_id text);
 CREATE TABLE support_messages(id text primary key,ticket_id text references support_tickets(id),user_id text,message text not null,is_from_user boolean,is_read boolean default false,created_at timestamp default now());`);
 await ensureSupportAttachments(pool);await ensureSupportAttachments(pool);
 const app=express();app.use(express.json());registerSupportAttachments(app,{pool,auth,adminAuth,rateLimitEnabled:false,notifyAdmins:async()=>{notified++;}});
 http=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});base='http://127.0.0.1:'+http.address().port;
 png=await sharp({create:{width:4,height:4,channels:3,background:'#123456'}}).png().toBuffer();
});
after(async()=>{if(http)await new Promise(r=>http.close(r));if(pool)await pool.end();await raw.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await raw.end();});
async function request(path,body,user='one',role='manager',files=[]){
 let payload,headers={'x-test-user':user,'x-test-role':role};
 if(files.length){payload=new FormData();for(const [k,v]of Object.entries(body))payload.append(k,v);payload.append('fileNames',JSON.stringify(files.map(f=>f.name)));files.forEach(f=>payload.append('files',new Blob([f.data],{type:f.mime||'application/octet-stream'}),f.name));}
 else{headers['Content-Type']='application/json';payload=JSON.stringify(body);}
 const response=await fetch(base+path,{method:'POST',body:payload,headers});return {status:response.status,data:await response.json()};
}
const json=async(path,user='one',role='manager')=>{const r=await fetch(base+path,{headers:{'x-test-user':user,'x-test-role':role}});return{status:r.status,data:await r.json()};};
const ticket=()=>request('/api/support/tickets',{subject:'Ошибка интерфейса',message:'Помогите',requestId:randomUUID()});
test('фото и файл без текста: оригинальное имя, закрытый доступ и безопасная отдача',async()=>{
 const doc=Buffer.from('%PDF-1.4 test');
 const created=await request('/api/support/tickets',{subject:'Фото ошибки',message:'',requestId:randomUUID()},'one','manager',[{name:'Скриншот.png',mime:'image/png',data:png},{name:'Счёт.pdf',data:doc}]);assert.equal(created.status,200);
 const rows=await json('/api/support/tickets/'+created.data.ticketId+'/messages');assert.equal(rows.status,200);assert.equal(rows.data.length,1);assert.equal(rows.data[0].message,'');assert.equal(rows.data[0].attachments.length,2);assert.deepEqual(rows.data[0].attachments.map(f=>f.name),['Скриншот.png','Счёт.pdf']);
 const picture=rows.data[0].attachments.find(f=>f.isImage),file=rows.data[0].attachments.find(f=>!f.isImage);assert.equal(picture.name,'Скриншот.png');assert.equal(file.name,'Счёт.pdf');assert(!('content' in picture));
 for(const [user,role,status]of[['one','manager',200],['admin','admin',200],['two','manager',403],['two','admin',403],['blocked','manager',403]]){
  const r=await fetch(base+'/api/support/attachments/'+picture.id,{headers:{'x-test-user':user,'x-test-role':role}});assert.equal(r.status,status);if(status===200){assert.equal(r.headers.get('content-type'),'image/png');assert.deepEqual(Buffer.from(await r.arrayBuffer()),png);}
 }
 assert.equal((await fetch(base+'/api/support/attachments/'+picture.id)).status,401);
 const download=await fetch(base+'/api/support/attachments/'+file.id,{headers:{'x-test-user':'one'}});assert.equal(download.status,200);assert(download.headers.get('content-disposition').startsWith('attachment;'));assert.equal(download.headers.get('x-content-type-options'),'nosniff');assert.match(download.headers.get('content-security-policy'),/sandbox/);assert.deepEqual(Buffer.from(await download.arrayBuffer()),doc);
 assert.equal((await json('/api/support/tickets/'+created.data.ticketId+'/messages','two')).status,403);
});
test('повтор после потери ответа не дублирует сообщение, файлы и уведомления',async()=>{
 const original=await ticket(),body={message:'Файл',requestId:randomUUID()},files=[{name:'test.txt',data:Buffer.from('Тест')}],before=notified;
 const results=await Promise.all(Array.from({length:4},()=>request('/api/support/tickets/'+original.data.ticketId+'/messages',body,'one','manager',files)));
 assert(results.every(r=>[200,429].includes(r.status)));const retried=await request('/api/support/tickets/'+original.data.ticketId+'/messages',body,'one','manager',files);assert.equal(retried.status,200);assert.equal(new Set([...results.filter(r=>r.status===200).map(r=>r.data.messageId),retried.data.messageId]).size,1);assert.equal(notified,before+1);
 await pool.query("UPDATE support_tickets SET status='CLOSED' WHERE id=$1",[original.data.ticketId]);
 const closedReplay=await request('/api/support/tickets/'+original.data.ticketId+'/messages',body,'one','manager',files);assert.equal(closedReplay.status,200);assert(closedReplay.data.replayed);
 const rows=(await json('/api/support/tickets/'+original.data.ticketId+'/messages')).data;assert.equal(rows.length,2);assert.equal(rows.flatMap(m=>m.attachments).length,1);
 assert.equal((await request('/api/support/tickets/'+original.data.ticketId+'/messages',{...body,message:'Другое'},'one','manager',files)).status,409);
});
test('ответ поддержки с файлом переоткрывает обращение, чтение отмечает получателя',async()=>{
 const original=await ticket(),id=original.data.ticketId;await pool.query("UPDATE support_tickets SET status='CLOSED',resolved_at=now() WHERE id=$1",[id]);
 assert.equal((await request('/api/support/tickets/'+id+'/messages',{message:'Поздно'})).status,409);
 const answer=await request('/api/admin/support/tickets/'+id+'/messages',{message:'',requestId:randomUUID()},'admin','admin',[{name:'Решение.txt',data:Buffer.from('Решено')}]);assert.equal(answer.status,200);
 const row=(await pool.query('SELECT * FROM support_tickets WHERE id=$1',[id])).rows[0];assert.equal(row.status,'IN_PROGRESS');assert.equal(row.resolved_at,null);assert.equal(row.assigned_admin_id,'admin');
 await json('/api/support/tickets/'+id+'/messages','admin','admin');let messages=(await pool.query('SELECT * FROM support_messages WHERE ticket_id=$1',[id])).rows;assert(messages.find(m=>m.is_from_user).is_read);assert(!messages.find(m=>!m.is_from_user).is_read);
 await json('/api/support/tickets/'+id+'/messages');messages=(await pool.query('SELECT * FROM support_messages WHERE ticket_id=$1',[id])).rows;assert(messages.every(m=>m.is_read));
});
test('старые текстовые запросы работают; чужой и заблокированный отправитель не пишет',async()=>{
 const created=await ticket();assert.equal(created.status,200);
 assert.equal((await request('/api/support/tickets/'+created.data.ticketId+'/messages',{message:'Текст'})).status,200);
 assert.equal((await request('/api/support/tickets/'+created.data.ticketId+'/messages',{message:'Чужой'},'two')).status,403);
 assert.equal((await request('/api/support/tickets',{subject:'Нет',message:'Нет'},'blocked')).status,403);
 assert.equal((await request('/api/admin/support/tickets/'+created.data.ticketId+'/messages',{message:'Чужой админ'},'two','admin')).status,403);
 assert.equal((await request('/api/support/tickets',{subject:'Пусто',message:''})).status,400);
 const badImage=[{name:'bad.png',data:Buffer.from([137,80,78,71,13,10,26,10])}];
 assert.equal((await request('/api/support/tickets/'+created.data.ticketId+'/messages',{message:''},'two','manager',badImage)).status,403);
 assert.equal((await request('/api/support/tickets',{subject:'Блокировка',message:''},'blocked','manager',badImage)).status,403);
});
test('проверка количества, размера и формата изображения до записи сообщения',async()=>{
 const small={name:'test.txt',data:Buffer.from('x')};
 assert.equal((await request('/api/support/tickets',{subject:'Шесть',message:''},'one','manager',Array(6).fill(small))).status,400);
 assert.equal((await request('/api/support/tickets',{subject:'Большой',message:''},'one','manager',[{name:'big.bin',data:Buffer.alloc(MAX_FILE+1)}])).status,413);
 assert.equal((await request('/api/support/tickets',{subject:'Вместе',message:''},'one','manager',Array(3).fill({name:'big.bin',data:Buffer.alloc(Math.ceil(MAX_TOTAL/3))}))).status,413);
 assert.equal((await request('/api/support/tickets',{subject:'Пустой',message:''},'one','manager',[{name:'empty.txt',data:Buffer.alloc(0)}])).status,413);
 assert.equal((await request('/api/support/tickets',{subject:'Повреждено',message:''},'one','manager',[{name:'bad.png',data:Buffer.from([137,80,78,71,13,10,26,10])}])).status,400);
});
test('HTML и SVG никогда не выдаются активным документом; опасные части имени очищаются',async()=>{
 const created=await request('/api/support/tickets',{subject:'Файл',message:''},'one','manager',[{name:'../тест\r\n.svg',mime:'image/svg+xml',data:Buffer.from('<svg onload="alert(1)"></svg>')}]);assert.equal(created.status,200);
 const f=(await json('/api/support/tickets/'+created.data.ticketId+'/messages')).data[0].attachments[0];assert.equal(f.isImage,false);assert.equal(f.mime,'application/octet-stream');assert.equal(f.name,'тест.svg');
});
test('ошибка сохранения вложения откатывает сообщение и обращение целиком; удаление не оставляет байты',async()=>{
 await pool.query(`CREATE FUNCTION reject_test_file() RETURNS trigger AS $$ BEGIN IF NEW.name='bad.txt' THEN RAISE EXCEPTION 'test attachment rollback'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql;
 CREATE TRIGGER reject_test_file BEFORE INSERT ON support_attachments FOR EACH ROW EXECUTE FUNCTION reject_test_file();`);
 try{const failed=await request('/api/support/tickets',{subject:'Откат',message:'Тест'},'one','manager',[{name:'good.txt',data:Buffer.from('good')},{name:'bad.txt',data:Buffer.from('bad')}]);assert.equal(failed.status,503);assert.equal((await pool.query("SELECT * FROM support_tickets WHERE subject='Откат'")).rowCount,0);assert.equal((await pool.query("SELECT * FROM support_attachments WHERE name='good.txt'")).rowCount,0);}finally{await pool.query('DROP TRIGGER reject_test_file ON support_attachments');}
 const created=await request('/api/support/tickets',{subject:'Удаление',message:''},'one','manager',[{name:'delete.txt',data:Buffer.from('delete')}]);
 const messageId=created.data.messageId;await pool.query('DELETE FROM support_messages WHERE id=$1',[messageId]);assert.equal((await pool.query('SELECT * FROM support_attachments WHERE message_id=$1',[messageId])).rowCount,0);
});
