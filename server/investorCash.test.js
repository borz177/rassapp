const {test,before,after} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {Pool} = require('pg');
const {changeInvestorCash,settleInvestorCash} = require('./investorCash');
const {createPoolService} = require('./pools/service');
const domain = require('./api/domain');
const url = process.env.POOL_TEST_DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5434/finuchet';
if (!['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname)) throw Error('Local database required');
const raw = new Pool({connectionString:url});
const schema = 'icap_'+randomUUID().replaceAll('-','');
let pool, P;
before(async()=>{
  P=await import('../shared/profit.js');
  await raw.query('CREATE SCHEMA '+schema);
  pool = new Pool({connectionString:url,options:'-c search_path='+schema});
  await pool.query(`CREATE TABLE users(id text primary key, role text, blocked boolean default false);
    CREATE TABLE data_items(id text primary key, user_id text, type text, data jsonb, updated_at timestamptz default now())`);
});
after(async()=>{
  if(pool) await pool.end();
  await raw.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
  await raw.end();
});
const payment=(id,date,amount)=>({id,date,amount,isPaid:true,isRealPayment:true});
async function fixture(rate=60) {
  const owner=randomUUID(), user={id:owner,role:'manager'};
  const investor={id:'i',name:'Иван',joinedDate:'2025-01-01',profitPercentage:rate,initialAmount:500000};
  const account={id:'a',type:'INVESTOR',name:'Личный вклад',ownerId:'i',initialBalance:500000};
  const sale={id:'s',customerId:'buyer',accountId:'a',startDate:'2025-01-01',buyPrice:100000,totalAmount:200000,
    paymentPlan:[payment('nov','2026-11-30',40000),payment('dec','2026-12-05',100000),payment('jan','2027-01-15',60000)]};
  let time=Date.parse('2026-12-20T11:00:00+03:00');
  const deps={pool,getSubscriptionState:async()=>({}),getInvestorLimitState:async()=>({lockedAccountIds:[]}),now:()=>time};
  await pool.query("INSERT INTO users(id,role) VALUES($1,'manager')",[owner]);
  const save=async(type,data)=>pool.query("INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4)",[owner+data.id,owner,type,data]);
  await save('accounts',account);await save('investors',investor);await save('sales',sale);
  const get=async id=>(await pool.query("SELECT data FROM data_items WHERE id=$1",[owner+id])).rows[0].data;
  const call=(params={},who=user)=>changeInvestorCash(deps,who,{accountId:'a',investorId:'i',revision:0,planId:'',source:'investor',
    amount:1000,kind:'MANUAL',requestId:randomUUID(),...params});
  const plan=(params={})=>call({source:undefined,kind:'PLAN',investor:true,manager:true,...params});
  const close=async date=>{time=Date.parse(date);await settleInvestorCash(deps,owner);};
  return {get,save,call,plan,close,deps,user,sale,account,investor,owner};
}
test('Обособленные капиталы и проценты, защита от повторного запроса и переплаты',async()=>{
  const f=await fixture();
  for (const amount of [0,-1,0.011,Infinity]) await assert.rejects(f.call({amount}),{status:400});
  await assert.rejects(f.call({amount:42000.01}),{status:409});
  await assert.rejects(f.call({amount:28000.01,source:'manager'}),{status:409});
  const requestId=randomUUID();
  await Promise.all(Array.from({length:5},()=>f.call({requestId,amount:42000})));
  await assert.rejects(f.call({requestId,amount:12}),{status:409});
  await assert.rejects(f.call({revision:1}),{status:409});
  const {accounts:[a],investors:[i]}=await f.call({revision:1,amount:12345.67,source:'manager'});
  assert.equal(i.initialAmount,542000);
  assert.equal(P.getInvestorAmountAt(i,Date.parse('2026-12-01')),500000);
  assert.equal(i.investmentPeriods[0].capitalChanges.length,1);
  assert.equal(a.cashEntries.length,2);
  assert.deepEqual(P.investorCashProfit(a,i,[f.sale],[],false,f.deps.now()),{investor:0,manager:15654.33});
  assert.equal(P.paymentManagerPercent(a,[i],f.sale,f.sale.paymentPlan[2]),40);
  assert.deepEqual(domain.accountBalances([a],[f.sale],[]),domain.accountBalances([f.account],[f.sale],[]));
  const svc=createPoolService(f.deps);
  await assert.rejects(svc.guardWrite(f.owner,'investors',f.investor,i),{status:409});
  await assert.rejects(svc.guardWrite(f.owner,'accounts',f.account,a),{status:409});
  await svc.guardWrite(f.owner,'accounts',{...a,name:'Новый'},a);
});
test('Авто на границе года по Москве. Старые доходы остаются, выплаты и ручная операция вычитаются',async()=>{
  const f=await fixture();
  const costs=[{id:'paid',payoutType:'PROFIT',investorId:'i',amount:2000},
    {id:'share',fromProfit:true,amount:1000},{id:'m',fromProfit:true,profitSource:'MANAGER',amount:300}];
  for(const e of costs)await f.save('expenses',{...e,accountId:'a',date:'2026-12-10'});
  await f.call({amount:1000});
  const set=await f.plan({revision:1});
  const planId=set.accounts[0].reinvestPlan.id;
  await f.close('2026-12-31T20:59:59Z');assert.equal((await f.get('a')).cashEntries.length,1);
  await Promise.all(Array.from({length:4},()=>f.close('2026-12-31T21:00:00Z')));
  const a=await f.get('a');
  assert.deepEqual(a.cashEntries.map(r=>r.amount),[1000,19300,26400]);
  assert.equal(a.cashEntries[2].month,'2026-12');
  assert.equal((await f.get('i')).initialAmount,527400);
  await f.plan({planId,revision:3,investor:false});
  await f.close('2027-04-01');
  assert.deepEqual((await f.get('a')).cashEntries.map(r=>r.amount),[1000,19300,26400,12000]);
  assert.equal((await f.get('a')).reinvestPlan.month,'2027-04');
});
test('Простой, переход через пустые месяцы, отдельно инвестор, отключение',async()=>{
  const f=await fixture();
  const {accounts:[a]}=await f.plan({manager:false});
  await f.close('2027-03-01');
  assert.deepEqual((await f.get('a')).cashEntries.map(r=>r.amount),[30000,18000]);
  assert.equal((await f.get('i')).initialAmount,548000);
  await f.plan({planId:a.reinvestPlan.id,revision:2,manager:false,investor:false});
  await f.close('2027-06-01');
  assert.equal((await f.get('a')).reinvestPlan.month,'2027-03');
});
test('Нулевой процент, 100%, нехватка прибыли и источник',async()=>{
  for(const rate of [0,100]){
    const f=await fixture(rate);
    await assert.rejects(f.call({source:rate?'manager':'investor'}),{status:409});
    await f.plan();await f.close('2027-01-01');
    const a=await f.get('a');
    assert.equal(a.cashEntries.length,1);assert.equal(a.cashEntries[0].amount,50000);
    assert.equal((await f.get('i')).initialAmount,rate?550000:500000);
  }
});
test('Ограничения доступа, отдельный вклад и счёт в пуле',async()=>{
  const f=await fixture();
  await assert.rejects(f.call({}, {...f.user,role:'employee'}),{status:403});
  await assert.rejects(f.call({investorId:'foreign'}),{status:403});
  await assert.rejects(f.call({source:'fake'}),{status:400});
  await f.save('accounts',{id:'pool',type:'POOL',poolMemberIds:['i']});
  await assert.rejects(f.call({accountId:'pool'}),{status:403});
  await assert.rejects(f.call(),{status:409});
  assert.equal((await f.get('i')).initialAmount,500000);
  await f.call({source:'manager'});
  assert.equal((await f.get('i')).initialAmount,500000);
  assert.deepEqual(await f.get('pool'),{id:'pool',type:'POOL',poolMemberIds:['i']});
});
test('После реинвестирования нельзя вывести ту же прибыль или чужой капитал',async()=>{
  const f=await fixture();
  await f.call({amount:42000});
  await f.call({amount:1000,revision:1,source:'manager'});
  const svc=createPoolService(f.deps);
  const check = e => svc.guardWrite(f.owner,'expenses',{id:'out',date:'2026-12-20',accountId:'a',...e});
  await assert.rejects(check({amount:0.01,payoutType:'PROFIT',investorId:'i'}),{status:409});
  for(const [source,amount] of [['PROFIT',27000],['CAPITAL',1000]]) {
    const payout={category:'Моя выплата',managerPayoutSource:source,amount};
    await check(payout);
    await assert.rejects(check({...payout,amount:amount+0.01}),{status:409});
  }
});
test('При сбое сохранения вклада вся операция откатывается и повтор проходит один раз',async()=>{
  const f=await fixture();
  const requestId=randomUUID();
  f.deps.pool={connect:async()=>{
    const client=await pool.connect();
    return {release:()=>client.release(),query:(sql,params)=>{
      if(sql.startsWith('UPDATE') && params[1]==='investors') throw Error('Сбой записи');
      return client.query(sql,params);
    }};
  }};
  await assert.rejects(f.call({requestId}),/Сбой записи/);
  assert.deepEqual(await f.get('a'),f.account);
  assert.deepEqual(await f.get('i'),f.investor);
  f.deps.pool=pool;
  await f.call({requestId});
  await f.call({requestId});
  assert.equal((await f.get('a')).cashEntries.length,1);
  assert.equal((await f.get('i')).initialAmount,501000);
});
test('Отмена до границы месяца, устаревшие настройки и нулевой остаток',async()=>{
  const f=await fixture();
  const {accounts:[a]}=await f.plan();
  const planId=a.reinvestPlan.id;
  await assert.rejects(f.plan({manager:false}),{status:409});
  const {accounts:[b]}=await f.plan({planId,manager:false,investor:false});
  await f.close('2027-01-16');
  assert.equal((await f.get('a')).cashEntries,undefined);
  await f.plan({planId:b.reinvestPlan.id});
  await f.save('expenses',{id:'x',accountId:'a',payoutType:'PROFIT',investorId:'i',date:'2027-01-15',amount:18000});
  await f.close('2027-02-01');
  assert.deepEqual((await f.get('a')).cashEntries.map(r=>r.amount),[12000]);
  assert.equal((await f.get('i')).initialAmount,500000);
});
test('Автоматическое зачисление нечётной копейки сохраняет общую сумму',async()=>{
  const f=await fixture(50);
  const sale={...f.sale,buyPrice:1,totalAmount:2,paymentPlan:[payment('p','2026-12-10',0.02)]};
  await pool.query("UPDATE data_items SET data=$1 WHERE id=$2",[sale,f.owner+'s']);
  const {accounts:[plan]}=await f.plan();
  const svc=createPoolService(f.deps);
  await svc.guardWrite(f.owner,'accounts',null,plan,true);
  await f.close('2027-01-01');
  const a=await f.get('a'), i=await f.get('i');
  assert.deepEqual(a.cashEntries.map(r=>r.amount),[0.01]);
  assert.equal(i.initialAmount,500000.01);
  assert.deepEqual(P.investorCashProfit(a,i,[sale],[],false,f.deps.now()),{manager:0,investor:0});
  await assert.rejects(svc.guardWrite(f.owner,'accounts',null,a,true),{status:409});
});

test('счёт инвестора — перевод прибыли не меняет деньги, вклад и процент, повтор безопасен',async()=>{
  const f=await fixture();
  const body={kind:'PROFIT_TRANSFER',destination:'PROFIT',confirmed:true,amount:1234.56,requestId:randomUUID(),
    managerBefore:28000,investorBefore:42000,source:undefined};
  for(const payload of [{amount:28000.01},{amount:0},{amount:1.003},{confirmed:false},{revision:4},
      {investorId:'other'},{managerBefore:28001},{investorBefore:42001}])
    await assert.rejects(f.call({...body,...payload}),e=>[400,403,409].includes(e.status));
  await assert.rejects(f.call(body,{...f.user,role:'employee'}),e=>e.status===403);
  await Promise.all([f.call(body),f.call(body)]);
  await assert.rejects(f.call({...body,kind:'MANUAL',source:'investor'}),e=>e.status===409);
  await assert.rejects(f.call({...body,requestId:randomUUID()}),e=>e.status===409);
  const a=await f.get('a');
  assert.equal(a.cashEntries.length,1);
  assert.deepEqual(await f.get('i'),f.investor);
  assert.deepEqual(domain.accountBalances([a],[f.sale],[]),domain.accountBalances([f.account],[f.sale],[]));
  const profit=a=>P.investorCashProfit(a,f.investor,[f.sale],[],false,Date.parse('2026-12-22'));
  assert.deepEqual(profit(a),{investor:43234.56,manager:26765.44});
  await assert.rejects(f.call({revision:1,amount:26765.45,source:'manager'}),e=>e.status===409);
  await f.call({revision:1,amount:43234.56});
  assert.deepEqual(profit(await f.get('a')),{investor:0,manager:26765.44});
});

test('отдельный счёт — перевод во вклад, повтор, откат с возвратом в прибыль управляющего',async()=>{
  const f=await fixture();
  const body={kind:'PROFIT_TRANSFER',destination:'CAPITAL',confirmed:true,amount:28000,requestId:randomUUID(),
    managerBefore:28000,investorBefore:42000,capitalBefore:500000,source:undefined};
  await assert.rejects(f.call({...body,capitalBefore:2}),e=>e.status===409);
  await f.call(body);
  const a=(await f.call(body)).accounts[0];
  const investor=await f.get('i');
  assert.equal(investor.initialAmount,528000);
  assert.equal(investor.profitPercentage,60);
  assert.equal(P.getInvestorAmountAt(investor,Date.parse('2026-12-01')),500000);
  assert.equal(a.cashEntries.length,1);
  assert.deepEqual(domain.accountBalances([a],[f.sale],[]),domain.accountBalances([f.account],[f.sale],[]));
  const profit=a=>P.investorCashProfit(a,investor,[f.sale],[],false,Date.parse('2026-12-22'));
  assert.deepEqual(profit(a),{investor:42000,manager:0});
  await assert.rejects(f.call({...body,destination:'PROFIT'}),e=>e.status===409);
  await assert.rejects(f.call({...body,kind:'MANUAL',source:'investor'}),e=>e.status===409);
  await require('./reinvestmentUndo').cancelCashReinvestment(f.deps,f.user,{
    requestId:randomUUID(),accountId:'a',entryId:body.requestId,revision:1,confirmed:true});
  assert.deepEqual(profit(await f.get('a')),{investor:42000,manager:28000});
  assert.equal((await f.get('i')).initialAmount,500000);
});

test('разовый перевод в прибыль остаётся доступен при плановом реинвестировании обычных начислений',async()=>{
  const f=await fixture();
  const {accounts:[plan]}=await f.plan();
  await f.call({kind:'PROFIT_TRANSFER',destination:'PROFIT',confirmed:true,amount:1234.56,requestId:randomUUID(),
    managerBefore:28000,investorBefore:42000,planId:plan.reinvestPlan.id,source:undefined});
  await f.close('2026-12-31T21:00:00Z');
  const account=await f.get('a'), i=await f.get('i');
  assert.equal(i.initialAmount,530000);
  assert.deepEqual(account.cashEntries.map(e=>e.amount),[1234.56,18765.44,30000]);
  assert.deepEqual(P.investorCashProfit(account,i,[f.sale],[],false,Date.parse('2027-01-02')),{investor:13234.56,manager:8000});
});
