/** После сборки веб-версии: env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron scripts/check-ios-viewport.cjs
 * Проверяет прокрутку и восстановление геометрии с имитацией смещения окна.
 * Само сворачивание на iOS проверяется отдельно. */
require('./no-paid-ai.cjs');
const {app, BrowserWindow} = require('electron');
const {build} = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finuchet-viewport-'));
app.setPath('userData', dir);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const fixture = `
  import React from 'react';
  import {createRoot} from 'react-dom/client';
  import Layout from './components/Layout';
  import PagePush from './components/transitions/PagePush';
  import {rootScrollTop, rootScrollTo} from './src/rootScroll';
  import {useScrollRestoration} from './src/hooks/useScrollRestoration';
  import {installViewportFix} from './src/viewportFix';

  Object.defineProperty(navigator,'standalone',{value:location.hash==='#pwa'});
  Object.defineProperty(document,'hidden',{get:()=>!!window.background});
  installViewportFix();
  window.scrollList = rootScrollTo;
  window.listTop = rootScrollTop;
  function Test() {
    const [open, setOpen] = React.useState(false);
    const [tab, setTab] = React.useState('CUSTOMERS');
    useScrollRestoration(tab, undefined, !open);
    return <Layout currentView={open?'CUSTOMER_DETAILS':tab} customers={[]} onPullRefresh={()=>{}}
             user={{id:'test',name:'Тест',role:'manager'}} appSettings={{companyName:'Тест'}} setView={()=>setOpen(false)}>
      <div style={{height:2800}}>
        <button id="list" onClick={()=>setOpen(true)}>Клиенты</button>
        <button id="home" onClick={()=>setTab('DASHBOARD')}>Главная</button>
      </div>
      {open && <PagePush scrollKey="customer" showBackButton onClose={()=>setOpen(false)}>
        <div style={{height:1600}}><input id="field" /></div>
      </PagePush>}
    </Layout>;
  }
  createRoot(document.getElementById('root')).render(<Test/>);`;

app.whenReady().then(async () => {
  setTimeout(()=>{console.error('Проверка не завершилась за 20 с');app.exit(1)},20000).unref();
  const assets = path.resolve('dist/assets');
  const css = fs.readdirSync(assets).find(name => /^index-.*\.css$/.test(name));
  fs.copyFileSync(path.join(assets, css), path.join(dir, 'app.css'));
  fs.writeFileSync(path.join(dir, 'test.html'), '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="app.css"><div id="root"></div><script src="test.js"></script>');
  await build({stdin:{contents:fixture,loader:'tsx',resolveDir:process.cwd()},bundle:true,format:'iife',
    define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},outfile:path.join(dir,'test.js')});
  const win = new BrowserWindow({show:false,width:390,height:844,webPreferences:{backgroundThrottling:false}});
  win.webContents.session.webRequest.onBeforeRequest((req, cb)=>cb({cancel:!req.url.startsWith('file:')}));
  win.webContents.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15');
  const js = code => win.webContents.executeJavaScript(code);
  const ready = async code => {
    for(let i=0;i<100;i++){if(await js(code))return; await wait(40);}
    throw new Error('Не дождались '+code);
  };
  const frame = () => js(`[
    scrollY, listTop(), document.querySelector('.page-push-layer').scrollTop,
    document.querySelector('header').getBoundingClientRect().top,
    document.querySelector('.kb-hide').getBoundingClientRect().bottom-innerHeight,
    document.querySelector('.page-push-layer').getBoundingClientRect().bottom-innerHeight
  ]`);
  const load = async hash => {
    await win.loadFile(path.join(dir,'test.html'),{hash,query:{mode:hash}});
    await ready("!!document.querySelector('#list')");
    await js('scrollList(286)');
    await wait(80);
  };
  await load('tab');
  assert.equal(await js('scrollY'),286,'Во вкладке прокручивается документ');
  await load('pwa');
  // В скрытом окне Chromium не посылает focusout, пока вкладка не активна.
  win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', {enabled:true});
  await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', {enabled:true});
  const swipeUp = async (onMain=false) => {
    const touch = (type,y) => win.webContents.debugger.sendCommand('Input.dispatchTouchEvent', {
      type, touchPoints: y == null ? [] : [{x:155,y}]
    });
    await touch('touchStart',490);
    for(let y=470;y>=230;y-=20){
      await touch('touchMove',y);
      await wait(20);
      if(onMain) {
        assert.deepEqual(await bars(),[0,0,0],'На основном экране панели остаются на месте');
      } else {
        const [doc,list,,header,nav,detail] = await frame();
        assert.deepEqual([doc,list,header,nav,detail],[0,286,0,0,0],'При движении пальца меняется только прокрутка карточки');
      }
    }
    await wait(120);
    await touch('touchEnd');
    await wait(220);
  };
  const bars=()=>js(`[scrollY,document.querySelector('header').getBoundingClientRect().top,
    document.querySelector('.kb-hide').getBoundingClientRect().bottom-innerHeight]`);

  assert.deepEqual(await js('[scrollY,listTop()]'),[0,286]);
  await js("document.querySelector('#list').click()");
  await ready("!!document.querySelector('#field')");
  await wait(400);
  await js("document.querySelector('.page-push-layer').scrollTop=147");
  const expected=[0,286,147,0,0,0];
  assert.deepEqual(await frame(),expected);
  // Эмулируем лишнее пространство, которое WebKit оставил под окном.
  await js("window.background=true;document.dispatchEvent(new Event('visibilitychange'));document.body.style.paddingBottom='500px';scrollTo(0,286)");
  assert.equal((await frame())[0],286);
  await js("window.background=false;document.dispatchEvent(new Event('visibilitychange'))");
  await wait(420);
  assert.deepEqual(await frame(),expected);
  win.setSize(320,640);
  await wait(420);
  assert.deepEqual(await frame(),expected);
  await js("document.querySelector('#field').focus({preventScroll:true});scrollTo(0,200);dispatchEvent(new Event('pageshow'))");
  await wait(420);
  assert.equal(await js('scrollY'),200,'Не перехватываем прокрутку во время ввода');
  await js("document.querySelector('#field').blur()");
  await wait(420);
  assert.deepEqual(await frame(),expected);
  // После возврата из фона прокручиваем саму карточку, затем тянем за её
  // нижний край. Повторяем на короткой карточке без собственной прокрутки.
  await swipeUp();
  assert.ok((await frame())[2]>147,'Длинная карточка должна прокручиваться');
  await js("document.querySelector('.page-push-layer').scrollTop=10000");
  const atEnd=await frame();
  await swipeUp();
  assert.deepEqual(await frame(),atEnd);
  await js("document.querySelector('#field').parentElement.style.height='110px'");
  await swipeUp();
  assert.deepEqual(await frame(),[0,286,0,0,0,0]);
  await js("document.body.style.paddingBottom=''");
  await js("document.querySelector('.topbar-back-btn').click()");
  await ready("!document.querySelector('.page-push-layer')");
  assert.deepEqual(await js('[scrollY,listTop()]'),[0,286]);
  // Корневой раздел с длинным содержимым, без PagePush и полей ввода.
  await js("document.querySelector('#home').click()");
  await ready('listTop()===0');
  await swipeUp(true);
  const top = await js('listTop()');
  assert.ok(top>0);
  await js("window.background=true;document.dispatchEvent(new Event('visibilitychange'));document.body.style.paddingBottom='500px';scrollTo(0,286)");
  await js("window.background=false;document.dispatchEvent(new Event('visibilitychange'))");
  await wait(420);
  assert.equal(await js('listTop()'),top);
  await swipeUp(true);
  assert.ok(await js('listTop()')>top);
  assert.deepEqual(await bars(),[0,0,0]);
  console.log('PASS: имитация iOS PWA, возврат из фона, изменение высоты, поле ввода, свайпы в карточке и на основном экране, назад к списку');
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
