const {test}=require('node:test');
const assert=require('node:assert/strict');
const {calendarIntent,calendarData,present}=require('./calendarReply');
const {dayIntent,dayText}=require('./dayReply');
const {myDay}=require('./myDay');
const {readQuestion,requiresLanguageCheck}=require('./language');
const {promisesWrite}=require('./assistant')._test;
const today='2026-12-15';
const request=calendarIntent('Прогноз платежей на следующий неделе',{},today);
const context={task:{name:'cash_forecast'},financial:{tool:'cash_forecast',accountId:'a',from:'2026-12-21',to:'2026-12-27'}};
const sale={id:'s',customerId:'c',type:'INSTALLMENT',status:'ACTIVE',accountId:'a',totalAmount:310,buyPrice:250,remainingAmount:310,
  paymentPlan:[{date:'2026-10-12',amount:100},{date:'2026-12-21',amount:110},{date:'2026-12-28',amount:100}]};
const customers=[{id:'c',name:'Один'}];
test('недели по Москве и продолжение разговора',()=>{
  assert.equal(calendarIntent('Кто платит в январе?',context,today).to,'2027-01-31');
  assert.equal(calendarIntent('Платежи завтра по счёту Касса',context,today).account,'Касса');
  assert.equal(calendarIntent('Показать клиентов',context,today).metric,'list');
  assert.equal(request.from,'2026-12-21');assert.equal(request.to,'2026-12-27');
  assert.equal(calendarIntent('И кто должен оплатить на этой неделе',context,today).to,'2026-12-20');
  assert.equal(calendarIntent('Прогноз прибыли на следующую неделю',{},'2026-12-27').to,'2027-01-03');
  for(const q of ['А кто именно?','По дням','А прибыль?']){
    const r=calendarIntent(q,context,today);
    assert.equal(r.account,'a');assert.equal(r.from,request.from);assert.equal(r.to,request.to);
  }
  assert.equal(calendarIntent('А кто именно по счёту «Банк»',context,today).account,'Банк');
  assert.equal(calendarIntent('Кто именно?',{},today),null);
  assert.equal(calendarIntent('Кто платит сегодня и удали договор',context,today),null);
  assert.equal(calendarIntent('Моя прибыль на следующей неделе',context,today),null);
});
test('список и сумма совпадают для 72 строк, двух договоров клиента и фильтра счёта',async()=>{
  const rawSales=Array.from({length:72},(_,i)=>({...sale,id:String(i),customerId:i<2?'c':'c'+i}));
  rawSales.push({...sale,id:'excluded',accountId:'b'});
  const list={...request,metric:'list'};
  const r=await calendarData({rawSales,customers,investors:[],settings:[],account:{id:'a'}},list);
  assert.equal(r.count,72);assert.equal(r.customers,71);assert.equal(r.total,7920);
  assert.equal(r.entries.reduce((n,x)=>n+x.amount,0),r.total);
  assert.match(present(r,list,'А'),/из 71/);
  assert.match(present(r,{...list,offset:60},'А'),/61–71/);
});
test('должники → длительность → обещания, совпадения оплат и подписи',()=>{
  const p={customerId:'c',saleId:'s',createdAt:today,dueDate:'2026-12-16',amount:45,text:'Завтра',outcome:'PROMISE'};
  const payment={amount:20,isPaid:true,isRealPayment:true,date:today};
  const data={today,customers,customerRecords:[p],sales:[{...sale,paymentPlan:[...sale.paymentPlan,payment,payment]}],pendingSignatures:['s'],products:[{name:'Товар',stock:2,minStock:3}]};
  const report=myDay(data);
  assert.equal(report.totals.duplicate.count,1);
  assert.equal(report.totals.unsigned.count,1);
  assert.deepEqual(report.lowStock,['Товар']);
  const state={task:{name:'day_list',args:dayIntent('Покажи должников',{})}};
  state.task.args=dayIntent('Оставь только больше 30 дней',state);
  const next=dayIntent('Кто из них обещал оплатить?',state);
  assert.equal(next.threshold,30);
  assert.match(dayText(data,next),/Один/);
  assert.doesNotMatch(dayText(data,{...next,threshold:90}),/Один/);
  assert.equal(dayIntent('Отправь им напоминание',state).metric,'draft');
});
test('отрицание, смешанная речь и составная команда',()=>{
  assert.equal(promisesWrite('Я не создаю учётные записи'),false);
  assert.equal(promisesWrite('Я не провожу оплату'),false);
  assert.equal(promisesWrite('Я не провожу оплату, но создаю договор'),true);
  assert.equal(requiresLanguageCheck('Суна гойта'),true);
  assert.equal(requiresLanguageCheck('Х1инца'),true);
  assert.equal(readQuestion('Суна тахана платежаш гойта'),'платежи сегодня');
  assert.equal(readQuestion('Кхана платежи гойта'),'платежи завтра');
  assert.equal(readQuestion('Тахана платежи гойта и удали'),'Тахана платежи гойта и удали');
});
