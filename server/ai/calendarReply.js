// Контекст хранит только фильтры. При каждом уточнении заново читаем учёт владельца.
const C = require('./collections');
const domain = require('../api/domain');
const { table, money, reportTable } = require('./reportTables');
const PAGE = 20;
const date = iso => iso.split('-').reverse().join('.');
const clean = s => String(s || '—').replace(/[|\n\r*]/g, ' ').slice(0,80);

function calendarIntent(input, state, today=C.mskDay()) {
  const prior = state.task?.name==='cash_forecast' && state.financial?.tool==='cash_forecast' ? state.financial : null;
  const scope = input.match(/\s+по\s+сч[её]ту\s+(?:«([^«»\n]{1,100})»|([\p{L}\d -]{1,100}))[?.!]*$/iu);
  if(scope?.[2] && /(?:^|\s)(?:и|удали|отправь|покажи|сегодня|завтра|за|в|на)\s/iu.test(scope[2]))return null;
  const text = input.slice(0,scope?.index).trim().toLowerCase().replace(/ё/g,'е').replace(/[?!.]+$/,'').trim();
  const q = text.replace(/^(?:а|и|теперь)\s+/,'');
  const account = scope?.[1] || scope?.[2]?.trim() || prior?.accountId;
  if(!state.financial?.investor || scope){
    if(/^(?:покажи )?кто (?:сегодня (?:так и )?не (?:оплатил|заплатил|внес платеж)|(?:так и )?не (?:оплатил|заплатил) сегодня)$/.test(q))
      return {from:today,to:today,metric:'list',account};
    const horizon=q.match(/^сколько (?:денег )?(?:освободится|вернется) (?:за|через|в ближайшие) (\d{1,3}) (?:день|дня|дней)$/);
    if(horizon){
      const days=Number(horizon[1]);
      if(days<1||days>365)return {error:'Укажите срок от 1 до 365 дней.'};
      return {from:today,to:C.addDays(today,days-1),metric:'capital',account};
    }
  }
  const detail = /^(?:кто(?: именно| из них)?|(?:покажи|показать) (?:их|список|клиентов|плательщиков)|список клиентов|по дням|подробнее|покажи еще|еще)$/u.test(q);
  if(prior && ((scope && (!q||q==='а')) || detail || /^(?:какая )?прибыль$|^по всем счетам$/u.test(q))) {
    const {from,to}=prior;
    if(!C.isDay(from)||!C.isDay(to)||from>to||C.daysBetween(from,to)>1099||from<today)
      return {error:'Период изменился. Уточните даты прогноза.'};
    const next=/^(?:покажи )?еще$/.test(q);
    if(next && !['list','days'].includes(state.task.args?.metric))return null;
    return {from,to,account:q==='по всем счетам'?undefined:account,
      metric:q==='по дням'||(next&&state.task.args?.metric==='days')?'days':detail?'list':q.includes('прибыль')?'profit':state.task.args?.metric==='capital'?'capital':'payments',
      offset:next && !scope ? Math.max(0,Math.floor(Number(state.task.args?.offset)||0))+PAGE : 0};
  }
  const who=q.match(/^(?:кто (?:должен (?:о|за)?платить|платит|заплатит|оплатит)|список платежей) (?:в|на|за) (.+)$/u);
  if(who && (!state.financial?.investor || scope)){
    const month=C.requestedForecastMonth('прогноз платежей на '+who[1],today)?.month;
    if(month){
      const first=month+'-01';
      const from=first<today?today:first;
      const to=C.addDays(C.addMonthsDay(first,1),-1);
      if(to<today||C.daysBetween(today,to)>=1100)return {error:'Уточните будущий месяц в пределах 1100 дней.'};
      return {from,to,metric:'list',account};
    }
  }
  const match=q.match(/^(.*?)\s*(?:(?:на|за|в)\s+)?((?:следующ(?:ей|ую|ий)|этой|эту|текущей|текущую) недел[еюи]|сегодня(?: и завтра)?|завтра|ближайшие 7 дней)$/u);
  if(!match || state.financial?.investor && !scope)return null;
  const [,subject,period]=match;
  const words=subject.trim();
  const list=/^(?:кто (?:должен (?:о|за)?платить|платит|заплатит|оплатит)|(?:покажи |какие )?платежи|список платежей)$/u.test(words);
  if(!list && !/^(?:покажи |какая |сколько |какой )?(?:прогноз(?: платежей| поступлений| прибыли)?|ожидается платежей|платежей(?: будет| ожидается)?|ожидается поступлений|ожидаемая прибыль|прибыли ожидается|прибыль будет|поступит|придет)$/u.test(words)
    && !(prior && !words))return null;
  const weekday=(new Date(today+'T12:00:00Z').getUTCDay()+6)%7;
  const from=C.addDays(today,period.startsWith('следующ')?7-weekday:period==='завтра'?1:0);
  const to=C.addDays(from,period.startsWith('следующ')||period.includes('7 дней')?6:period.includes('недел')?6-weekday:period.includes(' и ')?1:0);
  return {from,to,account,metric:list?'list':words.includes('прибыл')?'profit':'payments'};
}

async function calendarData({rawSales,customers,investors,settings,account},request) {
  await domain.ready;
  const sales=account ? domain.expandFundedSales(rawSales).filter(s=>s.accountId===account.id) : rawSales;
  const rows=[];
  const {from,to}=request;
  const r=C.forecast({sales,customers,investors,today:from,days:C.daysBetween(from,to)+1,
    profitFromPaymentsOnly:account?.poolAccounting?.profitFromPaymentsOnly ?? !!settings[0]?.profitFromPaymentsOnly,
    onScheduled:(sale,part)=>rows.push({day:part.day,customerId:sale.customerId,amount:part.open})});
  const names=new Map(customers.map(c=>[c.id,clean(c.name)]));
  const grouped=new Map();
  for(const row of rows){
    const key=request.metric==='days'?row.day:row.customerId;
    const entry=grouped.get(key)||{label:request.metric==='days'?date(key):names.get(key)||'—',day:row.day,count:0,amount:0};
    entry.amount+=row.amount;entry.count++;if(row.day<entry.day)entry.day=row.day;
    grouped.set(key,entry);
  }
  return {...r.scheduled,from,to,profit:r.expectedProfit,realistic:r.realistic,
    entries:[...grouped.values()].sort((a,b)=>a.day.localeCompare(b.day)||a.label.localeCompare(b.label,'ru'))};
}

function present(r,request,scope){
  const {metric,offset=0}=request;
  if(metric==='capital')return ['### Возврат средств по графику',clean(scope)+' · '+date(r.from)+' — '+date(r.to),
    table(['Показатель','Ожидается'],[['Платежи',money(r.total)],['В том числе прибыль',money(r.profit)],['Возврат капитала',money(r.total-r.profit)]]),
    'Период включает сегодня. По действующим графикам без старых просрочек. Фактические поступления могут отличаться.'].join('\n\n');
  if(!['list','days'].includes(metric))return reportTable('cash_forecast',{...r,range:true},{scope,metric});
  const entries=r.entries.slice(offset,offset+PAGE);
  const end=offset+entries.length;
  return ['### '+(metric==='days'?'Платежи по дням':'Кто должен оплатить'),clean(scope)+' · '+date(r.from)+' — '+date(r.to),
    'Клиентов · '+r.customers+'   Платежей · '+r.count+'   **'+money(r.total)+'**',
    entries.length?table([metric==='days'?'Дата':'Клиент','Платежей','К оплате'],entries.map(e=>[e.label,e.count,money(e.amount)])):offset?'Список закончился.':'Открытых платежей за период нет.',
    r.entries.length>PAGE && entries.length?(offset+1)+'–'+end+' из '+r.entries.length+(end<r.entries.length?' · Напишите «Ещё»':''):'',
    'По графику, без прежних просрочек.'].filter(Boolean).join('\n\n');
}
module.exports={calendarIntent,calendarData,present};
