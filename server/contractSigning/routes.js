const express=require('express');
const multer=require('multer');
const rateLimit=require('express-rate-limit');
const {createSigningService}=require('./service');
function registerContractSigningRoutes(app,{pool,auth,checkEmployeeWriteAccess,getSubscriptionState,checkFeatureAccess,service,...options}) {
  const signing=service||createSigningService({pool,...options});
  const sellerSignatures=require('./sellerSignature').createSellerSignatureStore(pool);
  const router=express.Router();
  router.use((req,res,next)=>{res.set({'Cache-Control':'no-store, private','Pragma':'no-cache','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive'});next();});
  const action=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){if(!res.headersSent){const status=e.status|| (e instanceof multer.MulterError?413:500);if(status===500)console.error('Contract signing:',e.code||e.name);res.status(status).json({error:status===500?'Не удалось обработать подписание. Повторите позже.':e.message});}}};
  async function access(req,saleId,write=false) {
    const user=(await pool.query('SELECT id,role,manager_id FROM users WHERE id=$1',[req.user.id])).rows[0];
    if(!user||!['admin','manager','employee'].includes(user.role))throw Object.assign(new Error('Нет доступа к подписям договора.'),{status:403});
    const owner=user.role==='employee'?user.manager_id:user.id;
    if(!owner)throw Object.assign(new Error('Владелец договора не найден.'),{status:403});
    const current=await signing.source(pool,owner,saleId);
    if(user.role==='employee'){
      const checked=await checkEmployeeWriteAccess({user:{...req.user,...user,managerId:user.manager_id},type:'sales',itemId:saleId,accountId:current.sale.accountId,item:current.sale,isDelete:false,purpose:write?"sign":"read"});
      if(!checked.ok)throw Object.assign(new Error(checked.body?.msg||'Нет доступа к договору.'),{status:checked.status||403});
    }
    if(write&&(await getSubscriptionState(owner)).expired)throw Object.assign(new Error('Создание ссылок недоступно после окончания подписки.'),{status:403});
    return owner;
  }
  async function accessId(req,id,write=false) {
    await signing.ensure();
    const row=(await pool.query('SELECT sale_id FROM contract_signing_requests WHERE id=$1',[id])).rows[0];
    if(!row)throw Object.assign(new Error('Подпись не найдена.'),{status:404});
    const owner=await access(req,row.sale_id,write);
    if(!(await pool.query('SELECT 1 FROM contract_signing_requests WHERE id=$1 AND owner_id=$2',[id,owner])).rowCount)throw Object.assign(new Error('Подпись не найдена.'),{status:404});
    return owner;
  }
  const limiter=rateLimit({windowMs:15*60000,max:180,standardHeaders:true,legacyHeaders:false,message:{error:'Слишком много обращений. Повторите позже.'}});
  const creations=rateLimit({windowMs:15*60000,max:30,standardHeaders:true,legacyHeaders:false,message:{error:'Слишком много отправок. Повторите позже.'}});
  const sellerOwner=async req=>{
    const user=(await pool.query('SELECT id,role FROM users WHERE id=$1',[req.user.id])).rows[0];
    if(!user||!['manager','admin'].includes(user.role))throw Object.assign(new Error('Подпись продавца изменяет владелец аккаунта.'),{status:403});
    return user.id;
  };
  router.get('/seller-signature',auth,action(async(req,res)=>res.json(await sellerSignatures.read(await sellerOwner(req)))));
  router.post('/seller-signature',auth,creations,action(async(req,res)=>res.json(await sellerSignatures.save(await sellerOwner(req),req.body?.signature,req.body?.expectedRevision))));
  const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:8*1024*1024,files:1,fields:5,parts:6,fieldSize:512*1024}}).single('document');
  router.post('/statuses',auth,action(async(req,res)=>{
    const user=(await pool.query('SELECT id,role FROM users WHERE id=$1',[req.user.id])).rows[0];
    if(!user||!['admin','manager'].includes(user.role))return res.status(403).json({error:'Нет доступа к сводке подписей.'});
    const ids=req.body?.saleIds;
    if(!Array.isArray(ids)||ids.length>200||ids.some(id=>typeof id!=='string'||id.length>120))return res.status(400).json({error:'Передайте до 200 идентификаторов договоров.'});
    res.json(await signing.summaries(user.id,ids));
  }));
  router.get('/sales/:saleId',auth,action(async(req,res)=>res.json(await signing.status(await access(req,req.params.saleId),req.params.saleId))));
  router.post('/sales/:saleId',auth,creations,action(async(req,res)=>{
    const owner=await access(req,req.params.saleId,true);
    await new Promise((resolve,reject)=>upload(req,res,e=>e?reject(e):resolve()));
    if(!req.file)throw Object.assign(new Error('Прикрепите сохранённый PDF договора.'),{status:400});
    let source;try{source=JSON.parse(req.body.source);}catch{throw Object.assign(new Error('Данные договора повреждены. Откройте договор заново.'),{status:400});}
    const sendWhatsApp=req.body.sendWhatsApp==='true';
    if(sendWhatsApp&&!(await checkFeatureAccess(owner,'whatsapp')).allowed)throw Object.assign(new Error('Отправка в WhatsApp недоступна на этом тарифе.'),{status:403});
    res.json(await signing.create({owner,saleId:req.params.saleId,source,number:req.body.number,operationKey:req.body.operationKey,pdf:req.file.buffer,sendWhatsApp}));
  }));
  router.get('/requests/:id/:kind(original|signed)',auth,action(async(req,res)=>{
    const owner=await accessId(req,req.params.id),doc=await signing.ownerDocument(owner,req.params.id,req.params.kind,req.get('if-none-match'));
    if(doc.etag)res.set('ETag',doc.etag);if(doc.notModified)return res.status(304).end();
    res.type('application/pdf').set('Content-Disposition',`attachment; filename="contract-${req.params.kind}.pdf"`).send(doc.bytes);
  }));
  router.post('/requests/:id/revoke',auth,action(async(req,res)=>res.json(await signing.revoke(await accessId(req,req.params.id),req.params.id,req.body?.signerRole==='guarantor'?'guarantor':'buyer'))));
  router.post('/requests/:id/send',auth,creations,action(async(req,res)=>{
    const owner=await accessId(req,req.params.id,true);
    if(!(await checkFeatureAccess(owner,'whatsapp')).allowed)throw Object.assign(new Error('WhatsApp недоступен на этом тарифе.'),{status:403});
    res.json(await signing.retrySend(owner,req.params.id,req.body?.signerRole==='guarantor'?'guarantor':'buyer'));
  }));
  // Открытие личного чата не использует подключение или платную отправку сервиса.
  router.post('/requests/:id/share',auth,creations,action(async(req,res)=>{
    res.json(await signing.manualShare(await accessId(req,req.params.id,true),req.params.id,req.body?.signerRole==='guarantor'?'guarantor':'buyer'));
  }));
  const publicRouter=express.Router();publicRouter.use(limiter);
  publicRouter.use((req,res,next)=>express.json({limit:'192kb'})(req,res,error=>{
    if(error)return res.status(error.type==='entity.too.large'?413:400).json({error:'Передайте небольшую корректную подпись.'});
    next();
  }));
  publicRouter.use((req,res,next)=>{
    const origin=req.get('origin');
    if(origin){try{const url=new URL(origin),host=req.get('host');const local=process.env.NODE_ENV!=='production'&&['localhost','127.0.0.1'].includes(url.hostname)&&/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);if(!local&&url.host!==host)return res.status(403).json({error:'Откройте ссылку на сайте продавца.'});}catch{return res.status(403).json({error:'Недопустимый источник запроса.'});}}
    next();
  });
  const token=req=>(req.get('authorization')||'').replace(/^Bearer /,'');
  publicRouter.get('/info',action(async(req,res)=>res.json(await signing.publicInfo(token(req)))));
  publicRouter.get('/document',action(async(req,res)=>res.type('application/pdf').set({'Content-Disposition':'inline; filename="contract.pdf"','Content-Security-Policy':"sandbox; default-src 'none'; frame-ancestors 'self'"}).send(await signing.document(token(req),req.query.signed==='true'))));
  publicRouter.post('/review',action(async(req,res)=>res.json(await signing.review(token(req),req.body?.documentHash))));
  publicRouter.post('/sign',action(async(req,res)=>res.json(await signing.sign(token(req),req.body||{},{ip:req.ip,userAgent:req.get('user-agent')}))));
  router.use('/public',publicRouter);app.use('/api/contract-signing',router);
  return signing;
}
module.exports={registerContractSigningRoutes};
