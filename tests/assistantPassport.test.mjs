import {test} from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';
const r=await build({entryPoints:['src/assistantPassport.ts'],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});
const {passportPatchForDraft:patch}=await import('data:text/javascript;base64,'+Buffer.from(r.outputFiles[0].contents).toString('base64'));
const customer={id:'customer',name:'Учебный Первый Примерович',birthDate:'1990-01-02',phone:'79000000000'},identity={name:customer.name,passportSeries:'00 12',passportNumber:'003456',birthDate:customer.birthDate};
test('фото дополняет пустые поля выбранного клиента, не меняет имя, телефон и существующий паспорт',()=>{
 assert.deepEqual(patch(customer,identity),{passportSeries:'00 12',passportNumber:'003456'});
 assert.deepEqual(patch({...customer,passportSeries:'00 12'},identity),{passportNumber:'003456'});
 assert.deepEqual(patch({...customer,passportNumber:'999999'},identity),{});
 assert.deepEqual(patch(customer,{...identity,name:'Учебный Второй Примерович'}),{});
 assert.deepEqual(patch(customer,{...identity,birthDate:'1991-01-02'}),{});
 assert.deepEqual(patch({...customer,...identity},identity),{});
});

test('оформление дополняет выбранную карточку, не заводит дубль и передаёт ошибку сохранения',async()=>{
 const {readFile}=await import('node:fs/promises'),{transform}=await import('esbuild'),{default:vm}=await import('node:vm');
 const source=await readFile(new URL('../App.tsx',import.meta.url),'utf8'),start=source.indexOf('  const resolveDraftCustomerNow ='),end=source.indexOf('  const draftAccountId =',start);
 assert(start>0&&end>start);const code=(await transform(source.slice(start,end)+';globalThis.resolve=resolveDraftCustomerNow;',{loader:'ts'})).code;
 const writes=[],context={aiDataRef:{current:{customers:[customer]}},passportPatchForDraft:patch,findSameCustomer:()=>undefined,api:{saveItem:async(type,value)=>{writes.push({type,value:structuredClone(value)});return value}},setCustomers(){},updateList(){},handleAddCustomer(){throw Error('Existing customer must not be duplicated')},draftCreated:{current:new Map()}};
 vm.runInNewContext(code,context);
 assert.equal(await context.resolve({customerId:customer.id,newCustomer:identity}),customer.id);assert.equal(writes.length,1);assert.equal(writes[0].type,'customers');assert.equal(writes[0].value.passportNumber,'003456');assert.equal(writes[0].value.phone,customer.phone);assert.equal(writes[0].value.id,customer.id);
 writes.length=0;await context.resolve({customerId:customer.id,newCustomer:{...identity,name:'Другой Клиент'}});assert.equal(writes.length,0);
 context.api.saveItem=async()=>{throw Error('Synthetic save rejected')};await assert.rejects(context.resolve({customerId:customer.id,newCustomer:identity}),/Synthetic save rejected/);
});
