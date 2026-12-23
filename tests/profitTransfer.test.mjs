import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { investorProfitAccruals, canReceiveProfit, capitalLinkedElsewhere } from '../shared/profit.js';

const compiled = await build({
  stdin: { contents: `
    export { buildReportSnapshot } from './src/reportSnapshot';
    export { cashProfitLedgers } from './src/cashProfitLedger';
    export { computeAccountBalances, investorProfitOutflows } from './src/utils';
    export { payoutAvailability } from './src/payoutAvailability';
    export { turnoverBreakdown } from './src/turnoverBreakdown';
    export { buildMoneyOperations } from './src/moneyOperations';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { buildReportSnapshot, cashProfitLedgers, computeAccountBalances, investorProfitOutflows,
  payoutAvailability, turnoverBreakdown, buildMoneyOperations } =
  await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].contents).toString('base64'));

const period = {start:'2025-11-01',end:'2025-11-30'};
const date = '2025-11-22T11:00:00Z';
const now = Date.parse(date)+1000;
const transfer = {id:'t', investorId:'i', amount:123.45, date};
const member = {id:'i', name:'Участник', initialAmount:10000, profitPercentage:50, joinedDate:'2025-01-01'};
const other = {...member,id:'j',name:'Другой'};
const separate = {id:'a', name:'Счёт', ownerId:'i', type:'INVESTOR', initialBalance:10000};
const sale = {id:'s', accountId:'a', type:'INSTALLMENT', customerId:'client', productName:'Тест', startDate:'2025-11-01',
  totalAmount:20000, buyPrice:10000, downPayment:20000, remainingAmount:0, status:'COMPLETED', paymentPlan:[]};
function fixture(account,investor=member) {
  const data = {accounts:[account],investors:[investor,other],sales:[sale],customers:[],expenses:[],
    appSettings:{},filters:{accountId:'ALL',period},period};
  const accountBalances = computeAccountBalances(data.accounts,data.sales,data.expenses);
  return {data, accountBalances, ledger:cashProfitLedgers(data),
    report:buildReportSnapshot(data), ops:buildMoneyOperations(data),
    totals:turnoverBreakdown({...data,accountIds:['a'],accountBalances,now}),
    payout:(recipient)=>payoutAvailability({...data,account,investor:recipient,date:now,now}).profit};
}

test('Перевод в прибыль — касса, оборот, отчёты и выплата совпадают до копейки',()=>{
  const before=fixture(separate);
  const a={...separate,cashEntries:[{...transfer,kind:'PROFIT_TRANSFER'}]};
  const f=fixture(a);
  assert.deepEqual(f.accountBalances,before.accountBalances);
  assert.deepEqual(f.ops,before.ops);
  assert.equal(f.ledger.manager.available,4876.55);
  assert.equal(f.ledger.manager.paid,0);
  assert.equal(f.ledger.investors.get('i').available,5123.45);
  assert.equal(f.payout(member),5123.45);
  assert.equal(f.payout(),4876.55);
  assert.equal(f.totals.manager.toWithdraw,f.payout());
  assert.equal(f.totals.investors.toPay,f.payout(member));
  assert.equal(f.totals.rest,before.totals.rest);
  assert.equal(f.report.data.realizedManagerProfit,4876.55);
  assert.equal(f.report.data.realizedInvestorProfit,5123.45);
  assert.equal(f.report.investors[0].realizedProfit,5123.45);
  assert.equal(f.report.investors[1].realizedProfit,0);
  assert.equal(investorProfitAccruals(a,[member],[sale],'i',false,[],now).at(-1).profitTransfer,true);
  assert.deepEqual(investorProfitAccruals(a,[member],[sale],'j',false,[],now),[]);
  assert.equal(cashProfitLedgers({...f.data,period:{...period,end:'2025-11-21'}}).manager.available,5000);
  assert.equal(buildReportSnapshot({...f.data,filters:{accountId:'other',period}}).data.realizedInvestorProfit,0);
});

test('Перевод во вложение не попадает в выплату и не списывается из прибыли получателя',()=>{
  const before=fixture(separate);
  const a={...separate,cashEntries:[{...transfer,kind:'REINVEST',fromManager:true}]};
  const i={...member,initialAmount:10123.45};
  const f=fixture(a,i);
  assert.deepEqual(f.accountBalances,before.accountBalances);
  assert.deepEqual(f.ops,before.ops);
  assert.equal(f.totals.investorCapital,10123.45);
  assert.equal(f.totals.manager.toWithdraw,4876.55);
  assert.equal(f.totals.rest,before.totals.rest);
  assert.equal(f.ledger.manager.available,4876.55);
  assert.equal(f.ledger.manager.reinvested,123.45);
  assert.equal(f.ledger.manager.paid,0);
  assert.equal(f.ledger.investors.get('i').available,5000);
  assert.equal(f.payout(i),5000);
  assert.equal(f.payout(),4876.55);
  assert.equal(investorProfitOutflows([],[a],[i],'i').reinvested,0);
  assert.deepEqual(f.report.data,before.report.data);
});

test('Месячный пул — перевод не меняет суммарную прибыль, период и фильтр участника учитываются один раз',()=>{
  const terms={date:'2025-11-01',members:{i:{rate:50},j:{rate:50}},managerShareSplit:[]};
  const a={id:'a',name:'Пул',type:'POOL',poolMemberIds:['i','j'],poolAccounting:{version:1,startMonth:'2025-11',
    openingTerms:terms,terms:[terms],excludedSaleIds:[],reinvestments:[],closed:[]}};
  const before=fixture(a);
  a.poolAccounting.profitTransfers=[transfer];
  const f=fixture(a);
  assert.deepEqual(f.accountBalances,before.accountBalances);
  assert.deepEqual(f.ops,before.ops);
  assert.equal(f.report.data.realizedInvestorProfit,5123.45);
  assert.equal(f.report.data.realizedManagerProfit,4876.55);
  assert.equal(f.report.investors[0].realizedProfit,2623.45);
  assert.equal(f.report.investors[1].realizedProfit,2500);
  assert.equal(f.ledger.investors.get('i').available,2623.45);
  assert.equal(f.ledger.manager.available,4876.55);
  const specific=buildReportSnapshot({...f.data,filters:{accountId:'a',period}});
  assert.equal(specific.pool.totalReceived,10000);
  assert.equal(specific.pool.rows.find(r=>r.isManager).received,4876.55);
  assert.equal(specific.pool.rows.find(r=>r.label===member.name).received,2623.45);
});

test('Перевод ограничен действующим участником выбранного счёта',()=>{
  assert.equal(canReceiveProfit(separate,member,now),true);
  assert.equal(canReceiveProfit(separate,other,now),false);
  assert.equal(canReceiveProfit(separate,{...member,isOwner:true},now),false);
  assert.equal(canReceiveProfit(separate,{...member,leftPoolDate:'2025-10-12'},now),false);
  assert.equal(canReceiveProfit({...separate,isArchived:true},member,now),false);
  assert.equal(capitalLinkedElsewhere([separate,{id:'p',poolMemberIds:['i']}],'a','i'),true);
});
