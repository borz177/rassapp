import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {investorCashProfit} from '../shared/profit.js';
const bundle=await build({entryPoints:['src/cashProfitLedger.ts','src/payoutAvailability.ts','src/expensePreview.ts','src/turnoverBreakdown.ts','src/utils.ts'],bundle:true,platform:'node',format:'esm',write:false,outdir:'unused-tests',logLevel:'silent'});
const [L,A,E,T,U]=await Promise.all(bundle.outputFiles.map(f=>import('data:text/javascript;base64,'+Buffer.from(f.contents).toString('base64'))));
const date='2026-02-12T13:15:00+03:00', now=Date.parse('2026-03-15');
const account={id:'a',type:'INVESTOR',ownerId:'i',name:'Отдельный',initialBalance:100000,cashEntries:[
  {id:'ri',kind:'REINVEST',investorId:'i',date,amount:3000},{id:'rm',kind:'REINVEST',date,amount:1500}]};
const investor={id:'i',name:'Иван',initialAmount:103000,joinedDate:'2025-01-01',profitPercentage:60};
const sale={id:'s',accountId:'a',customerId:'client',type:'INSTALLMENT',status:'COMPLETED',startDate:'2026-01-01',buyPrice:100000,totalAmount:120000,
  downPayment:20000,remainingAmount:0,paymentPlan:[{id:'p',isPaid:true,date,amount:95000,discountFromProfit:true,discountAmount:5000},
  {id:'fake',isPaid:true,date,amount:3000,isRealPayment:false},{id:'unpaid',isPaid:false,date,amount:2000}]};
const costs=[
  {id:'one',fromProfit:true,amount:1000},{id:'two',fromProfit:true,profitSource:'MANAGER',amount:500},
  {id:'three',category:'Моя выплата',managerPayoutSource:'PROFIT',amount:1000},
  {id:'four',payoutType:'PROFIT',investorId:'i',amount:2000}
].map(e=>({accountId:'a',date,...e}));
const args={account,accounts:[account],expenses:costs,investors:[investor],sales:[sale],date:now,now,customers:[],period:{start:'2025-01-01',end:'2026-12-31'}};
for(const paymentsOnly of [false,true])test('Скидки, начисления, расходы, доступно к выплате и оборот. Только платежи: '+paymentsOnly,()=>{
 const input={...args,profitFromPaymentsOnly:paymentsOnly};
 const limit=investorCashProfit(account,investor,[sale],costs,paymentsOnly,now);
 const ledger=L.cashProfitLedgers(input);
 assert.deepEqual(limit,{manager:2600,investor:3400});
 assert.equal(ledger.manager.available,2600);
 assert.equal(ledger.investors.get('i').available,3400);
 assert.equal(A.payoutAvailability(input).profit,2600);
 assert.equal(A.payoutAvailability({...input,investor}).profit,3400);
 assert.equal(U.investorProfitOutflows(costs,[account],[investor],'i').total,5600);
 const balances=U.computeAccountBalances([account],[sale],costs);
 const t=T.turnoverBreakdown({...input,accountBalances:balances,accountIds:['a']});
 assert.equal(t.investorCapital,103000);
 assert.equal(t.manager.toWithdraw,2600);assert.equal(t.investors.toPay,3400);
 assert.deepEqual(balances,U.computeAccountBalances([{...account,cashEntries:[]}],[sale],costs));
});
test('Возврат из капитала управляющего и инвестора ограничен раздельно',()=>{
 const e={id:'cap',category:'Моя выплата',managerPayoutSource:'CAPITAL',accountId:'a',date,amount:1500};
 const preview=expense=>E.expensePreview({...args,expense});
 assert.equal(A.payoutAvailability(args).investmentAvailable,1500);
 assert.equal(A.payoutAvailability({...args,investor}).investmentAvailable,103000);
 assert.equal(preview(e).rows.find(r=>r.key==='capital').after,0);
 assert(preview({...e,amount:1500.01}).errors.length);
 assert.equal(preview({...e,category:'Выплата инвестора',managerPayoutSource:undefined,payoutType:'INVESTMENT',investorId:'i'}).rows.find(r=>r.key==='capital').after,101500);
 assert.equal(A.payoutAvailability({...args,expenses:[...costs,e]}).profit,2600);
});
test('Фильтр месяца реинвестирования не уменьшает старые периоды',()=>{
 const ledger=L.cashProfitLedgers({...args,period:{start:'2026-01-01',end:'2026-01-31'}});
 assert.equal(ledger.manager.reinvested,0);assert.equal(ledger.investors.get('i').reinvested,0);
});
test('Отметка «Это я» не смешивает источники для выплаты',()=>{
 const owner={...investor,isOwner:true};
 const input={...args,investors:[owner]};
 assert.equal(A.payoutAvailability(input).profit,2600);
 assert.equal(A.payoutAvailability({...input,investor:owner}).profit,3400);
 const preview=amount=>E.expensePreview({...input,expense:{id:'x',accountId:'a',date,payoutType:'PROFIT',investorId:'i',amount}});
 assert.equal(preview(3400).rows[1].after,0);
 assert.equal(preview(3400).errors.length,0);
 assert(preview(3400.01).errors.length);
});
test('Подтверждённое зачисление учтено при отстающих часах только в текущей форме',()=>{
 const a={...account,cashEntries:account.cashEntries.map(r=>({...r,date:'2099-01-01'}))};
 assert.deepEqual(investorCashProfit(a,investor,[sale],costs,false),{manager:2600,investor:3400});
 assert.deepEqual(investorCashProfit(a,investor,[sale],costs,false,now),{manager:4100,investor:6400});
});
test('Одна копейка при долях 50/50 учитывается ровно один раз в форме и обеих карточках',()=>{
 const inv={...investor,profitPercentage:50};
 const s={...sale,buyPrice:1,totalAmount:2,downPayment:0,paymentPlan:[{id:'p',date,isPaid:true,amount:0.02}]};
 for(const expenses of [[],[{id:'cost',accountId:'a',date,fromProfit:true,amount:0.01}]]){
   for(const credited of [false,true]){
     const a={...account,cashEntries:credited?[{...account.cashEntries[0],amount:0.01}]:[]};
     const input={...args,account:a,accounts:[a],investors:[inv],sales:[s],expenses};
     const limits=investorCashProfit(a,inv,[s],expenses,false,now);
     assert.equal(limits.investor,(1-expenses.length-Number(credited))/100);
     assert.equal(limits.manager,0);
     const ledger=L.cashProfitLedgers(input);
     assert.equal(ledger.manager.available,limits.manager);
     assert.equal(ledger.investors.get('i').available,limits.investor);
   }
 }
});
