/** Реальные HTML → PDF → серверная подпись → PDF.js; только синтетические данные. */
require('./no-paid-ai.cjs');
const {app,BrowserWindow}=require('electron');
const {PDFDocument}=require('../server/node_modules/pdf-lib');
const {signedPdf}=require('../server/contractSigning/pdf');
const http=require('node:http'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const userData=fs.mkdtempSync(path.join(os.tmpdir(),'finuchet-buyer-field-'));
app.setPath('userData',userData);
app.whenReady().then(async()=>{
 let server,win;
 try{
  const vite=`http://127.0.0.1:${process.env.PRINT_TEST_PORT||3000}`;
  const html=`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${vite}/src/index.css"><div id="root"></div><script type="module">
  import Refresh from '${vite}/@react-refresh';Refresh.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;
  try{
   const P=await import('${vite}/src/contractPdf.ts'),T=await import('${vite}/src/contractTemplates.ts'),C=await import('${vite}/shared/contractTemplate.js');
   window.modules={P,T,C};
   window.make=async(kind,long=false,seller=false)=>{
    let data=T.sampleContractData('Учебный магазин','79000000000'),template=kind;
    data.customerName=long?'Учебный Длиннофамильный Проверочный Покупатель Для Переноса Строк':data.customerName;
    if(kind==='CUSTOM'){
     const layout=C.starterLayout();
     layout.blocks=layout.blocks.filter(b=>b.type!=='signatures');
     layout.blocks.push({type:'pagebreak'},{type:'text',text:'Отдельная страница подписей'}, {type:'signatures',items:['Получатель','Поставщик','Поручитель'],buyerIndex:0});
     const personal=C.normalizeTemplate({id:'ct_'+'a'.repeat(32),name:'Учебный шаблон',fontFamily:'serif',fontSize:12,createdAt:'2026-12-08T00:00:00Z',layout});
     data.customTemplate=personal;template='CUSTOM:'+personal.id;
    }
    if(seller)data.sellerSignature={strokes:[[[.1,.6],[.2,.3],[.3,.7],[.4,.3],[.5,.6],[.6,.4],[.7,.6],[.8,.4]]],aspectRatio:3,enabled:true};
    const remove=Element.prototype.remove;window.sellerBoxes=[];
    Element.prototype.remove=function(){
     if(this.ownerDocument===document&&this.parentElement===document.body&&this.classList.contains('contract-sheet')&&this.querySelector('[data-seller-signature]')){
      const pages=Array.from(this.querySelectorAll('.custom-pdf-page')),sheets=pages.length?pages:[this];
      sheets.forEach((sheet,page)=>{
       const r=sheet.getBoundingClientRect();let width=210,height=210*r.height/r.width;if(height>297){height=297;width=297*r.width/r.height;}
       for(const el of sheet.querySelectorAll('[data-seller-signature]')){const b=el.getBoundingClientRect();window.sellerBoxes.push({page,x:pages.length?(b.left-r.left)/r.width:((210-width)/2+(b.left-r.left)/r.width*width)/210,y:pages.length?(b.top-r.top)/r.height:(b.top-r.top)/r.height*height/297,width:pages.length?b.width/r.width:b.width/r.width*width/210,height:pages.length?b.height/r.height:b.height/r.height*height/297});}
      });
     }
     return remove.call(this);
    };
    let blob;try{blob=await P.contractPdfBlob(template,data,'Учебный договор');}finally{Element.prototype.remove=remove;}
    return await new Promise(resolve=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.readAsDataURL(blob)});
   };
   const pdfjs=await import('${vite}/node_modules/.vite/deps/pdfjs-dist_legacy_build_pdf__mjs.js');
   pdfjs.GlobalWorkerOptions.workerSrc='${vite}/node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs';
   window.compare=async(before,after,boxes)=>{
    const load=base64=>pdfjs.getDocument({data:Uint8Array.from(atob(base64),c=>c.charCodeAt(0))}).promise;
    const a=await load(before),b=await load(after),stats=[];
    for(let n=1;n<=a.numPages;n++){
     const render=async doc=>{const page=await doc.getPage(n),v=page.getViewport({scale:1.5}),canvas=document.createElement('canvas');canvas.width=Math.ceil(v.width);canvas.height=Math.ceil(v.height);await page.render({canvas,viewport:v}).promise;return canvas;};
     const x=await render(a),y=await render(b),old=x.getContext('2d').getImageData(0,0,x.width,x.height).data,now=y.getContext('2d').getImageData(0,0,y.width,y.height).data;
     let changed=0,outside=0;
     const targets=boxes.filter(box=>box.page===n-1),ink=targets.map(t=>({role:t.role||'buyer',pixels:0}));
     for(let pixel=0;pixel<x.width*x.height;pixel++)if([0,1,2].some(c=>Math.abs(old[pixel*4+c]-now[pixel*4+c])>15)){
      changed++;const px=pixel%x.width,py=Math.floor(pixel/x.width);
      targets.forEach((t,i)=>{if(px>=t.x*x.width-3&&px<=(t.x+t.width)*x.width+3&&py>=t.y*x.height-3&&py<=(t.y+t.height)*x.height+3)ink[i].pixels++});
      if(!targets.some(t=>px>=t.x*x.width-3&&px<=(t.x+t.width)*x.width+3&&py>=t.y*x.height-3&&py<=(t.y+t.height)*x.height+3))outside++;
     }
     stats.push({page:n,changed,outside,ink});
     if(targets.length){document.body.append(y);y.style.cssText='max-width:760px;background:white;margin:20px auto;display:block';}
    }
    const pages=[a.numPages,b.numPages];await a.cleanup?.();await b.cleanup?.();return {pages,stats};
   };
   window.openEditor=async()=>{
    const R=await import('${vite}/node_modules/.vite/deps/react.js'),D=await import('${vite}/node_modules/.vite/deps/react-dom_client.js'),Editor=(await import('${vite}/components/CustomContractTemplateEditor.tsx')).default;
    const layout=C.starterLayout();layout.blocks.find(b=>b.type==='signatures').items=['Продавец','Получатель','Гарант'];
    const initial=C.normalizeTemplate({id:'ct_'+'b'.repeat(32),name:'Учебный шаблон',fontFamily:'serif',fontSize:12,createdAt:'2026-12-08T00:00:00Z',layout});
    document.documentElement.classList.add('dark');
    window.reactRoot=(D.createRoot||D.default.createRoot)(document.getElementById('root'));window.reactRoot.render((R.createElement||R.default.createElement)(Editor,{initial,companyName:'Учебный магазин',sellerPhone:'79000000000',onClose:()=>{},onSave:async value=>{window.savedTemplate=value;}}));
   };
   window.ready=true;
  }catch(e){window.failure=e.stack;}
  </script>`;
  server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(html);});await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;
  win=new BrowserWindow({show:false,width:1100,height:950,webPreferences:{backgroundThrottling:false}});
  win.webContents.session.webRequest.onBeforeRequest((d,cb)=>{const u=new URL(d.url),allowed=['127.0.0.1','localhost'].includes(u.hostname)&&[String(port),String(process.env.PRINT_TEST_PORT||3000)].includes(u.port);cb({cancel:/^(https?|wss?):/.test(u.protocol)&&!allowed});});
  const js=code=>win.webContents.executeJavaScript(code),pause=ms=>new Promise(r=>setTimeout(r,ms));
  await win.loadURL(`http://127.0.0.1:${port}/`);
  for(let i=0;i<200&&!await js('window.ready||window.failure');i++)await pause(50);
  assert(await js('window.ready'),await js('window.failure||"Не загрузились модули"'));
  const {signaturePlacementsFromKeywords}=await import('../shared/signaturePlacement.js');
  const output=path.resolve('.local-documents/seller-signature-preview');fs.mkdirSync(output,{recursive:true,mode:0o700});
  const proof={id:'synthetic-proof',version:1,number:'TEST',customerName:'Учебный Покупатель',companyName:'Учебный магазин',signedAt:'2026-12-08T10:00:00Z',originalSha256:'0'.repeat(64),consent:'Я ознакомился с договором и согласен с его условиями.',strokes:[[[.1,.6],[.15,.3],[.2,.7],[.3,.3],[.4,.6],[.55,.4],[.65,.55],[.8,.4]]],signatureAspectRatio:3};
  for(const [kind,long]of [['MODERN',false],['MODERN',true],['CLASSIC',false],['CLASSIC',true],['CUSTOM',true]]){
   const unsigned=await js(`window.make(${JSON.stringify(kind)},${long})`),base64=await js(`window.make(${JSON.stringify(kind)},${long},true)`),original=Buffer.from(base64,'base64'),doc=await PDFDocument.load(original),boxes=signaturePlacementsFromKeywords(doc.getKeywords(),doc.getPageCount());
   const sellerBoxes=await js('window.sellerBoxes');assert.equal(sellerBoxes.length,1,kind+': поле продавца найдено');
   const sellerResult=await js(`window.compare(${JSON.stringify(unsigned)},${JSON.stringify(base64)},${JSON.stringify(sellerBoxes)})`);
   assert(sellerResult.stats.every(r=>r.outside===0),kind+': суммы, график и текст вне подписи не изменились');assert(sellerResult.stats.some(r=>r.changed>15),kind+': подпись продавца видна в PDF');
   assert.equal(boxes.length,2,kind+': отдельные поля покупателя и поручителя');assert.equal(boxes.filter(b=>b.role==='buyer').length,1);assert.equal(boxes.filter(b=>b.role==='guarantor').length,1);if(kind==='CUSTOM')assert(boxes[0].page>0,'Личное поле на следующей странице');
   const buyerOnly=await signedPdf(original,proof);
   const partial=await js(`window.compare(${JSON.stringify(base64)},${JSON.stringify(buyerOnly.toString('base64'))},${JSON.stringify(boxes.filter(b=>b.role==='buyer'))})`);assert(partial.stats.every(r=>r.outside===0),'Первая подпись не попадает в поле поручителя');
   const signed=await signedPdf(original,{...proof,additionalSignatures:[{...proof,signerRole:'guarantor',signerName:'Учебный Поручитель',strokes:[[[.1,.2],[.2,.65],[.3,.3],[.4,.7],[.5,.4],[.65,.6],[.75,.25],[.85,.5]]]}]}),result=await js(`window.compare(${JSON.stringify(base64)},${JSON.stringify(signed.toString('base64'))},${JSON.stringify(boxes)})`);
   assert.equal(result.pages[1],result.pages[0]+2);
   for(const row of result.stats){assert.equal(row.outside,0,kind+': изменились пиксели вне поля');if(boxes.some(b=>b.page===row.page-1))assert(row.changed>15,kind+': подпись не видна');else assert.equal(row.changed,0);}
   for(const row of result.stats)for(const part of row.ink)assert(part.pixels>15,kind+': не видна подпись '+part.role);
   const name=kind+(long?'-long':'');fs.writeFileSync(path.join(output,name+'-original.pdf'),original);fs.writeFileSync(path.join(output,name+'-signed.pdf'),signed);
   console.log(JSON.stringify({kind,long,boxes,result}));
  }
  fs.writeFileSync(path.join(output,'preview.png'),await(await win.webContents.capturePage()).toPNG());
  await js('window.openEditor()');
  for(let i=0;i<100&&!await js("Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Выбрать поле покупателя')");i++)await pause(50);
  assert(await js("Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Выбрать поле покупателя')"),'Редактор объясняет отсутствие поля');
  await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Выбрать поле покупателя').click()");await pause(550);
  assert(await js("(()=>{const label=Array.from(document.querySelectorAll('label')).find(l=>l.textContent.includes('Электронная подпись покупателя'));const r=label.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()"),'Редактор прокрутился к полю подписи');
  await js("(()=>{const label=Array.from(document.querySelectorAll('label')).find(l=>l.textContent.includes('Электронная подпись покупателя'));const select=label.querySelector('select');select.value='1';select.dispatchEvent(new Event('change',{bubbles:true}));})()");await pause(100);
  assert(await js("document.body.innerText.includes('Подпись по ссылке появится над линией «Получатель»')"));
  await js("(()=>{const label=Array.from(document.querySelectorAll('label')).find(l=>l.textContent.includes('Электронная подпись поручителя'));const select=label.querySelector('select');select.value='2';select.dispatchEvent(new Event('change',{bubbles:true}));})()");await pause(100);
  fs.writeFileSync(path.join(output,'editor.png'),await(await win.webContents.capturePage()).toPNG());
  await js("document.querySelector('form').requestSubmit()");
  for(let i=0;i<100&&!await js('!!window.savedTemplate');i++)await pause(20);
  assert.equal(await js("window.savedTemplate?.layout.blocks.find(b=>b.type==='signatures').buyerIndex"),1,'Выбор личного поля сохранился');
  assert.equal(await js("window.savedTemplate?.layout.blocks.find(b=>b.type==='signatures').guarantorIndex"),2);
  console.log('PASS: подпись продавца видна в PDF каждой формы; все пиксели вне её поля, включая суммы и график, совпадают с PDF без подписи.');
  console.log('PASS: оба встроенных шаблона, длинные ФИО и личное поле на другой странице; каждая подпись видна в своём поле, остальные пиксели не изменились.');
  console.log('PASS: редактор личного шаблона в тёмной теме — подсказка, выбор нестандартного поля и сохранение новой версии.');
 }catch(error){console.error(error.stack);process.exitCode=1;}
 finally{if(win&&!win.isDestroyed())win.destroy();if(server)await new Promise(r=>server.close(r));app.exit(process.exitCode||0);}
});
