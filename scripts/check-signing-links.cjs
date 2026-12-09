/** После npm run build: env -u ELECTRON_RUN_AS_NODE electron scripts/check-signing-links.cjs
 * Настоящий публичный вход сборки, синтетический PDF и локальная заглушка API. */
require('./no-paid-ai.cjs');
const {app,BrowserWindow}=require('electron');
const {PDFDocument}=require('../server/node_modules/pdf-lib');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'finuchet-signing-links-')));
app.whenReady().then(async()=>{
 let server,win,current;
 try{
  const dist=path.resolve('dist'),pdf=await PDFDocument.create();pdf.addPage([595,842]).drawText('SYNTHETIC CONTRACT 0042');
  const bytes=Buffer.from(await pdf.save()),hash=crypto.createHash('sha256').update(bytes).digest('hex');
  const info=()=>({id:'synthetic',saleId:'synthetic-sale',number:'0042',version:1,status:current.signed?'signed':'pending',current:true,companyName:'Учебный магазин',customerName:'Учебный покупатель',signerRole:current.role,signerName:current.role==='guarantor'?'Учебный поручитель':'Учебный покупатель',originalSha256:hash,signedSha256:current.signed?hash:null,completed:current.signed,signedAt:current.signed?new Date().toISOString():null});
  server=http.createServer(async(req,res)=>{
   try{
    const url=new URL(req.url,'http://127.0.0.1');
    if(url.pathname.startsWith('/api/')){
     current.calls.push({path:req.url,authorization:req.headers.authorization});
     if(req.headers.authorization!=='Bearer '+current.token){res.writeHead(404);res.end('{}');return;}
     const json=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};
     if(url.pathname.endsWith('/info'))return json(info());
     if(url.pathname.endsWith('/document')){res.setHeader('Content-Type','application/pdf');res.end(bytes);return;}
     if(url.pathname.endsWith('/review'))return json({nonce:'synthetic-nonce'});
     if(url.pathname.endsWith('/sign')){
      let raw='';for await(const chunk of req)raw+=chunk;current.proof=JSON.parse(raw);current.signed=true;return json(info());
     }
     res.writeHead(404);res.end('{}');return;
    }
    current.paths.push(url.pathname);
    if(url.pathname==='/__worker_test'){
     res.setHeader('Content-Type','text/html');res.end('<script>navigator.serviceWorker.register("/sw.js").then(()=>navigator.serviceWorker.ready).then(()=>window.workerReady=true)</script>');return;
    }
    if(['/s','/s/','/sign','/sign/'].includes(url.pathname))current.networkNavigation=true;
    const file=['/s','/s/','/sign','/sign/'].includes(url.pathname)?path.join(dist,'index.html'):path.resolve(dist,'.'+url.pathname);
    if(!file.startsWith(dist+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
    const mime={'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json','.woff2':'font/woff2'};
    res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');
    let data=fs.readFileSync(file);
    // В приложении localhost использует :5000; тест направляет этот API в свою заглушку.
    if(file.endsWith('index.html'))data=data.toString().replace('<head>',`<head><script>const actualFetch=window.fetch;window.fetch=(input,options)=>{const u=new URL(typeof input==='string'?input:input.url,location.href);return actualFetch(u.hostname==='127.0.0.1'&&u.port==='5000'&&u.pathname.startsWith('/api/contract-signing/')?location.origin+u.pathname+u.search:input,options);};</script>`);
    res.end(data);
   }catch(error){res.writeHead(500);res.end();console.error(error.message);}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
  win=new BrowserWindow({show:false,width:390,height:844,webPreferences:{backgroundThrottling:false}});
  win.webContents.on('console-message',event=>{if(/Uncaught|TypeError|Error:/.test(event.message))console.error('BROWSER:',event.message);});
  win.webContents.session.webRequest.onBeforeRequest((d,cb)=>{const u=new URL(d.url);cb({cancel:/^(https?|wss?):/.test(u.protocol)&&(u.hostname!=='127.0.0.1'||u.port!==String(port))});});
  const js=code=>win.webContents.executeJavaScript(code),pause=ms=>new Promise(r=>setTimeout(r,ms));
  const until=async code=>{for(let n=0;n<150;n++){if(await js(code))return;await pause(40);}throw Error('Не дождались: '+code+'; '+await js('document.body.innerText'));};
  const click=label=>js(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`);
  current={token:'',calls:[],paths:[]};await win.loadURL(`http://127.0.0.1:${port}/__worker_test`);
  await until('window.workerReady&&!!navigator.serviceWorker.controller');
  for(const [route,size,role] of [['/s',16,'buyer'],['/s/',16,'guarantor'],['/sign',32,'buyer'],['/sign/',32,'guarantor']]){
   current={token:crypto.randomBytes(size).toString('base64url'),role,calls:[],paths:[],signed:false};
   await win.loadURL(`http://127.0.0.1:${port}${route}#${current.token}`);
   await until("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Перейти к подписи'&&!b.disabled)");
   assert(await js('!!navigator.serviceWorker.controller'));assert(current.networkNavigation,'Страница подписи идёт из сети даже при активном офлайн-кэше');
   assert.equal(await js('document.title'),'Подписание договора — FinUchet');
   await click('Перейти к подписи');await until("!!document.querySelector('canvas[aria-label^=Нарисуйте]')");
   assert.equal(await js("document.querySelector('#signing-stage-heading').textContent"),role==='guarantor'?'Подпишите договор как поручитель':'Подпишите договор');
   await js("(()=>{const c=document.querySelector('canvas[aria-label^=Нарисуйте]'),r=c.getBoundingClientRect();c.setPointerCapture=()=>{};const fire=(type,x,y)=>c.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:1,button:0,clientX:r.left+x*r.width,clientY:r.top+y*r.height}));fire('pointerdown',.1,.5);for(let n=1;n<9;n++)fire('pointermove',.1+n*.08,n%2?.3:.6);fire('pointerup',.8,.5);document.querySelector('input[type=checkbox]').click();})()");
   await until("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Подписать договор'&&!b.disabled)");await click('Подписать договор');
   await until("document.querySelector('#signing-stage-heading')?.textContent==='Договор подписан'&&!!document.querySelector('a[download]')");
   assert.equal(current.proof.nonce,'synthetic-nonce');assert.equal(current.proof.documentHash,hash);assert.equal(current.proof.consent,true);assert(current.proof.strokes[0].length>=6);
   assert(current.calls.every(c=>c.authorization==='Bearer '+current.token&&!c.path.includes(current.token)));
   assert(current.calls.every(c=>c.path.startsWith('/api/contract-signing/public/')),'Нет обращений к данным владельца');
  }
  current={token:'a'.repeat(21),role:'buyer',calls:[],paths:[]};await win.loadURL(`http://127.0.0.1:${port}/s#${current.token}`);await until("document.querySelector('[role=alert]')?.innerText.includes('В ссылке нет доступа')");assert.equal(current.calls.length,0);
  console.log('PASS: built /s and /sign entries bypass active service worker cache; buyer/guarantor; PDF, consent and signing; token only in Authorization; invalid link rejected; no owner API or external requests.');
 }catch(error){console.error(error.stack);if(win&&!win.isDestroyed())console.error(await win.webContents.executeJavaScript('document.body.innerText'));process.exitCode=1;}
 finally{if(win&&!win.isDestroyed())win.destroy();if(server)await new Promise(r=>server.close(r));app.exit(process.exitCode||0);}
});
