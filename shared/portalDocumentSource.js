import {signingSource} from './contractSigning.js';
/** Печатная копия содержит и реальные оплаты. Это не изменяет источник электронной подписи. */
export function portalDocumentSource(sale,customer,settings){
 return {...signingSource(sale,customer,settings),printedPlan:(sale?.paymentPlan||[]).map(p=>({
  id:p.id??null,date:p.date??null,amount:p.amount??null,isPaid:p.isPaid??null,isRealPayment:p.isRealPayment??null,
 }))};
}
