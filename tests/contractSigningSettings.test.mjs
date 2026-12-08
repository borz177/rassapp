import {test} from 'node:test';
import assert from 'node:assert/strict';
import {shouldAutoSendSigningLink,signingSource,stableSigningJson,signingSendMode,isContractSigningEnabled,guarantorSigningEnabled} from '../shared/contractSigning.js';
const settings={companyName:'Синтетическая компания',whatsapp:{enabled:true,provider:'builtin',idInstance:'test',apiTokenInstance:'test',reminderDays:[0]},contractSigning:{autoSendWhatsApp:true}};
test('общий переключатель включает отправку всех новых рассрочек и выключает её без изменения подключения',()=>{
 const before=structuredClone(settings);
 assert.equal(shouldAutoSendSigningLink(settings,{isNew:true,kind:'INSTALLMENT'}),true);
 assert.equal(shouldAutoSendSigningLink({...settings,contractSigning:{autoSendWhatsApp:false}},{isNew:true,kind:'INSTALLMENT'}),false);
 assert.deepEqual(settings,before);
 for(const provider of ['builtin','greenapi'])assert.equal(shouldAutoSendSigningLink({...settings,whatsapp:{...settings.whatsapp,provider}},{isNew:true,kind:'INSTALLMENT'}),true);
});
test('старые договоры, правки и наличные продажи автоматически не рассылаются',()=>{
 for(const kind of ['INSTALLMENT','CASH'])assert.equal(shouldAutoSendSigningLink(settings,{isNew:false,kind}),false);
 assert.equal(shouldAutoSendSigningLink(settings,{isNew:true,kind:'CASH'}),false);
});
test('настройка по умолчанию выключена, без WhatsApp автоотправка приостановлена',()=>{
 for(const value of [undefined,{}, {autoSendWhatsApp:false},{autoSendWhatsApp:'true'}])assert.equal(shouldAutoSendSigningLink({...settings,contractSigning:value},{isNew:true,kind:'INSTALLMENT'}),false);
 assert.equal(shouldAutoSendSigningLink({...settings,whatsapp:{enabled:false}},{isNew:true,kind:'INSTALLMENT'}),false);
 assert.equal(shouldAutoSendSigningLink(undefined,{isNew:true,kind:'INSTALLMENT'}),false);
});
test('переключатель не изменяет подписываемые условия, суммы или снимок договора',()=>{
 const sale={id:'sale',customerId:'customer',totalAmount:120000,downPayment:20000,installments:10,paymentPlan:[{id:'p',date:'2027-01-06',amount:10000,isRealPayment:false}]},customer={id:'customer',name:'Тестовый Клиент'};
 const before=structuredClone({sale,customer,settings});
 const active=stableSigningJson(signingSource(sale,customer,settings)),disabled=stableSigningJson(signingSource(sale,customer,{...settings,contractSigning:{autoSendWhatsApp:false}}));
 assert.equal(active,disabled);assert.deepEqual({sale,customer,settings},before);
});
test('ручной режим доступен без подключения и имеет приоритет без автоматических сообщений',()=>{
 const manual={...settings,whatsapp:{enabled:false},contractSigning:{manualShareWhatsApp:true,autoSendWhatsApp:true}};
 assert.equal(signingSendMode(manual),'manual');assert.equal(isContractSigningEnabled(manual),true);
 assert.equal(shouldAutoSendSigningLink(manual,{isNew:true,kind:'INSTALLMENT'}),false);
 assert.equal(shouldAutoSendSigningLink({...manual,whatsapp:{enabled:true}},{isNew:true,kind:'INSTALLMENT'}),false);
 assert.equal(signingSendMode({}),'off');assert.equal(isContractSigningEnabled(undefined),false);
 assert.equal(signingSendMode(settings),'auto');
 const sale={id:'s',customerId:'c',totalAmount:100,paymentPlan:[]},customer={id:'c'};
 assert.equal(stableSigningJson(signingSource(sale,customer,manual)),stableSigningJson(signingSource(sale,customer,settings)));
});
test('поручитель включается отдельно и только вместе с автоматическим режимом',()=>{
 assert.equal(guarantorSigningEnabled(settings),false);
 const both={...settings,contractSigning:{autoSendWhatsApp:true,autoSendGuarantorWhatsApp:true}};
 assert.equal(guarantorSigningEnabled(both),true);
 assert.equal(guarantorSigningEnabled({...both,contractSigning:{...both.contractSigning,autoSendWhatsApp:false}}),false);
 assert.equal(guarantorSigningEnabled({...both,contractSigning:{...both.contractSigning,manualShareWhatsApp:true}}),false);
 assert.equal(guarantorSigningEnabled(undefined),false);
 const sale={id:'s',guarantorName:'Учебный Поручитель',totalAmount:120000,paymentPlan:[]},customer={id:'c'};
 assert.equal(stableSigningJson(signingSource(sale,customer,both)),stableSigningJson(signingSource(sale,customer,settings)));
});
