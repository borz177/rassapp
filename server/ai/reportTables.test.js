const {test}=require('node:test');
const assert=require('node:assert/strict');
const {reportTable,money}=require('./reportTables');
const {balanceThreshold}=require('./historicalBalance');
const {thresholdIntent}=require('./reportIntent');
const {safeDiagnostics,modelFailure}=require('./modelFailure');
const domain=require('../api/domain');

test('таблицы показывают готовые итоги, нули, убытки и копейки; не складывают группы заново',()=>{
  const r={months:[{month:'2026-11',collected:0,profit:-12.25,expenses:1234.56}],totals:{collected:50,profit:-9.75,expenses:5000}};
  const text=reportTable('monthly_report',{data:r},{scope:'Личный счёт'});
  assert.match(text,/Личный счёт/);assert.match(text,/0 ₽/);assert.match(text,/-12,25 ₽/);assert.match(text,/1\s234,56 ₽/);assert.match(text,/Итого \| 50 ₽ \| -9,75 ₽ \| 5\s000 ₽/);
  assert.equal(money(null),'—');assert.equal(money(NaN),'—');assert.equal(reportTable('monthly_report',{error:'Нет данных'}),null);
  const names=reportTable('sales_breakdown',{groups:[{name:'Товар | X\nвторая строка',contracts:1,remaining:0}],totals:{contracts:1,remaining:0},groupsCount:2});
  assert.match(names,/Товар \\\| X вторая строка/);assert.match(names,/Показаны первые 1 групп/);
});
test('прогноз, начисления и фактические поступления имеют разные подписи',()=>{
  assert.match(reportTable('cash_forecast',{month:'2026-12',from:'2026-12-12',to:'2026-12-31',total:100,realistic:50,profit:20}),/Прибыль — наценка в непогашенных платежах выбранного периода/);
  assert.match(reportTable('investor_profit',{investor:'Тест',accounts:[{account:'Счёт',earnedInPeriod:0}],totalInPeriod:0}),/Это начисление/);
  assert.match(reportTable('get_summary',{money:{collected:0},contracts:{total:0}}),/Остатки на сегодня/);
});
test('исторический вопрос: бюджет требует уточнения, порог и выбранный счёт сохраняются',()=>{
  assert.deepEqual(thresholdIntent('Когда у меня собрался бюджет1миллион'),{metric:null,threshold:1000000});
  assert.deepEqual(thresholdIntent('Когда у меня собрался долг клиентов1миллион'),{metric:'debt',threshold:1000000});
  assert.deepEqual(thresholdIntent('Когда долг клиентов достиг миллиона'),{metric:'debt',threshold:1e6});
  const intent=thresholdIntent('Когда бюджет достиг 1 млн по счёту «Основной»');
  assert.deepEqual(intent,{metric:null,threshold:1e6,account:'Основной'});
  assert.deepEqual(thresholdIntent('Долг клиентов',{name:'balance_threshold_pending',args:intent}),{metric:'debt',threshold:1e6,account:'Основной'});
  for(const text of ['Добавь бюджет 1 миллион','Когда долг в ноябре достиг 1 млн','Когда долг в 2025 году достиг 1 млн','Отправь долг 1 млн','Что ты умеешь?'])assert.equal(thresholdIntent(text),null,text);
});
const accounts=[{id:'a',name:'Основной',initialBalance:0},{id:'b',name:'Второй',initialBalance:0}];
const loan={id:'s',customerId:'c',accountId:'a',type:'INSTALLMENT',status:'ACTIVE',startDate:'2026-01-01',totalAmount:1200,buyPrice:800,downPayment:100,remainingAmount:900,paymentPlan:[{id:'p',date:'2026-02-01',amount:200,isPaid:true,isRealPayment:true},{id:'plan',date:'2026-03-01',amount:900,isRealPayment:false,isPaid:false}]};
test('исторический долг: первый день не меньше порога, оплаты снижают долг, график не является оплатой',async()=>{
  await domain.ready;
  const input={accounts,sales:[loan],metric:'debt',threshold:1000,today:'2026-12-12'};const before=structuredClone(input);
  const r=balanceThreshold(input);assert.equal(r.complete,true);assert.equal(r.date,'2026-01-01');assert.equal(r.amount,1100);assert.deepEqual(input,before);
  assert.equal(balanceThreshold({...input,threshold:1200}).date,null);
  assert.equal(balanceThreshold({...input,accountId:'b'}).date,null);
  assert.equal(balanceThreshold({...input,accountId:'foreign'}).error,'Счёт не найден.');
  assert.equal(balanceThreshold({...input,from:'2026-01-15'}).date,'2026-01-15','Порог уже был достигнут к началу выбранного периода');
  assert.equal(balanceThreshold({...input,sales:[{...loan,remainingAmount:500}]}).complete,false,'Импорт и ручные остатки не дают точной даты');
  assert.equal(balanceThreshold({...input,sales:[{...loan,paymentPlan:[{...loan.paymentPlan[0],amount:150,discountAmount:50}]}]}).complete,true,'Скидка уменьшает долг, не увеличивая полученные деньги');
});
test('исторические поступления и касса: только реальные платежи; расходы и начальный остаток учитываются отдельно',async()=>{
  await domain.ready;
  const base={accounts,sales:[loan],threshold:250,today:'2026-12-12'};
  assert.equal(balanceThreshold({...base,metric:'collected'}).date,'2026-02-01');
  assert.equal(balanceThreshold({...base,metric:'collected',withoutDownPayment:true}).date,null);
  assert.equal(balanceThreshold({...base,metric:'cash',expenses:[{id:'e',accountId:'a',date:'2026-01-02',amount:100}]}).date,null);
  const initial=balanceThreshold({...base,metric:'cash',accounts:[{...accounts[0],initialBalance:1000}]});
  assert.equal(initial.reachedBeforeHistory,true);assert.equal(initial.date,null);
  const badDate=balanceThreshold({...base,metric:'cash',sales:[],expenses:[{id:'e',accountId:'a',amount:10}]});
  assert.equal(badDate.complete,false);assert.equal(badDate.date,null);
  for(const threshold of [NaN,-1,0,Infinity,1e16])assert(balanceThreshold({...base,metric:'cash',threshold}).error);
  assert(balanceThreshold({...base,metric:'cash',to:'2026-12-13'}).error);
});
test('историческая касса не обрезается лимитом 60 операций выписки',async()=>{
  await domain.ready;
  const sales=Array.from({length:80},(_,i)=>({id:'i'+i,customerId:'system_income',accountId:'a',type:'CASH',startDate:'2026-01-01',totalAmount:10,downPayment:10,paymentPlan:[]}));
  const r=balanceThreshold({accounts,sales,metric:'cash',threshold:750,today:'2026-12-12'});
  assert.equal(r.amount,800);assert.equal(r.date,'2026-01-01');
});
test('диагностика не сохраняет ключи и текст запроса; HTTP 200 с ошибкой оплаты не вызывает платный повтор',()=>{
  assert.deepEqual(safeDiagnostics({model:'google/model',requestId:'gen-safe',httpStatus:200,secret:'sk-abc',answer:'passport',providerCode:'sk-proj-secret'}),{model:'google/model',requestId:'gen-safe',httpStatus:200});
  const e=modelFailure({response:{status:200,headers:new Headers({'x-request-id':'gen-test'})},data:{error:{code:402,message:'Balance error'}},model:'google/test',stage:'reply'});
  assert.equal(e.clientError,true);assert.equal(e.providerStatus,402);assert.equal(e.diagnostics.requestId,'gen-test');assert.equal(e.diagnostics.httpStatus,200);
});

test('исторические показатели учитывают доли финансирования и фактическую дату оплаты',async()=>{
  await domain.ready;
  const sales=[{...loan,funding:[{accountId:'a',amount:200},{accountId:'b',amount:600}],paymentPlan:[{...loan.paymentPlan[0],actualDate:'2026-02-05'}]}];
  const base={accounts,sales,today:'2026-12-12'};
  assert.equal(balanceThreshold({...base,metric:'debt',threshold:1000}).amount,1100);
  assert.equal(balanceThreshold({...base,metric:'debt',threshold:300,accountId:'a'}).date,null);
  assert.equal(balanceThreshold({...base,metric:'debt',threshold:800,accountId:'b'}).amount,825);
  assert.equal(balanceThreshold({...base,metric:'collected',threshold:70,accountId:'a'}).date,'2026-02-05');
});
