const crypto=require('node:crypto');
const multer=require('multer');
const sharp=require('sharp');
const {rateLimit}=require('express-rate-limit');
const {createUploadGuard,enforceStorageQuota,STORAGE_LIMIT,UPLOAD_LIMIT}=require('./limits');
const MAX_FILE=10*1024*1024,MAX_TOTAL=20*1024*1024,MAX_FILES=5;
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const cleanName=value=>Array.from(Buffer.from(String(value||'Файл'),'utf8').toString('utf8').normalize('NFC').split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'')).slice(0,180).join('')||'Файл';
const metadata=row=>({id:row.id,name:row.name,size:row.size,mime:row.mime,isImage:row.is_image});
async function ensureSupportAttachments(pool){
 await pool.query(`ALTER TABLE support_messages ADD COLUMN IF NOT EXISTS client_request_id TEXT;
  ALTER TABLE support_messages ADD COLUMN IF NOT EXISTS request_hash TEXT;
  CREATE UNIQUE INDEX IF NOT EXISTS support_message_request ON support_messages(user_id,client_request_id) WHERE client_request_id IS NOT NULL;
  CREATE TABLE IF NOT EXISTS support_attachments(
   id TEXT PRIMARY KEY,message_id TEXT NOT NULL REFERENCES support_messages(id) ON DELETE CASCADE,
   name TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,is_image BOOLEAN NOT NULL DEFAULT FALSE,content BYTEA NOT NULL
  );
  ALTER TABLE support_attachments ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX IF NOT EXISTS support_attachments_message ON support_attachments(message_id);`);
}
async function inspectFiles(files,names){
 if(files.length>MAX_FILES||files.reduce((n,f)=>n+f.size,0)>MAX_TOTAL)fail(413,'До 5 файлов, вместе не больше 20 МБ.');
 return Promise.all(files.map(async(file,index)=>{
  if(!file.size||file.size>MAX_FILE)fail(413,'Каждый файл должен быть от 1 байта до 10 МБ.');
  const b=file.buffer;
  const raster=b.subarray(0,3).equals(Buffer.from([255,216,255]))?'jpeg'
   :b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'png'
   :['GIF87a','GIF89a'].includes(b.subarray(0,6).toString())?'gif'
   :b.subarray(0,4).toString()==='RIFF'&&b.subarray(8,12).toString()==='WEBP'?'webp':null;
  if(raster){try{const m=await sharp(b,{limitInputPixels:40000000}).metadata();if(!m.width||!m.height)throw Error();}catch{fail(400,'Изображение повреждено или слишком большое.');}}
  return {id:crypto.randomUUID(),name:cleanName(names[index]||file.originalname),size:file.size,
   mime:raster?'image/'+raster:'application/octet-stream',is_image:!!raster,content:b};
 }));
}
function registerSupportAttachments(app,{pool,auth,adminAuth,notifyAdmins=async()=>{},rateLimitEnabled=true,storageLimitBytes=STORAGE_LIMIT,maxUploads=UPLOAD_LIMIT,uploadTimeoutMs=120000}){
 if(!Number.isSafeInteger(storageLimitBytes)||storageLimitBytes<1)throw Error('Invalid support storage limit');
 const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX_FILE,files:MAX_FILES,fields:8,fieldSize:64000,parts:13}}).array('files',MAX_FILES);
 const limiter=rateLimit({windowMs:60000,limit:10,standardHeaders:true,legacyHeaders:false,keyGenerator:req=>String(req.user.id),
  skip:req=>!rateLimitEnabled||!req.is('multipart/form-data'),message:{msg:'Слишком много отправок. Попробуйте через минуту.'}});
 const parse=(req,res,next)=>{if(req.is('multipart/form-data')&&Number(req.headers['content-length'])>MAX_TOTAL+65536)return res.status(413).json({msg:'Общий размер файлов — не больше 20 МБ.'});return req.is('multipart/form-data')?upload(req,res,e=>{if(req.supportUpload?.closed||req.aborted)return;e?res.status(e.code==='LIMIT_FILE_SIZE'?413:400).json({msg:e.code==='LIMIT_FILE_SIZE'?'Файл больше 10 МБ.':'Не удалось загрузить файлы. Максимум 5 файлов.'}):next();}):next();};
 const actor=async(db,user,lock=false)=>{
  const a=(await db.query('SELECT id,name,role,blocked FROM users WHERE id=$1'+(lock?' FOR UPDATE':''),[user.id])).rows[0];
  if(!a||a.blocked)fail(403,'Нет доступа к поддержке.');return a;
 };
 const access=async(db,a,ticketId,lock=false)=>{
  const t=(await db.query('SELECT * FROM support_tickets WHERE id=$1'+(lock?' FOR UPDATE':''),[ticketId])).rows[0];
  if(!t||(a.role!=='admin'&&t.user_id!==a.id))fail(403,'Нет доступа к обращению.');return t;
 };
 const uploadGuard=createUploadGuard({pool,maxUploads,timeoutMs:uploadTimeoutMs,authorize:async(db,req)=>{
  const a=await actor(db,req.user);
  if(req.path.startsWith('/api/admin/')&&a.role!=='admin')fail(403,'Доступно поддержке.');
  // Статус проверяется после распознавания повтора: подтверждённую отправку
  // можно повторить при потере ответа, даже если обращение уже закрыли.
  if(req.params.ticketId)await access(db,a,req.params.ticketId);
 }});
 const send=admin=>async(req,res)=>{
  const lease=req.supportUpload;if(lease?.closed||req.aborted)return;
  if(lease)lease.processing=true;
  let db,committed=false,files=[];
  const releaseUpload=async()=>{files.length=0;delete req.files;if(lease){lease.processing=false;await lease.release();}};
  try{
   const body=req.body||{},text=typeof body.message==='string'?body.message.trim():'';
   const subject=typeof body.subject==='string'?body.subject.trim():'';
   const priority=body.priority||'NORMAL',newTicket=!req.params.ticketId;
   if(text.length>10000||(!text&&!req.files?.length))fail(400,'Добавьте сообщение или файл. Текст — до 10 000 символов.');
   if(newTicket&&(!subject||subject.length>160||!['NORMAL','MEDIUM','HIGH'].includes(priority)))fail(400,'Укажите тему обращения — до 160 символов.');
   const requestId=body.requestId||crypto.randomUUID();
   if(typeof requestId!=='string'||!/^[a-f0-9-]{36}$/i.test(requestId))fail(400,'Обновите сообщение и повторите отправку.');
   let names=[];if(body.fileNames){try{names=JSON.parse(body.fileNames);if(!Array.isArray(names)||names.some(n=>typeof n!=='string'))throw Error();}catch{fail(400,'Проверьте имена файлов.');}}
   files=await inspectFiles(req.files||[],names);
   const hash=crypto.createHash('sha256').update(JSON.stringify([req.params.ticketId||null,admin,subject,priority,text,files.map(f=>[f.name,f.size,crypto.createHash('sha256').update(f.content).digest('hex')])])).digest('hex');
   if(lease?.closed||req.aborted)return;
   db=lease?.db||await pool.connect();await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='10s'; SET LOCAL statement_timeout='15s'");
   const a=await actor(db,req.user,true);if(admin&&a.role!=='admin')fail(403,'Доступно поддержке.');
   const previous=(await db.query('SELECT * FROM support_messages WHERE user_id=$1 AND client_request_id=$2',[a.id,requestId])).rows[0];
   if(previous){
    if(previous.request_hash!==hash)fail(409,'Этот запрос уже отправлен с другим содержимым.');
    await access(db,a,previous.ticket_id);await db.query('COMMIT');committed=true;
    await releaseUpload();return res.json({success:true,ticketId:previous.ticket_id,messageId:previous.id,replayed:true});
   }
   const ticketId=newTicket?crypto.randomUUID():req.params.ticketId;
   let ticket;
   if(newTicket){ticket=(await db.query('INSERT INTO support_tickets(id,user_id,subject,priority) VALUES($1,$2,$3,$4) RETURNING *',[ticketId,a.id,subject,priority])).rows[0];}
   else{ticket=await access(db,a,ticketId,true);if(ticket.status==='CLOSED'&&a.role!=='admin')fail(409,'Обращение закрыто. Создайте новое.');}
   await enforceStorageQuota(db,ticket.user_id,files.reduce((sum,f)=>sum+f.size,0),storageLimitBytes);
   const messageId=crypto.randomUUID(),fromUser=a.role!=='admin';
   await db.query('INSERT INTO support_messages(id,ticket_id,user_id,message,is_from_user,client_request_id,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7)',[messageId,ticketId,a.id,text,fromUser,requestId,hash]);
   for(const [position,f] of files.entries())await db.query('INSERT INTO support_attachments(id,message_id,name,mime,size,is_image,content,position) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[f.id,messageId,f.name,f.mime,f.size,f.is_image,f.content,position]);
   await db.query(`UPDATE support_tickets SET updated_at=NOW(),
    status=CASE WHEN $2::boolean THEN status ELSE 'IN_PROGRESS' END,
    resolved_at=CASE WHEN $2::boolean THEN resolved_at ELSE NULL END,
    assigned_admin_id=CASE WHEN $2::boolean THEN assigned_admin_id ELSE COALESCE(assigned_admin_id,$3) END WHERE id=$1`,[ticketId,fromUser,a.id]);
   await db.query('COMMIT');committed=true;if(!lease)db.release();db=null;
   await releaseUpload();
   if(fromUser)try{await notifyAdmins(a.id,newTicket?'Новое обращение в поддержку':'Новое сообщение в поддержке',`${a.name||'Пользователь'} (${ticket.subject}): ${(text||'Вложение').slice(0,120)}`,{ticketId});}catch(e){console.error('Support notification failed',e.code||'notification');}
   await releaseUpload();res.json({success:true,ticketId,messageId});
  }catch(e){if(db&&!committed)await db.query('ROLLBACK').catch(()=>{});await releaseUpload();if(!res.headersSent&&!res.destroyed)res.status(e.status||503).json({msg:e.status?e.message:'Не удалось отправить сообщение. Повторите попытку.'});}
  finally{if(!lease)db?.release();await releaseUpload();}
 };
 app.post('/api/support/tickets',auth,limiter,uploadGuard,parse,send(false));
 app.post('/api/support/tickets/:ticketId/messages',auth,limiter,uploadGuard,parse,send(false));
 app.post('/api/admin/support/tickets/:ticketId/messages',adminAuth,limiter,uploadGuard,parse,send(true));
 app.get('/api/support/tickets/:ticketId/messages',auth,async(req,res)=>{
  let db;try{
   db=await pool.connect();const a=await actor(db,req.user);await access(db,a,req.params.ticketId);
   const messages=(await db.query('SELECT * FROM support_messages WHERE ticket_id=$1 ORDER BY created_at,id',[req.params.ticketId])).rows;
   const attachments=(await db.query('SELECT id,message_id,name,mime,size,is_image FROM support_attachments WHERE message_id=ANY($1::text[]) ORDER BY position,id',[messages.map(m=>m.id)])).rows;
   await db.query('UPDATE support_messages SET is_read=TRUE WHERE ticket_id=$1 AND is_from_user=$2 AND is_read=FALSE',[req.params.ticketId,a.role==='admin']);
   res.setHeader('Cache-Control','no-store');res.json(messages.map(({request_hash,client_request_id,...m})=>({...m,attachments:attachments.filter(f=>f.message_id===m.id).map(metadata)})));
  }catch(e){res.status(e.status||503).json({msg:e.status?e.message:'Не удалось загрузить сообщения.'});}finally{db?.release();}
 });
 app.get('/api/support/attachments/:id',auth,async(req,res)=>{
  try{
   const a=await actor(pool,req.user);
   const row=(await pool.query(`SELECT f.*,t.user_id AS owner FROM support_attachments f JOIN support_messages m ON m.id=f.message_id JOIN support_tickets t ON t.id=m.ticket_id WHERE f.id=$1 AND ($2::boolean OR t.user_id=$3)`,[req.params.id,a.role==='admin',a.id])).rows[0];
   if(!row||(a.role!=='admin'&&row.owner!==a.id))fail(403,'Нет доступа к файлу.');
   res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox",
    'Content-Type':row.mime,'Content-Length':String(row.size),'Content-Disposition':`${row.is_image?'inline':'attachment'}; filename="attachment"; filename*=UTF-8''${encodeURIComponent(row.name).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase())}`});
   res.end(row.content);
  }catch(e){res.status(e.status||503).json({msg:e.status?e.message:'Не удалось загрузить файл.'});}
 });
}
module.exports={ensureSupportAttachments,registerSupportAttachments,inspectFiles,MAX_FILE,MAX_TOTAL,MAX_FILES};
