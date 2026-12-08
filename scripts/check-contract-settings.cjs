/** Настройки, карточка двух сторон и публичная подпись: браузер, локальные заглушки, без внешнего API. */
require('./no-paid-ai.cjs');
const {app,BrowserWindow}=require('electron');
const {PDFDocument}=require('../server/node_modules/pdf-lib');
const http=require('node:http'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'finuchet-contract-settings-')));
app.whenReady().then(async()=>{
 let server,win;
 try{
  const pdf=await PDFDocument.create();pdf.addPage([595,842]).drawText('SYNTHETIC CONTRACT');const bytes=Buffer.from(await pdf.save()),hash=crypto.createHash('sha256').update(bytes).digest('hex');
  const vite=`http://127.0.0.1:${process.env.PRINT_TEST_PORT||3000}`;
  const html=`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${vite}/src/index.css"><style>body{margin:0;padding:16px;background:#0f172a}#root{max-width:980px;margin:auto}</style><div id="root"></div><script type="module">
  import Refresh from '${vite}/@react-refresh';Refresh.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;
  try{
   const R=await import('${vite}/node_modules/.vite/deps/react.js'),D=await import('${vite}/node_modules/.vite/deps/react-dom_client.js');
   const h=R.createElement||R.default.createElement,root=(D.createRoot||D.default.createRoot)(document.getElementById('root'));
   const Settings=(await import('${vite}/components/ContractSettings.tsx')).default,Panel=(await import('${vite}/components/ContractSigningPanel.tsx')).default;
   const {api}=await import('${vite}/services/api.ts'),{contractSigningApi}=await import('${vite}/services/contractSigning.ts');
   const signingModuleSource=await(await fetch('${vite}/services/contractSigning.ts')).text();
   const apiDependency=signingModuleSource.match(/from ["']([^"']*api[.]ts[^"']*)/)[1];
   window.apiForTest=(await import(new URL(apiDependency,'${vite}').href)).api;
   localStorage.setItem('token','synthetic');localStorage.setItem('user',JSON.stringify({id:'local-owner'}));
   window.sellerFixture={signature:null,revision:0,ownerId:'local-owner'};
   const fetchActual=window.fetch;
   window.fetch=async(url,options)=>{
    const text=String(url);
    if(text.endsWith('/api/data')&&window.holdData)return await new Promise(resolve=>{window.resolveStaleData=()=>resolve(Response.json({settings:{companyName:'Учебный магазин',sellerSignatureRevision:0},sales:[{id:'unchanged',totalAmount:120000,paymentPlan:[{date:'2027-01-08',amount:10000}]}],customers:[],products:[],expenses:[],accounts:[],investors:[]}));});
    if(text.includes('/contract-signing/seller-signature')){
     if(options?.method==='POST'){
      if(window.failSellerSave)return Response.json({error:'Синтетическая ошибка подписи'},{status:503});
      const input=JSON.parse(options.body);if(input.expectedRevision!==window.sellerFixture.revision)return Response.json({error:'Подпись изменена на другом устройстве'},{status:409});
      window.sellerFixture={signature:input.signature?{...input.signature,updatedAt:'2026-12-08T10:00:00Z'}:null,revision:input.expectedRevision+1,ownerId:'local-owner'};
     }
     return Response.json(structuredClone(window.sellerFixture));
    }
    if(text.includes('/integrations/whatsapp/builtin/status'))return Response.json({exists:true,loggedIn:window.connectedMock,connected:window.connectedMock,phone:'79000000000'});
    if(text.includes('/contract-signing/sales/'))return Response.json({items:[structuredClone(window.panelFixture)]});
    if(text.includes('/contract-signing/requests/')&&text.endsWith('/send')){window.roleSent=JSON.parse(options.body).signerRole;window.panelFixture.parties[1].status='signed';window.panelFixture.parties[1].signedAt='2026-12-08T10:01:00Z';window.panelFixture.status='signed';window.panelFixture.completed=true;return Response.json({delivery:{status:'sent'}});}
    return fetchActual(url,options);
   };
   document.documentElement.classList.add('dark');
   window.expandSettings=title=>{const button=Array.from(document.querySelectorAll('button[aria-expanded]')).find(b=>b.textContent.includes(title));if(button?.getAttribute('aria-expanded')==='false')button.click();};
   window.openSettings=async(connected=true,allowed=true,expand=true)=>{
    window.connectedMock=connected;
    api.waBuiltin.status=async()=>({loggedIn:connected,connected,phone:'79000000000'});
    const Wrapper=()=>{
     const [settings,setSettings]=(R.useState||R.default.useState)({companyName:'Учебный магазин',contractTemplate:'MODERN',customContractTemplates:[],whatsapp:{enabled:connected,provider:'builtin'},contractSigning:{}});
     window.settings=settings;
     return h(Settings,{appSettings:settings,user:{id:'local-owner',name:'Учебный Владелец',role:'manager'},contractTemplatesAllowed:true,whatsappAllowed:allowed,onBack:()=>{window.destination='SETTINGS'},onOpenIntegrations:()=>{window.destination='INTEGRATIONS'},onSellerSignatureSaved:result=>setSettings(prev=>({...prev,sellerSignature:result.signature,sellerSignatureRevision:result.revision,sellerSignatureOwnerId:result.ownerId})),onUpdateSettings:async next=>{if(window.failSave)throw Error('Синтетическая ошибка сохранения');setSettings(next)}});
    };
    root.render(h(Wrapper,{key:Math.random()}));
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    if(expand)for(const title of ['Моя подпись','Электронное подписание'])window.expandSettings(title);
   };
   window.inputFor=label=>Array.from(document.querySelectorAll('label')).find(l=>l.textContent.includes(label))?.querySelector('input');
   window.openPanel=()=>{
    const sale={id:'local-sale',customerId:'local-customer',type:'INSTALLMENT',productName:'Учебный товар',totalAmount:120000,downPayment:0,installments:12,paymentPlan:[],guarantorName:'Учебный Поручитель',guarantorPhone:'79000000001'};
    const data={id:'local-request',saleId:sale.id,version:1,current:true,status:'pending',hasSignatures:true,number:'TEST',expiresAt:'2026-12-10T10:00:00Z',parties:[{signerRole:'buyer',signerName:'Учебный Покупатель',status:'signed',signedAt:'2026-12-08T10:00:00Z'},{signerRole:'guarantor',signerName:'Учебный Поручитель',status:'pending',signedAt:null,url:'https://synthetic.test/sign#GUARANTOR'}]};
    window.panelFixture=data;
    contractSigningApi.status=async()=>({items:[structuredClone(data)]});
    contractSigningApi.send=async(id,role)=>{window.roleSent=role;data.parties[1].status='signed';data.parties[1].signedAt='2026-12-08T10:01:00Z';data.status='signed';data.completed=true;return {delivery:{status:'sent'}}};
    localStorage.setItem('token','synthetic');
    root.render(h(Panel,{context:{sale,sales:[sale],customers:[{id:sale.customerId,name:'Учебный Покупатель'}],user:{id:'local-owner',role:'manager'},appSettings:{companyName:'Учебный магазин',whatsapp:{enabled:true,provider:'builtin'},contractSigning:{autoSendWhatsApp:true,autoSendGuarantorWhatsApp:true}}}}));
   };
   window.openPublic=async()=>{
    const originalFetch=window.fetch;
    let signed=false;
    window.fetch=async(url,options)=>{
     if(!String(url).includes('/contract-signing/public/'))return originalFetch(url,options);
     const info={id:'public-local',saleId:'local-sale',version:1,number:'TEST',current:true,status:signed?'signed':'pending',signerRole:'guarantor',signerName:'Учебный Поручитель',customerName:'Учебный Покупатель',companyName:'Учебный магазин',originalSha256:'${hash}',signedSha256:signed?'${hash}':null,completed:false,signedAt:signed?'2026-12-08T10:00:00Z':null};
     if(String(url).includes('/document'))return new Response(Uint8Array.from(atob('${bytes.toString('base64')}'),c=>c.charCodeAt(0)),{headers:{'Content-Type':'application/pdf'}});
     if(String(url).endsWith('/review'))return Response.json({nonce:'synthetic-nonce'});
     if(String(url).endsWith('/sign')){window.signInput=JSON.parse(options.body);signed=true;info.status='signed';info.signedAt='2026-12-08T10:00:00Z';info.signedSha256='${hash}';}
     return Response.json(info);
    };
    location.hash='A'.repeat(43);const Public=(await import('${vite}/components/PublicContractSigning.tsx')).default;root.render(h(Public));
   };
   window.ready=true;
  }catch(e){window.failure=e.stack;}
  </script>`;
  server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);});await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;
  win=new BrowserWindow({show:false,width:1050,height:950,webPreferences:{backgroundThrottling:false}});
  win.webContents.session.webRequest.onBeforeRequest((d,cb)=>{const u=new URL(d.url),allowed=['127.0.0.1','localhost'].includes(u.hostname)&&[String(port),String(process.env.PRINT_TEST_PORT||3000)].includes(u.port);cb({cancel:/^(https?|wss?):/.test(u.protocol)&&!allowed});});
  const js=code=>win.webContents.executeJavaScript(code),pause=ms=>new Promise(r=>setTimeout(r,ms));
  const until=async code=>{for(let i=0;i<200;i++){if(await js(code))return;await pause(30)}throw Error('Не дождались: '+code+'; '+await js('document.body.innerText.slice(-1200)'));};
  await win.loadURL(`http://127.0.0.1:${port}/`);await until('window.ready||window.failure');assert(await js('window.ready'),await js('window.failure'));
  await js('window.openSettings(true,true,false)');await until("document.querySelectorAll('button[aria-expanded]').length===3");
  assert(await js("Array.from(document.querySelectorAll('button[aria-expanded]')).every(b=>b.getAttribute('aria-expanded')==='false'&&document.getElementById(b.getAttribute('aria-controls')).hidden)"),'Три карточки изначально свёрнуты');
  assert(await js("window.inputFor('Автоматически отправлять').getClientRects().length===0"),'Скрытые настройки не занимают место');
  const compactOutput=path.resolve('.local-documents/contract-settings-compact');fs.mkdirSync(compactOutput,{recursive:true,mode:0o700});
  win.setContentSize(390,844);await pause(100);assert(await js('document.documentElement.scrollWidth<=innerWidth+2'));
  fs.writeFileSync(path.join(compactOutput,'dark.png'),await(await win.webContents.capturePage()).toPNG());
  await js("document.documentElement.classList.remove('dark');document.body.style.background='#f8fafc'");await pause(80);fs.writeFileSync(path.join(compactOutput,'light.png'),await(await win.webContents.capturePage()).toPNG());
  await js("document.documentElement.classList.add('dark');document.body.style.background='#0f172a';window.expandSettings('Печатная форма')");await pause(80);
  assert(await js("!document.getElementById(Array.from(document.querySelectorAll('button[aria-expanded]')).find(b=>b.textContent.includes('Печатная форма')).getAttribute('aria-controls')).hidden"));
  await js("Array.from(document.querySelectorAll('button[aria-expanded]')).find(b=>b.textContent.includes('Печатная форма')).click();window.expandSettings('Моя подпись');window.expandSettings('Электронное подписание')");await pause(80);win.setContentSize(1050,950);
  console.log('PASS: три свёрнутые карточки, раскрытие и повторное сворачивание, мобильный экран в светлой и тёмной теме.');
  await js('window.openSettings(true)');await until("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Добавить подпись'&&!b.disabled)");
  await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Добавить подпись').click()");await until("!!document.querySelector('canvas[aria-label]')");
  await js("document.querySelector('canvas[aria-label]').scrollIntoView({block:'center',behavior:'instant'})");await pause(150);
  const sellerRect=await js("(()=>{const r=document.querySelector('canvas[aria-label]').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()");
  const sellerPoints=[[.1,.6],[.2,.3],[.3,.7],[.4,.3],[.5,.6],[.6,.4],[.7,.6],[.8,.4]].map(([x,y])=>({x:Math.round(sellerRect.x+x*sellerRect.w),y:Math.round(sellerRect.y+y*sellerRect.h)}));
  win.webContents.sendInputEvent({type:'mouseMove',...sellerPoints[0]});win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...sellerPoints[0]});
  for(const p of sellerPoints.slice(1)){win.webContents.sendInputEvent({type:'mouseMove',modifiers:['leftButtonDown'],...p});await pause(20)}
  win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...sellerPoints.at(-1)});
  await until("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Сохранить'&&!b.disabled)");
  await js("window.failSellerSave=true;Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Сохранить').click()");
  await until("document.body.innerText.includes('Синтетическая ошибка подписи')");assert.equal(await js('window.sellerFixture.revision'),0);
  assert(await js("!!document.querySelector('canvas[aria-label]')"),'При ошибке рисунок остаётся в редакторе');
  await until("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Сохранить'&&!b.disabled)");
  await js('window.holdData=true;window.staleSync=window.apiForTest.fetchAllData();void 0');await until('!!window.resolveStaleData');
  await js("window.failSellerSave=false;Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Сохранить').click()");await until('window.settings.sellerSignatureRevision===1');
  await js('window.resolveStaleData();window.holdData=false');const staleResult=await js('window.staleSync');assert.equal(staleResult.settings.sellerSignatureRevision,1);assert.deepEqual(staleResult.sales,[{id:'unchanged',totalAmount:120000,paymentPlan:[{date:'2027-01-08',amount:10000}]}]);
  await until("!document.querySelector('canvas[aria-label]')");assert(await js('window.settings.sellerSignature.strokes.flat().length>=6'));
  await js("window.inputFor('Использовать в договорах').click()");await until('window.settings.sellerSignatureRevision===2&&!window.settings.sellerSignature.enabled');
  await js('window.openSettings(true)');await until('window.settings.sellerSignatureRevision===2');assert(await js("!window.inputFor('Использовать в договорах').checked"),'После повторного открытия настройка восстановлена с сервера');
  await js("window.inputFor('Использовать в договорах').click()");await until('window.settings.sellerSignatureRevision===3&&window.settings.sellerSignature.enabled');
  const sellerOutput=path.resolve('.local-documents/seller-signature-preview');fs.mkdirSync(sellerOutput,{recursive:true,mode:0o700});
  win.setContentSize(390,844);await js("document.querySelector('[aria-label=\"Сохранённая подпись продавца\"]').scrollIntoView({block:'center',behavior:'instant'})");await pause(150);
  assert(await js('document.documentElement.scrollWidth<=innerWidth+2'));fs.writeFileSync(path.join(sellerOutput,'settings.png'),await(await win.webContents.capturePage()).toPNG());win.setContentSize(1050,950);
  console.log('PASS: подпись продавца — настоящий рисунок, отказ сохранения без потери черновика, повтор, превью, выключение и восстановление с сервера, тёмная мобильная тема.');
  await js('window.openSettings(false)');await until("!!window.inputFor('Автоматически отправлять')");
  assert(await js("window.inputFor('Автоматически отправлять').disabled"));assert(!await js("window.inputFor('Отправлять вручную').disabled"));assert(!await js("!!window.inputFor('Также отправлять поручителю')"));
  await js("window.inputFor('Отправлять вручную').click()");await until("window.settings.contractSigning.manualShareWhatsApp===true");
  await js('window.openSettings(true)');await until("window.inputFor('Автоматически отправлять')&&!window.inputFor('Автоматически отправлять').disabled");
  await js("window.inputFor('Автоматически отправлять').click()");await until("!!window.inputFor('Также отправлять поручителю')");
  await js("window.inputFor('Также отправлять поручителю').click()");await until('window.settings.contractSigning.autoSendGuarantorWhatsApp===true');
  const output=path.resolve('.local-documents/guarantor-signature-preview');fs.mkdirSync(output,{recursive:true,mode:0o700});
  win.setContentSize(390,844);await pause(200);assert(await js('document.documentElement.scrollWidth<=innerWidth+2'),'На мобильном экране нет горизонтального переполнения');
  await js("window.inputFor('Автоматически отправлять').closest('label').scrollIntoView({block:'center'})");await pause(100);fs.writeFileSync(path.join(output,'contract-settings.png'),await(await win.webContents.capturePage()).toPNG());
  await js("window.inputFor('Отправлять вручную').click()");await until("window.settings.contractSigning.manualShareWhatsApp===true&&!window.settings.contractSigning.autoSendWhatsApp");assert(!await js("!!window.inputFor('Также отправлять поручителю')"));
  await js("window.failSave=true;window.inputFor('Автоматически отправлять').click()");await until("document.body.innerText.includes('Синтетическая ошибка сохранения')");assert(await js('window.settings.contractSigning.manualShareWhatsApp===true'),'Ошибка сохранения не меняет режим');await js('window.failSave=false');
  await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Подключение WhatsApp')).click()");assert.equal(await js('window.destination'),'INTEGRATIONS');
  await js("document.querySelector('[aria-label=\"Назад к настройкам\"]').click()");assert.equal(await js('window.destination'),'SETTINGS');
  await js('window.openPanel()');await until("document.body.innerText.includes('Подписано 1 из 2')");assert(await js("document.body.innerText.includes('Учебный Поручитель')"));fs.writeFileSync(path.join(output,'two-signatures.png'),await(await win.webContents.capturePage()).toPNG());
  await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Отправить').click()");await until("window.roleSent==='guarantor'&& !document.body.innerText.includes('Подписано 1 из 2')");
  await js('window.openPublic()');await until("document.body.innerText.includes('Поручитель: Учебный Поручитель')");
  await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Перейти к подписи').click()");await until("document.body.innerText.includes('Подпишите договор как поручитель')");
  assert(await js("document.body.innerText.includes('условиями поручительства')"));
  await js("document.querySelector('canvas[aria-label]').scrollIntoView({block:'center',behavior:'instant'});window.pointerEvents=[];for(const type of ['pointerdown','pointermove','pointerup','pointercancel'])document.querySelector('canvas[aria-label]').addEventListener(type,event=>window.pointerEvents.push([type,event.pointerId,event.buttons,event.button,event.clientX,event.clientY]));");await pause(200);
  const rect=await js("(()=>{const r=document.querySelector('canvas[aria-label]').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()");
  const points=[[.1,.6],[.2,.3],[.3,.7],[.4,.3],[.5,.6],[.6,.4],[.7,.6],[.8,.4]].map(([x,y])=>({x:Math.round(rect.x+x*rect.w),y:Math.round(rect.y+y*rect.h)}));
  win.webContents.sendInputEvent({type:'mouseMove',...points[0]});win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...points[0]});
  for(const p of points.slice(1)){win.webContents.sendInputEvent({type:'mouseMove',modifiers:['leftButtonDown'],...p});await pause(20)}
  win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...points.at(-1)});await pause(50);
  await js("document.querySelector('input[type=checkbox]').click()");await until("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Подписать договор'&&!b.disabled)");
  await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Подписать договор').click()");await until("document.body.innerText.includes('Ваша подпись сохранена')");
  assert(await js('window.signInput.strokes.flat().length>=6&&Number.isFinite(window.signInput.signatureAspectRatio)'));
  assert(await js("document.body.innerText.includes('ожидает подписи покупателя')"));fs.writeFileSync(path.join(output,'guarantor-public.png'),await(await win.webContents.capturePage()).toPNG());
  console.log('PASS: единая страница настроек, запрет авто без подключения, ручной режим, вложенный переключатель поручителя, отказ сохранения, мобильная тема, два статуса и отправка нужной стороне.');
  console.log('PASS: поручитель видит свою роль и согласие, рисует подпись, подписывает и получает честный статус ожидания покупателя. Только локальные заглушки.');
 }catch(error){console.error(error.stack);process.exitCode=1;}
 finally{if(win&&!win.isDestroyed())win.destroy();if(server)await new Promise(r=>server.close(r));app.exit(process.exitCode||0);}
});
