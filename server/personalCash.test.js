const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { applyCashEntry } = require('./personalCash');
const domain = require('./api/domain');

const url = process.env.POOL_TEST_DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5434/finuchet';
if (!['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname)) throw Error('Local database required');
const raw = new Pool({connectionString:url});
const schema = 'cash_test_' + randomUUID().replaceAll('-', '');
const user = {id:'owner',role:'manager'};
const sale = {id:'sale',accountId:'a',customerId:'client',startDate:'2025-01-01',buyPrice:100000,totalAmount:200000,
  paymentPlan:[{id:'paid',date:'2025-02-01',isPaid:true,amount:200000}]};
const expenses = [
  {id:'payout',accountId:'a',category:'Моя выплата',managerPayoutSource:'PROFIT',amount:10000},
  {id:'expense',accountId:'a',category:'Аренда',fromProfit:true,amount:5000},
];
let pool, deps;
before(async()=>{
  await raw.query('CREATE SCHEMA '+schema);
  pool = new Pool({connectionString:url,options:'-c search_path='+schema});
  await pool.query(`CREATE TABLE users(id text primary key, role text, blocked boolean default false);
    INSERT INTO users(id,role) VALUES('owner','manager');
    CREATE TABLE data_items(id text primary key, user_id text, type text, data jsonb, updated_at timestamptz default now())`);
  deps = {pool,getSubscriptionState:async()=>({expired:false}),getInvestorLimitState:async()=>({lockedAccountIds:['locked']})};
  const save = (type,data)=>pool.query("INSERT INTO data_items(id,user_id,type,data) VALUES($1,'owner',$2,$3)",[data.id,type,data]);
  for(const a of [{id:'a',type:'MAIN',initialBalance:1000},{id:'b',type:'CUSTOM',initialBalance:500},
    {id:'joint',type:'CUSTOM'},{id:'investor',type:'CUSTOM',ownerId:'inv'},{id:'pool',type:'POOL'},
    {id:'locked',type:'MAIN'},{id:'hidden',type:'CUSTOM',isArchived:true}]) await save('accounts',a);
  await save('partnerships',{id:'partnership',accountId:'joint'});
  await save('sales',sale);
  for(const e of expenses) await save('expenses',e);
});
after(async()=>{
  if(pool) await pool.end();
  await raw.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
  await raw.end();
});
const run = (body,who=user)=>applyCashEntry(deps,who,{requestId:randomUUID(),kind:'REINVEST',accountId:'a',amount:1,revision:0,...body});
const transfer = {kind:'TRANSFER',destinationId:'b'};
test('Касса доступна только владельцу и только для личных счетов',async()=>{
  for(const destinationId of ['pool','investor','joint','locked','hidden','unknown'])
    await assert.rejects(run({...transfer,destinationId}),{status:403});
  await assert.rejects(run({}, {...user,role:'employee'}),{status:403});
  await assert.rejects(run({...transfer,destinationId:'a'}),{status:400});
  for(const amount of [0,-1,0.001,Infinity]) await assert.rejects(run({amount}),{status:400});
});
test('Реинвестирование и перевод не дублируются при повторе и не создают приходы и расходы',async()=>{
  const { personalProfitLimit } = await import('../shared/personalCash.js');
  const { accountInvestment } = await import('../shared/accountInvestment.js');
  await assert.rejects(run({amount:85000.01}),{status:409});
  const entry = {requestId:randomUUID(),amount:25000.25};
  const [first] = await Promise.all(Array.from({length:5},()=>run(entry)));
  const [a] = first.accounts;
  assert.equal(a.cashEntries.length,1);
  assert.equal(personalProfitLimit(a,[sale],expenses,false),59999.75);
  assert.equal(accountInvestment(a,[sale],expenses).left,26000.25);
  assert.equal(domain.accountBalances([a],[sale],expenses).a,186000);
  await assert.rejects(run({...entry,amount:1}),{status:409});
  await assert.rejects(run({amount:1}),{status:409});
  await assert.rejects(run({...transfer,revision:1,amount:186000.01}),{status:409});
  const move = {...transfer,revision:1,requestId:randomUUID(),amount:15000.01};
  const [{accounts}] = await Promise.all([run(move),run(move)]);
  assert.deepEqual(domain.accountBalances(accounts,[sale],expenses),{a:170999.99,b:15500.01});
  assert.equal(personalProfitLimit(accounts[0],[sale],expenses,false),59999.75);
  assert.equal(accountInvestment(accounts[1],[],[]).left,500);
  assert.equal((await pool.query("SELECT id FROM data_items WHERE type IN ('sales','expenses')")).rowCount,3);
  assert.equal((await pool.query("SELECT id FROM data_items WHERE data ? 'cashEntries'")).rowCount,2);
});
