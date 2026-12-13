const express=require('express'),multer=require('multer'),rateLimit=require('express-rate-limit');
const {createCustomerPortal}=require('./service');
function registerCustomerPortalRoutes(app,{pool,auth,getSubscriptionState,checkFeatureAccess,service,...options}){
 const portal=service||createCustomerPortal({pool,...options}),router=express.Router();
 const headers=(req,res,next)=>{res.set({'Cache-Control':'no-store, private','Pragma':'no-cache','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive','X-Content-Type-Options':'nosniff'});next();};
 router.use(headers);
 const action=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){if(res.headersSent)return;const status=e.status||(e instanceof multer.MulterError?413:500);if(status===500)console.error('Customer portal:',e.code||e.name);res.status(status).json({error:e instanceof multer.MulterError?'Не удалось загрузить документ. Нужен один PDF до 8 МБ.':status===500?'Не удалось открыть кабинет. Повторите позже.':e.message});}};
 const owner=async(req,write=false,revoke=false)=>{
  const user=(await pool.query('SELECT id,role,blocked FROM users WHERE id=$1',[req.user.id])).rows[0];
  if(!user||user.blocked||!['admin','manager'].includes(user.role))throw Object.assign(new Error('Управление кабинетом доступно владельцу аккаунта.'),{status:403});
  if(!revoke){
   const access=await checkFeatureAccess(user.id,'customerPortal');
   if(!access.allowed)throw Object.assign(new Error(access.msg||'Кабинет клиента доступен начиная с тарифа Стандарт.'),{status:403});
   if(write&&user.role!=='admin'&&(await getSubscriptionState(user.id)).expired)throw Object.assign(new Error('Для создания ссылок нужна активная подписка.'),{status:403});
  }
  return user.id;
 };
 const limit=rateLimit({windowMs:15*60000,max:300,standardHeaders:true,legacyHeaders:false,message:{error:'Слишком много запросов. Попробуйте позже.'}});
 const writes=rateLimit({windowMs:15*60000,max:60,standardHeaders:true,legacyHeaders:false,message:{error:'Подождите перед повторным действием.'}});
 router.get('/settings',auth,action(async(req,res)=>res.json(await portal.settings(await owner(req)))));
 router.post('/settings',auth,writes,action(async(req,res)=>res.json(await portal.saveSettings(await owner(req,true),req.body))));
 router.get('/customers/:id',auth,action(async(req,res)=>res.json(await portal.ownerView(await owner(req),req.params.id))));
 router.post('/customers/:id/requisites',auth,writes,action(async(req,res)=>res.json(await portal.saveRequisites(await owner(req,true),req.params.id,req.body))));
 router.post('/customers/:id/link',auth,writes,action(async(req,res)=>{
  if(Object.keys(req.body||{}).some(k=>k!=='rotate')||req.body?.rotate!==undefined&&typeof req.body.rotate!=='boolean')return res.status(400).json({error:'Проверьте параметры ссылки.'});
  res.json(await portal.issue(await owner(req,true),req.params.id,req.body?.rotate===true));
 }));
 // Отозвать ранее выданный доступ можно и после окончания/смены тарифа.
 router.post('/customers/:id/revoke',auth,action(async(req,res)=>res.json(await portal.revoke(await owner(req,false,true),req.params.id))));
 const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:8*1024*1024,files:1,fields:2,parts:4,fieldSize:512*1024}}).single('document');
 router.post('/customers/:id/documents/:saleId',auth,writes,action(async(req,res)=>{
  const userId=await owner(req,true);await portal.ownerView(userId,req.params.id);
  await new Promise((resolve,reject)=>upload(req,res,e=>e?reject(e):resolve()));
  if(!req.file)return res.status(400).json({error:'Прикрепите PDF договора.'});let source;
  try{source=JSON.parse(req.body.source);}catch{return res.status(400).json({error:'Обновите данные договора.'});}
  res.json(await portal.publish(userId,req.params.id,req.params.saleId,{pdf:req.file.buffer,source,number:req.body.number}));
 }));
 const publicRouter=express.Router();publicRouter.use(limit);
 publicRouter.use((req,res,next)=>{
  const origin=req.get('origin');if(req.get('sec-fetch-site')==='cross-site')return res.status(403).json({error:'Откройте персональную ссылку кабинета.'});
  if(origin){try{const value=new URL(origin),expected=new URL(options.publicOrigin||'https://rassrochka.pro');const local=process.env.NODE_ENV!=='production'&&['localhost','127.0.0.1'].includes(value.hostname);if(value.origin!==expected.origin&&!local)return res.status(403).json({error:'Откройте персональную ссылку кабинета.'});}catch{return res.sendStatus(403);}}
  if(!req.is('application/json'))return res.status(415).json({error:'Нужен запрос JSON.'});next();
 });
 const input=(req,res,fields)=>{
  const b=req.body;if(!b||Array.isArray(b)||Object.keys(b).some(k=>!fields.includes(k))||typeof b.token!=='string'||b.token.length>43)return res.status(400).json({error:'Проверьте персональную ссылку.'}),null;
  return b;
 };
 publicRouter.post('/view',action(async(req,res)=>{const b=input(req,res,['token','summary']);if(!b)return;if(b.summary!==undefined&&typeof b.summary!=='boolean')return res.status(400).json({error:'Проверьте параметры кабинета.'});res.json(await portal.view(b.token,b.summary===true));}));
 publicRouter.post('/contract',action(async(req,res)=>{const b=input(req,res,['token','saleId']);if(!b)return;if(typeof b.saleId!=='string'||b.saleId.length>120)return res.status(400).json({error:'Выберите договор.'});res.json(await portal.contract(b.token,b.saleId));}));
 publicRouter.post('/requisites',action(async(req,res)=>{const b=input(req,res,['token']);if(b)res.json(await portal.requisites(b.token));}));
 publicRouter.post('/document',action(async(req,res)=>{
  const b=input(req,res,['token','saleId','kind','paymentId']);if(!b)return;
  if(typeof b.saleId!=='string'||b.saleId.length>120||!['contract','receipt'].includes(b.kind)||b.kind==='receipt'&&(typeof b.paymentId!=='string'||b.paymentId.length>150))return res.status(400).json({error:'Выберите договор и документ.'});
  const pdf=await portal.document(b.token,b.saleId,b.kind,b.paymentId);res.type('application/pdf').set('Content-Disposition','attachment; filename="document.pdf"').send(pdf);
 }));
 router.use('/public',publicRouter);app.use('/api/customer-portal',router);
 app.use(['/my','/my/'],(req,res,next)=>{headers(req,res,()=>{});res.set({'X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"});next();});
 const cleanup=setInterval(()=>portal.cleanup().catch(e=>console.error('Customer portal cleanup:',e.code||e.name)),864e5);cleanup.unref();
 return portal;
}
module.exports={registerCustomerPortalRoutes};
