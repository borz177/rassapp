// Локальный UI-прогон. Отдельная схема PostgreSQL, отдельный Electron-профиль,
// без рабочего backend, реальных клиентов, внешней сети и платных моделей.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), { spawn } = require('node:child_process');
const { Pool } = require('../server/node_modules/pg'), express = require('../server/node_modules/express');
const root = path.resolve(__dirname, '..'), suffix = crypto.randomBytes(6).toString('hex'), schema = `pool_ui_${suffix}`;
const url = process.env.POOL_TEST_DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5434/finuchet';
if (!['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname))
    throw Error('UI tests require a LOCAL database.');
const scratch = fs.mkdtempSync('/tmp/rassapp-pool-ui-'), entry = path.join(root, `.pool-ui-${suffix}.tsx`), html = path.join(root, `.pool-ui-${suffix}.html`), runner = path.join(__dirname, `.pool-ui-${suffix}.cjs`);
(async () => {
    const raw = new Pool({ connectionString: url });
    let db, http, vite;
    try {
        await raw.query(`CREATE SCHEMA ${schema}`);
        db = new Pool({ connectionString: url, options: `-c search_path=${schema}` });
        await db.query('CREATE TABLE users(id text PRIMARY KEY,name text,email text,password text,role text,manager_id text,phone text,permissions jsonb,blocked boolean DEFAULT false)');
        await db.query('CREATE TABLE data_items(id text PRIMARY KEY,user_id text,type text,data jsonb,updated_at timestamptz DEFAULT now())');
        const owner = 'ui_owner', id = 'ui_pool';
        await db.query("INSERT INTO users(id,name,role) VALUES($1,'Тест','manager')", [owner]);
        const ii = ['one', 'two'].map((id, n) => ({ id, isOwner: n === 0, name: n ? 'Второй инвестор' : 'Первый инвестор', initialAmount: 1000000, profitPercentage: 50, joinedDate: '2026-11-01T00:00:00+03:00' }));
        const terms = { date: '2026-11-01T00:00:00+03:00', members: { one: { rate: 50, disposition: 'REINVEST' }, two: { rate: 50, disposition: 'PAYABLE' } }, managerShareSplit: [] };
        const account = { id, name: 'Тестовый общий пул', userId: owner, type: 'POOL', initialBalance: 2000000, poolMemberIds: ii.map(i => i.id), poolAccounting: { version: 1, startMonth: '2026-11', openingTerms: terms, terms: [terms], closed: [], reinvestments: [], excludedSaleIds: [], requests: [] } };
        const sale = { id: 'ui_sale', accountId: id, type: 'INSTALLMENT', customerId: 'ui_client', productName: 'Тестовый товар', startDate: '2026-11-01', buyPrice: 100000, totalAmount: 200000, downPayment: 0, paymentPlan: [{ id: 'ui_payment', amount: 200000, date: '2026-11-20T12:00:00+03:00', isPaid: true, isRealPayment: true }] };
        for (const [type, items] of [['accounts', [account]], ['investors', ii], ['sales', [sale]]])
            for (const item of items)
                await db.query('INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4)', [item.id, owner, type, JSON.stringify(item)]);
        const oldInvestors = [{ id: 'old_one', name: 'Старший инвестор', initialAmount: 1000000, profitPercentage: 50, joinedDate: '2026-08-01T00:00:00+03:00' }, { id: 'old_two', name: 'Новый инвестор', initialAmount: 1000000, profitPercentage: 50, joinedDate: '2026-10-24T00:00:00+03:00' }];
        const oldAccount = { id: 'ui_old_pool', userId: owner, name: 'Пул до перехода', type: 'POOL', poolMemberIds: oldInvestors.map(i => i.id), initialBalance: 2000000 };
        const oldSale = { ...sale, id: 'ui_old_sale', accountId: oldAccount.id, startDate: '2026-09-01', paymentPlan: [{ id: 'planned', date: '2026-12-20', amount: 200000, isPaid: false, isRealPayment: false }, { id: 'actual', date: '2026-12-01T08:00:00+03:00', amount: 200000, isPaid: true, isRealPayment: true }] };
        for (const [type, items] of [['accounts', [oldAccount]], ['investors', oldInvestors], ['sales', [oldSale]]])
            for (const item of items)
                await db.query('INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4)', [item.id, owner, type, JSON.stringify(item)]);
        const historicalAccount = { ...oldAccount, id: 'ui_history_pool', name: 'Пул для пересчёта' };
        const historicalSale = { ...sale, id: 'ui_history_sale', accountId: historicalAccount.id };
        for (const [type, item] of [['accounts', historicalAccount], ['sales', historicalSale]])
            await db.query('INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4)', [item.id, owner, type, JSON.stringify(item)]);
        const cashInvestors=ii.map(i=>({...i,id:`cash_${i.id}`,joinedDate:'2026-09-01T00:00:00+03:00'}));
        const cashTerms={date:'2026-09-01T00:00:00+03:00',members:Object.fromEntries(cashInvestors.map(i=>[i.id,{rate:50,disposition:'PAYABLE'}])),managerShareSplit:[]};
        const cashAccount={...account,id:'cash_pool',name:'Проверка одной кнопки',poolMemberIds:cashInvestors.map(i=>i.id),poolAccounting:{...account.poolAccounting,startMonth:'2026-09',openingTerms:cashTerms,terms:[cashTerms]}};
        const cashSale={...sale,id:'cash_sale',accountId:cashAccount.id,startDate:'2026-09-01',paymentPlan:['09','10','11'].map(m=>({id:m,date:`2026-${m}-20`,amount:200000,isPaid:true,isRealPayment:true})).concat([{id:'current',date:'2026-12-01T08:00:00+03:00',amount:20000,isPaid:true,isRealPayment:true}])};
        const cashExpenses=[{id:'cash_self',accountId:cashAccount.id,category:'Моя выплата',managerPayoutSource:'PROFIT',date:'2026-11-25',amount:10000},{id:'cash_investor',accountId:cashAccount.id,payoutType:'PROFIT',investorId:cashInvestors[0].id,date:'2026-11-25',amount:5000}];
        for(const [type,items]of [['accounts',[cashAccount]],['investors',cashInvestors],['sales',[cashSale]],['expenses',cashExpenses]])for(const item of items)await db.query('INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4)',[item.id,owner,type,JSON.stringify(item)]);
        const deletionInvestor={id:'delete_investor',name:'Инвестор удаления',initialAmount:1000000,profitPercentage:50,joinedDate:'2026-11-01T00:00:00+03:00'};
        const deletionTerms={date:'2026-11-01T00:00:00+03:00',members:{delete_investor:{rate:50,disposition:'REINVEST'}},managerShareSplit:[]};
        const deletionAccount={...account,id:'delete_pool',name:'Пул удаления',initialBalance:1000000,poolMemberIds:[deletionInvestor.id],poolAccounting:{...account.poolAccounting,openingTerms:deletionTerms,terms:[deletionTerms]}};
        const deletionProduct={id:'delete_product',name:'Товар удаления',stock:4,warehouseStocks:{warehouse:4}};
        const deletionSale={...sale,id:'delete_sale',accountId:deletionAccount.id,productName:'Тестовый договор удаления',productId:deletionProduct.id,downPayment:20000,stockWarehouseId:'warehouse',stockItems:[{productId:deletionProduct.id,name:deletionProduct.name,quantity:2,price:50000}],paymentPlan:[{...sale.paymentPlan[0],id:'delete_payment',amount:180000}]};
        const deletionPurchase={id:'exp_sale_delete_sale',accountId:deletionAccount.id,amount:100000,category:'Себестоимость',date:'2026-11-01'};
        const deletionMovement={id:'mv_sale_delete_sale_delete_product',contractId:deletionSale.id,saleId:deletionSale.id,productId:deletionProduct.id,type:'SALE',quantity:-2,warehouseId:'warehouse'};
        for(const [type,items] of [['accounts',[deletionAccount]],['investors',[deletionInvestor]],['sales',[deletionSale]],['products',[deletionProduct]],['expenses',[deletionPurchase]],['stockMovements',[deletionMovement]]])for(const item of items)await db.query('INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4)',[item.id,owner,type,JSON.stringify(item)]);
        const service = require('../server/pools/service').createPoolService({ pool: db, now: () => Date.parse('2026-12-01T09:00:00+03:00') });
        const app = express();
        app.use((req, res, next) => { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'content-type,x-auth-token'); if (req.method === 'OPTIONS')
            return res.sendStatus(204); next(); });
        app.use(express.json());
        const personalAccounts=[{id:'own',type:'MAIN',name:'Основной счёт',initialBalance:800000},{id:'extra',type:'CUSTOM',name:'Резерв',initialBalance:25000}];
        const personalSale={...sale,id:'own-sale',accountId:'own',startDate:'2026-10-10',status:'COMPLETED',remainingAmount:0};
        const solo={id:'solo',name:'Отдельный вклад',type:'INVESTOR',ownerId:'solo-inv',initialBalance:800000};
        const soloMember={id:'solo-inv',name:'Иван',initialAmount:800000,joinedDate:'2026-01-01',profitPercentage:60};
        const soloSale={...personalSale,id:'solo-sale',accountId:solo.id};
        for (const [type,item] of [['accounts',solo],['investors',soloMember],['sales',soloSale]])
            await db.query('INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4)',[item.id,owner,type,JSON.stringify(item)]);
        for (const item of [...personalAccounts,personalSale])
            await db.query('INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4)',[item.id,owner,item===personalSale?'sales':'accounts',JSON.stringify(item)]);
        require('../server/personalCash').registerCashRoutes(app,{pool:db,now:()=>Date.parse('2026-12-01T09:00:00+03:00'),auth:(req,res,next)=>{req.user={id:owner,role:'manager'};next();},
            getSubscriptionState:async()=>({expired:false}),getInvestorLimitState:async()=>({lockedAccountIds:[]})});
        require('../server/pools/routes').registerPoolRoutes(app, { service, auth: (req, res, next) => { req.user = { id: owner, role: 'manager' }; next(); } });
        http = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
        const apiPort = http.address().port;
        const entrySource = `import React from 'react';import NewExpense from './components/NewExpense';import CashRegister from './components/CashRegister';import InvestorDetails from './components/InvestorDetails';import {createRoot}from'react-dom/client';import PoolAccountingSheet from './components/PoolAccountingSheet';import CashProfitSheet from './components/CashProfitSheet';import {api} from './services/api';import {cashProfitLedgers}from './src/cashProfitLedger';import AppDialogs from './components/AppDialogs';import {undoPoolPayment,deletePoolContract} from './src/poolPaymentUndo';import {offlineStorage} from './services/offlineStorage';import './src/index.css';
Date.now=()=>Date.parse('2026-12-01T09:00:00+03:00');localStorage.setItem('token','local-ui-test');localStorage.setItem('user',JSON.stringify({id:'${owner}',role:'manager'}));
const original=window.fetch.bind(window);window.fetch=(url,options)=>original((String(url).startsWith('/api/')?'http://127.0.0.1:${apiPort}'+url:String(url)).replace('http://localhost:5000','http://127.0.0.1:${apiPort}').replace('http://127.0.0.1:5000','http://127.0.0.1:${apiPort}'),options);window.poolChanges=[];
const root=createRoot(document.getElementById('root'));const render=account=>root.render(<><PoolAccountingSheet key={account.id+':'+(account.poolAccounting?.revision||0)} account={account} onClose={()=>{window.closedSheet=true}} onChanged={data=>window.poolChanges.push(data)}/><AppDialogs/></>);window.switchToLegacy=()=>render(${JSON.stringify(oldAccount)});
window.switchToHistorical=()=>render(${JSON.stringify(historicalAccount)});
window.returnTestCapital=async amount=>{await api.poolRequest('ui_pool','capital',{investorId:'two',kind:'WITHDRAW',amount,date:'2026-12-01',confirmed:true});render((await api.poolRequest('ui_pool')).account)};
function CashReview(){const[a,setA]=React.useState(${JSON.stringify(cashAccount)}),[ii,setIi]=React.useState(${JSON.stringify(cashInvestors)});React.useEffect(()=>{api.poolRequest(a.id).then(r=>{setA(r.account);setIi(r.investors);window.cashSnapshot=r})},[]);const ledger=cashProfitLedgers({accounts:[a],investors:ii,sales:[${JSON.stringify(cashSale)}],expenses:${JSON.stringify(cashExpenses)},customers:[],period:{start:'2000-01-01',end:'2026-12-31'}}).manager;return <CashProfitSheet view="available" ledger={ledger} subtitle={a.name} showCents onClose={()=>window.cashClosed=true}/>}
window.openProfile=async(id)=>{
 const state=await api.poolRequest('cash_pool');
 root.render(<><InvestorDetails key={id} investor={state.investors.find(i=>i.id===id)} investors={state.investors} account={state.account}
  appSettings={{showCents:true}} sales={[${JSON.stringify(cashSale)}]} expenses={${JSON.stringify(cashExpenses)}} customers={[]}
  onPoolChanged={()=>{}} onMoneyAction={(kind,ctx)=>window.ownerAction={kind,...ctx}} onBack={()=>{}}/><AppDialogs/></>);
};
function PersonalCash(){
 const [accounts,setAccounts]=React.useState(${JSON.stringify(personalAccounts)});
 return <CashRegister accounts={accounts} sales={[${JSON.stringify(personalSale)}]} expenses={[]} investors={[]} customers={[]} isManager
    appSettings={{showCents:true}} myProfitPeriod={{start:'2023-01-01',end:'2026-12-01'}}
    onAction={action=>window.lastAction=action} onPoolChanged={data=>{window.cashResult=data.accounts;setAccounts(prev=>prev.map(a=>data.accounts.find(b=>b.id===a.id)||a))}}/>;
}
window.openPersonal=()=>root.render(<PersonalCash/>);
function SoloCash(){
 const [data,setData]=React.useState({accounts:[${JSON.stringify(solo)}],investors:[${JSON.stringify(soloMember)}]});
 return <CashRegister {...data} sales={[${JSON.stringify(soloSale)}]} expenses={[]} customers={[]} isManager
   appSettings={{showCents:true}} myProfitPeriod={{start:'2000-01-01',end:'2026-12-31'}}
   onPoolChanged={next=>{window.soloData=next;setData(next)}}/>;
}
window.openSolo=()=>root.render(<SoloCash/>);
window.showOwner=async()=>{
 const state=await api.poolRequest('ui_pool');
 root.render(<><CashRegister accounts={[state.account]} investors={state.investors} isManager={true}
   appSettings={{showCents:true}} sales={[]} expenses={[]} customers={[]} myProfitPeriod={{start:'2026-12-01',end:'2026-12-31'}}
   onInvestorProfile={(id,account)=>window.profileTarget=[id,account]} onPoolChanged={data=>window.poolChanges.push(data)}
   onAction={async(action,ctx)=>{
    window.paymentAction=action;
    const latest=await api.poolRequest(ctx.accountId);
    root.render(<NewExpense accounts={[latest.account]} investors={latest.investors} initialData={ctx}
      expenses={[]} sales={[]} onClose={()=>{}} onSubmit={()=>{throw Error('Unexpected payment')}}/>);
   }}/><AppDialogs/></>);
};
window.showUndoDialogs=()=>root.render(<AppDialogs/>);window.undoPayment=()=>{window.undoDone=false;window.undoResult=undefined;undoPoolPayment('ui_pool','ui_sale','ui_payment').then(result=>{window.undoResult=result;window.undoDone=true}).catch(error=>{window.undoError=error.message;window.undoDone=true})};window.readUndoSnapshot=()=>api.poolRequest('ui_pool').then(result=>window.undoSnapshot=result);
window.prepareContractCache=()=>offlineStorage.setCache('all_data',${JSON.stringify({accounts:[deletionAccount],investors:[deletionInvestor],sales:[deletionSale],expenses:[deletionPurchase],products:[deletionProduct],stockMovements:[deletionMovement]})});
window.readContractCache=()=>offlineStorage.getCache('all_data').then(result=>window.contractCache=result);
window.deleteContract=()=>{window.deleteDone=false;window.deleteError=undefined;deletePoolContract('delete_pool','delete_sale').then(result=>{window.deleteResult=result;window.deleteDone=true}).catch(error=>{window.deleteError=error.message;window.deleteDone=true})};
window.readDeleteSnapshot=()=>api.poolRequest('delete_pool').then(result=>window.deleteSnapshot=result);
window.showCash=()=>root.render(<CashReview/>);render(${JSON.stringify(account)});`;
        fs.writeFileSync(entry, entrySource);
        fs.writeFileSync(html, `<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/${path.basename(entry)}"></script></body></html>`);
        const { createServer } = await import('vite');
        vite = await createServer({ root, define: { 'import.meta.env.VITE_API_URL': JSON.stringify(`http://127.0.0.1:${apiPort}/api`) }, server: { host: '127.0.0.1', port: 3017, strictPort: true, hmr: { host: '127.0.0.1', port: 3017 } }, logLevel: 'error' });
        await vite.listen();
        const webPort = vite.httpServer.address().port;
        fs.writeFileSync(runner, `const {app,BrowserWindow}=require('electron'),fs=require('fs'),assert=require('assert/strict');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));const errors=[];app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{let win;try{win=new BrowserWindow({show:false,width:1100,height:900,webPreferences:{partition:'pool-ui-${suffix}'}});
win.webContents.session.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!/^(https?|wss?):\\/\\/(127\\.0\\.0\\.1|localhost)(:|\\/)/.test(d.url)&&!d.url.startsWith('devtools:')}));
win.webContents.on('console-message',(_e,level,message)=>{if(level>=3)errors.push(message)});
const js=code=>win.webContents.executeJavaScript(code),wait=async code=>{for(let i=0;i<200;i++){if(await js(code))return;await sleep(100);}throw Error('UI timeout: '+code)};
const click=async text=>{await wait('(()=>{const matches=[...document.querySelectorAll("button")].filter(e=>!e.closest("[inert], [aria-hidden=true]")&&e.textContent.trim().replace(/ ?›$/,"")==='+JSON.stringify(text)+');const e=matches.find(e=>e.closest("[role=dialog]"))||matches[0];if(!e||e.disabled)return false;e.scrollIntoView({block:"center"});e.click();return true})()');await sleep(180)};
const input=async(sel,value)=>{assert(await js('(()=>{const e=[...document.querySelectorAll('+JSON.stringify(sel)+')].find(e=>e instanceof HTMLInputElement&&!e.closest("[inert], [aria-hidden=true]"));if(!e)return false;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,'+JSON.stringify(value)+');e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));return true})()'));await sleep(150)};
await win.loadURL('http://127.0.0.1:${webPort}/${path.basename(html)}');await wait('document.body.innerText.includes("Первый инвестор")');
await input('[aria-label="Расчётный месяц"]','2026-10');await wait('document.body.innerText.includes("Месяц рассчитан")');
assert(await js('document.querySelector("input[type=month]").value==="2026-11"'),'Calendar and report month differ below range');
await input('[aria-label="Расчётный месяц"]','');await wait('document.body.innerText.includes("Месяц рассчитан")');
assert(await js('document.querySelector("input[type=month]").value==="2026-11"'),'Empty month hides available report');
await input('[aria-label="Расчётный месяц"]','2027-01');await wait('document.querySelector("input[type=month]").value==="2026-12"');
assert(!await js('document.body.innerText.includes("Расчёт начнётся")'),'Calendar and report month differ above range');
await input('[aria-label="Расчётный месяц"]','2026-11');await wait('document.body.innerText.includes("Месяц рассчитан")');
assert(await js('document.body.innerText.includes("Месяц рассчитан")'));
assert(!await js('document.body.innerText.includes("Расходы, убытки и возвратность долгов проверены")'),'Old verification checkbox remains');
await wait('document.body.innerText.includes("Месяц рассчитан")&&window.poolChanges.length===1');assert(!await js('document.body.innerText.includes("Подтвердить начисления")'),"Manual confirmation remains");
await click('Из чего сложилась прибыль');
await wait('document.querySelector("[role=dialog][aria-label^=Состав]")&&document.body.innerText.includes("Тестовый товар")');
await sleep(300);fs.writeFileSync(${JSON.stringify(path.join(scratch,'pool-breakdown.png'))},(await win.webContents.capturePage()).toPNG());
await click('Назад');await wait('!document.querySelector("[inert]")');
assert(await js('document.querySelector("input[type=month]").value==="2026-11"'));
await js('document.querySelectorAll(".overflow-y-auto").forEach(e=>e.scrollTop=0)');
fs.writeFileSync(${JSON.stringify(path.join(scratch, 'desktop.png'))},(await win.webContents.capturePage()).toPNG());
assert(await js('window.poolChanges[0].investors.some(i=>i.id==="one"&&i.initialAmount===1025000)'));
await js('[...document.querySelectorAll("button")].find(e=>e.textContent.includes("Второй инвестор")).click()');await click('Пополнить');
assert(await js('[...document.querySelectorAll("[role=dialog]")].some(e=>e.getAttribute("aria-label")==="Пополнить"&&!e.closest("[inert], [aria-hidden=true]"))'));
assert(await js('getComputedStyle([...document.querySelectorAll("button")].find(e=>e.textContent==="Сохранить")).color==="rgb(0, 0, 0)"'));
await input('[aria-label="Сумма операции пула"]','10000');await click('Сохранить');await click('Подтвердить');await wait('window.poolChanges.length===2');
assert(await js('window.poolChanges[1].investors.some(i=>i.id==="two"&&i.initialAmount===1010000)'));
await wait('[...document.querySelectorAll("[role=dialog]")].some(e=>e.getAttribute("aria-label")==="Второй инвестор")');
await click('Реинвестировать');await input('[aria-label="Сумма операции пула"]','5000');await click('Сохранить');await click('Подтвердить');await wait('window.poolChanges.length===3');
assert(await js('window.poolChanges[2].accounts[0].poolAccounting.reinvestments.some(r=>r.investorId==="two"&&r.amount===5000)'));
await wait('[...document.querySelectorAll("[role=dialog]")].some(e=>e.getAttribute("aria-label")==="Второй инвестор")');
assert(await js('[...document.querySelectorAll("span")].find(e=>e.textContent.startsWith("Вложено"))?.parentElement.querySelector("strong")?.textContent.replaceAll(String.fromCharCode(160),"").replaceAll(" ","")==="1010000,00₽"'),'Reinvested profit counted as cash contribution');
await click('Назад');await wait('!document.querySelector("[inert]")');
await js('[...document.querySelectorAll("summary")].find(e=>e.textContent==="Дополнительно").click()');
for(const label of ['Корректировка','Доли за управление']){
    await click(label);
    assert(await js('[...document.querySelectorAll("[role=dialog]")].some(e=>!e.closest("[inert], [aria-hidden=true]")&&e.getAttribute("aria-label")==='+JSON.stringify(label)+')'));
    await click('Назад');await wait('!document.querySelector("[inert]")');
}
await click('Корректировка');await input('[aria-label="Сумма операции пула"]','123');
await click('Назад');
assert(await js('document.body.innerText.includes("Закрыть без сохранения?")'));
await click('Продолжить');
assert(await js('[...document.querySelectorAll("input")].some(e=>e.getAttribute("aria-label")==="Сумма операции пула"&&e.value==="123")'));
await click('Назад');await click('Закрыть');await wait('!document.querySelector("[inert]")');
await click('+ Добавить инвестора');await input('[aria-label="Имя инвестора пула"]','Оченьдлинноеимяинвесторадляпроверкипереносастрок');await input('[aria-label="Сумма операции пула"]','10000000000');await input('[aria-label="Дата операции пула"]','2026-12-01');await click('Сохранить');await click('Подтвердить');await wait('window.poolChanges.length===4');await wait('!document.querySelector("[inert]")');
await win.setSize(390,844);await js('document.documentElement.classList.add("dark");document.querySelectorAll(".overflow-y-auto").forEach(e=>e.scrollTop=0)');await sleep(300);
assert(await js('document.documentElement.scrollWidth<=window.innerWidth+1'),'Horizontal overflow');fs.writeFileSync(${JSON.stringify(path.join(scratch, 'mobile-dark.png'))},(await win.webContents.capturePage()).toPNG());
await js('[...document.querySelectorAll("button")].find(e=>e.textContent.includes("Второй инвестор")).click()');
await click('Условия');
assert(await js('[...document.querySelectorAll("[role=dialog]")].some(e=>e.getAttribute("aria-label")==="Условия"&&!e.closest("[inert], [aria-hidden=true]"))&&!!document.querySelector("[inert] [role=dialog]")'));
await click('Исправить дату входа');
await input('[aria-label="Дата первого входа"]','2026-11-21');await click('Проверить расчёт');
await wait('document.body.innerText.includes("Разница за закрытые месяцы (2026-11)")');
assert(await js('window.poolChanges.length===4&&document.documentElement.scrollWidth<=innerWidth+1'),'Entry date preview wrote changes or overflowed');
await click('Подтвердить исправление');await wait('window.poolChanges.length===5');
assert(await js('window.poolChanges[4].accounts[0].poolAccounting.entryDateAdjustments.length===1'));
await js('window.switchToLegacy()');await wait('document.body.innerText.includes("Сравнить расчёт")');await click('Сравнить расчёт');await wait('document.body.innerText.toLowerCase().includes("история с")');
await js('document.querySelector("input[type=checkbox]").click()');await click('Сравнить расчёт');await wait('document.body.innerText.toLowerCase().includes("пример за")');
assert(await js('document.documentElement.scrollWidth<=window.innerWidth+1'),'Comparison overflow');
await click('Включить с 2027-01');await click('Подтвердить');await wait('window.poolChanges.length===6');
assert(await js('window.poolChanges[5].accounts[0].poolAccounting.startMonth==="2027-01"'));
await wait('document.body.innerText.includes("Дополнительно")');
await js('[...document.querySelectorAll("summary")].find(e=>e.textContent==="Дополнительно").closest("details").open=true');
await click('Настройки расчёта прибыли');
assert(await js('document.querySelector("select").value==="MONTH"'));
await js('(()=>{const e=document.querySelector("select");e.value="SCHEDULE_PERIOD";e.dispatchEvent(new Event("change",{bubbles:true}))})()');
await click('Сохранить способ расчёта');await wait('window.poolChanges.length===7');
assert(await js('window.poolChanges[6].accounts[0].poolAccounting.terms.some(t=>t.profitBasis==="SCHEDULE_PERIOD"&&t.date==="2026-12-31T21:00:00.000Z")'));
await wait('!document.querySelector("[inert]")');await click('Настройки расчёта прибыли');
await wait('[...document.querySelectorAll("button")].some(e=>e.textContent==="Сохранить способ расчёта"&&e.disabled)');
await js('window.switchToHistorical()');await wait('document.body.innerText.includes("Пул для пересчёта")&&document.body.innerText.includes("Сравнить расчёт")');
await click('Сравнить расчёт');await wait('document.body.innerText.toLowerCase().includes("история с 2026-08 по 2026-12")');
assert(!await js('document.body.innerText.includes("Сравнить расчёт")'));
await click('Включить с пересчётом');await click('Назад');
assert(await js('window.poolChanges.length===7'));
await click('Включить с пересчётом');await click('Подтвердить');await wait('window.poolChanges.length===8');
assert(await js('window.poolChanges[7].accounts[0].poolAccounting.closed.map(r=>r.month).join(",")==="2026-08,2026-09,2026-10,2026-11"'));
await js('window.showCash()');await wait('!!window.cashSnapshot');await sleep(350);
assert(await js('document.body.innerText.replaceAll(String.fromCharCode(160),"").replaceAll(" ","").includes("145000,00")'),'Current month is excluded from withdrawal');
assert(!await js('document.body.innerText.includes("Подтвердить начисления")||document.body.innerText.includes("Пока не подтверждено")'),'Confirmation gate remains in withdrawal sheet');
assert(await js('window.cashSnapshot.account.poolAccounting.closed.length===3'),'Past months were not calculated automatically');
assert(await js('window.cashSnapshot.balances.manager.available===145000'),'Cash preview and ledger disagree');
assert(await js('[...document.querySelectorAll("[data-profit-month]")].find(e=>e.dataset.profitMonth==="2026-12").innerText.includes("По данным на сегодня")'),'Current month status missing');
await js('document.querySelectorAll(".overflow-y-auto").forEach(e=>e.scrollTop=0)');await sleep(300);assert(await js('document.documentElement.scrollWidth<=innerWidth+1'),'Automatic cash phone overflow');
fs.writeFileSync(${JSON.stringify(path.join(scratch,'cash-automatic-phone-dark.png'))},(await win.webContents.capturePage()).toPNG());
await js('window.openProfile("cash_two")');await wait('document.body.innerText.includes("Все операции")');
assert(await js('document.body.textContent.includes("Вложено")'),'Cash contribution missing on investor profile');
assert(!await js('document.body.innerText.includes("Мой капитал")'));
await js('document.querySelector(".lucide-hand-coins").closest("section").scrollIntoView({block:"start"})');
await sleep(300);
assert(await js('document.body.innerText.includes("Прибыль за период") && document.documentElement.scrollWidth<=innerWidth+1'));
fs.writeFileSync(${JSON.stringify(path.join(scratch,'investor-cards-phone.png'))},(await win.webContents.capturePage()).toPNG());
for(const [row,tab] of [['Получено','Начисления'],['Выплачено','Выплаты'],['К выплате','Начисления']]){
  await js('[...document.querySelector(".lucide-hand-coins").closest("section").querySelectorAll("button")].find(b=>b.textContent.startsWith('+JSON.stringify(row)+')).click()');
  await wait('document.body.innerText.includes("Детализация прибыли")');
  assert(await js('[...document.querySelectorAll("button")].some(b=>b.textContent==='+JSON.stringify(tab)+'&&b.classList.contains("border-b-2"))'));
  await click('Закрыть');await wait('!document.body.innerText.includes("Детализация прибыли")');
}
await win.setSize(1100,900);await js('document.documentElement.classList.remove("dark")');await click('Свой');await sleep(350);
assert(await js('document.querySelectorAll("input[type=date]").length===2'));
fs.writeFileSync(${JSON.stringify(path.join(scratch,'investor-cards-light.png'))},(await win.webContents.capturePage()).toPNG());
await win.setSize(390,844);await js('document.documentElement.classList.add("dark");window.scrollTo(0,0)');
await js('window.openProfile("cash_one")');await wait('document.body.innerText.includes("Можно вывести из прибыли сейчас")');
assert(await js('document.body.innerText.includes("Вложено")'),'Cash contribution missing on owner profile');
await sleep(350);
assert(await js('document.body.innerText.replaceAll(String.fromCharCode(160),"").replaceAll(" ","").includes("217500,00")&&document.documentElement.scrollWidth<=innerWidth+1'));
fs.writeFileSync(${JSON.stringify(path.join(scratch,'owner-page.png'))},(await win.webContents.capturePage()).toPNG());
await click('Сделать выплату');assert(await js('ownerAction.kind==="EXPENSE"&&ownerAction.poolPayout&&ownerAction.investorId==="cash_one"'));
await click('Пополнить');assert(await js('ownerAction.kind==="INCOME"&&ownerAction.accountId==="cash_pool"'));
await click('Реинвестировать');await wait('document.body.innerText.includes("Прошлые месяцы")');await click('Назад');
await wait('!document.querySelector("[role=dialog]")');await js('document.querySelector("[aria-label=Условия]").click()');await wait('document.querySelectorAll("[role=radio]").length===3');await click('Назад');
await wait('!document.querySelector("[role=dialog]")');
const setOwnerMode=async(index,label)=>{
  await js('document.querySelector("[aria-label=Условия]").click()');
  await wait('document.querySelectorAll("[role=radio]").length===3');
  await js('document.querySelectorAll("[role=radio]")['+index+'].click()');
  await click('Сохранить');
  await wait('!document.querySelector("[role=dialog]")&&document.querySelector("[aria-label=Условия]")?.innerText.includes('+JSON.stringify(label)+')');
  if(index)assert(!await js('document.body.innerText.includes("Оставлять для выплаты")'),'Old payout label remains');
};
await js('document.querySelector("[aria-label=Условия]").click()');
await wait('document.querySelectorAll("[role=radio]").length===3');
await input('[aria-label="Месяц новых условий"]','2027-03');
await js('document.querySelectorAll("[role=radio]")[1].click()');
await wait('document.body.innerText.includes("01.04.2027")');
await click('Сохранить');await wait('!document.querySelector("[role=dialog]")&&document.body.innerText.includes("С 03.2027 · Реинвестировать только прибыль с вложений")');
await js('document.querySelector("[aria-label=Условия]").click()');
await wait('document.querySelector("input[aria-label^=Месяц][aria-label$=условий]")?.value==="2027-03"&&document.querySelectorAll("[role=radio]")[1]?.getAttribute("aria-checked")==="true"');
await js('document.querySelectorAll("[role=radio]")[0].click()');
await click('Сохранить');await wait('!document.querySelector("[role=dialog]")&&document.body.innerText.includes("Оставлять для выплаты")');
await setOwnerMode(1,'С 01.2027 · Реинвестировать только прибыль с вложений');
await setOwnerMode(2,'С 01.2027 · Реинвестировать прибыль с вложений и за управление');
await js('window.openProfile("cash_two")');await wait('document.body.innerText.includes("Все операции")');
await js('window.openProfile("cash_one")');await wait('document.body.innerText.includes("С 01.2027 · Реинвестировать прибыль с вложений и за управление")');
assert(!await js('document.body.innerText.includes("Оставлять для выплаты")'));
await setOwnerMode(0,'Оставлять для выплаты');
await setOwnerMode(2,'С 01.2027 · Реинвестировать прибыль с вложений и за управление');
await js('document.querySelector("button[aria-label*=ноябрь]").click()');await wait('document.body.innerText.includes("Моя прибыль")');
await click('Закрыть');await wait('!document.querySelector("[role=dialog]")');
await click('История');await click('Выплаты');await wait('document.body.innerText.includes("Выплата прибыли")');
await click('Все');await js('window.scrollTo(0,0)');await sleep(250);
fs.writeFileSync(${JSON.stringify(path.join(scratch,'owner-history.png'))},(await win.webContents.capturePage()).toPNG());
await click('Обзор');await js('document.querySelector("details").open=true');await wait('document.body.innerText.includes("Периоды инвестирования")');
await win.setSize(1100,900);await js('document.documentElement.classList.remove("dark");document.documentElement.classList.add("shell-floating");document.getElementById("root").classList.add("page-push-layer");window.scrollTo(0,0)');await sleep(350);
await sleep(400);
assert(await js('(()=>{const group=document.querySelector("[role=group]");const [a,b]=group.querySelectorAll("button");return !!group.querySelector(".nav-glass-pill")&&a.getAttribute("aria-pressed")==="true"&&getComputedStyle(a).color!==getComputedStyle(b).color})()'));
fs.writeFileSync(${JSON.stringify(path.join(scratch,'owner-light-tabs.png'))},(await win.webContents.capturePage()).toPNG());
await js('document.documentElement.classList.remove("shell-floating");document.getElementById("root").classList.remove("page-push-layer")');
fs.writeFileSync(${JSON.stringify(path.join(scratch,'owner-desktop.png'))},(await win.webContents.capturePage()).toPNG());
await win.setSize(390,844);await js('document.documentElement.classList.add("dark")');
await js('window.showOwner()');await wait('document.body.innerText.includes("Тестовый общий пул")');
await js('document.querySelector("button[aria-label^=Открыть][aria-label$=пул]").click()');
await wait('!!document.querySelector("[aria-label*=Первый]")');
await wait('!!document.querySelector("button[aria-label^=Получено][aria-label*=инвесторам]")');
await js('document.querySelector("button[aria-label^=Получено]").closest("section").scrollIntoView({block:"start"})');await sleep(400);
fs.writeFileSync(${JSON.stringify(path.join(scratch,'profit-tiles.png'))},(await win.webContents.capturePage()).toPNG());
await js('document.querySelector("tr button[aria-label*=Первый]").click()');
assert(await js('profileTarget.join() === "one,ui_pool"&&!document.querySelector("[role=dialog]")'));
await js('window.profileTarget=null;document.querySelector("tr button[aria-label*=Первый]").closest("tr").click()');
await wait('document.body.innerText.includes("Прибыль и выплаты")');
await js('document.querySelector("h2 button[aria-label*=Первый]").click()');
assert(await js('profileTarget.join() === "one,ui_pool"'));
await wait('!document.querySelector("[role=dialog]")');
await click('Участники');await wait('!!document.querySelector("[role=dialog] button[aria-label*=Первый]")');
await js('window.profileTarget=null;[...document.querySelectorAll("[role=dialog] button")].find(b=>b.getAttribute("aria-label")==="Открыть профиль: Первый инвестор").click()');
assert(await js('profileTarget.join() === "one,ui_pool"'));
await js('document.querySelector("tr button[aria-label*=Первый]").closest("tr").click()');
await wait('document.body.innerText.includes("Прибыль и выплаты")');
await click('Условия');
await js('[...document.querySelectorAll("[role=radio]")].find(b=>b.textContent.includes("Прибыль с вложений и за управление")).click()');
await wait('document.body.innerText.includes("01.02.2027")');
await click('Сохранить');await wait('document.body.innerText.includes("С 01.2027 · Реинвестировать прибыль с вложений и за управление")');
assert(await js('document.documentElement.scrollWidth<=innerWidth+1'),'Owner card overflow');
assert(!await js('document.body.innerText.includes("Капитал на следующий месяц")'),'Removed capital forecast remains');
await sleep(300);fs.writeFileSync(${JSON.stringify(path.join(scratch,'owner-summary.png'))},(await win.webContents.capturePage()).toPNG());
await click('Реинвестировать');await click('Прошлые месяцы');await click('Вся сумма');
assert(await js('[...document.querySelectorAll("input")].some(e=>e.getAttribute("aria-label")==="Сумма операции пула"&&e.value==="50000")'),'Historical manager balance missing');
await click('Сохранить');await wait('document.body.innerText.includes("В капитал с сегодняшнего дня")');await click('Проверить данные');
await click('Назад');await click('Закрыть');await wait('[...document.querySelectorAll("[role=dialog] button")].some(b=>b.textContent.trim()==="Сделать выплату")');
assert(!await js('document.body.innerText.includes("Вернуть вложение")||document.body.innerText.includes("Выплатить себе")'));
await click('Сделать выплату');await wait('document.body.innerText.includes("Оформление расхода")');
assert(await js('window.paymentAction==="EXPENSE"&&document.body.innerText.includes("Первый инвестор")&&document.body.innerText.includes("Тестовый общий пул")&&!document.querySelector("[aria-pressed=true]")'));
await click('Вернуть вложения');await wait('document.body.innerText.includes("Всю доступную сумму")');
await input('[aria-label="Сумма расхода"]','100');await click('Подтвердить расход');await click('Отмена');
await click('Из прибыли');await click('Всю доступную сумму');
assert(await js('document.querySelector("input[type=number]").value==="75000"'));
await js('window.scrollTo(0,0)');await sleep(250);
fs.writeFileSync(${JSON.stringify(path.join(scratch,'pool-payment.png'))},(await win.webContents.capturePage()).toPNG());
await click('Подтвердить расход');await wait('document.body.innerText.includes("Как инвестору")&&document.body.innerText.includes("За управление")');await click('Отмена');
await js('window.showUndoDialogs();window.undoPayment()');await wait('document.body.innerText.includes("Удалить платёж из общего пула?")');
assert(await js('document.body.innerText.includes("Закрытые месяцы и автоматическое реинвестирование будут пересчитаны")'),'Missing closed-month confirmation');
assert(await js('document.body.innerText.includes("Отрицательный остаток")'),'Missing paid/reinvested profit warning');
await sleep(250);fs.writeFileSync(${JSON.stringify(path.join(scratch,'payment-undo-confirm-phone-dark.png'))},(await win.webContents.capturePage()).toPNG());
await click('Отмена');await wait('window.undoDone');assert(await js('window.undoResult===null&&!window.undoError'),'Cancel submitted deletion');
await js('window.readUndoSnapshot()');assert(await js('window.undoSnapshot.account.poolAccounting.closed[0].gross===100000'),'Cancel changed closed month');
await js('window.undoPayment()');await wait('document.body.innerText.includes("Удалить и пересчитать")');await click('Удалить и пересчитать');await wait('window.undoDone');
assert(await js('!window.undoError&&window.undoResult.changed.sales[0].remainingAmount===200000'),'Confirmed undo did not restore debt');
assert(await js('window.undoResult.account.poolAccounting.closed[0].gross===0&&window.undoResult.account.poolAccounting.reinvestments.length===1'),'Closed profit or automatic capital was not recalculated');
assert(await js('window.undoResult.changed.investors.some(i=>i.id==="one"&&i.initialAmount===1000000)'),'Automatic reinvestment capital remains');
await js('window.prepareContractCache()');await js('window.deleteContract()');await wait('document.body.innerText.includes("Удалить договор из пула?")');
assert(await js('document.body.innerText.includes("первый взнос и все его платежи")&&document.body.innerText.includes("Товар вернётся на склад")'),'Missing contract deletion consequences');
assert(await js('document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll("button")].find(e=>e.textContent==="Удалить договор").getBoundingClientRect().bottom<=innerHeight'),'Contract confirmation overflows phone');
fs.writeFileSync(${JSON.stringify(path.join(scratch,'contract-delete-confirm-phone-dark.png'))},(await win.webContents.capturePage()).toPNG());
await click('Отмена');await wait('window.deleteDone');assert(await js('window.deleteResult===null&&!window.deleteError'),'Cancel submitted contract deletion');
await js('window.readContractCache()');assert(await js('window.contractCache.sales.length===1&&window.contractCache.products[0].stock===4'),'Cancel changed contract or stock cache');
await js('window.deleteContract()');await wait('document.body.innerText.includes("Удалить договор из пула?")');await click('Удалить договор');await wait('window.deleteDone');
assert(await js('!window.deleteError&&window.deleteResult.changed.deleted.sales.includes("delete_sale")'),'Confirmed contract deletion failed');
assert(await js('window.deleteResult.cash===1000000&&window.deleteResult.account.poolAccounting.closed[0].gross===0&&window.deleteResult.account.poolAccounting.reinvestments.length===0'),'Contract cancellation cash or profit mismatch');
await wait('(async()=>{await window.readContractCache();return window.contractCache.sales.length===0&&window.contractCache.expenses.length===0&&window.contractCache.stockMovements.length===0&&window.contractCache.products[0].stock===6})()');
for (const [returned,expected] of [[10000,'1000000,00₽'],[1005000,'0,00₽']]) {
  await js('window.returnTestCapital('+returned+')');
  await wait('!document.body.innerText.includes("Вложено")');
  await wait('[...document.querySelectorAll("button")].some(e=>e.textContent.includes("Второй инвестор"))');
  await js('[...document.querySelectorAll("button")].find(e=>e.textContent.includes("Второй инвестор")).click()');
  await wait('document.body.innerText.includes("Вложено")');
  assert.equal(await js('[...document.querySelectorAll("span")].find(e=>e.textContent.startsWith("Вложено"))?.parentElement.querySelector("strong")?.textContent.replaceAll(String.fromCharCode(160),"").replaceAll(" ","")'),expected,'Capital return did not reduce initial investment');
}
await js('window.openPersonal()');await wait('document.body.textContent.includes("Всего в кассе")');
await sleep(350);
fs.writeFileSync(${JSON.stringify(path.join(scratch,'cash-phone.png'))},(await win.webContents.capturePage()).toPNG());
await click('Приход');assert(await js('lastAction==="INCOME"'));
await click('Расход');assert(await js('lastAction==="EXPENSE"'));
await click('Перевод');await input('[aria-label="Сумма в рублях"]','15000');
await js('document.querySelector("form button[type=submit]").click()');
await wait('window.cashResult?.length===2&&document.body.innerText.includes("Перевод выполнен")');
assert(await js('cashResult[0].cashEntries[0].amount===15000&&cashResult[1].cashEntries[0].kind==="IN"'));
await js('document.querySelector("button[aria-label^=Открыть][aria-label$=счёт]").click()');
await wait('document.body.innerText.includes("Моя прибыль")');await sleep(350);
assert(await js('document.body.innerText.includes("Последние операции") && document.querySelector("button[aria-label^=Получено]")'));
await click('Реинвестировать');
assert(await js('document.querySelector("form input").value.replaceAll(String.fromCharCode(160),"")==="100000"'));
await input('[aria-label="Сумма в рублях"]','25000');
await js('document.querySelector("form button[type=submit]").click()');
await wait('window.cashResult?.length===1&&document.body.innerText.includes("Прибыль переведена в капитал")');
await sleep(400);
const details=await js('document.body.innerText.replaceAll(String.fromCharCode(160),"").replaceAll(" ","")');
for (const amount of ['985000,00','825000,00','75000,00']) assert(details.includes(amount),amount+' absent');
assert(await js('document.documentElement.scrollWidth<=innerWidth+1'));
fs.writeFileSync(${JSON.stringify(path.join(scratch,'cash-account-phone.png'))},(await win.webContents.capturePage()).toPNG());
win.setSize(1100,900);
await js('document.documentElement.classList.remove("dark");document.getAnimations().filter(a=>a instanceof CSSTransition).forEach(a=>a.finish())');
await sleep(500);
assert(await js('(()=>{const card=getComputedStyle(document.querySelector("article.cash-card"));return [...document.querySelectorAll("button[aria-label^=Получено],button[aria-label^=Выплачено],button[aria-label^=К]")].filter(b=>b.getAttribute("aria-label").includes("открыть операции")).every(b=>{const tile=getComputedStyle(b.closest("article"));return tile.background===card.background&&tile.borderRadius===card.borderRadius})})()'),'Cash profit tile style');
fs.writeFileSync(${JSON.stringify(path.join(scratch,'cash-account.png'))},(await win.webContents.capturePage()).toPNG());
await win.setSize(390,844);await js('document.documentElement.classList.add("dark");window.openSolo()');
await wait('document.body.innerText.includes("Отдельный вклад")');
await js('document.querySelector("button[aria-label^=Открыть][aria-label$=вклад]").click()');
await wait('document.body.innerText.includes("Управляющий")');await sleep(400);
await click('Реинвестировать');await wait('document.querySelector("form input")?.value.replaceAll(String.fromCharCode(160),"")==="60000"');
await sleep(250);fs.writeFileSync(${JSON.stringify(path.join(scratch,'solo-manual.png'))},(await win.webContents.capturePage()).toPNG());
await input('[aria-label="Сумма в капитал"]','25000');
await js('document.querySelector("form button[type=submit]").click()');
await wait('window.soloData?.investors[0].initialAmount===825000 && !document.querySelector("form")');
await click('Реинвестировать');await wait('document.querySelector("form input")?.value.replaceAll(String.fromCharCode(160),"")==="35000"');
await js('[...document.querySelectorAll("form button")].find(b=>b.textContent.startsWith("Управляющий")).click()');
await wait('document.querySelector("form input")?.value.replaceAll(String.fromCharCode(160),"")==="40000"');
await js('document.querySelector("form button[type=submit]").click()');
await wait('window.soloData.accounts[0].cashEntries.length===2 && !document.querySelector("form")');
await js('[...document.querySelectorAll("button")].find(b=>b.textContent.startsWith("В конце месяца")).click()');
await wait('document.querySelectorAll("form input[type=checkbox]").length===2');
await js('document.querySelectorAll("form input[type=checkbox]").forEach(e=>e.click())');
await sleep(300);fs.writeFileSync(${JSON.stringify(path.join(scratch,'solo-auto.png'))},(await win.webContents.capturePage()).toPNG());
await click('Сохранить');
await wait('window.soloData.accounts[0].reinvestPlan?.manager && window.soloData.accounts[0].reinvestPlan.investor && !document.querySelector("form")');
await sleep(350);
assert(await js('document.documentElement.scrollWidth<=innerWidth+1'));
const soloText=await js('document.body.innerText.replaceAll(String.fromCharCode(160),"").replaceAll(" ","")');
for(const n of ['1000000,00','825000,00','40000,00','865000,00','35000,00'])assert(soloText.includes(n),n+' not found on investor account');
fs.writeFileSync(${JSON.stringify(path.join(scratch,'solo-capital.png'))},(await win.webContents.capturePage()).toPNG());
assert.equal(errors.length,0,errors.join('\\n'));console.log(JSON.stringify({ok:true,checks:['individual account reinvestment and monthly plan','investor cards, breakdown and period','cash transfer and reinvestment','glass tabs, monthly breakdown, switch and persist all reinvestment modes','owner overview, history, chart, actions and ordinary investor','participant card to both expense choices','automatic monthly calculation without buttons','automatic reinvestment','capital deposit','manual reinvestment','new investor','390px dark layout','legacy future activation','legacy activation with full history','scheduled profit basis','current profit included in withdrawal','three past months frozen, current live','payment undo confirmation and cancel','confirmed undo restores debt and recalculates capital','contract deletion confirmation and cancel','contract deletion updates cash, capital, stock and offline cache','no console errors'],screenshots:${JSON.stringify(scratch)}}));app.exit(0);
}catch(e){console.error(e);console.error(JSON.stringify(errors));if(win){console.error(await win.webContents.executeJavaScript('document.body.innerText'));fs.writeFileSync(${JSON.stringify(path.join(scratch, 'failure.png'))},(await win.webContents.capturePage()).toPNG());}app.exit(1)}});setTimeout(()=>app.exit(2),90000);`);
        const electronEnv = { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' };
        delete electronEnv.ELECTRON_RUN_AS_NODE;
        const child = spawn(require('electron'), [runner, `--user-data-dir=${path.join(scratch, 'profile')}`], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: electronEnv });
        child.stdout.on('data', d => process.stdout.write(d));
        child.stderr.on('data', d => fs.appendFileSync(path.join(scratch, 'electron.log'), d));
        const code = await new Promise(resolve => child.on('exit', resolve));
        if (code !== 0)
            throw Error(`Electron UI test exited ${code}; log: ${scratch}/electron.log`);
        const final = await service.preview(owner, id);
        if (final.account.poolAccounting.closed.length !== 1 || final.balances.investors.two.available !== -5000)
            throw Error('UI financial result mismatch');
        const confirmedCash=await service.preview(owner,cashAccount.id);
        if(confirmedCash.account.poolAccounting.closed.length!==3||confirmedCash.balances.manager.available!==145000||confirmedCash.balances.investors.cash_one.available!==72500)throw Error('One-click cash confirmation mismatch');
        const deletedContract=await service.preview(owner,deletionAccount.id);
        if(deletedContract.cash!==1000000||deletedContract.account.poolAccounting.closed[0].gross!==0)throw Error('Contract deletion financial result mismatch');
        if((await db.query('SELECT id FROM data_items WHERE user_id=$1 AND id=ANY($2::text[])',[owner,[deletionSale.id,deletionPurchase.id,deletionMovement.id]])).rows.length)throw Error('Deleted contract dependencies remain');
        console.log('Local UI financial assertions passed. Artifacts: ' + scratch);
    }
    finally {
        if (vite)
            await vite.close();
        if (http)
            await new Promise(resolve => http.close(resolve));
        for (const f of [entry, html, runner])
            fs.rmSync(f, { force: true });
        if (db)
            await db.end();
        await raw.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        await raw.end();
    }
})().catch(e => { console.error(e.message); process.exitCode = 1; });
