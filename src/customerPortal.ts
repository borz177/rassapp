export interface PortalPaymentMethod {id:string;bank:string;recipient:string;type:'card'|'sbp'|'account';number:string;note:string;}
export interface CustomerPortalContract {
 id:string;number:string;product:string;status:'ACTIVE'|'COMPLETED';startDate:string;
 total:number;downPayment:number;remaining:number;overdue:number;
 schedule:{id:string;date:string;amount:number;overdue:boolean}[];
 fullSchedule:{id:string;date:string;amount:number;due:number;status:'DUE'|'COVERED';overdue:boolean}[];
 receipts:{id:string;date:string;amount:number;discount:number;kind:string}[];
 // Совместимость старых клиентов API; документы в кабинете не выдаются.
 document:null;
}
export interface CustomerPortalView {
 customer:{name:string};seller:{name:string;phone:string;paymentDetails:string;transferNumber:string;paymentMethods:PortalPaymentMethod[]};
 contracts:CustomerPortalContract[];remaining:number;updatedAt:string;
}
export type PortalContractSummary = Omit<CustomerPortalContract,'schedule'|'fullSchedule'|'receipts'|'document'> & {nextPayment:{id:string;date:string;amount:number;overdue:boolean}|null};
export interface CustomerPortalSummary extends Omit<CustomerPortalView,'contracts'|'seller'> {contracts:PortalContractSummary[];seller:{name:string;phone:string};}
export interface CustomerPortalOwner {
 active:boolean;url:string|null;expiresAt:string|null;contracts:string[];documents:{ready:number;total:number};
 settings:{sellerPhone:string;paymentDetails:string;transferNumber:string;paymentMethods:PortalPaymentMethod[]};
 paymentOverride:{enabled:boolean;paymentDetails:string;transferNumber:string;paymentMethods:PortalPaymentMethod[]};
}
export const portalMoney=(value:number)=>value.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';
export const portalDate=(value:string)=>{const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleDateString('ru-RU',{timeZone:'Europe/Moscow'}):'—';};
