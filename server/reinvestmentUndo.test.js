const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Pool}=require('pg');
const {cancelCashReinvestment}=require('./reinvestmentUndo');
const {applyCashEntry}=require('./personalCash');
const {changeInvestorCash,settleInvestorCash}=require('./investorCash');
const {createPoolService}=require('./pools/service');
const domain=require('./api/domain');
const url=process.env.POOL_TEST_DATABASE_URL||'postgresql://postgres:postgres@127.0.0.1:5434/finuchet';
if(!['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname))throw Error('Local database required');
const raw=new Pool({connectionString:url}),schema='reinvest_undo_'+randomUUID().replaceAll('-','');let db,P,A;
before(async()=>{await raw.query('CREATE SCHEMA '+schema);db=new Pool({connectionString:url,options:'-c search_path='+schema});
 await db.query('CREATE TABLE users(id text primary key,role text,blocked boolean default false);CREATE TABLE data_items(id text primary key,user_id text,type text,data jsonb,updated_at timestamptz default now())');
 P=await import('../shared/profit.js');A=await import('../shared/accountInvestment.js');await domain.ready;
});
after(async()=>{if(db)await db.end();await raw.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await raw.end();});
async function fixture(kind='MAIN',auto=false){
 const owner=randomUUID(),user={id:owner,role:'manager'};
 await db.query("INSERT INTO users(id,role) VALUES($1,'manager')",[owner]);
 const account={id:'a',type:kind,initialBalance:1000,...(kind==='INVESTOR'?{ownerId:'i'}:{})};
 const investor={id:'i',name:'Инвестор',initialAmount:1000,profitPercentage:50,joinedDate:'2026-01-01'};
 const sale={id:'sale',accountId:'a',customerId:'buyer',type:'INSTALLMENT',status:'ACTIVE',remainingAmount:0,startDate:'2026-01-01',buyPrice:100,totalAmount:200,paymentPlan:[{id:'paid',date:'2026-11-20',amount:200,isPaid:true,isRealPayment:true}]};
 const deps={pool:db,getSubscriptionState:async()=>({expired:false}),getInvestorLimitState:async()=>({lockedAccountIds:[],lockedIds:[]}),...(kind==='INVESTOR'?{now:()=>Date.parse('2026-12-15T10:00:00+03:00')}:{})};
 if(auto)account.reinvestPlan={id:randomUUID(),month:'2026-11',investor:true,manager:true};
 const put=(type,item)=>db.query('INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4)',[owner+item.id,owner,type,item]);
 await put('accounts',account);await put('investors',investor);await put('sales',sale);
 const get=async id=>(await db.query("SELECT data FROM data_items WHERE user_id=$1 AND data->>'id'=$2",[owner,id])).rows[0].data;
 const undo=(entryId,revision,extra={},who=user)=>cancelCashReinvestment(deps,who,{accountId:'a',entryId,revision,requestId:randomUUID(),confirmed:true,...extra});
 return {owner,user,account,investor,sale,deps,put,get,undo};
}
test('Личный счёт: отмена возвращает прибыль, сохраняет деньги, повтор безопасен',async()=>{
 const f=await fixture();const requestId=randomUUID();
 const before=domain.accountBalances([f.account],[f.sale],[]);
 await applyCashEntry(f.deps,f.user,{accountId:'a',kind:'REINVEST',amount:40,requestId,revision:0});
 const cancelId=randomUUID();const results=await Promise.all(Array.from({length:5},()=>f.undo(requestId,1,{requestId:cancelId})));
 const a=results[0].accounts[0];assert.equal(a.cashEntries.length,2);assert.equal(a.cashEntries[1].amount,-40);assert.equal(a.cashEntries[1].reversalOf,requestId);
 assert.equal(A.accountInvestment(a,[f.sale],[]).left,1000);
 const {personalProfitLimit}=await import('../shared/personalCash.js');assert.equal(personalProfitLimit(a,[f.sale],[],false),100);
 assert.deepEqual(domain.accountBalances([a],[f.sale],[]),before);
 await assert.rejects(f.undo(requestId,2),{status:409});
 await assert.rejects(f.undo('other',2,{requestId:cancelId}),{status:409});
 assert.equal((await f.get('a')).cashEntries.length,2);
});
test('Проверки доступа, подтверждения, актуальности и уже возвращённого капитала',async()=>{
 const f=await fixture();const id=randomUUID();await applyCashEntry(f.deps,f.user,{accountId:'a',kind:'REINVEST',amount:40,requestId:id,revision:0});
 await assert.rejects(f.undo(id,1,{}, {...f.user,role:'employee'}),{status:403});
 await assert.rejects(f.undo(id,1,{confirmed:false}),{status:400});await assert.rejects(f.undo(id,0),{status:409});
 await f.put('expenses',{id:'return',accountId:'a',category:'Моя выплата',managerPayoutSource:'CAPITAL',amount:1020});
 await assert.rejects(f.undo(id,1),{status:409});assert.equal((await f.get('a')).cashEntries.length,1);
 const stranger={id:randomUUID(),role:'manager'};await db.query("INSERT INTO users(id,role) VALUES($1,'manager')",[stranger.id]);
 await assert.rejects(f.undo(id,1,{},stranger),{status:403});
});
test('Счёт инвестора: обе прибыли возвращаются своему получателю, история капитала сохраняется',async()=>{
 const f=await fixture('INVESTOR');let revision=0;
 for(const source of ['investor','manager']){
  const id=randomUUID();await changeInvestorCash(f.deps,f.user,{accountId:'a',investorId:'i',kind:'MANUAL',source,amount:25,revision:revision++,planId:'',requestId:id});
  const {accounts:[a],investors:[i]}=await f.undo(id,revision++);
  assert.equal(i.initialAmount,1000);assert.deepEqual(P.investorCashProfit(a,i,[f.sale],[],false,f.deps.now()),{investor:50,manager:50});
  assert.deepEqual(domain.accountBalances([a],[f.sale],[]),domain.accountBalances([f.account],[f.sale],[]));
  assert.equal(A.accountInvestment(a,[f.sale],[]).left,0);
 }
 const i=await f.get('i');assert.equal(i.investmentPeriods[0].capitalChanges.length,2);
 assert.equal(P.getInvestorAmountAt(i,Date.parse('2026-12-01')),1000);
});
test('Автоматическая реинвестиция отменяется без повторного создания и отключения плана',async()=>{
 const f=await fixture('INVESTOR',true);await settleInvestorCash(f.deps,f.owner);const a=await f.get('a');assert.equal(a.cashEntries.length,2);
 const entry=a.cashEntries.find(r=>r.investorId);await f.undo(entry.id,2);await settleInvestorCash(f.deps,f.owner);
 const after=await f.get('a');assert.equal(after.cashEntries.length,3);assert.equal(after.reinvestPlan.investor,true);assert.equal(after.reinvestPlan.month,'2026-12');
 assert.equal((await f.get('i')).initialAmount,1000);
});
test('Общий пул: обратная запись не меняет закрытые месяцы и делит возврат прибыли владельцу',async()=>{
 const owner=randomUUID();await db.query("INSERT INTO users(id,role) VALUES($1,'manager')",[owner]);
 const put=(type,item)=>db.query('INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4)',[item.id,owner,type,item]);
 const investors=['i','j'].map(id=>({id,name:id,initialAmount:1000,profitPercentage:50,joinedDate:'2026-11-01',isOwner:id==='i'}));
 const terms={date:'2026-11-01',members:{i:{rate:50,disposition:'PAYABLE'},j:{rate:50,disposition:'PAYABLE'}},managerShareSplit:[]};
 const account={id:'pool',name:'Общий',type:'POOL',initialBalance:2000,poolMemberIds:['i','j'],poolAccounting:{version:1,startMonth:'2026-11',openingTerms:terms,terms:[terms],closed:[],reinvestments:[],excludedSaleIds:[],requests:[]}};
 await put('accounts',account);for(const i of investors)await put('investors',i);
 await put('sales',{id:'sale',accountId:'pool',customerId:'buyer',type:'INSTALLMENT',status:'ACTIVE',startDate:'2026-11-01',buyPrice:100,totalAmount:200,paymentPlan:[{id:'p',date:'2026-11-20',amount:200,isPaid:true,isRealPayment:true}]});
 const svc=createPoolService({pool:db,now:()=>Date.parse('2026-12-15T10:00:00+03:00')});const call=(action,input)=>svc.mutate(owner,'pool',action,{requestId:randomUUID(),...input});
 const before=await svc.preview(owner,'pool');const added=await call('reinvest',{investorId:'i',amount:40,includeManagement:true,confirmed:true,managerAmount:15});
 const original=added.account.poolAccounting.reinvestments[0];assert.equal(original.managerAmount,15);
 const requestId=randomUUID(),body={entryId:original.id,confirmed:true,revision:added.account.poolAccounting.revision,requestId};
 const undone=await call('cancelReinvestment',body);await call('cancelReinvestment',body);
 assert.deepEqual(undone.account.poolAccounting.closed,before.account.poolAccounting.closed);assert.equal(undone.account.poolAccounting.reinvestments.length,2);
 assert.equal(undone.investors.find(i=>i.id==='i').initialAmount,1000);
 assert.equal(undone.balances.investors.i.available,before.balances.investors.i.available);assert.equal(undone.balances.manager.available,before.balances.manager.available);assert.equal(undone.cash,before.cash);
 await assert.rejects(call('cancelReinvestment',{...body,requestId:randomUUID(),revision:undone.account.poolAccounting.revision}),{status:409});
});
