const USER_LOCK=1843230,SLOT_LOCK=1843231,QUOTA_LOCK=1843232;
const STORAGE_LIMIT=100*1024*1024,UPLOAD_LIMIT=4,UPLOAD_TIMEOUT=120000;
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};

// Блокировки живут в PostgreSQL: несколько процессов приложения делят один лимит.
// Соединение зарезервировано до завершения разбора тела и транзакции сообщения.
function createUploadGuard({pool,authorize,maxUploads=UPLOAD_LIMIT,timeoutMs=UPLOAD_TIMEOUT}){
 if(!Number.isInteger(maxUploads)||maxUploads<1||maxUploads>64||!Number.isFinite(timeoutMs)||timeoutMs<1)throw Error('Invalid support upload limits');
 return async(req,res,next)=>{
  if(!req.is('multipart/form-data'))return next();
  let db,userLocked=false,slot=-1,lease;
  try{
   db=await pool.connect();
   await authorize(db,req);
   if(req.aborted||res.destroyed){db.release();return;}
   userLocked=(await db.query('SELECT pg_try_advisory_lock($1,hashtext(current_schema()||chr(58)||$2::text)) AS locked',[USER_LOCK,String(req.user.id)])).rows[0].locked;
   if(!userLocked)fail(429,'Уже загружаем ваши файлы. Дождитесь завершения.');
   for(let candidate=0;candidate<maxUploads;candidate++){
    if((await db.query('SELECT pg_try_advisory_lock($1,hashtext(current_schema()||chr(58)||$2::text)) AS locked',[SLOT_LOCK,candidate])).rows[0].locked){slot=candidate;break;}
   }
   if(slot<0)fail(429,'Сервер занят загрузкой файлов. Повторите через несколько секунд.');
   let releasing;
   lease={db,processing:false,closed:false,error:null,release:()=>releasing||=(async()=>{
    clearTimeout(timer);req.removeListener('aborted',closed);res.removeListener('close',closed);res.removeListener('finish',closed);
    let broken=lease.error;
    try{await db.query('SELECT pg_advisory_unlock($1,hashtext(current_schema()||chr(58)||$2::text)),pg_advisory_unlock($3,hashtext(current_schema()||chr(58)||$4::text))',[SLOT_LOCK,slot,USER_LOCK,String(req.user.id)]);}catch(e){broken=e;}
    db.removeListener('error',connectionError);db.release(broken||undefined);
   })()};
   const closed=()=>{lease.closed=true;if(!lease.processing)void lease.release();};
   const connectionError=error=>{lease.error=error;lease.closed=true;if(!res.headersSent&&!res.destroyed)res.status(503).json({msg:'Загрузка прервана. Повторите попытку.'});if(!lease.processing)void lease.release();};
   db.on('error',connectionError);
   const timer=setTimeout(()=>{
    lease.closed=true;if(!res.headersSent&&!res.destroyed)res.status(408).json({msg:'Загрузка заняла слишком много времени. Повторите попытку.'});req.destroy();if(!lease.processing)void lease.release();
   },timeoutMs);timer.unref?.();
   req.supportUpload=lease;
   req.once('aborted',closed);res.once('close',closed);res.once('finish',closed);
   if(req.aborted||res.destroyed){closed();return;}
   next();
  }catch(e){
   if(lease){lease.processing=false;await lease.release();}
   else if(db){let broken;try{if(slot>=0)await db.query('SELECT pg_advisory_unlock($1,hashtext(current_schema()||chr(58)||$2::text))',[SLOT_LOCK,slot]);if(userLocked)await db.query('SELECT pg_advisory_unlock($1,hashtext(current_schema()||chr(58)||$2::text))',[USER_LOCK,String(req.user.id)]);}catch(error){broken=error;}db.release(broken);}
   if(!res.headersSent&&!res.destroyed){if(e.status===429)res.setHeader('Retry-After','2');res.status(e.status||503).json({msg:e.status?e.message:'Не удалось начать загрузку. Повторите попытку.'});}
  }
 };
}
async function enforceStorageQuota(db,ownerId,bytes,limit=STORAGE_LIMIT){
 if(!bytes)return;
 // У отправителя и администратора разные загрузки, но место считается по владельцу обращения.
 // Проверка и вставка файлов выполняются под одним транзакционным замком.
 await db.query('SELECT pg_advisory_xact_lock($1,hashtext(current_schema()||chr(58)||$2::text))',[QUOTA_LOCK,ownerId]);
 const used=Number((await db.query(`SELECT COALESCE(SUM(f.size),0) AS bytes FROM support_attachments f
  JOIN support_messages m ON m.id=f.message_id JOIN support_tickets t ON t.id=m.ticket_id WHERE t.user_id=$1`,[ownerId])).rows[0].bytes);
 if(used+bytes>limit)fail(409,`Лимит вложений в поддержке — ${Math.round(limit/1024/1024)} МБ. Отправьте сообщение без файлов.`);
}
module.exports={createUploadGuard,enforceStorageQuota,STORAGE_LIMIT,UPLOAD_LIMIT,USER_LOCK,SLOT_LOCK};
