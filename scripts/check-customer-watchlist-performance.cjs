// Бесплатная проверка настоящих компонентов в Electron с синтетическими данными.
// Нужен локальный Vite :3000. Запуск: npx electron scripts/check-customer-watchlist-performance.cjs
require('./no-paid-ai.cjs');
const { app, BrowserWindow, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'customer-watchlist-performance-')));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  let win;
  try {
    session.defaultSession.webRequest.onBeforeRequest((details, done) => {
      const u = new URL(details.url);
      done({ cancel: !['localhost', '127.0.0.1'].includes(u.hostname) && !['data:', 'blob:', 'devtools:'].includes(u.protocol) });
    });
    win = new BrowserWindow({ show: false, width: 1100, height: 950, webPreferences: { backgroundThrottling: false } });
    const js = code => win.webContents.executeJavaScript(code);
    const until = async code => { for (let n = 0; n < 160; n++) { if (await js(code)) return; await wait(50); } throw Error('Timeout: ' + code); };
    await win.loadURL('http://localhost:3000/index.html');
    await js(`(async () => {
      const R = await import('/node_modules/.vite/deps/react.js');
      const D = await import('/node_modules/.vite/deps/react-dom_client.js');
      window.h = R.createElement || R.default.createElement;
      document.getElementById('root').style.display = 'none';
      const host = document.createElement('div'); host.id = 'performance-root'; document.body.append(host);
      window.root = (D.createRoot || D.default.createRoot)(host);
      window.Customer = (await import('/components/CustomerDetails.tsx')).default;
      window.Contracts = (await import('/components/Contracts.tsx')).default;
      window.customer = { id: 'client', name: 'Тестовый Клиент Примерович', phone: '', birthDate: '1990-01-01' };
      window.user = { id: 'owner', role: 'manager' };
      window.access = { enabled: true, accepted: true, submissionsPaused: false, searchPaused: false,
        access: { status: 'granted', canSubmit: true, canSearch: true } };
      window.calls = [];
      window.fetch = async (input, options = {}) => {
        const url = new URL(typeof input === 'string' ? input : input.url, location.href);
        calls.push(url.pathname);
        let result;
        if (url.pathname.endsWith('/watchlist/status')) result = access;
        else if (url.pathname.endsWith('/watchlist/preview')) result = { customerId: customer.id, name: customer.name,
          birthYear: 1990, fingerprint: 'synthetic', guarantors: [] };
        else throw Error('Unexpected request: ' + url.pathname);
        return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json' } });
      };
      window.mount = (status = access, role = 'manager') => root.render(h(Customer, {
        key: Math.random(), customer, sales: [], accounts: [], investors: [], appSettings: {},
        user: { ...user, role }, watchlistStatus: status, onBack() {}, onInitiatePayment() {}
      }));
      window.update = status => root.render(h(Customer, { customer, sales: [], accounts: [], investors: [],
        appSettings: {}, user, watchlistStatus: status, onBack() {}, onInitiatePayment() {} }));
      mount();
    })()`);
    const button = `document.querySelector('#performance-root button[aria-label="В чёрный список"]')`;
    await until(`!!${button}`);
    assert.deepEqual(await js('calls'), [], 'opening a customer must not request access or preview');
    for (let n = 0; n < 5; n++) {
      await js('mount();true');
      await until(`!!${button}`);
    }
    await wait(350);
    assert.deepEqual(await js('calls'), [], 'reopening customers must not cause late access responses');
    await js(`${button}.click();true`);
    await until(`!!document.querySelector('[role="dialog"] select')`);
    assert.deepEqual(await js('calls'), ['/api/watchlist/status', '/api/watchlist/preview'], 'access is rechecked only when adding');
    await js('calls.length=0;mount(null);true'); await wait(150);
    assert(!await js(`!!${button}`));
    await js('mount(access, "employee");true'); await wait(150);
    assert(!await js(`!!${button}`));
    await js('access={...access,access:{...access.access,status:"revoked"}};mount();true'); await wait(150);
    assert(!await js(`!!${button}`));
    assert.deepEqual(await js('calls'), [], 'missing or revoked access does not trigger a local retry');
    await js(`root.render(h(Contracts,{sales:[],customers:[],accounts:[],activeTab:'ALL',onTabChange(){},
      onViewSchedule(){},onEditSale(){},onDeleteSale(){},appSettings:{},user,watchlistStatus:access}));true`);
    await wait(250);
    assert.deepEqual(await js('calls'), [], 'contracts use the same parent access state');
    console.log('PASS: customer openings send zero requests; add form rechecks access; missing/revoked/employee access stays hidden; contracts send zero requests.');
  } catch (error) {
    console.error(error.stack);
    if (win) console.error(await win.webContents.executeJavaScript('JSON.stringify({calls:window.calls,text:document.body.textContent.slice(-1500)})'));
    process.exitCode = 1;
  }
  finally { win?.destroy(); app.exit(process.exitCode || 0); }
});
setTimeout(() => app.exit(2), 45000).unref();
