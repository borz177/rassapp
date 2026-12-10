import type {Customer,Sale} from '../types';
const passportFields=['passportSeries','passportNumber','passportIssuedBy','address'] as const;
export function customerPassportForSale(sale:Partial<Sale>,customer?:Customer){
  const snapshot=sale.customerPassport;
  return snapshot&&(!snapshot.customerId||snapshot.customerId===sale.customerId)?snapshot:customer;
}
export function customerPassportSnapshot(sale:Partial<Sale>,customer?:Customer):Sale['customerPassport']{
  const values=customerPassportForSale(sale,customer);
  const explicit=values===sale.customerPassport&&!!sale.customerPassport;
  if(!explicit&&!passportFields.some(key=>!!values?.[key]))return undefined;
  return {customerId:sale.customerId,...Object.fromEntries(passportFields.map(key=>[key,String(values?.[key]||'')]))};
}
export function secondGuarantorPrintData(sale:Partial<Sale>){
  return {secondGuarantorName:sale.secondGuarantorName,secondGuarantorPhone:sale.secondGuarantorPhone,secondGuarantorPhone2:sale.secondGuarantorPhone2,secondGuarantorAddress:sale.secondGuarantorAddress,secondGuarantorPassportSeries:sale.secondGuarantorPassportSeries,secondGuarantorPassportNumber:sale.secondGuarantorPassportNumber,secondGuarantorPassportIssuedBy:sale.secondGuarantorPassportIssuedBy};
}

export function passportEntryError(sale:Partial<Sale>):string|undefined{
  for(const [label,series,number] of [['поручителя',sale.guarantorPassportSeries,sale.guarantorPassportNumber],['второго поручителя',sale.secondGuarantorPassportSeries,sale.secondGuarantorPassportNumber]]){
    if(series&&!/^\d{4}$/.test(series.replace(/\s/g,'')))return `Серия паспорта ${label} должна содержать 4 цифры.`;
    if(number&&!/^\d{6}$/.test(number.replace(/\s/g,'')))return `Номер паспорта ${label} должен содержать 6 цифр.`;
  }
}
