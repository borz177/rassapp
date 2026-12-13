const text=value=>String(value||'').replace(/[\r\n\t]+/g,' ').slice(0,180);
const clean=value=>{
 if(!value||!['customer','contract'].includes(value.kind)||typeof value.request!=='string'||!Array.isArray(value.ids))return undefined;
 const ids=value.ids.filter(v=>typeof v==='string'&&v&&v.length<=120).slice(0,8);
 return ids.length?{kind:value.kind,request:value.request.slice(0,4000),ids}:undefined;
};
function customerChoices(raw,request){
 let r;try{r=typeof raw==='string'?JSON.parse(raw):raw;}catch{return null;}
 const candidates=r?.count>1?r.customers:r?.count===0?r.suggestions:null;
 if(candidates?.length){
  const options=candidates.slice(0,6).map(c=>({label:text(c.name),ref:c.id,description:[c.phone?`Тел. ${text(c.phone)}`:null,c.contracts?`Договоров: ${c.contracts.length}`:null].filter(Boolean).join(' · ')}));
  return {reply:r.count===0?'Есть похожие клиенты. Выберите нужного':'Выберите клиента',options,selection:{kind:'customer',request,ids:options.map(o=>o.ref)}};
 }
 const customer=r?.customers?.length===1?r.customers[0]:null;
 if(!customer||!/прими|запиши|оплат|плат[её]ж|отправь|напомни|удали|график/iu.test(request))return null;
 const active=(customer.contracts||[]).filter(c=>c.status==='ACTIVE');
 const contracts=active.length?active:customer.contracts||[];
 if(contracts.length<=1)return null;
 const named=contracts.filter(c=>c.product&&request.toLowerCase().includes(String(c.product).toLowerCase()));
 if(named.length===1)return null;
 const options=contracts.slice(0,6).map(c=>({label:text(c.product||'Договор'),ref:c.contractId,description:`Остаток: ${Number.isFinite(c.remaining)?c.remaining.toLocaleString('ru-RU')+' ₽':'—'}${c.startDate?' · от '+(/^\d{4}-\d{2}-\d{2}$/.test(c.startDate)?c.startDate.split('-').reverse().join('.'):text(c.startDate)):''}`}));
 return {reply:'Выберите договор',options,selection:{kind:'contract',request,ids:options.map(o=>o.ref)}};
}
module.exports={clean,customerChoices};
