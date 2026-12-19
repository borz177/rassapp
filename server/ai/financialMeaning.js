const F=require('./financialContext');
// Верные цифры с неверным смыслом тоже являются ошибкой ответа.
// Проверяем только явно сформулированный итог одной выборки. Число
// строк видимой страницы не заменяет общее число операций в meta.
function missingPaymentAmount(text){
 const missing=String(text).replace(/\*\*/g,'').trim().match(/^(?:плат[её]ж[а-я]*|оплат[а-я]*)\s+на\s+([\d \u00a0\u202f.,]+)\s*(?:₽|руб(?:лей|ля|ль)?)(?: в полученных оплатах)? не найден[аоы]?[.!]?$/iu);
 return missing ? Number(missing[1].replace(/\s/g,'').replace(',','.')) : NaN;
}
function paymentConclusion(text,page){
 const meta=page?.meta;
 if(!Number.isSafeInteger(meta?.total)||meta.total<0||!Number.isFinite(meta.sum)||!Array.isArray(page.data))return null;
 const plain=String(text).replace(/\*\*/g,'').trim().toLowerCase().replace(/ё/g,'е');
 const amount=missingPaymentAmount(plain);
 if(Number.isFinite(amount)){
   if(page.data.some(p=>Math.round(p.amount*100)===Math.round(amount*100)))
     return 'В выборке есть оплата на '+require('./reportTables').money(amount)+'. Уточните клиента или договор для проверки.';
   if(meta.total>page.data.length || meta.hasMore || meta.offset>0)
     return 'Проверена только часть оплат. Уточните период или договор для точного поиска.';
   return null;
 }
 const empty=/^(?:платежей|оплат|поступлений) (?:нет|не было|не найдено|не поступало)[.!]?$/.test(plain);
 const count=plain.match(/(?:^|\n)(?:всего (?:платежей|оплат)|количество (?:платежей|оплат))\s*[:—-]\s*(\d+)(?=\s*(?:$|\n|[.!]))/);
 const sum=plain.match(/(?:^|\n)(?:сумма всех (?:платежей|оплат)|общая сумма (?:платежей|оплат)|всего получено)\s*[:—-]\s*([\d \u00a0\u202f.,]+)\s*(?:₽|руб)/);
 if((empty && meta.total>0) || (count && Number(count[1])!==meta.total) ||
    (sum && Math.round(Number(sum[1].replace(/\s/g,'').replace(',','.'))*100)!==Math.round(meta.sum*100))){
   if(!meta.total)return 'По выбранным условиям оплат нет.';
   const {table,money}=require('./reportTables');
   return '### Оплаты по выбранным условиям\n\n'+table(['Записей','Сумма'],[[meta.total,money(meta.sum)]])+'\n\nПервые взносы входят в общий итог.';
 }
 return null;
}
function finalMeaning({request,text,payments}){
 const metric=F.metricOf(request);
 if(/запиши|добавь|прими|отправь|оформи|удали|проведи|выплати|верни|переведи/iu.test(request)&&!/покажи|сколько|какая\s+сумма/iu.test(request))return {text,blocked:false};
 if(metric==='available')return {blocked:true,text:'Доступную выплату нужно проверить в кассе: выберите счёт и инвестора в разделе «Расход». Начисленная прибыль не равна сумме к выводу: учитываются деньги счёта, расходы, выплаты и реинвестиции.'};
 if(metric==='paid')return {blocked:true,text:'Выплаты прибыли подтверждаются расходами с указанным получателем. Уточните инвестора, счёт и период — начисленную прибыль нельзя выдавать за выплаченную.'};
 const corrected=paymentConclusion(text,payments);
 if(corrected)return {text:corrected,blocked:true,corrected:true};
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
module.exports={finalMeaning,scopedArgs,missingPaymentAmount};
