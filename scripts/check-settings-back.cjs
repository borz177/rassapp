/** Настоящий App, два последовательных жеста назад; синтетические данные и локальные HTTP-заглушки. */
require('./no-paid-ai.cjs');
const {app,BrowserWindow}=require('electron');
const http=require('node:http'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'finuchet-settings-back-')));
app.whenReady().then(async()=>{
 let server,win,baselinePath;
 try{
  const vite=`http://127.0.0.1:${process.env.PRINT_TEST_PORT||3000}`;
  if(process.env.BACK_TEST_BASELINE){baselinePath=path.resolve('.local-settings-back-before.tsx');fs.writeFileSync(baselinePath,require('node:child_process').execFileSync('git',['show','HEAD:App.tsx']),{flag:'wx',mode:0o600});}
  const html=`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${vite}/src/index.css"><div id="root"></div><script type="module">
   import Refresh from '${vite}/@react-refresh';Refresh.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;
   try{
    const user={id:'synthetic-owner',name:'Учебный Владелец',email:'synthetic@example.test',role:'manager',subscription:{plan:'BUSINESS',expiresAt:'2035-01-01'},whatsapp_settings:{provider:'builtin',enabled:false}};
    const data={customers:[],sales:[],products:[],expenses:[],accounts:[],investors:[],employees:[],partnerships:[],suppliers:[],tasks:[],stockMovements:[],retailSales:[],warehouses:[],settings:{companyName:'Локальный тест',contractTemplate:'MODERN',whatsapp:user.whatsapp_settings}};
    localStorage.setItem('token','synthetic-token');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('release_notes_signing_20261207_v1:'+user.id,'1');
    const {RELEASE_NOTES_ID}=await import('${vite}/components/ReleaseNotesSheet.tsx');
    if(!${!!process.env.BACK_TEST_RELEASE})localStorage.setItem('release_notes_'+RELEASE_NOTES_ID+':'+user.id,'1');
    const actualFetch=window.fetch;window.apiCalls=[];
    window.fetch=async(input,options={})=>{
     const url=new URL(typeof input==='string'?input:input.url,location.href),p=url.pathname;
     if(p.startsWith('/api/')){
      window.apiCalls.push([p,options.method||'GET']);
      if(p==='/api/auth/me')return Response.json(user);
      if(p==='/api/data')return Response.json(data);
      if(p.endsWith('/health'))return Response.json({status:'ok'});
      if(p==='/api/watchlist/status')return Response.json({enabled:false,accepted:false,access:null});
      if(p==='/api/contract-signing/seller-signature')return Response.json({signature:null,revision:0,ownerId:user.id});
      if(p.includes('/whatsapp/builtin/status'))return Response.json({exists:false,loggedIn:false,connected:false});
      if(p.includes('/backup/settings'))return Response.json({enabled:false,frequency:'DAILY',email:user.email});
      return Response.json({items:[],messages:[],notifications:[],unreadCount:0,unread:0,count:0,enabled:false,available:false});
     }
     if(!['127.0.0.1','localhost'].includes(url.hostname))throw Error('External requests blocked');
     return actualFetch(input,options);
    };
    const {offlineStorage}=await import('${vite}/services/offlineStorage.ts');await offlineStorage.setCache('all_data',data);
    const R=await import('${vite}/node_modules/.vite/deps/react.js'),D=await import('${vite}/node_modules/.vite/deps/react-dom_client.js');
    const h=R.createElement||R.default.createElement,App=(await import('${vite}/${process.env.BACK_TEST_BASELINE?'.local-settings-back-before':'App'}.tsx')).default,Theme=(await import('${vite}/src/theme/ThemeContext.tsx')).ThemeProvider;
    (D.createRoot||D.default.createRoot)(document.getElementById('root')).render(h(R.StrictMode||R.default.StrictMode,null,h(Theme,null,h(App))));
    window.activeLayer=()=>Array.from(document.querySelectorAll('.page-push-layer')).filter(el=>el.getAttribute('aria-hidden')!=='true').at(-1);
    window.clickLabel=label=>{const scope=window.activeLayer()||document;const button=Array.from(scope.querySelectorAll('button')).find(b=>(b.textContent.trim()===label||b.getAttribute('aria-label')===label)&&b.getBoundingClientRect().width);if(!button)throw Error('Кнопка не найдена: '+label);button.click();};
    const appSource=await(await actualFetch('${vite}/${process.env.BACK_TEST_BASELINE?'.local-settings-back-before':'App'}.tsx')).text();
    const pushUrl=appSource.match(/from ["']([^"']*PagePush[.]tsx[^"']*)/)[1];window.nativeBack=(await import(new URL(pushUrl,'${vite}').href)).triggerPagePushBack;
    window.wheelBack=()=>{const el=window.activeLayer();if(!el)throw Error('Нет активного слоя');el.dispatchEvent(new WheelEvent('wheel',{deltaX:-innerWidth*.7,deltaY:0,bubbles:true,cancelable:true}));};
    window.touchBack=()=>{const el=window.activeLayer();if(!el)throw Error('Нет активного слоя');const fire=(type,x)=>{const touch=new Touch({identifier:1,target:el,clientX:x,clientY:180});el.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,touches:type==='touchend'?[]:[touch],changedTouches:[touch]}));};fire('touchstart',8);fire('touchmove',innerWidth*.7);fire('touchend',innerWidth*.7);};
    window.ready=true;
   }catch(e){window.failure=e.stack;}
  </script>`;
  server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);});await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;
  win=new BrowserWindow({show:false,width:Number(process.env.BACK_TEST_WIDTH)||390,height:Number(process.env.BACK_TEST_HEIGHT)||844,webPreferences:{backgroundThrottling:false}});
  win.webContents.session.webRequest.onBeforeRequest((d,cb)=>{const u=new URL(d.url);cb({cancel:/^(https?|wss?):/.test(u.protocol)&&(!['127.0.0.1','localhost'].includes(u.hostname)||![String(port),String(process.env.PRINT_TEST_PORT||3000)].includes(u.port))});});
  win.webContents.on('console-message',(_event,_level,message)=>{if(/Uncaught|TypeError|ErrorBoundary/.test(message))console.log('BROWSER:',message.slice(0,600));});
  const js=code=>win.webContents.executeJavaScript(code),pause=ms=>new Promise(r=>setTimeout(r,ms));
  const until=async code=>{for(let i=0;i<200;i++){if(await js(code))return;await pause(40)}throw Error('Не дождались: '+code+'; '+await js('document.body.innerText.slice(-1200)'));};
  const click=async label=>{await js(`window.clickLabel(${JSON.stringify(label)})`);await pause(100);};
  await win.loadURL(`http://127.0.0.1:${port}/`);await until('window.ready||window.failure');assert(await js('window.ready'),await js('window.failure'));
  if(process.env.BACK_TEST_RELEASE){
   await until("document.querySelector('[role=dialog]')?.innerText.includes('Ваша подпись в договоре')");
   await pause(450);assert(await js("document.querySelector('[role=dialog]').innerText.includes('Подпись поручителя')"));
   const output=path.resolve('.local-documents/release-notes-signatures',process.env.BACK_TEST_WIDTH||'');fs.mkdirSync(output,{recursive:true,mode:0o700});
   for(const dark of [false,true]){await js('document.documentElement.classList.toggle(\"dark\",'+dark+')');await pause(100);assert(await js("(()=>{const b=Array.from(document.querySelectorAll('[role=dialog] button')).find(b=>b.textContent.includes('Перейти к настройкам')),r=b.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&document.documentElement.scrollWidth<=innerWidth+2})()"),'Переход виден без прокрутки: '+JSON.stringify(await js("(()=>{const b=Array.from(document.querySelectorAll('[role=dialog] button')).find(b=>b.textContent.includes('Перейти к настройкам')),r=b.getBoundingClientRect();return {top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth}})()")));fs.writeFileSync(path.join(output,dark?'dark.png':'light.png'),await(await win.webContents.capturePage()).toPNG());}
   await js("Array.from(document.querySelectorAll('[role=dialog] button')).find(b=>b.textContent.includes('Перейти к настройкам')).click()");
   await until("!document.querySelector('[role=dialog]')&&window.activeLayer()?.querySelector('h1')?.textContent==='Договоры'");
   assert(await js("Object.keys(localStorage).some(key=>key.startsWith('release_notes_contract-signatures-20261208-v1:')&&localStorage.getItem(key)==='1')"),'Новая новость помечена прочитанной');
   await js('window.wheelBack()');await pause(600);assert(await js("window.activeLayer()?.innerText.includes('Название компании')"));
   await js('window.wheelBack()');await pause(600);assert.equal(await js("document.querySelectorAll('.page-push-layer').length"),0);
   console.log('PASS: новое окно после предыдущего обновления, две возможности, видимый переход в светлой/тёмной теме, отметка просмотра, маршрут Договоры → Настройки → исходный экран.');
   if(process.env.BACK_TEST_RELEASE_ONLY)return;
  }
  await until("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Еще')");if((Number(process.env.BACK_TEST_WIDTH)||390)<768)await click('Еще');await click('Настройки');
  await until("window.activeLayer()?.innerText.includes('Название компании')");
  if(process.env.BACK_TEST_RACE){await js('window.wheelBack()');await pause(30);}
  await js("Array.from(window.activeLayer().querySelectorAll('button')).find(b=>b.textContent.includes('Интеграции')).click()");await pause(600);
  assert(await js("!!window.activeLayer()?.innerText.includes('Интеграции')"),'Предыдущий жест не должен закрыть фоновую страницу после перехода');
  await js('window.'+(process.env.BACK_TEST_TOUCH?'touchBack':'wheelBack')+'()');await pause(Number(process.env.BACK_TEST_PAUSE)||600);
  await js('window.'+(process.env.BACK_TEST_TOUCH?'touchBack':'wheelBack')+'()');await pause(Number(process.env.BACK_TEST_PAUSE)||600);
  assert.equal(await js("document.querySelectorAll('.page-push-layer').length"),0,'После двух свайпов вернулись в «Еще» без зависшего слоя');
  console.log('PASS: два свайпа назад через настоящие Интеграции и Настройки.');
  if(!process.env.BACK_TEST_BASELINE){
   const settings=async()=>{await click('Настройки');await until("window.activeLayer()?.innerText.includes('Название компании')");await pause(100);};
   const integrations=async()=>{await js("Array.from(window.activeLayer().querySelectorAll('button')).find(b=>b.textContent.includes('Интеграции')).click()");await until("window.activeLayer()?.innerText.includes('Интеграции')");await pause(100);};
   const back=async(kind='wheel')=>{await js(kind==='native'?'window.nativeBack()':kind==='button'?"window.activeLayer().querySelector('button').click()":'window.'+(kind==='touch'?'touchBack':'wheelBack')+'()');await pause(520);};
   const root=async()=>assert.equal(await js("document.querySelectorAll('.page-push-layer').length"),0,'Корневой раздел остаётся доступен');
   for(const kind of ['touch','wheel','button']){await settings();await integrations();await back(kind);assert(await js("window.activeLayer()?.innerText.includes('Название компании')"));await back();await root();}
   await settings();await integrations();
   await js("Array.from(window.activeLayer().querySelectorAll('button')).find(b=>b.textContent.includes('Подписание договоров')).click()");await until("window.activeLayer()?.querySelector('h1')?.textContent==='Договоры'");await pause(100);
   await back('native');assert(await js("window.activeLayer()?.innerText.includes('Интеграции')"));await back('native');await back('native');await root();
   await settings();await js("Array.from(window.activeLayer().querySelectorAll('button')).find(b=>b.textContent.trim().startsWith('Договоры')).click()");await until("window.activeLayer()?.querySelector('h1')?.textContent==='Договоры'");
   await js("Array.from(window.activeLayer().querySelectorAll('button')).find(b=>b.textContent.includes('Подключение WhatsApp')).click()");await until("window.activeLayer()?.innerText.includes('Интеграции')");await pause(100);
   await back();assert(await js("window.activeLayer()?.querySelector('h1')?.textContent==='Договоры'"));await back();await back();await root();
   await settings();await integrations();await js('window.wheelBack()');await pause(180);await js('window.wheelBack()');await pause(450);
   assert(await js("window.activeLayer()?.innerText.includes('Название компании')&&Math.abs(window.activeLayer().getBoundingClientRect().x-(innerWidth>=768?256:0))<2"),'Быстрый повтор не оставляет страницу за экраном');await back();await root();
   await settings();await js("window.activeLayer().dispatchEvent(new WheelEvent('wheel',{deltaX:-12,deltaY:0,bubbles:true,cancelable:true}))");await pause(650);await back();await root();
   console.log('PASS: повторные открытия, тачпад, касания, кнопка, быстрый повтор, отменённый жест и обе цепочки через «Договоры».');
  }

 }catch(error){console.error(error.stack);process.exitCode=1;}
 finally{if(baselinePath)fs.rmSync(baselinePath,{force:true});if(win&&!win.isDestroyed())win.destroy();if(server)await new Promise(r=>server.close(r));app.exit(process.exitCode||0);}
});
