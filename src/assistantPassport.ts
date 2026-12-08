import type {Customer} from '../types';
const key=(value:unknown)=>String(value||'').trim().toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ');
const digits=(value:unknown)=>String(value||'').replace(/\D/g,'');
/** Только дополнить пустую серию/номер уже выбранного клиента, без замены личности. */
export function passportPatchForDraft(customer:Customer,identity:any):Partial<Customer>{
 if(!identity||key(customer.name)!==key(identity.name))return {};
 const series=digits(identity.passportSeries),number=digits(identity.passportNumber);
 if(series.length!==4||number.length!==6)return {};
 if((digits(customer.passportSeries)&&digits(customer.passportSeries)!==series)||(digits(customer.passportNumber)&&digits(customer.passportNumber)!==number))return {};
 if(customer.birthDate&&identity.birthDate&&customer.birthDate!==identity.birthDate)return {};
 return {...(!digits(customer.passportSeries)?{passportSeries:series.slice(0,2)+' '+series.slice(2)}:{}),...(!digits(customer.passportNumber)?{passportNumber:number}:{})};
}
