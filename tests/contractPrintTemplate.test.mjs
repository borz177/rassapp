import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {normalizeTemplate} from '../shared/contractTemplate.js';
const compiled=await build({entryPoints:['components/contractPrint.ts'],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent',define:{'import.meta.env':'{}'}});
const {contractDocument}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].contents).toString('base64'));
const fixture=()=>{
  const sale={id:'sale',customerId:'customer',productName:'Тестовый товар',startDate:'2026-11-13',type:'INSTALLMENT',status:'ACTIVE',contractTemplateId:'MODERN',totalAmount:18000,buyPrice:15000,downPayment:0,remainingAmount:18000,installments:3,paymentPlan:[{id:'p',date:'2026-12-13',amount:6000,isPaid:false,isRealPayment:false}]};
  return {sale,sales:[sale],customers:[{id:'customer',name:'Тестовый Клиент',passportSeries:'0012',passportNumber:'003456'}],appSettings:{contractTemplate:'CLASSIC'},contractTemplatesAllowed:true};
};
test('печать по настройкам использует Договор 2, даже когда при оформлении был выбран Договор 1',()=>{
  const ctx=fixture(),before=structuredClone(ctx);
  const print=contractDocument({...ctx,templateSource:'settings'}),saved=contractDocument(ctx);
  assert.equal(print.template,'CLASSIC');assert.equal(saved.template,'MODERN');assert.deepEqual(print.data,saved.data);assert.equal(print.number,saved.number);assert.deepEqual(ctx,before);
  assert.equal(contractDocument({...ctx,contractTemplatesAllowed:undefined,templateSource:'settings'}).template,'CLASSIC');
});
test('новый выбор, старый договор без формы и ограничения тарифа учитываются при печати',()=>{
  const ctx=fixture();
  assert.equal(contractDocument({...ctx,sale:{...ctx.sale,contractTemplateId:undefined},templateSource:'settings'}).template,'CLASSIC');
  assert.equal(contractDocument({...ctx,sale:{...ctx.sale,contractTemplateId:'CLASSIC'},appSettings:{contractTemplate:'MODERN'},templateSource:'settings'}).template,'MODERN');
  assert.equal(contractDocument({...ctx,contractTemplatesAllowed:false,templateSource:'settings'}).template,'MODERN');
  assert.equal(contractDocument({...ctx,sale:{...ctx.sale,contractTemplateId:'CLASSIC'},appSettings:undefined,templateSource:'settings'}).template,'CLASSIC');
});
test('сохранённый личный снимок не заменяется выбором встроенного шаблона или изменением библиотеки',()=>{
  const ctx=fixture(),t=normalizeTemplate({id:'ct_'+'a'.repeat(32),name:'Личная версия',text:'ДОГОВОР\nПокупатель {{customerName}}\n{{paymentSchedule}}',fontFamily:'serif',fontSize:12,createdAt:'2026-10-21T00:00:00Z'});
  const sale={...ctx.sale,contractTemplateId:`CUSTOM:${t.id}`,contractTemplateSnapshot:t};
  const result=contractDocument({...ctx,sale,templateSource:'settings',contractTemplatesAllowed:false});
  assert.equal(result.template,`CUSTOM:${t.id}`);assert.deepEqual(result.data.customTemplate,t);
});
test('номер для подписи и печати считается по всем клиентам, исключая приходы и удалённых клиентов',()=>{
  const ctx=fixture(),other={id:'other',name:'Другой Клиент'};
  const sales=[
    {...ctx.sale,id:'other-1',customerId:other.id,startDate:'2026-01-01'},
    {...ctx.sale,id:'own-1',startDate:'2026-02-01'},
    {...ctx.sale,id:'other-2',customerId:other.id,startDate:'2026-03-01'},
    ctx.sale,
    {...ctx.sale,id:'income',customerId:'system_income',startDate:'2025-01-01'},
    {...ctx.sale,id:'orphan',customerId:'deleted-customer',startDate:'2025-01-02'},
  ];
  const full={...ctx,sales,customers:[...ctx.customers,other]},before=structuredClone(full);
  const signature=contractDocument(full),print=contractDocument({...full,templateSource:'settings'});
  assert.equal(signature.number,'0004');assert.equal(signature.data.contractNumber,'0004');
  assert.equal(print.number,signature.number);assert.deepEqual(signature.data,print.data);
  assert.equal(signature.data.totalAmount,ctx.sale.totalAmount);assert.deepEqual(full,before);
});

const rendering=await build({entryPoints:['src/contractTemplates.ts'],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const {buildContractHtml}=await import('data:text/javascript;base64,'+Buffer.from(rendering.outputFiles[0].contents).toString('base64'));
const seller={strokes:[[[.1,.6],[.2,.3],[.3,.7],[.4,.3],[.5,.6],[.6,.4],[.7,.6],[.8,.4]]],aspectRatio:3,enabled:true};
test('подпись продавца добавляется во все формы без изменения финансовых данных и графика',()=>{
  const ctx=fixture(),before=structuredClone(ctx),unsigned=contractDocument(ctx);
  for(const template of ['MODERN','CLASSIC']){
    const signed=contractDocument({...ctx,appSettings:{...ctx.appSettings,sellerSignature:seller}});
    const {sellerSignature,...same}=signed.data,{sellerSignature:ignored,...original}=unsigned.data;
    assert.deepEqual(same,original);assert.deepEqual(sellerSignature,seller);
    const html=buildContractHtml(template,signed.data),plain=buildContractHtml(template,unsigned.data);
    assert.equal((html.match(/data-seller-signature/g)||[]).length,1);
    assert.equal(html.replace(/<span data-seller-signature[^>]*><svg[\s\S]*?<\/svg><\/span>/g,''),plain,'Меняется только рисунок в поле продавца');
    assert(!buildContractHtml(template,{...signed.data,isBlank:true}).includes('data-seller-signature'));
    assert(!buildContractHtml(template,{...signed.data,sellerSignature:{...seller,enabled:false}}).includes('data-seller-signature'));
  }
  assert.deepEqual(ctx,before);
});
test('личный шаблон размещает рисунок только в выбранном поле продавца',()=>{
  const personal=normalizeTemplate({id:'ct_'+'f'.repeat(32),name:'Тестовый',fontFamily:'serif',fontSize:12,createdAt:'2026-12-08T00:00:00Z',layout:{blocks:[{type:'signatures',items:['Получатель','Поставщик','Гарант'],buyerIndex:0,sellerIndex:1,guarantorIndex:2}]}});
  const data={...contractDocument(fixture()).data,sellerSignature:seller,customTemplate:personal};
  const html=buildContractHtml('CUSTOM:'+personal.id,data);
  assert.equal((html.match(/data-seller-signature/g)||[]).length,1);
  assert.match(html,/<div class="cc-sline"><span data-seller-signature/);
  assert.match(html,/<div class="cc-sline" data-buyer-signature><\/div>/);
  assert.match(html,/<div class="cc-sline" data-guarantor-signature><\/div>/);
});
