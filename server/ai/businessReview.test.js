const {test} = require('node:test');
const assert = require('node:assert/strict');
const {answer,request} = require('./businessReview');
const {stepsFor} = require('./workflowResults');
const {comparison} = require('./adviser');
const domain = require('../api/domain');

const day='2026-12-18';
const data={
  accounts:[{id:'a',name:'Касса'},{id:'b',name:'Вторая'}],customers:[{id:'customer',name:'Тестовый клиент'}],
  sales:[{id:'sale',customerId:'customer',type:'INSTALLMENT',status:'ACTIVE',startDate:'2026-11-05',
    accountId:'a',funding:[{accountId:'a',amount:6000},{accountId:'b',amount:2000}],
    buyPrice:8000,totalAmount:10000,downPayment:0,remainingAmount:6000,paymentPlan:[
      {date:'2026-12-01',isPaid:false,isRealPayment:false,amount:10000},
      {date:'2026-12-10',isPaid:true,isRealPayment:true,amount:4000}
    ]}],
  expenses:[{id:'e',accountId:'a',category:'Прочее',amount:9000,date:day}],investors:[],settings:[]
};
const pool={query:async(sql,[id,types])=>{
  assert.equal(id,'owner');
  assert.match(sql,/user_id=\$1/);
  return {rows:types.flatMap(type=>data[type].map(d=>({type,data:d})))};
}};
const first={...request('Как идут дела?',null,day),at:Date.now()};

const payment = (amount, date='2026-12-10', extra={}) => ({amount,date,isRealPayment:true,isPaid:true,...extra});
const installment = (customerId, amounts, payments, extra={}) => {
  const scheduled=amounts.map((amount,i)=>({
    date:new Date(Date.UTC(2026,10+i,15)).toISOString(),amount,isRealPayment:false,
  }));
  const due=amounts.reduce((sum,n)=>sum+n,0);
  return {
    ...data.sales[0], id:'sale-'+customerId, customerId, funding:undefined,
    totalAmount:due+(extra.downPayment||0),
    remainingAmount:due-payments.reduce((sum,p)=>sum+p.amount+(p.discountAmount||0),0),
    paymentPlan:[...scheduled,...payments], ...extra,
  };
};
async function paymentsReport(sales, accountId=null) {
  const customers = [...new Set(sales.map(s=>s.customerId))].map(id=>({id,name:id}));
  const rows={...data,sales,customers};
  const db={query:async(_sql,[,types])=>({rows:types.flatMap(type=>rows[type].map(d=>({type,data:d})))})};
  return (await answer(db,'owner',{...first,view:'payments',accountId})).reply;
}

test('Обычный месячный платёж после нулевого периода не попадает в «Платили больше»',async()=>{
  const reply=await paymentsReport([
    installment('Ровно',[5000,5000],[payment(5000)]),
    installment('Меньше',[5000,5000],[payment(4999.99)]),
    installment('Скидка',[5000,5000],[payment(5000,day,{discountAmount:1000})]),
    installment('Только взнос',[5000,5000],[],{startDate:day,downPayment:8000}),
    installment('Без графика',[],[payment(6000)],{totalAmount:10000,remainingAmount:4000}),
  ]);
  assert.doesNotMatch(reply,/Платили больше/);
  assert.match(reply,/Поступления\s*\|\s*0 ₽\s*\|\s*29\s000 ₽/);
});

test('Сравниваем с полным взносом по договору, учитываем копейки и дату фактической оплаты',async()=>{
  const reply=await paymentsReport([
    installment('Обычный',[10000],[payment(10000)]),
    installment('Другой',[10000],[payment(10000)]),
    installment('Третий',[10000,10000],[payment(10000),payment(10000)]),
    installment('Частями',[5000,5000],[payment(2000),payment(3000)]),
    installment('Больше',[5000,5000],[payment(5200,'2026-11-10',{actualDate:day})]),
    installment('Копейка',[5000,5000],[payment(5000.01)]),
    installment('Прошлый',[5000,5000],[payment(6000,day,{actualDate:'2026-11-12'})]),
  ]);
  assert.match(reply,/Платили больше/);
  assert.match(reply,/Больше \| 5\s000 ₽ \| 5\s200 ₽ \| \+200 ₽/);
  assert.match(reply,/Копейка \| 5\s000 ₽ \| 5\s000,01 ₽ \| \+0,01 ₽/);
  assert.doesNotMatch(reply,/Обычный|Другой|Третий|Частями/);
  assert.doesNotMatch(reply.split('Платили больше')[1].split('У кого выросла просрочка')[0],/Прошлый/);
});

test('Несколько рассрочек и доли счетов не превращают обычный платёж в повышенный',async()=>{
  const sales=[
    installment('Два договора',[5000,5000],[payment(5000)]),
    installment('Два договора',[3000,3000],[payment(3000)],{id:'other',accountId:'b'}),
    installment('Совместный',[5000,5000],[payment(6000)],{funding:data.sales[0].funding}),
    installment('Другой счёт',[4000,4000],[payment(5000)]),
  ];
  const reply=await paymentsReport(sales);
  assert.doesNotMatch(reply,/Два договора/);
  assert.match(reply,/Совместный \| 5\s000 ₽ \| 6\s000 ₽ \| \+1\s000 ₽/);
  const filtered=await paymentsReport(sales,'b');
  assert.match(filtered,/Совместный \| 1\s250 ₽ \| 1\s500 ₽ \| \+250 ₽/);
  assert.doesNotMatch(filtered,/Другой счёт|Два договора/);
});

test('При изменении графика берём полный размер очередного взноса, учитывая прошлые оплаты',async()=>{
  const prior=payment(3000,'2026-11-10');
  const sales=[
    installment('По графику',[3000,7000],[payment(7000),prior]),
    installment('Остаток',[5000,5000],[prior,payment(4000)]),
    installment('Старый формат',[5000,5000],[]),
  ];
  sales[2].paymentPlan[0]={date:'2026-11-15',amount:5000,isPaid:true,actualDate:day};
  assert.doesNotMatch(await paymentsReport(sales),/Платили больше/);
  const changed=installment('Сверх графика',[3000,5000,2000],[prior,payment(5200)]);
  assert.match(await paymentsReport([changed]),/Сверх графика \| 5\s000 ₽ \| 5\s200 ₽ \| \+200 ₽/);
  changed.paymentPlan.pop();
  assert.doesNotMatch(await paymentsReport([changed]),/Платили больше/);
});

test('Выбранный счёт получает только свою долю взносов, прибыли и просрочки',async()=>{
  await domain.ready;
  const {report,top}=comparison(data,day,false,'b');
  assert.equal(report.current.collected,1000);
  assert.equal(report.current.profit,200);
  assert.equal(report.current.overdueAtEnd,1500);
  assert.equal(report.current.newContracts.count,0);
  assert.match(top[0][1],/1\s500/);
  const second=await answer(pool,'owner',request('А по счёту Вторая?',first));
  const late=await answer(pool,'owner',request('У кого выросла просрочка?',second.reviewContext));
  assert.match(late.reply,/1\s500/);
  assert.doesNotMatch(late.reply,/6\s000/);
  const exp=await answer(pool,'owner',request('А расходы?',late.reviewContext));
  assert.doesNotMatch(exp.reply,/9\s000/);
  assert.equal(exp.reportContext.account,'Вторая');
  const prior=request('А покажи прибыль за ноябрь 2025?',exp.reviewContext,day);
  assert.equal(prior.day,'2025-11-30');
  assert.equal(prior.view,'profit');
  assert.equal(prior.accountId,'b');
  const other=await answer(pool,'owner',request('Расходы по счёту Касса',second.reviewContext));
  assert.equal(other.reportContext.account,'Касса');
  assert.match(other.reply,/9\s000/);
  assert.ok(other.actions[0].options.some(o=>o.label==='Сменить счёт'));
  assert.equal(request('Удали расходы за прошлый месяц',other.reviewContext),null);
  const all=await answer(pool,'owner',request('По всем счетам',exp.reviewContext));
  assert.match(all.reply,/9\s000/);
});
test('Короткие уточнения не меняют тему, не выполняют команды и не возвращают чужие счета',async()=>{
  assert.equal(request('А расходы?',null),null);
  assert.equal(request('Прими платёж и покажи прибыль',first),null);
  assert.equal(request('А расходы?',{...first,at:0}).expired,true);
  assert.equal(request('За прошлый месяц',first,'2026-01-05').day,'2025-12-31');
  assert.equal(request('За март 2027',first,day).future,true);
  const revoked=await answer(pool,'owner',{...first,accountId:'foreign'});
  assert.match(revoked.reply,/недоступен/);
  assert.doesNotMatch(revoked.reply,/Тестовый клиент|9\s000/);
  const list=await answer(pool,'owner',request('По счёту',first));
  assert.equal(request('Счёт №1',list.reviewContext).accountId,'b');
  assert.equal(request('Счёт №9999',list.reviewContext).invalid,true);
});
test('Уточнение после отмены платежа обновляет цифры, после архивации счёта просит выбрать другой',async()=>{
  const current=structuredClone(data);
  const db={query:async(_sql,[,types])=>({rows:types.flatMap(type=>current[type].map(d=>({type,data:d})))})};
  const menu=await answer(db,'owner',request('По счёту',first));
  current.accounts.unshift({id:'added',name:'Аванс'});
  const selected=await answer(db,'owner',request('Счёт №1',menu.reviewContext));
  assert.equal(selected.reportContext.account,'Вторая');
  assert.match(selected.reply,/Поступления\s*\|\s*0 ₽\s*\|\s*1\s000 ₽\s*\|\s*\+1\s000 ₽/);
  assert.match(selected.reply,/Договоры\s*\|\s*1\s*\|\s*0\s*\|\s*-100%/);
  const sale=current.sales[0];
  sale.paymentPlan=sale.paymentPlan.filter(p=>!p.isRealPayment);
  sale.remainingAmount=sale.totalAmount;
  const after=await answer(db,'owner',request('К сводке',selected.reviewContext));
  assert.doesNotMatch(after.reply,/1\s000 ₽/);
  assert.match(after.reply,/2\s500 ₽/);
  current.accounts.find(a=>a.id==='b').isArchived=true;
  const archived=await answer(db,'owner',request('А прибыль?',after.reviewContext));
  assert.match(archived.reply,/недоступен/);
  assert.doesNotMatch(archived.reply,/₽/);
});
test('Не возвращаем кнопку отправки до проведения платежа и после его отмены',()=>{
  const cards=[{kind:'send_doc',id:'doc',doc:'receipt',dependsOn:'pay'}];
  const status=s=>stepsFor(cards,[{id:'pay',status:s}])[0].status;
  assert.equal(status('pending'),'waiting_payment');
  assert.equal(status('undone'),'blocked');
  assert.equal(status('failed'),'blocked');
  assert.equal(status('done'),'pending');
});

test('Расходы из прибыли, изменение прибыли и просрочка остаются в выбранном счёте', async()=>{
  const current=structuredClone(data);
  current.expenses.push(...[
    {amount:110,fromProfit:true},{amount:275,fromProfit:true,payoutType:'INVESTOR'},
    {amount:80,fromProfit:true,isRefund:true},{amount:320,fromProfit:true,accountId:'b'},
    {amount:8000,fromProfit:true,id:'exp_sale_sale'},
    {amount:800,fromProfit:true,date:'2025-12-15'},
  ].map((e,i)=>({id:'cost'+i,date:day,accountId:'a',category:'Прочее',...e})));
  const db={query:async(_sql,[,types])=>({rows:types.flatMap(type=>current[type].map(d=>({type,data:d})))})};
  const net=await answer(db,'owner',request('Сколько чистыми вышло за декабрь по счёту Касса?',null,day));
  assert.equal(net.reviewContext.accountId,'a');
  assert.equal(request('А почему прибыль упала?',{...net.reviewContext,at:0},day).expired,true);
  assert.match(net.reply,/Осталось\s*\|\s*0 ₽\s*\|\s*490 ₽/);
  assert.match(net.reply,/до распределения/);
  const why=await answer(db,'owner',request('Почему прибыль упала?',net.reviewContext,day));
  assert.match(why.reply,/выросла на 600 ₽/);
  assert.match(why.reply,/Тестовый клиент\s*\|\s*0 ₽\s*\|\s*600 ₽/);
  const paying=await answer(db,'owner',request('Кто стал платить хуже?',why.reviewContext,day));
  assert.match(paying.reply,/выросла просрочка/);
  assert.match(paying.reply,/4\s500 ₽/);
  assert.doesNotMatch(paying.reply,/6\s000 ₽/);
});
