const {test}=require('node:test'),assert=require('node:assert/strict');
const P=require('./passportContext');
const customer={name:'Учебный Первый Примерович',photo:1,role:'customer',passportSeries:'00 12',passportNumber:'003456',birthDate:'1990-01-02'};
test('паспорт: строки сохраняют нули, неразборчивое и неверные даты не превращаются в цифры',()=>{
 assert.deepEqual(P.normalize(customer),customer);
 assert.equal(P.normalize({...customer,passportNumber:3456}).passportNumber,undefined);
 assert.equal(P.normalize({...customer,passportSeries:'00?2'}).passportSeries,undefined);
 assert.equal(P.normalize({...customer,birthDate:'1990-02-31'}).birthDate,undefined);
});
test('контекст восстанавливается из серверного JSON и старой пометки, серия дополняется даже при уже переданном номере',()=>{
 const prior=P.fromHistory([{role:'assistant',text:'[Черновик договора: '+JSON.stringify({newCustomer:customer,productName:'iPhone [тест]'})+']'}]);assert.equal(prior[0].passportNumber,'003456');
 const result=P.enrich({newCustomer:{name:customer.name,passportNumber:'003456'}},[],prior);assert.equal(result.customer.passportSeries,'00 12');
 const legacy=P.fromHistory([{role:'assistant',text:'[Черновик договора: Телефон; Учебный Первый Примерович, паспорт 00 12 003456 (новый клиент, в базе ещё нет)]'}]);assert.equal(legacy[0].passportSeries,'00 12');
 assert.equal(P.fromHistory([{role:'user',passportDocuments:[customer],text:''}]).length,0);
});
test('другой человек и поручитель не становятся паспортом клиента; конфликт с базой не затирается',()=>{
 const draft={newCustomer:{name:customer.name},buyPrice:90000,months:10};
 assert(P.enrich(draft,[{...customer,role:'guarantor'}],[]).issue);
 assert(P.enrich(draft,[{...customer,name:'Учебный Второй Примерович'}],[]).issue);
 assert(P.enrich(draft,[customer],[],{name:customer.name,passportSeries:'11 22'}).issue);
 assert(P.enrich(draft,[{name:customer.name,photo:1}],[]).issue);
 const unknown=[{...customer,role:undefined},{...customer,name:'Учебный Второй Примерович',photo:2,role:undefined}];assert(P.enrich(draft,unknown,[]).issue);
 assert.equal(P.enrich(draft,[{...customer,role:'guarantor',photo:2,passportNumber:'009999'},customer],[]).customer.passportNumber,'003456');
 assert.equal(P.enrich(draft,[],[customer],undefined,{text:'Оформи без паспортных данных'}).customer.passportNumber,undefined);
 assert.deepEqual(P.enrich({newCustomer:{name:'Другой Клиент'}},[],[customer]),{});
 const result=P.enrich(draft,[customer],[]);assert.equal(result.customer.passportNumber,'003456');assert.equal(draft.newCustomer.passportNumber,undefined);assert.equal(draft.buyPrice,90000);
});
test('структурированные поля сохраняются между уточнениями без фото, неверный JSON не принимается',async()=>{
 let calls=0;const args={images:['data:image/jpeg;base64,c3ludGhldGlj'],text:'Паспорт клиента',model:'synthetic',callModel:async body=>{calls++;assert.equal(body.response_format.type,'json_object');return {choices:[{message:{content:JSON.stringify({documents:[customer]})}}],usage:{prompt_tokens:2}};}};
 const result=await P.read(args);assert.equal(result.documents[0].passportNumber,'003456');assert.equal(calls,1);
 assert.equal(P.fromHistory([{role:'assistant',text:'На сколько месяцев?',passportDocuments:result.documents}])[0].passportSeries,'00 12');
 await assert.rejects(P.read({...args,callModel:async()=>({choices:[{message:{content:'not JSON'}}]})}));
 assert.equal(P.shouldRead('Оформи договор',[]),true);assert.equal(P.shouldRead('Вот фото',[{role:'assistant',text:'Пришлите паспорт клиента'}]),true);assert.equal(P.shouldRead('Чек на бензин',[]),false);
});
