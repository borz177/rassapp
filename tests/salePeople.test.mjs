import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import {normalizeGuarantor,guarantorPatch,guarantorValues,hasGuarantorData} from '../shared/saleGuarantor.js';
import {signingSource,stableSigningJson} from '../shared/contractSigning.js';
import {signatureIndex,TEMPLATE_FIELDS,normalizeLayout} from '../shared/contractTemplate.js';
const bundle=async entry=>{const result=await build({entryPoints:[entry],bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'});return import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));};
const {buildContractHtml}=await bundle('src/contractTemplates.ts');
const {customerPassportForSale,customerPassportSnapshot,passportEntryError}=await bundle('src/salePeople.ts');
const base={companyName:'Учебный продавец',sellerPhone:'79000000000',customerName:'Учебный Покупатель',customerPhone:'79000000001',guarantorName:'Первый Поручитель',guarantorPhone:'79000000002',productName:'Учебный товар',totalAmount:120000,downPayment:20000,installments:10,monthlyPayment:10000,startDate:'2026-12-01',rows:[{date:'2027-01-01',paid:10000,remaining:90000},{date:'2027-02-01',paid:0,remaining:90000}]};
const details={passportSeries:'0012',passportNumber:'000123',passportIssuedBy:'Учебное подразделение',guarantorPassportSeries:'0045',guarantorPassportNumber:'000456',guarantorAddress:'Адрес первого',secondGuarantorName:'Второй Учебный',secondGuarantorPhone:'79000000003',secondGuarantorPassportSeries:'0078',secondGuarantorPassportNumber:'000789',secondGuarantorPassportIssuedBy:'Второе подразделение',secondGuarantorAddress:'Адрес второго'};
test('обе встроенные формы печатают паспорта и второго поручителя без изменения таблицы графика',()=>{
 for(const template of ['MODERN','CLASSIC']){
  const old=buildContractHtml(template,base),html=buildContractHtml(template,{...base,...details});
  assert.deepEqual([...html.matchAll(/<tbody>([\s\S]*?)<\/tbody>/g)].map(m=>m[1]),[...old.matchAll(/<tbody>([\s\S]*?)<\/tbody>/g)].map(m=>m[1]));
  for(const value of ['0012','000123','0045','000456','Второй Учебный','0078','000789','Адрес второго'])assert(html.includes(value),template+': '+value);
  assert.equal((html.match(/data-guarantor-signature/g)||[]).length,1,'Электронная подпись первого не дублируется у второго');
  assert(html.includes('Второй поручитель'));
  const escaped=buildContractHtml(template,{...base,...details,secondGuarantorName:'<script>unsafe</script>'});assert(!escaped.includes('<script>unsafe'));assert(escaped.includes('&lt;script&gt;'));
 }
});
test('поля второго поручителя доступны личному шаблону и печатаются в его строках',()=>{
 const custom={id:'ct_'+'a'.repeat(32),name:'Учебный',fontFamily:'serif',fontSize:12,layout:normalizeLayout({blocks:[{type:'row',cells:[{label:'Второй поручитель:',text:'{{secondGuarantorName}}',width:100,fill:true}]},{type:'row',cells:[{label:'Паспорт:',text:'{{secondGuarantorPassportSeries}} {{secondGuarantorPassportNumber}}',width:100,fill:true}]}]})};
 const html=buildContractHtml('CUSTOM:'+custom.id,{...base,...details,customTemplate:custom});assert(html.includes('Второй Учебный'));assert(html.includes('0078 000789'));assert(TEMPLATE_FIELDS.secondGuarantorPhone2);
});
test('место ручной подписи второго поручителя не получает электронную подпись первого',()=>{
 assert.equal(signatureIndex({type:'signatures',items:['Продавец','Покупатель','Поручитель','Второй поручитель']},'guarantor'),2);
 assert.equal(signatureIndex({type:'signatures',items:['Покупатель','Второй поручитель']},'guarantor'),-1);
});
test('метаданные второго поручителя редактируются отдельно и не затрагивают первого',()=>{
 const patch=normalizeGuarantor(guarantorPatch({guarantorName:'Второй',guarantorPhone:'79000000003'},true));assert.equal(patch.secondGuarantorName,'Второй');assert(!Object.hasOwn(patch,'guarantorName'));
 assert.equal(guarantorValues({...base,...patch},true).guarantorName,'Второй');assert(hasGuarantorData(patch,true));
 assert.throws(()=>normalizeGuarantor({secondGuarantorName:'Имя',totalAmount:0}));assert.throws(()=>normalizeGuarantor({secondGuarantorPassportNumber:'123'}));
});
test('паспорт в договоре принадлежит выбранному клиенту и сохраняет явное очищение поля',()=>{
 const a={id:'a',passportSeries:'0011',passportNumber:'000111'},b={id:'b',passportSeries:'0022',passportNumber:'000222'};
 const sale={customerId:'a',customerPassport:{customerId:'a',passportSeries:'0033',passportNumber:'000333',passportIssuedBy:'',address:''}};
 assert.equal(customerPassportForSale(sale,a).passportNumber,'000333');assert.equal(customerPassportForSale({...sale,customerId:'b'},b).passportNumber,'000222');
 assert.equal(customerPassportSnapshot({customerId:'a',customerPassport:{customerId:'a',passportSeries:'',passportNumber:''}},a).passportNumber,'');
 assert.equal(customerPassportSnapshot({customerId:'none'},{id:'none'}),undefined);
 assert.deepEqual(customerPassportSnapshot({customerId:'b'},b),{customerId:'b',passportSeries:'0022',passportNumber:'000222',passportIssuedBy:'',address:''});
 assert.equal(passportEntryError({customerId:'a',customerPassport:{customerId:'a',passportSeries:'12'}}),undefined,'Данные клиента не проверяются в форме, где их нельзя исправить');
 assert(passportEntryError({secondGuarantorPassportSeries:'123'}).includes('второго поручителя'));
});
test('старые источники электронных подписей побайтно совместимы; новые паспорт и поручитель входят в снимок',async()=>{
 const original=execFileSync('git',['show','HEAD:shared/contractSigning.js'],{encoding:'utf8'});
 const old=await import('data:text/javascript;base64,'+Buffer.from(original).toString('base64'));
 const sale={id:'sale',customerId:'a',type:'INSTALLMENT',...base,paymentPlan:[{id:'p',date:'2027-01-01',amount:10000,isRealPayment:false}]},customer={id:'a',name:'Клиент',passportSeries:'0011'};
 assert.equal(stableSigningJson(signingSource(sale,customer,{})),old.stableSigningJson(old.signingSource(sale,customer,{})));
 const withPeople={...sale,...details,customerPassport:{customerId:'a',passportSeries:'0044',passportNumber:'000444'}};
 const source=signingSource(withPeople,customer,{});assert.equal(source.sale.secondGuarantorName,'Второй Учебный');assert.equal(source.customer.passportSeries,'0044');assert.equal(source.customer.passportNumber,'000444');
 assert.deepEqual(source.schedule,old.signingSource(sale,customer,{}).schedule);
});
