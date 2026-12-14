const {test}=require('node:test');
const assert=require('node:assert/strict');
const {myDay}=require('./myDay');
const today='2026-12-13',yesterday='2026-12-12';
const customers=[{id:'a',name:'А'},{id:'b',name:'Б'}];
const sale={id:'s',customerId:'a',type:'INSTALLMENT',status:'ACTIVE',totalAmount:3000,remainingAmount:3000,
  paymentPlan:[{date:yesterday,amount:1000},{date:'2026-12-12T21:00:00Z',amount:2000}]};
const promise={customerId:'a',saleId:'s',amount:900,outcome:'PROMISE',dueDate:today,createdAt:yesterday,text:'Вечером'};
const run=(patch={})=>myDay({customers,sales:[sale],today,customerRecords:[promise],...patch});
test('один клиент, два договора, обещание отдельно от графика',()=>{
  const r=run({sales:[sale,{...sale,id:'other'},{...sale,id:'closed',status:'COMPLETED'},{...sale,customerId:'unknown'}]});
  assert.equal(r.items.length,1);
  assert.equal(r.items[0].contracts.length,2);
  assert.deepEqual(r.totals.due,{count:1,amount:4000});
  assert.equal(r.totals.late.amount,2000);
  assert.equal(r.totals.promised.amount,900);
});
test('оплаты до обещания, частичная оплата, полная оплата и удаление',()=>{
  const old={id:'old',amount:1000,date:yesterday,isPaid:true,isRealPayment:true};
  const after={...old,id:'new',amount:300,date:today};
  const report=(...payments)=>run({customerRecords:[{...promise,priorPaymentIds:['old']}],
    sales:[{...sale,paymentPlan:[...sale.paymentPlan,old,...payments]}]}).totals.promised.amount;
  assert.equal(report(after),600);
  assert.equal(report({...after,amount:900}),0);
  assert.equal(report(),900);
});
test('последнее обещание из чата заменяет предыдущее, просроченное поднимается вверх',()=>{
  const promises=[{sale_id:'s',customer_id:'a',created_at:today,due_date:today,amount:350,status:'active'}];
  assert.equal(run({promises}).totals.promised.amount,350);
  const r=run({today:'2026-12-14',promises});
  assert.equal(r.totals.broken.amount,350);
  assert.equal(r.totals.promised.count,0);
});
test('перезвонить по клиенту без договора, следующий контакт снимает задачу',()=>{
  const call={customerId:'b',outcome:'CALLBACK',dueDate:today,createdAt:yesterday,text:'После обеда'};
  const report=(...extra)=>run({sales:[],customerRecords:[call,...extra]});
  assert.equal(report().totals.callback.count,1);
  assert.equal(report({...call,outcome:'SENT',createdAt:today}).items.length,0);
  assert.equal(run({customerRecords:[promise],sales:[]}).items.length,0);
});
