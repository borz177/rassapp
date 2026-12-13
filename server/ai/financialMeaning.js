const F=require('./financialContext');
// Верные цифры с неверным смыслом тоже являются ошибкой ответа.
function finalMeaning({request,text}){
 const metric=F.metricOf(request);
 if(/запиши|добавь|прими|отправь|оформи|удали|проведи|выплати|верни|переведи/iu.test(request)&&!/покажи|сколько|какая\s+сумма/iu.test(request))return {text,blocked:false};
 if(metric==='available')return {blocked:true,text:'Доступную выплату нужно проверить в кассе: выберите счёт и инвестора в разделе «Расход». Начисленная прибыль не равна сумме к выводу: учитываются деньги счёта, расходы, выплаты и реинвестиции.'};
 if(metric==='paid')return {blocked:true,text:'Выплаты прибыли подтверждаются расходами с указанным получателем. Уточните инвестора, счёт и период — начисленную прибыль нельзя выдавать за выплаченную.'};
 return {text,blocked:false};
}
function scopedArgs(name,args,text,context){
 if(!F.TOOLS.has(name)||!F.clean(context)||!/^\s*(?:а|теперь|тогда)\s/iu.test(text))return {args,changed:false};
 const next={...args};
 if(!/сч[её]т|касс/iu.test(text)){if(context.accountId)next.accountId=context.accountId;else delete next.accountId;}
 else if(/по\s+всем\s+сч[её]там/iu.test(text))delete next.accountId;
 const period=F.periodOf(text,context,require('./collections').mskDay());
 if(period&&!period.clarification){
  for(const key of ['from','to']){const value=Object.hasOwn(period,key)?period[key]:context[key];if(value)next[key]=value;else delete next[key];}
 }
 if(name==='investor_profit'&&context.investor&&!/инвестор/iu.test(text))next.investor=context.investor;
 if(name==='cash_forecast'&&next.from){next.month=next.from.slice(0,7);delete next.from;delete next.to;}
 return {args:next,changed:JSON.stringify(args)!==JSON.stringify(next)};
}
module.exports={finalMeaning,scopedArgs};
