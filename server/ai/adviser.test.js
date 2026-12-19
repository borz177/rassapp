const {test}=require('node:test');
const assert=require('node:assert/strict');
const {intent,evaluate,clean,propose}=require('./rules');
const {draftChecks,operationWarning,customerFacts,comparison}=require('./adviser');
const today='2026-12-17';
const row={id:'paid',date:'2026-12-15',amount:1000,isPaid:true,isRealPayment:true};
const sale={id:'s',accountId:'a',customerId:'c',type:'INSTALLMENT',status:'ACTIVE',startDate:'2026-11-10',remainingAmount:1000,totalAmount:2000,buyPrice:1500,
  paymentPlan:[{date:row.date,isRealPayment:false,amount:1000},row,{date:'2026-12-16',isRealPayment:false,amount:1000}]};
const data={sales:[sale],expenses:[],investors:[],customers:[{id:'c',name:'Иванов'}],settings:[],accounts:[{id:'a'}],retailSales:[]};
const check={kind:'check',id:'w',customerId:'c',saleId:'s',prior:['paid'],day:today,label:'Проверить'};
const watch=(w,s=sale,hour=10)=>evaluate({agentWatches:[w]},{...data,sales:[s]},[],today,hour);
test('Запросы на наблюдение, сроки по Москве и ограничение полей',async()=>{
  assert.equal(intent('Запомни наценку 30%').value,30);
  assert.equal(intent('напомни проверить оплату в пятницу',today).person,undefined);
  assert.deepEqual(intent('Напомни мне проверить оплату Магомеда в пятницу. Если он оплатит раньше, напоминать не надо',today),{kind:'check',day:'2026-12-18',person:'магомеда'});
  assert.equal(intent('Сообщи, когда на счёте будет 500 тысяч').amount,500000);
  assert.equal(intent('Сообщи, когда он полностью закроет долг').kind,'close');
  assert.equal(intent('Сообщи, если в кассе меньше 100 тысяч').value,100000);
  assert.equal(intent('Напоминай о выплатах инвесторам 31 числа каждого месяца').value,31);
  assert.equal(intent('Запомни срок 6 месяцев и заплати 1000').help,true);
  assert.deepEqual(clean({term:121,reserve:-1,promises:true,weekly:'true',sql:'bad',auto:true}),{promises:true});
  const pool={query:async(_,values)=>{assert.equal(values[0],'owner');return {rows:[]};}};
  assert.equal((await propose(pool,'owner',{kind:'close'},{customerId:'foreign',contractId:'s'})).args,undefined);
  assert.equal((await propose(pool,'owner',{kind:'target',amount:100},{accountId:'foreign'})).args,undefined);
});
test('Частичный платёж закрывает проверку без уведомления, старый платёж и скидка — нет',()=>{
  assert.equal(watch(check,sale,8).list[0].finished,undefined);
  assert.equal(watch(check).events.length,1);
  const paid=watch(check,{...sale,paymentPlan:[row,{...row,id:'new',amount:50}]},8);
  assert.equal(paid.events.length,0);
  assert.equal(paid.list[0].finished,today);
  assert.equal(watch(check,{...sale,paymentPlan:[row,{...row,id:'zero',amount:0}]}).events.length,1);
  const closed=watch({...check,kind:'close'},{...sale,status:'COMPLETED',remainingAmount:0});
  assert.equal(closed.events.length,1);
  assert.equal(watch(closed.list[0]).events.length,0);
  assert.equal(watch(check,{...sale,customerId:'other'}).events.length,0);
});
test('Цель проверяет выбранный счёт, а день выплаты переносится на последний день короткого месяца',()=>{
  const rules={payoutDay:31};
  const target={id:'t',kind:'target',amount:500000,accountId:'a',label:'Касса'};
  const accounts=[{id:'a',initialBalance:400000},{id:'b',initialBalance:600000}];
  const inputs={...data,sales:[],accounts};
  const friday=evaluate({rules,agentWatches:[target]},inputs,[],'2026-02-28',10);
  assert.equal(friday.events.length,1);
  assert.equal(friday.list[0].finished,undefined);
  accounts[0].initialBalance=500000;
  assert.equal(evaluate({rules,agentWatches:[target],ruleSent:friday.sent},inputs,[],'2026-02-28',11).list[0].result,'Сумма достигнута');
});
test('Контроль обещаний, еженедельный отчёт и день выплат — по одному разу',()=>{
  const rules={promises:true,weekly:true,payoutDay:21};
  const due=[{sale_id:'s',customer_id:'c',amount:50,due_date:'2026-12-17',created_at:'2026-12-16'}];
  const monday='2026-12-21';
  const out=evaluate({rules},data,due,monday,10);
  assert.equal(out.events.length,3);
  assert.equal(evaluate({rules,ruleSent:out.sent},data,due,monday,12).events.length,0);
  assert.match(comparison(data,today).text,/Поступления/);
  assert.deepEqual(customerFacts('c',[sale,{...sale,customerId:'other'}],due,today),{contracts:1,closed:0,debt:1000,punctual:50,maxDelay:1,kept:0,total:0});
});
test('Проверки цен, дублей по тому же договору и расходов по той же кассе',()=>{
  assert.equal(draftChecks({buyPrice:200,totalPrice:150},{}).length,1);
  assert.equal(draftChecks({markupPercent:300},{markup:30}).length,1);
  assert.equal(draftChecks({markupPercent:30},{markup:30}).length,0);
  assert.match(operationWarning('create_payment',{amount:1000,contractId:'s',date:row.date},[sale],today),/Похожий/);
  assert.equal(operationWarning('create_payment',{amount:1000,contractId:'other',date:row.date},[sale],today),'');
  const entry={amount:100,accountId:'a',category:'транспорт',date:today};
  assert.match(operationWarning('create_expense',{...entry,amount:300},Array(4).fill(entry),today),/Медиана/);
  assert.equal(operationWarning('create_expense',{...entry,accountId:'b',amount:300},Array(4).fill(entry),today),'');
});
