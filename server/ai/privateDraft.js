// Поля паспорта нужны в коротком продолжении разговора. Они не нужны
// в постоянной копии чата. Не сохраняем их на диск вместе с историей.
const ttl=15*60_000;
const drafts=new Map();
const key=(owner,thread,id)=>JSON.stringify([owner,thread,id]);
const maskText=value=>typeof value==='string'?value
  .replace(/;\s*(?:паспорт|дата рождения)\s+[^;\n]*(?:;[^\n]*)?/giu,'; личные данные скрыты')
  .replace(/(?<!\d)\d{2}\s?\d{2}[\s№-]*\d{6}(?!\d)/g,'•••• ••••••')
  .replace(/((?:паспорт[а-я]*|серия|серии|номер паспорта)\D{0,12})(?:\d{6}|\d{2}\s?\d{2})(?!\d)/giu,'$1••••')
  .replace(/(сер(?:ия|ии)\s*[:№-]?\s*••••[,\s]*(?:номер|№)\s*[:№-]?\s*)\d{6}/giu,'$1••••••'):value;

function publicCopy(value){
  if(!value)return value;
  return JSON.parse(JSON.stringify(value,(field,x)=>{
    if(field==='passportDocuments')return [];
    if(/passport|^_guarantorPhoto$|^(?:guarantor|secondGuarantor)?address$|^birthDate$/i.test(field))return undefined;
    if(['reply','summary','heard','text','result'].includes(field))return maskText(x);
    return x;
  }));
}
function remember(owner,thread,id,result){
  const copy=publicCopy(result);
  if(JSON.stringify(result)!==JSON.stringify(copy)){
    if(drafts.size>=500)drafts.delete(drafts.keys().next().value);
    drafts.set(key(owner,thread,id),{owner,thread,result:structuredClone(result),expires:Date.now()+ttl});
    copy.privateExpired=true;
    for(const action of copy.actions||[])if(action.kind==='contract_form')action.privateExpired=true;
  }
  return copy;
}
function restore(owner,thread,id,result){
  const k=key(owner,thread,id),cached=drafts.get(k);
  if(cached?.expires>Date.now())return structuredClone(cached.result);
  drafts.delete(k);
  const copy=publicCopy(result);
  if(copy && (copy.privateExpired || JSON.stringify(copy)!==JSON.stringify(result))){
    if(copy.workContext)delete copy.workContext.draft;
    for(const a of copy.actions||[])if(a.kind==='contract_form'){a.privateExpired=true;a.auto=false;}
  }
  return copy;
}
function clear(owner,thread){
  for(const [k,v] of drafts)if(v.owner===owner&&(!thread||thread===v.thread))drafts.delete(k);
}
setInterval(()=>{for(const [k,v] of drafts)if(v.expires<=Date.now())drafts.delete(k);},60000).unref();
module.exports={remember,restore,clear,maskText,publicCopy};
