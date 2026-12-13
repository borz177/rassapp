/** Реквизиты кабинета: совместимость с прежним одиночным номером, без привязки к кассе. */
export const PORTAL_PAYMENT_LIMIT = 10;
export const portalPaymentTypeLabel = type => ({card:'Карта',sbp:'СБП',account:'Счёт'}[type] || 'Реквизиты');
export const portalPaymentDigits = number => String(number || '').replace(/\D/g,'');
export function portalPaymentMethods(value) {
  if (Array.isArray(value?.paymentMethods)) return value.paymentMethods.map(({id,bank,recipient,type,number,note}) => ({id,bank,recipient,type,number,note}));
  if (!value?.transferNumber && !value?.paymentDetails) return [];
  const length=portalPaymentDigits(value.transferNumber).length;
  return [{id:'legacy',bank:'',recipient:'',type:length===20?'account':length<=15?'sbp':'card',number:value.transferNumber||'',note:value.paymentDetails||''}];
}
export function validatePortalPaymentMethods(input) {
  if (!Array.isArray(input) || input.length>PORTAL_PAYMENT_LIMIT) throw new Error(`Можно добавить до ${PORTAL_PAYMENT_LIMIT} способов оплаты.`);
  const ids=new Set();
  return input.map(method=>{
    if (!method || typeof method!=='object' || Array.isArray(method) || Object.keys(method).some(key=>!['id','bank','recipient','type','number','note'].includes(key))) throw new Error('Проверьте реквизиты для оплаты.');
    const limits={id:80,bank:80,recipient:120,number:60,note:1500},result={id:'',bank:'',recipient:'',number:'',note:'',type:method.type};
    for(const [key,limit] of Object.entries(limits)) {
      if(typeof method[key]!=='string'||method[key].length>limit) throw new Error('Проверьте банк, получателя и номер для перевода.');
      result[key]=method[key].trim();
    }
    if(!/^[\w-]{1,80}$/.test(result.id)||ids.has(result.id)) throw new Error('У каждого способа оплаты должен быть свой идентификатор.');
    ids.add(result.id);
    if(!['card','sbp','account'].includes(method.type)) throw new Error('Выберите карту, СБП или банковский счёт.');
    result.type=method.type;
    const digits=portalPaymentDigits(result.number),validLength=result.type==='card'?/^\d{12,19}$/:result.type==='sbp'?/^\d{10,15}$/:/^\d{20}$/;
    // Прежние текстовые реквизиты доступны без потери текста; новые записи требуют банк и номер.
    const legacy=result.id==='legacy'&&!result.bank&&(!result.number?!!result.note:validLength.test(digits)&&/^[+\d\s()-]+$/.test(result.number));
    if(!legacy&&(!result.bank||!validLength.test(digits)||!/^[+\d\s()-]+$/.test(result.number))) throw new Error(result.type==='account'?'Укажите банк и 20 цифр счёта.':'Укажите банк и корректный номер карты или телефон СБП.');
    return result;
  });
}
export function legacyPortalPaymentFields(methods) {
  const first=methods[0];
  return {transferNumber:first?.number||'',paymentDetails:first?[first.bank,first.recipient,first.note].filter(Boolean).join('\n'):''};
}
