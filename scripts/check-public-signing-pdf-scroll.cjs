/** Регрессия PDF: синтетические страницы, обрывы рендера при resize, без API/личных данных. */
require('./no-paid-ai.cjs');
const {app,BrowserWindow}=require('electron');
const {PDFDocument,rgb}=require('../server/node_modules/pdf-lib');
const http=require('node:http'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'finuchet-pdf-scroll-')));
app.whenReady().then(async()=>{
 let server,win;
 try{
  const pdf=await PDFDocument.create();
  for(let n=1;n<=2;n++){const page=pdf.addPage([595,842]);page.drawRectangle({x:0,y:0,width:595,height:842,color:rgb(.9,.95,1)});page.drawText('SYNTHETIC CONTRACT '+n,{x:40,y:790,size:20});}
  const bytes=Buffer.from(await pdf.save()).toString('base64'),vite=`http://127.0.0.1:${process.env.PRINT_TEST_PORT||3000}`;
  const module=process.env.SIGNING_VIEWER_TEST_MODULE||'/components/PublicSigningPdfViewer.tsx';
  const html=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${vite}/src/index.css"><div id="root"></div><script type="module">
   import Refresh from '${vite}/@react-refresh';Refresh.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;
   const R=await import('${vite}/node_modules/.vite/deps/react.js'),D=await import('${vite}/node_modules/.vite/deps/react-dom_client.js'),Viewer=(await import('${vite}${module}')).default;
   const blob=new Blob([Uint8Array.from(atob('${bytes}'),c=>c.charCodeAt(0))],{type:'application/pdf'}),read=blob.arrayBuffer.bind(blob);window.documentReads=0;blob.arrayBuffer=()=>{window.documentReads++;return read()};
   (D.createRoot||D.default.createRoot)(document.getElementById('root')).render((R.createElement||R.default.createElement)(R.StrictMode||R.default.StrictMode,null,(R.createElement||R.default.createElement)(Viewer,{blob,number:'TEST'})));
  </script>`;
  server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(html);});await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;
  win=new BrowserWindow({show:false,width:390,height:844,webPreferences:{backgroundThrottling:false}});
  win.webContents.session.webRequest.onBeforeRequest((d,cb)=>{
   const u=new URL(d.url),allowed=['127.0.0.1','localhost'].includes(u.hostname)&&[String(port),String(process.env.PRINT_TEST_PORT||3000)].includes(u.port);
   cb({cancel:/^(https?|wss?):/.test(u.protocol)&&!allowed});
  });
  const js=code=>win.webContents.executeJavaScript(code),pause=ms=>new Promise(r=>setTimeout(r,ms));
  const ready=async()=>{for(let i=0;i<200;i++){if(await js("document.querySelector('[aria-busy]')?.getAttribute('aria-busy')==='false'&&document.querySelector('canvas')?.width>1"))return;await pause(50)}throw Error('PDF not ready: '+await js('document.body.innerText'))};
  await win.loadURL(`http://127.0.0.1:${port}/`);await ready();
  await js(`window.readerReads=window.documentReads;window.loaderReappeared=0;window.blankFrames=0;window.watchFrames=true;
   window.readerObserver=new MutationObserver(records=>{for(const r of records)for(const n of r.addedNodes)if(n.nodeType===1&&n.textContent.includes('Подготавливаем просмотр'))window.loaderReappeared++;});window.readerObserver.observe(document.getElementById('root'),{subtree:true,childList:true});
   function sample(){const c=document.querySelector('canvas');if(c?.width>1&&getComputedStyle(c).visibility==='visible'&&c.getContext('2d').getImageData(Math.floor(c.width/2),Math.floor(c.height/2),1,1).data[3]===0)window.blankFrames++;if(window.watchFrames)requestAnimationFrame(sample)}requestAnimationFrame(sample);void 0;`);
  for(const height of [780,820,760,844]){win.setContentSize(390,height);await pause(100);await ready();}
  await js("document.querySelector('button[aria-label=\"Увеличить договор\"]').click()");await pause(50);await ready();
  await js("document.querySelector('button[aria-label=\"Увеличить договор\"]').click()");await pause(50);await ready();
  await js("window.reader=document.querySelector('[aria-busy]');window.reader.scrollTo(40,100);window.outer=document.createElement('div');window.outer.style.height='1200px';document.body.append(window.outer);void 0;");
  const canvasBefore=await js("(()=>{const c=document.querySelector('canvas');return {w:c.width,h:c.height,top:window.reader.scrollTop,left:window.reader.scrollLeft}})()");
  for(const y of [80,160,40,120,0]){await js(`window.scrollTo(0,${y});window.dispatchEvent(new Event('resize'));void 0;`);await pause(50);}
  const canvasAfter=await js("(()=>{const c=document.querySelector('canvas');return {w:c.width,h:c.height,top:window.reader.scrollTop,left:window.reader.scrollLeft}})()");assert.deepEqual(canvasAfter,canvasBefore,'Scroll changed page, zoom or position');
  for(const height of [420,440,430]){await js(`window.reader.style.height='${height}px';void 0;`);await pause(80);await ready();assert.equal(await js('window.reader.scrollTop'),100);}
  assert.equal(await js('window.loaderReappeared'),0,'Loader reappeared during scroll/resize/zoom');
  assert.equal(await js('window.blankFrames'),0,'Previously painted PDF disappeared during rerender');assert.equal(await js('window.documentReads'),await js('window.readerReads'),'PDF reparsed');
  await js('window.watchFrames=false;window.readerObserver.disconnect();void 0;');
  await js("document.querySelector('button[aria-label=\"Показать весь лист\"]').click()");await pause(80);await ready();
  const fit=await js("(()=>{const a=window.reader.getBoundingClientRect(),c=document.querySelector('canvas').getBoundingClientRect();return c.width<=a.width&&c.height<=a.height})()");assert(fit);
  await js("document.querySelector('button[aria-label=\"Следующая страница\"]').click()");await pause(80);await ready();assert((await js('document.body.innerText')).includes('2 / 2'));
  console.log('PASS PDF stays visible during viewport resize, internal/outer scroll and zoom; no repeated preparation overlay or PDF reload; zoom/scroll preserved; fit reset and pagination work; synthetic data only');
 }catch(error){console.error(error.stack);process.exitCode=1;}
 finally{if(win&&!win.isDestroyed())win.destroy();if(server)await new Promise(r=>server.close(r));app.exit(process.exitCode||0);}
});
