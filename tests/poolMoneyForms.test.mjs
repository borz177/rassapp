import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const bundle=await build({entryPoints:['src/payoutAvailability.ts','src/poolMoneyForms.ts','src/expensePreview.ts'],bundle:true,platform:'node',format:'esm',write:false,outdir:'unused-tests',logLevel:'silent'});
const [A,M,P]=await Promise.all(bundle.outputFiles.map(f=>import(`data:text/javascript;base64,${Buffer.from(f.contents).toString('base64')}`)));
const investor={id:'i',name:'Участник',initialAmount:100000,profitPercentage:60,joinedDate:'2026-01-01'};
const legacy={id:'pool',userId:'owner',name:'Пул',type:'POOL',poolMemberIds:['i'],initialBalance:100000};
const account={...legacy,poolAccounting:{version:1,startMonth:'2026-11',closed:[],terms:[],reinvestments:[],excludedSaleIds:[]}};
const snapshot=(extra={})=>({account,investors:[investor],cash:25000,balances:{investors:{i:{available:15000,pending:5000}},manager:{available:7000,pending:2000}},reports:[],...extra});
const setup=(extra={})=>({account,accounts:[account],investor,investors:[investor],sales:[],expenses:[],date:Date.parse('2026-12-09'),now:Date.parse('2026-12-09'),pool:snapshot(),...extra});
const expense=(extra={})=>({accountId:'pool',investorId:'i',type:'INVESTOR_WITHDRAWAL',category:'Выплата инвестора',payoutType:'PROFIT',amount:5000,date:'2026-12-09T12:00:00+03:00',...extra});
test('только капитал месячного пула направляется в атомарную операцию',()=>{
  assert.deepEqual(M.poolCapitalRequest(expense({type:'INVESTOR_DEPOSIT'}),[account]),{accountId:'pool',body:{investorId:'i',amount:5000,date:'2026-12-09',kind:'DEPOSIT'}});
  assert.equal(M.poolCapitalRequest(expense({payoutType:'INVESTMENT'}),[account]).body.kind,'WITHDRAW');
  for(const [data,accounts] of [[expense(),[account]],[expense({type:'INVESTOR_DEPOSIT'}),[legacy]],[expense({investorId:undefined}),[account]],[expense({category:'Моя выплата',investorId:undefined}),[account]]])assert.equal(M.poolCapitalRequest(data,accounts),null);
});
test('повтор после обрыва связи сохраняет тело запроса и московский день',()=>{
  const first=M.poolCapitalRequest(expense({type:'INVESTOR_DEPOSIT',date:'2026-12-08T22:00:00Z'}),[account]);
  const retry=M.poolCapitalRequest(expense({type:'INVESTOR_DEPOSIT',date:'2026-12-09T18:00:00+03:00'}),[account]);
  assert.deepEqual(first,retry);
});
test('доступный капитал включает вклад, добавленный сегодня после полуночи',()=>{
  const at=new Date(2026,11,9,18).getTime(),joined=new Date(2026,11,9,14).toISOString();
  assert.equal(M.moneyOperationTime('2026-12-09',at),at);
  assert.equal(new Date(M.moneyOperationTime('2026-12-08',at)).getHours(),12);
  const member={...investor,joinedDate:joined};const v=A.payoutAvailability(setup({date:M.moneyOperationTime('2026-12-09',at),pool:snapshot({investors:[member]})}));assert.equal(v.investmentAvailable,25000);
});
test('пул использует серверные прибыль и деньги только выбранного счёта',()=>{
  const input=setup({accounts:[account,{id:'other',type:'MAIN',initialBalance:1e9}]});const before=JSON.stringify(input),v=A.payoutAvailability(input);
  assert.equal(v.investment,100000);assert.equal(v.investmentAvailable,25000);assert.equal(v.profitAvailable,15000);assert(v.preliminary);assert.equal(JSON.stringify(input),before);
  assert.equal(A.payoutAvailability(setup({investor:undefined})).profitAvailable,7000);
});
test('наличные ограничивают обе выплаты, отрицательные остатки не становятся доступными',()=>{
  const v=A.payoutAvailability(setup({pool:snapshot({cash:5000})}));assert.equal(v.investmentAvailable,5000);assert.equal(v.profitAvailable,5000);
  const z=A.payoutAvailability(setup({pool:snapshot({cash:-10})}));assert.equal(z.investmentAvailable,0);assert.equal(z.profitAvailable,0);
  const loss=snapshot();loss.balances.investors.i.available=-100;assert.equal(A.payoutAvailability(setup({pool:loss})).profitAvailable,0);
});
test('убыток блокирует возврат капитала, но сохраняет доступную прибыль',()=>{
  const v=A.payoutAvailability(setup({pool:snapshot({reports:[{carryOut:100}]})}));assert.equal(v.investmentAvailable,0);assert.equal(v.profitAvailable,15000);assert(v.capitalBlocked);
});
test('свежий капитал сервера заменяет устаревшие данные формы',()=>{
  const v=A.payoutAvailability(setup({pool:snapshot({investors:[{...investor,initialAmount:3000}]})}));assert.equal(v.investmentAvailable,3000);
  assert.throws(()=>A.payoutAvailability(setup({investor:{...investor,id:'unknown'}})),/остаток выбранного участника/);
});
test('обычный счёт сохраняет существующий расчёт капитала и прибыли',()=>{
  const sale={id:'s',customerId:'c',accountId:'pool',productName:'Товар',type:'INSTALLMENT',status:'COMPLETED',buyPrice:100000,totalAmount:120000,downPayment:0,startDate:'2026-01-01',paymentPlan:[{id:'p',amount:120000,date:'2026-07-01',isPaid:true,isRealPayment:true}]};
  const purchase={id:'exp_sale_s',accountId:'pool',amount:100000,category:'Закуп',date:'2026-01-01'};
  const v=A.payoutAvailability(setup({account:legacy,accounts:[legacy],pool:undefined,sales:[sale],expenses:[purchase]}));
  assert.equal(v.cash,120000);assert.equal(v.profitAvailable,12000);assert.equal(v.investmentAvailable,100000);
  const own={...legacy,type:'MAIN',poolMemberIds:undefined};const m=A.payoutAvailability(setup({account:own,accounts:[own],investor:undefined,investors:[],pool:undefined,sales:[sale],expenses:[purchase]}));
  assert.equal(m.profitAvailable,20000);assert.equal(m.investmentAvailable,100000);
});
test('подтверждение прибыли пула включает текущий месяц и не создаёт ложный минус',()=>{
  const e=expense();const old=P.expensePreview({...setup(),expense:e});const untouched=JSON.stringify(old),v=A.payoutAvailability(setup());
  const result=A.poolPayoutPreview(old,e,v);assert.equal(result.rows.find(r=>r.key==='i').before,15000);assert.equal(result.rows.find(r=>r.key==='i').after,10000);assert.equal(result.rows[0].before,25000);assert.equal(result.rows[0].after,20000);assert.equal(result.errors.length,0);assert.equal(result.warnings.length,0);assert.equal(JSON.stringify(old),untouched);
  const over=A.poolPayoutPreview(old,{...e,amount:15001},v);assert(over.errors.includes('Сумма больше доступной выплаты.'));assert(over.warnings.includes('Прибыль уйдёт в минус.'));
});
test('подтверждение моей прибыли и возврата капитала использует тот же доступный остаток',()=>{
  const e=expense({investorId:undefined,payoutType:undefined,category:'Моя выплата',managerPayoutSource:'PROFIT'}),v=A.payoutAvailability(setup({investor:undefined}));
  const result=A.poolPayoutPreview(P.expensePreview({...setup(),expense:e}),e,v);assert.equal(result.rows.find(r=>r.key==='manager').before,7000);assert.equal(result.errors.length,0);
  const capital=expense({payoutType:'INVESTMENT',amount:26000});const base=P.expensePreview({...setup(),expense:capital});assert(A.poolPayoutPreview(base,capital,A.payoutAvailability(setup())).errors.includes('Сумма больше доступной выплаты.'));
});
test('выплата из карточки владельца учитывает обе части прибыли только по явному выбору',()=>{
  const owner={...investor,isOwner:true};
  const input=setup({investor:owner,pool:snapshot({investors:[owner]})});
  assert.equal(A.payoutAvailability(input).profitAvailable,15000);
  assert.equal(A.payoutAvailability({...input,includeManagement:true}).profitAvailable,22000);
  assert.equal(A.payoutAvailability(setup({includeManagement:true})).profitAvailable,15000);
  input.pool.cash=18000;
  assert.equal(A.payoutAvailability({...input,includeManagement:true}).profitAvailable,18000);
});
