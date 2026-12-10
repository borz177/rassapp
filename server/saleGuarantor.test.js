const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createGuarantorHandler}=require('./saleGuarantor');
const original={id:'sale',accountId:'main',customerId:'customer',status:'ACTIVE',buyPrice:90000,totalAmount:120000,downPayment:20000,remainingAmount:90000,funding:[{accountId:'other',amount:45000}],paymentPlan:[{id:'paid',date:'2026-12-01',amount:10000,isPaid:true,isRealPayment:true}],contractTemplateSnapshot:{name:'saved-template'},guarantorName:'Старое имя'};
function fixture(options={}){
 let row=structuredClone(original);const queries=[];let released=false;
 const client={query:async(sql,args)=>{queries.push({sql,args});if(sql.startsWith('SELECT data'))return {rows:options.missing?[]:[{data:structuredClone(row)}]};if(sql.startsWith('UPDATE data_items')){if(options.fail)throw Error('Synthetic SQL outage');assert(sql.includes('data=data || $3::jsonb'),'Update must merge metadata atomically');const patch=JSON.parse(args[2]);assert.equal(args[1],'owner');assert.equal(args[0],'sale');row={...row,...patch};return {rows:[{data:structuredClone(row)}]};}return {rows:[]};},release:()=>{released=true;}};
 const handler=createGuarantorHandler({pool:{connect:async()=>client},getTargetUserId:u=>u.role==='employee'?u.managerId:u.id,canAccessUserData:()=>true,getSubscriptionState:async()=>({expired:!!options.expired}),checkEmployeeWriteAccess:async input=>{assert.equal(input.accountId,'main');assert.equal(input.itemId,'sale');return options.denied?{ok:false,status:403,body:{msg:'Нет прав на изменение записей'}}:{ok:true};}});
 const res={statusCode:200,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}};
 return {queries,res,row:()=>row,released:()=>released,run:async(body={guarantorName:'Новое имя',guarantorPhone:'+7 900 000-00-22'},user={id:'owner',role:'manager'})=>handler({params:{id:'sale'},body,user},res)};
}
test('нормализация принимает только данные поручителя, проверяет телефоны и паспорт',async()=>{
 const {normalizeGuarantor,guarantorFields}=await import('../shared/saleGuarantor.js');
 assert.equal(normalizeGuarantor({guarantorName:'  Новое имя  '}).guarantorName,'Новое имя');
 assert.deepEqual(normalizeGuarantor({guarantorName:'Имя'}),{guarantorName:'Имя'});
 for(const body of [[],null,{totalAmount:1},{paymentPlan:[]},{funding:[]},{guarantorName:9},{guarantorName:'a'.repeat(301)},{guarantorPhone:'123'},{guarantorPassportSeries:'111'},{guarantorPassportNumber:'abc'},{}])assert.throws(()=>normalizeGuarantor(body));
});
test('правка меняет только поручителя; актуальные суммы, доли и полученные платежи сохранены',async()=>{
 const f=fixture();await f.run();assert.equal(f.res.statusCode,200);assert.equal(f.res.body.guarantorName,'Новое имя');
 const {guarantorFields}=await import('../shared/saleGuarantor.js');const omit=x=>Object.fromEntries(Object.entries(x).filter(([k])=>!guarantorFields.includes(k)));
 assert.deepEqual(omit(f.row()),omit(original));assert.deepEqual(f.res.body.paymentPlan,original.paymentPlan);assert(f.queries.some(q=>q.sql.includes('FOR UPDATE')));assert(f.queries.some(q=>q.sql==='COMMIT'));assert(f.released());
});
test('посторонние финансовые поля отклоняются до начала записи',async()=>{
 const f=fixture();await f.run({guarantorName:'Имя',remainingAmount:0});assert.equal(f.res.statusCode,400);assert.equal(f.queries.length,0);assert.deepEqual(f.row(),original);
});
test('инвестор и истёкшая подписка не позволяют правку',async()=>{
 const a=fixture();await a.run(undefined,{id:'owner',role:'investor'});assert.equal(a.res.statusCode,403);assert.equal(a.queries.length,0);
 const b=fixture({expired:true});await b.run();assert.equal(b.res.statusCode,403);assert.equal(b.queries.length,0);
});
test('сотрудник сохраняет в аккаунт менеджера только с правом на договор',async()=>{
 const a=fixture();await a.run(undefined,{id:'employee',role:'employee',managerId:'owner'});assert.equal(a.res.statusCode,200);
 const b=fixture({denied:true});await b.run(undefined,{id:'employee',role:'employee',managerId:'owner'});assert.equal(b.res.statusCode,403);assert(!b.queries.some(q=>q.sql.startsWith('UPDATE')));assert(b.queries.some(q=>q.sql==='ROLLBACK'));assert(b.released());
});
test('чужой или отсутствующий договор не создаётся и не обновляется',async()=>{
 const f=fixture({missing:true});await f.run();assert.equal(f.res.statusCode,404);assert(!f.queries.some(q=>q.sql.startsWith('UPDATE')));assert(f.released());
});
test('ошибка SQL откатывает транзакцию и возвращает ошибку, а не ложный успех',async()=>{
 const f=fixture({fail:true});await f.run();assert.equal(f.res.statusCode,500);assert(f.queries.some(q=>q.sql==='ROLLBACK'));assert(!f.queries.some(q=>q.sql==='COMMIT'));assert.deepEqual(f.row(),original);assert(f.released());
});
