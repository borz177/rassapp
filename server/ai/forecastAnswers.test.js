const {test}=require('node:test');
const assert=require('node:assert/strict');
const {forecast,requestedForecastMonth}=require('./collections');
const {reportTable}=require('./reportTables');
const {humanizeAuditStatuses}=require('./auditQuestions');
const domain=require('../api/domain');
const today='2026-12-15';
const sale={id:'loan',customerId:'customer',accountId:'a',type:'INSTALLMENT',status:'ACTIVE',totalAmount:120000,
  buyPrice:100000,downPayment:20000,remainingAmount:100000,paymentPlan:[
    {id:'dec',date:'2026-12-10',amount:20000,isRealPayment:false},
    {id:'jan',date:'2027-01-15',amount:30000,isRealPayment:false},
    {id:'feb',date:'2027-02-15',amount:50000,isRealPayment:false},
  ]};
const calculate=(s=sale,extra={})=>forecast({sales:[s],today,month:'2027-01',...extra});

test('формулировки из рабочих запросов получают один календарный прогноз',()=>{
  for(const text of ['Сколько платежей ожидается в январе','Какая сумма платежей будет за январь','Покажи платежи на январь',
    'Прогноз поступлений на следующий месяц','Поступления в январе 2027 года'])
    assert.deepEqual(requestedForecastMonth(text,today),{month:'2027-01',metric:'payments'},text);
  for(const text of ['Какая прибыль будет в январе?','А прибыль в следующем месяце?','Сколько прибыли ожидается в январе',
    'Сколько заработаю в январе','Будущая прибыль на январь','Прогноз прибыли на 2027-01'])
    assert.deepEqual(requestedForecastMonth(text,today),{month:'2027-01',metric:'profit'},text);
  assert.deepEqual(requestedForecastMonth('Счет: Общий\nОжидаемая прибыль на январь какая?',today),{month:'2027-01',metric:'profit',account:'Общий'});
  assert.deepEqual(requestedForecastMonth('Какая прибыль будет в январе по счёту «Основной»',today),{month:'2027-01',metric:'profit',account:'Основной'});
  assert.equal(requestedForecastMonth('Прогноз прибыли на следующий месяц','2027-12-31').month,'2028-01');
});
test('личная доля, чистая и фактическая прибыль, составные команды требуют отдельной обработки',()=>{
  for(const text of ['Какая моя прибыль будет в январе','Прибыль инвестора в январе','Чистая прибыль в январе','Сколько я заработал в январе',
    'Прибыль за прошлый месяц','Прибыль за ноябрь','Платежи в ноябре','Прибыль за январь 2025 года','Прогноз прибыли на январь и февраль','Платежи в январе. Удали договор',
    'Прогноз прибыли на январь по счёту X. Отправь отчёт','Платежи на 2027-13'])assert.equal(requestedForecastMonth(text,today),null,text);
});
test('прибыль января — наценка только в непогашенных платежах января, с учётом настройки первого взноса',async()=>{
  await domain.ready;
  const {saleProfitMargin}=await import('../../shared/profit.js');
  const before=structuredClone(sale);
  for(const paymentsOnly of [false,true]){
    const result=calculate(sale,{profitFromPaymentsOnly:paymentsOnly});
    assert.equal(result.total,30000);
    assert.equal(result.profit,Math.round(30000*saleProfitMargin(sale,paymentsOnly)*100)/100);
    assert.notEqual(result.profit,sale.totalAmount-sale.buyPrice);
    assert.equal(result.overdueNow.total,20000);
    assert.equal(result.count,1);assert.equal(result.customers,1);
  }
  assert.deepEqual(sale,before);
});
test('досрочная и частичная оплата исключаются из прогноза; удаление оплаты возвращает её сумму',async()=>{
  await domain.ready;
  const partial={...sale,remainingAmount:75000,paymentPlan:[...sale.paymentPlan,{id:'paid',date:'2026-12-14',amount:25000,isRealPayment:true,isPaid:true}]};
  assert.equal(calculate(partial).total,25000);assert.equal(calculate(partial).profit,4166.67);
  assert.equal(calculate({...sale,remainingAmount:50000}).total,0);
  assert.equal(calculate(sale).total,30000);
  assert.equal(calculate({...sale,status:'COMPLETED',remainingAmount:0}).profit,0);
});
test('фильтр счёта использует доли финансирования, прибыль совпадает с общей формулой',async()=>{
  await domain.ready;
  const expanded=domain.expandFundedSales([{...sale,funding:[{accountId:'a',amount:25000},{accountId:'b',amount:75000}]}]);
  const a=calculate(sale,{sales:expanded.filter(s=>s.accountId==='a')});
  const b=calculate(sale,{sales:expanded.filter(s=>s.accountId==='b')});
  assert.equal(a.profit,1250);assert.equal(b.profit,3750);
  assert.equal(a.total+b.total,calculate().total);
});
test('граница месяца по Москве, несколько договоров одного клиента, пустой месяц и копейки',async()=>{
  await domain.ready;
  const s={...sale,downPayment:0,totalAmount:1000,buyPrice:800,remainingAmount:1000,paymentPlan:[
    {date:'2026-12-31T21:00:00Z',amount:100.30},{date:'2027-01-31T21:00:00Z',amount:899.70},
  ]};
  assert.equal(calculate(s).total,100.30);assert.equal(calculate(s).profit,20.06);
  const double=calculate(sale,{sales:[sale,{...sale,id:'second'}]});assert.equal(double.count,2);assert.equal(double.customers,1);
  const zero=calculate(sale,{sales:[]});assert.equal(zero.profit,0);assert.equal(zero.count,0);
  const current=calculate(sale,{today:'2027-01-20'});assert.equal(current.total,0);assert.equal(current.fullMonth,false);
});
test('короткая таблица показывает количество и прибыль, а технические классы сверки переводятся',async()=>{
  await domain.ready;
  const r=calculate();const text=reportTable('cash_forecast',r,{scope:'Основной',metric:'profit'});
  assert.match(text,/Прогноз прибыли/);assert.match(text,/Платежей \| 1/);assert.match(text,/Клиентов \| 1/);
  assert.match(text,/Ожидаемая прибыль \| 5\s000 ₽/);assert.match(text,/01.01.2027 — 31.01.2027/);
  assert(text.indexOf('Ожидаемая прибыль |')<text.indexOf('Ожидаемые платежи |'));
  assert.equal(humanizeAuditStatuses('Review / CONFIRMED / information'),'Нужно проверить / Подтверждённые расхождения / Для информации');
});
