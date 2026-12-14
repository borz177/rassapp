import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {build,transform} from 'esbuild';
const source=await readFile(new URL('../App.tsx',import.meta.url),'utf8');
const start=source.indexOf('const handleIncomeSubmit ='),end=source.indexOf('};  const handleExpenseSubmit',start);
assert(start>0&&end>start);
const code=(await transform(source.slice(start,end)+'};globalThis.submit=handleIncomeSubmit;',{loader:'ts',target:'es2022'})).code;
const compiled=await build({entryPoints:['src/salePlan.ts'],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const {reconcileSalePaymentPlan}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].contents).toString('base64'));
const poolForms=await build({entryPoints:['src/poolMoneyForms.ts'],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const {poolCapitalRequest}=await import('data:text/javascript;base64,'+Buffer.from(poolForms.outputFiles[0].contents).toString('base64'));
const sale=()=>({id:'s',customerId:'c',accountId:'a',type:'INSTALLMENT',productName:'Synthetic',status:'ACTIVE',buyPrice:90000,totalAmount:120000,downPayment:20000,installments:10,startDate:'2026-12-01',remainingAmount:100000,paymentPlan:Array.from({length:10},(_,i)=>({id:'p'+i,amount:10000,date:`2027-${String(i+1).padStart(2,'0')}-01`,isPaid:false,isRealPayment:false}))});
function fixture({fail=false,offline=false}={}){
 const original=sale(),events=[];let saved;
 const context={console:{warn(){},error(){}},user:{id:'owner'},accounts:[],investors:[],sales:[original],moneyOperationIssue:()=>null,reconcileSalePaymentPlan,poolCapitalRequest,
  setSales(){},updateList:()=>{},api:{saveItem:async(type,value)=>{events.push('save');if(fail)throw Error('Synthetic save failed');saved=structuredClone(value);return {...value,_isOffline:offline};}},
  setSelectedCustomerId(){},setInitialSaleIdForDetails(){},setInitialSaleDirect(){},formReturnView:'CONTRACTS',setPreviousView(){},setCurrentView:()=>events.push('navigate'),
 };
 vm.runInNewContext(code,context);return {original,events,submit:context.submit,saved:()=>saved};
}
const payment={type:'CUSTOMER_PAYMENT',saleId:'s',amount:10000,date:'2026-12-07',actualDate:'2026-12-07T10:00:00Z'};
test('чек и итог показываются после сохранения, переход — после завершения единого окна',async()=>{
 const f=fixture(),before=structuredClone(f.original);
 await f.submit(payment,async result=>{assert.equal(result.offline,false);assert.deepEqual(f.events,['save']);assert.equal(f.saved().remainingAmount,90000);assert.equal(f.saved().paymentPlan.filter(p=>p.isRealPayment).length,1);f.events.push('receipt');});
 assert.deepEqual(f.events,['save','receipt','navigate']);assert.deepEqual(f.original,before);
});
test('отказ сохранения не отправляет чек и не показывает успешный приход',async()=>{
 const f=fixture({fail:true});let receipts=0;await assert.rejects(f.submit(payment,async()=>receipts++),/Synthetic save failed/);assert.equal(receipts,0);assert.deepEqual(f.events,['save']);assert.equal(f.saved(),undefined);
});
test('офлайн-сохранение сообщается окну, повторного зачисления нет',async()=>{
 const f=fixture({offline:true});await f.submit(payment,async result=>assert.equal(result.offline,true));assert.equal(f.saved().paymentPlan.filter(p=>p.isRealPayment).length,1);assert.deepEqual(f.events,['save','navigate']);
});
test('ошибка после сохранения не откатывает платёж; скидка и остаток сохраняют прежний расчёт',async()=>{
 const f=fixture();await f.submit({...payment,amount:90000,discountAmount:10000,discountPercent:10},async()=>{try{throw Error('WhatsApp unavailable')}catch{};});
 const value=f.saved(),real=value.paymentPlan.filter(p=>p.isRealPayment);assert.equal(value.remainingAmount,0);assert.equal(value.status,'COMPLETED');assert.equal(real.length,1);assert.equal(real[0].amount,90000);assert.equal(real[0].discountAmount,10000);
});
