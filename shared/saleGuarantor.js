// Изменение поручителя ограничено этими полями: суммы и платежи сюда не входят.
export const guarantorFields = ['guarantorName', 'guarantorPhone', 'guarantorPhone2', 'guarantorAddress', 'guarantorPassportSeries', 'guarantorPassportNumber', 'guarantorPassportIssuedBy'];
export const secondGuarantorFields = guarantorFields.map(key=>'second'+key[0].toUpperCase()+key.slice(1));
export const allGuarantorFields = [...guarantorFields,...secondGuarantorFields];
export const hasGuarantorData = (sale,second=false)=>(second?secondGuarantorFields:guarantorFields).some(key=>!!sale?.[key]);
export const guarantorValues = (sale,second=false)=>Object.fromEntries(guarantorFields.map((key,i)=>[key,String(sale?.[(second?secondGuarantorFields:guarantorFields)[i]]||'')]));
export const guarantorPatch = (values,second=false)=>Object.fromEntries(guarantorFields.map((key,i)=>[(second?secondGuarantorFields:guarantorFields)[i],values[key]||'']));
export function normalizeGuarantor(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allGuarantorFields.includes(key))) {
    throw new Error('Неверные поля поручителя.');
  }
  const result = {};
  for (const key of allGuarantorFields) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    const value = input[key] ?? '';
    if (typeof value !== 'string' || value.length > (key.endsWith('Name') ? 300 : key.includes('Phone') ? 64 : 1000)) throw new Error('Проверьте данные поручителя.');
    result[key] = value.trim();
  }
  if (!Object.values(result).some(Boolean)) throw new Error('Укажите данные поручителя.');
  for (const key of allGuarantorFields.filter(key=>key.includes('Phone'))) {
    if (result[key] && (!/^[+\d\s().-]+$/.test(result[key]) || result[key].replace(/\D/g, '').length < 10 || result[key].replace(/\D/g, '').length > 15)) throw new Error('Проверьте телефон поручителя.');
  }
  for(const prefix of ['guarantor','secondGuarantor']){
    const series=result[prefix+'PassportSeries'],number=result[prefix+'PassportNumber'];
    if(series&&!/^\d{4}$/.test(series.replace(/\s/g,'')))throw new Error('Серия паспорта: 4 цифры.');
    if(number&&!/^\d{6}$/.test(number.replace(/\s/g,'')))throw new Error('Номер паспорта: 6 цифр.');
  }
  return result;
}
