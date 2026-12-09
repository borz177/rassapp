/** Пул → формы денег: настоящий App, синтетические данные, только локальные заглушки. */
require('./no-paid-ai.cjs');
const {app,BrowserWindow}=require('electron');
const http=require('node:http'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'finuchet-pool-money-')));
app.whenReady().then(async()=>{
 let server,win;
 try{
  const vite=`http://127.0.0.1:${process.env.PRINT_TEST_PORT||3000}`;

  const html=`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${vite}/src/index.css"><div id="root"></div><script type="module">
   import Refresh from '${vite}/@react-refresh';Refresh.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;
   try{
    const user={id:'synthetic-owner',name:'Учебный Владелец',email:'synthetic@example.test',role:'manager',subscription:{plan:'BUSINESS',expiresAt:'2035-01-01'},whatsapp_settings:{provider:'builtin',enabled:false}};
    const investor={id:'i',name:'Учебный инвестор',initialAmount:100000,profitPercentage:60,joinedDate:'2026-01-01'};
    const terms={date:'2026-11-01',members:{i:{rate:60,disposition:'PAYABLE'}},managerShareSplit:[]};
    const pool={id:'pool',userId:user.id,name:'Учебный пул',type:'POOL',poolMemberIds:['i'],initialBalance:25000,poolAccounting:{version:1,startMonth:'2026-11',openingTerms:terms,terms:[terms],closed:[],requests:[],reinvestments:[],excludedSaleIds:[],revision:1}};
    const data={customers:[],sales:[],products:[],expenses:[],accounts:[{id:'personal',userId:user.id,name:'Другой счёт',type:'INVESTOR',ownerId:'i',initialBalance:10000},pool],investors:[investor],employees:[],partnerships:[],suppliers:[],tasks:[],stockMovements:[],retailSales:[],warehouses:[],settings:{companyName:'Локальный тест',contractTemplate:'MODERN',whatsapp:user.whatsapp_settings}};
    window.alerts=[];window.alert=message=>window.alerts.push(String(message));
    let cash=25000;const savedRequests=new Map();window.capitalWrites=0;
    const poolSnapshot=()=>({account:pool,investors:[investor],cash,reports:[],historicalContracts:[],settlementIssues:[],balances:{investors:{i:{earned:15000,confirmed:10000,pending:5000,paid:0,reinvested:0,available:15000}},manager:{earned:7000,pending:2000,confirmed:5000,paid:0,other:0,available:7000}}});
    localStorage.setItem('token','synthetic-token');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('release_notes_signing_20261207_v1:'+user.id,'1');
    const {RELEASE_NOTES_ID}=await import('${vite}/components/ReleaseNotesSheet.tsx');
    localStorage.setItem('release_notes_'+RELEASE_NOTES_ID+':'+user.id,'1');
    const actualFetch=window.fetch;window.apiCalls=[];
    window.fetch=async(input,options={})=>{
     const url=new URL(typeof input==='string'?input:input.url,location.href),p=url.pathname;
     if(p.startsWith('/api/')){
      const body=options.body?JSON.parse(options.body):null;window.apiCalls.push([p,options.method||'GET',body]);
      if(p==='/api/pools/pool/capital'){
        if(savedRequests.has(body.requestId))return Response.json({...savedRequests.get(body.requestId),replayed:true});
        const delta=body.kind==='DEPOSIT'?body.amount:-body.amount;investor.initialAmount+=delta;cash+=delta;pool.poolAccounting.revision++;window.capitalWrites++;
        const result=structuredClone({...poolSnapshot(),changed:{accounts:[pool],investors:[investor],sales:[],expenses:[]}});savedRequests.set(body.requestId,result);
        if(window.failCapital){window.failCapital=false;return Response.json({msg:'Учебный обрыв связи'},{status:503});}
        return Response.json(result);
      }
      if(p==='/api/pools/pool'){
        if(window.failPoolRead){return Response.json({msg:'Учебный расчёт недоступен'},{status:503});}
        return Response.json(poolSnapshot());
      }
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
    const h=R.createElement||R.default.createElement,App=(await import('${vite}/App.tsx')).default,Theme=(await import('${vite}/src/theme/ThemeContext.tsx')).ThemeProvider;
    (D.createRoot||D.default.createRoot)(document.getElementById('root')).render(h(R.StrictMode||R.default.StrictMode,null,h(Theme,null,h(App))));
    window.activeLayer=()=>Array.from(document.querySelectorAll('.page-push-layer')).filter(el=>el.getAttribute('aria-hidden')!=='true').at(-1);
    window.clickLabel=label=>{const scope=window.activeLayer()||document;const button=Array.from(scope.querySelectorAll('button')).find(b=>(b.textContent.trim()===label||b.getAttribute('aria-label')===label)&&b.getBoundingClientRect().width);if(!button)throw Error('Кнопка не найдена: '+label);button.click();};
    const appSource=await(await actualFetch('${vite}/App.tsx')).text();
    const pushUrl=appSource.match(/from ["']([^"']*PagePush[.]tsx[^"']*)/)[1];window.nativeBack=(await import(new URL(pushUrl,'${vite}').href)).triggerPagePushBack;
    window.setField=(selector,value)=>{const el=window.activeLayer().querySelector(selector);if(!el)throw Error('Missing field '+selector);const proto=el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
    window.clickText=text=>{const buttons=Array.from(document.querySelectorAll('button')).filter(el=>!el.closest('[inert],[aria-hidden=true]')&&el.getBoundingClientRect().width);const el=buttons.filter(el=>el.textContent.trim()===text).at(-1)||buttons.filter(el=>el.textContent.trim().startsWith(text)).at(-1);if(!el)throw Error('Missing button '+text);el.click();};
    window.ready=true;
   }catch(e){window.failure=e.stack;}
  </script>`;
  server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html);});await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;
  win=new BrowserWindow({show:false,width:Number(process.env.POOL_TEST_WIDTH)||390,height:Number(process.env.POOL_TEST_HEIGHT)||844,webPreferences:{backgroundThrottling:false}});
  win.webContents.session.webRequest.onBeforeRequest((d,cb)=>{const u=new URL(d.url);cb({cancel:/^(https?|wss?):/.test(u.protocol)&&(!['127.0.0.1','localhost'].includes(u.hostname)||![String(port),String(process.env.PRINT_TEST_PORT||3000)].includes(u.port))});});
  win.webContents.on('console-message',(_event,_level,message)=>{if(/Uncaught|TypeError|ErrorBoundary/.test(message))console.log('BROWSER:',message.slice(0,600));});
  const js=code=>win.webContents.executeJavaScript(code),pause=ms=>new Promise(r=>setTimeout(r,ms));
  const until=async code=>{for(let i=0;i<200;i++){if(await js(code))return;await pause(40)}throw Error('Не дождались: '+code+'; '+await js('document.body.innerText.slice(-1200)'));};
  const click=async label=>{await js(`window.clickLabel(${JSON.stringify(label)})`);await pause(100);};
  await win.loadURL(`http://127.0.0.1:${port}/`);await until('window.ready||window.failure');assert(await js('window.ready'),await js('window.failure'));
  // Assertions below use the real App and money forms.
  const set=async(selector,value)=>{await js(`window.setField(${JSON.stringify(selector)},${JSON.stringify(value)})`);await pause(120);};
  const textClick=async text=>{await js(`window.clickText(${JSON.stringify(text)})`);await pause(500);};
  const openParticipant=async()=>{
    await js("Array.from(document.querySelectorAll('h3')).find(el=>el.textContent==='Учебный пул').closest('div.relative').parentElement.querySelector('[aria-label=\"Действия со счетом\"]').click()");
    await textClick('Учёт общего пула');await until("Array.from(document.querySelectorAll('[role=dialog]')).some(el=>el.innerText.replace(/\\s/g,' ').includes('Учебный инвестор'))");
    await textClick('Учебный инвестор');
  };
  const back=async()=>{await js('window.nativeBack()');await pause(600);};
  await until("Array.from(document.querySelectorAll('button')).some(el=>el.textContent.trim()==='Касса')");await click('Касса');await until("Array.from(document.querySelectorAll('h3')).some(el=>el.textContent==='Учебный пул')");
  await openParticipant();await textClick('Пополнить');
  await until("window.activeLayer()?.innerText.replace(/\\s/g,' ').includes('Счёт зачисления')");
  assert.equal(await js("window.activeLayer().querySelector('[aria-label=Инвестор]').value"),'i');
  assert.equal(await js("window.activeLayer().querySelector('[aria-label=\"Счёт зачисления\"]').textContent"),'Учебный пул');
  await back();assert.equal(await js("window.apiCalls.filter(c=>c[0].startsWith('/api/pools/')&&c[1]==='POST').length"),0);
  await openParticipant();await js('window.failPoolRead=true');await textClick('Вернуть вложение');
  await until("window.activeLayer()?.querySelector('[aria-label=\"Доступная выплата\"] [role=alert]')?.innerText.includes('Учебный расчёт недоступен')");
  assert.equal(await js("window.activeLayer().querySelector('[aria-label=\"Доступная выплата\"] button').textContent"),'Обновить');
  await js('window.failPoolRead=false');await textClick('Обновить');
  await until("window.activeLayer()?.querySelector('[aria-label=\"Доступная выплата\"]')?.innerText.replace(/\\s/g,' ').includes('25 000')");
  assert.equal(await js("window.activeLayer().querySelector('[aria-label=Инвестор]').value"),'i');
  assert.equal(await js("window.activeLayer().querySelector('[aria-label=\"Счёт списания\"]').textContent"),'Учебный пул');
  assert(await js("Array.from(window.activeLayer().querySelectorAll('button')).some(b=>b.textContent.includes('Вернуть вложения')&&b.getAttribute('aria-pressed')==='true')"));
  await textClick('Всю доступную сумму');assert.equal(await js("window.activeLayer().querySelector('input[type=number]').value"),'25000');
  const output=path.resolve('.local-documents/pool-money-forms',String(process.env.POOL_TEST_WIDTH||390));fs.mkdirSync(output,{recursive:true,mode:0o700});
  assert(await js("(()=>{const r=window.activeLayer().querySelector('[aria-label=\"Доступная выплата\"]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})()"),'Availability card fits screen');
  for(const dark of [false,true]){await js(`document.documentElement.classList.toggle('dark',${dark});window.activeLayer().scrollTop=0`);await pause(500);fs.writeFileSync(path.join(output,dark?'dark.png':'light.png'),await(await win.webContents.capturePage()).toPNG());}
  await textClick('Выплатить прибыль');assert(await js("window.activeLayer().querySelector('[aria-label=\"Доступная выплата\"]').innerText.replace(/\\s/g,' ').includes('15 000')"));
  await textClick('Всю доступную сумму');assert.equal(await js("window.activeLayer().querySelector('input[type=number]').value"),'15000');
  await textClick('Расходы');await set('[aria-label="Категория расхода"]','Моя выплата');await set('select[aria-label="Счёт списания"]','pool');
  await until("window.activeLayer()?.querySelector('[aria-label=\"Доступная выплата\"]')?.innerText.replace(/\\s/g,' ').includes('7 000')");
  await textClick('Забрать прибыль');await textClick('Всю доступную сумму');assert.equal(await js("window.activeLayer().querySelector('input[type=number]').value"),'7000');
  // Return to capital with the selected participant; save uses only the atomic API.
  await set('input[type=number]','');await textClick('Выплата инвестору');await set('[aria-label=Инвестор]','i');await textClick('Вернуть вложения');
  // A personal account is first in the investor list, so it must change when selected anew.
  assert.equal(await js("window.activeLayer().querySelector('[aria-label=\"Счёт списания\"]').textContent"),'Другой счёт');
  await set('input[type=number]','');await back();
  await openParticipant();await textClick('Вернуть вложение');await until("window.activeLayer()?.querySelector('[aria-label=\"Доступная выплата\"]')?.innerText.replace(/\\s/g,' ').includes('25 000')");
  await textClick('Всю доступную сумму');await textClick('Подтвердить расход');await textClick('Подтвердить');
  await until("window.apiCalls.some(c=>c[0]==='/api/pools/pool/capital')");await pause(1600);
  const withdraw=await js("window.apiCalls.filter(c=>c[1]==='POST'&&c[0].startsWith('/api/pools/'))");assert.equal(withdraw.length,1);assert.equal(withdraw[0][0],'/api/pools/pool/capital');assert.equal(withdraw[0][2].investorId,'i');assert.equal(withdraw[0][2].kind,'WITHDRAW');assert.equal(withdraw[0][2].amount,25000);
  await openParticipant();await textClick('Пополнить');await until("window.activeLayer()?.innerText.replace(/\\s/g,' ').includes('Счёт зачисления')");await set('input[type=number]','1000');await textClick('Подтвердить приход');
  await js('window.failCapital=true');await textClick('Зачислить');
  await until("window.alerts.some(t=>t.includes('Учебный обрыв'))");assert(await js("window.activeLayer()?.innerText.replace(/\\s/g,' ').includes('Счёт зачисления')"),'Failed save keeps income form');
  await textClick('Подтвердить приход');await textClick('Зачислить');await pause(1800);
  const deposits=await js("window.apiCalls.filter(c=>c[0]==='/api/pools/pool/capital'&&c[2].kind==='DEPOSIT')");assert.equal(deposits.length,2);assert.equal(deposits[0][2].requestId,deposits[1][2].requestId,'Lost response reuses idempotency key');
  assert.equal(await js("window.apiCalls.filter(c=>c[1]==='POST'&&['/api/data/sales','/api/data/expenses','/api/data/investors'].includes(c[0])).length"),0,'No separate capital or expense saves');
  assert.equal(await js('window.capitalWrites'),2,'Lost response does not duplicate the saved deposit');assert.equal(await js('window.alerts.length'),1);console.log('PASS: participant → prefilled income/expense; cash-limited investor/manager availability; atomic withdrawal; failed deposit + same-key retry; light/dark screenshots.');
 }catch(error){console.error(error.stack);if(win&&!win.isDestroyed())console.error(await win.webContents.executeJavaScript("JSON.stringify({text:document.body.innerText.slice(-4000),alerts:window.alerts})"));process.exitCode=1;}
 finally{if(win&&!win.isDestroyed())win.destroy();if(server)await new Promise(r=>server.close(r));app.exit(process.exitCode||0);}
});
