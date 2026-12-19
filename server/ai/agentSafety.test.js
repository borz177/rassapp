const test=require('node:test');
const assert=require('node:assert/strict');
const {audience}=require('./reminderAudience');
const {combine}=require('./promises');
const {promiseStatus}=require('./collections');
const {defaults,project,required,parse,scenarioReply}=require('./scenario');
const privacy=require('./privateDraft');

const day='2026-12-18';
const client={id:'c',name:'Тест',phone:'70000000000'};
const sale=id=>({id,customerId:'c',productName:id,type:'INSTALLMENT',status:'ACTIVE',remainingAmount:1000,totalAmount:1000,
  paymentPlan:[{date:'2026-12-16',amount:1000,isPaid:false,isRealPayment:false}]});
const record={id:'a',saleId:'s',customerId:'c',outcome:'PROMISE',amount:500,createdAt:'2026-12-18T09:00:00Z',dueDate:day,priorPaymentIds:['old']};
test('Один клиент, два договора. Изменение долга, номера или обещания требует нового предпросмотра',()=>{
 const sales=[sale('s'),sale('t')];
 const prev=audience(sales,[client],[],day);
 assert.equal(prev.people,1);assert.equal(prev.rows.length,2);
 assert.equal(prev.fingerprint,audience([...sales].reverse(),[client],[],day).fingerprint);
 for(const updated of [
   audience(sales,[{...client,phone:'70000000001'}],[],day),
   audience([sales[0],{...sales[1],remainingAmount:0}],[client],[],day),
   audience(sales,[client],combine([],[record]),day)
 ])assert.notEqual(updated.fingerprint,prev.fingerprint);
 assert.equal(audience(sales,[client],combine([],[record]),day).deferred,1);
 assert.equal(audience(sales,[{...client,allowWhatsappNotification:false}],[],day).rows.length,0);
});
test('Перенос обещания, частичная оплата, отмена и старый платёж в тот же день',()=>{
 const old={sale_id:'s',status:'active',amount:100,created_at:'2026-12-17',due_date:'2026-12-17'};
 const list=combine([old],[record]);assert.equal(list.length,1);
 const [p]=list;
 const s=sale('s'),payment=id=>({id,amount:300,date:day,isRealPayment:true,isPaid:true});
 s.paymentPlan.push(payment('old'),payment('new'));
 assert.deepEqual(promiseStatus(p,s,day),{status:'pending',paid:300});
 s.paymentPlan.push(payment('next'));assert.equal(promiseStatus(p,s,day).status,'kept');
 s.paymentPlan.pop();assert.equal(promiseStatus(p,s,'2026-12-19').status,'broken');
 assert.equal(combine([{...old,created_at:'2026-12-19'}],[record])[0].amount,100);
});
test('Черновик не попадает в постоянную копию. Доступ только текущему владельцу и ветке',()=>{
 const doc={passportNumber:'123456',passportSeries:'9099',birthDate:'2000-01-02',address:'улица',_guarantorPhoto:'imageSecret'};
 const data={actions:[{kind:'contract_form',draft:{newCustomer:doc,secondGuarantorPassportNumber:'123456'}}],passportDocuments:[doc],workContext:{draft:doc},reply:'серия 9099 номер 123456'};
 const saved=privacy.remember('owner','chat','abc',data);
 assert.doesNotMatch(JSON.stringify(saved),/9099|123456|улица|imageSecret|2000-01/);
 assert.deepEqual(privacy.restore('owner','chat','abc',saved),data);
 for(const args of [['other','chat'],['owner','other']])assert.equal(privacy.restore(...args,'abc',saved).actions[0].privateExpired,true);
 privacy.clear('owner');
 assert.equal(privacy.restore('owner','chat','abc',saved).workContext.draft,undefined);
 assert.equal(privacy.restore('owner','chat','abc',saved).actions[0].auto,false);
});
test('Прогноз новых продаж и реинвестирование отделены от учёта',()=>{
 const o={...defaults,term:1,delay:0,months:2,markup:20};
 assert.deepEqual(project(10000,o),{net:2400,total:4400,capital:14400});
 assert.equal(project(10000,{...o,reinvest:0}).capital,10000);
 assert.equal(project(10000,{...o,share:50,months:1,expenses:200}).net,800);
 assert.equal(required(2400,o),10000);
 assert.equal(required(2400,{...o,months:1,delay:100}),null);
 assert.deepEqual(parse('Сколько вложить чтобы получать 250–300 тысяч прибыли в месяц?').amounts,[250000,300000]);
 assert.equal(parse('Капитал 1 млн, расходы 20 тыс, реинвест 80%').options.expenses,20000);
 assert.match(scenarioReply('Капитал 100000, срок 12'),/Базовый/);
 assert.equal(scenarioReply('Какие платежи в январе?'),null);
 assert.ok(parse('Капитал 1 млн, наценка 999%').error);
 assert.ok(parse('Сколько будет в обороте через 12 месяцев?').error);
});
test('128 синтетических смешанных фраз чтения и защита отрицаний и имён',()=>{
 const {readQuestion,requiresLanguageCheck,clarify}=require('./language');
 const phrases=new Set();
 for(const prefix of ['','Суна ','Х1инца ','Суна хӀинца '])
 for(const suffix of [' гойта',' покажи'])
 for(const [when,ru] of [['тахана','сегодня'],['кхана','завтра']])
 for(const noun of ['платёж','платежи','платежаш','платежнаш'])
 for(const text of [prefix+when+' '+noun+suffix,prefix+noun+' '+when+suffix]){
   assert.equal(readQuestion(text),'платежи '+ru,text);phrases.add(text);
 }
 assert.equal(phrases.size,128);
 for(const q of ['Муса тахана не оплатил 5000','Ахча ма дӀадала','Не записывай платёж'])assert.ok(clarify(q),q);
 assert.match(clarify('Муса пхи эзар'),/5\s000/);
 for(const q of ['Муса тахана 1000 счёт А','Суна Иванов 15.12','Платежи кхана и удали']){
   assert.ok(requiresLanguageCheck(q));assert.equal(readQuestion(q),q);
 }
});
