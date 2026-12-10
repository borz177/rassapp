/** Только снимок уже рассчитанных данных. Не генерирует график и не меняет договор. */
const pick = (value, fields) => Object.fromEntries(fields.map(key => [key, value?.[key] ?? null]));
export const SIGNING_CONSENT_VERSION = 'personal-link-signature-v1';
export const SIGNING_CONSENT = 'Я ознакомился с договором и графиком платежей и подтверждаю согласие с их условиями. Подпись выполнена мной.';
export const signingConsent = role => role==='guarantor' ? 'Я ознакомился с договором и графиком платежей, согласен с условиями поручительства и подписываю договор в качестве поручителя. Подпись выполнена мной.' : SIGNING_CONSENT;
export const guarantorSigningEnabled = settings => signingSendMode(settings)==='auto' && settings?.contractSigning?.autoSendGuarantorWhatsApp===true;
/** Ручной режим имеет приоритет и никогда не запускает серверную рассылку. */
export function signingSendMode(settings) {
  if (settings?.contractSigning?.manualShareWhatsApp === true) return 'manual';
  return settings?.contractSigning?.autoSendWhatsApp === true ? 'auto' : 'off';
}
export const isContractSigningEnabled = settings => signingSendMode(settings) !== 'off';
/** Настройка аккаунта; правки и старые договоры не вызывают новую отправку. */
export function shouldAutoSendSigningLink(settings, { isNew, kind }) {
  return isNew === true && kind === 'INSTALLMENT'
    && signingSendMode(settings) === 'auto' && settings?.whatsapp?.enabled === true;
}
export function signingSource(sale, customer, settings) {
  const source = {
    sale: pick(sale, ['id','customerId','type','productName','totalAmount','downPayment','installments','startDate','paymentDay',
      'contractTemplateId','contractTemplateSnapshot','guarantorName','guarantorPhone','guarantorPhone2',
      'guarantorPassportSeries','guarantorPassportNumber','guarantorPassportIssuedBy','guarantorAddress','customerPhone2']),
    // Внесённые оплаты, уведомления, остаток, закуп и распределение прибыли не меняют исходные условия.
    schedule: (sale?.paymentPlan || []).filter(p => p.isRealPayment !== true)
      .map(p => pick(p,['id','date','amount'])).sort((a,b) => String(a.id)<String(b.id)?-1:String(a.id)>String(b.id)?1:0),
    customer: pick(customer,['id','name','phone','birthDate','passportSeries','passportNumber','passportIssuedBy','address']),
    companyName: settings?.companyName || 'Компания',
  };
  const passport=sale?.customerPassport;
  if(passport&&(!passport.customerId||passport.customerId===sale.customerId)){
    source.sale.customerPassport=pick(passport,['passportSeries','passportNumber','passportIssuedBy','address']);
    Object.assign(source.customer,source.sale.customerPassport);
  }
  const secondFields=['secondGuarantorName','secondGuarantorPhone','secondGuarantorPhone2','secondGuarantorPassportSeries','secondGuarantorPassportNumber','secondGuarantorPassportIssuedBy','secondGuarantorAddress'];
  if(secondFields.some(key=>!!sale?.[key]))Object.assign(source.sale,pick(sale,secondFields));
  return source;
}
export function stableSigningJson(value) {
  if (Array.isArray(value)) return '[' + value.map(stableSigningJson).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k)+':'+stableSigningJson(value[k])).join(',') + '}';
  return JSON.stringify(value ?? null);
}
