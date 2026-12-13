// Здесь только условия запроса. Финансовые суммы берутся из расчётов API.
const {isDay} = require('./collections');
const TOOLS = new Set(['get_summary','monthly_report','cash_forecast','investor_profit','account_movements','compare_periods','balance_threshold']);
const METRICS = new Set(['summary','profit','expenses','collected','debt','cash','accrued','paid','available','forecast']);
const MONTHS = ['январ','феврал','март','апрел','ма[йея]','июн','июл','август','сентябр','октябр','ноябр','декабр'];
const clean = value => {
  if (!value || typeof value !== 'object' || !TOOLS.has(value.tool)) return undefined;
  const out={tool:value.tool,metric:METRICS.has(value.metric)?value.metric:'summary'};
  for(const field of ['accountId','investor'])if(typeof value[field]==='string'&&value[field].length<=120&&value[field])out[field]=value[field];
  for(const field of ['from','to'])if(isDay(value[field]))out[field]=value[field];
  if(out.from&&out.to&&out.from>out.to)return undefined;
  if(/^\d{4}-(0[1-9]|1[0-2])$/.test(value.month||''))out.month=value.month;
  return out;
};
const metricOf = text => /доступн|можно\s+(?:вывести|забрать)|сколько\s+(?:вывести|забрать)/iu.test(text)?'available'
  : /(?:выплат|выплач|выдал|отдал).*(?:прибыл|инвестор)|прибыл.*(?:выплат|выплач)/iu.test(text)?'paid'
  : /начисл|заработал.*инвестор|прибыл.*инвестор|инвестор.*прибыл/iu.test(text)?'accrued'
  : /ожидаем.*прибыл|прогноз/iu.test(text)?'forecast'
  : /прибыл|заработ/iu.test(text)?'profit' : /расход|потрат/iu.test(text)?'expenses'
  : /поступлен|получен|собрал|собрано|собрали/iu.test(text)?'collected' : /задолж|долг\s+клиент/iu.test(text)?'debt'
  : /деньги\s+на\s+счет|остаток\s+(?:денег|на\s+счет)/iu.test(text)?'cash' : /сводк|отч[её]т\s+по\s+месяц/iu.test(text)?'summary':null;
const monthRange = (year,month,today) => {
  const from=`${year}-${String(month).padStart(2,'0')}-01`;
  return {from,to:from.slice(0,7)===today.slice(0,7)?today:`${year}-${String(month).padStart(2,'0')}-${new Date(Date.UTC(+year,month,0)).getUTCDate()}`};
};
const periodOf = (text,previous,today) => {
  if(/за\s+вс[её]\s+время|с\s+начала\s+уч[её]та/iu.test(text))return {from:undefined,to:undefined,month:undefined};
  if(/позавчера|недел|квартал/iu.test(text))return null;
  if(/(?:сегодня|вчера)/iu.test(text)){
    const day=/вчера/iu.test(text)?new Date(Date.parse(`${today}T12:00:00Z`)-864e5).toISOString().slice(0,10):today;
    return {from:day,to:day,month:undefined};
  }
  if(/(?:этот|текущ|прошл)[а-яё]*\s+месяц/iu.test(text)){
    const d=new Date(`${today}T12:00:00Z`);d.setUTCDate(1);if(/прошл/iu.test(text))d.setUTCMonth(d.getUTCMonth()-1);
    return {...monthRange(d.getUTCFullYear(),d.getUTCMonth()+1,today),month:undefined};
  }
  const dates=text.match(/\d{4}-\d{2}-\d{2}/g);
  if(dates){if(dates.length>2||dates.some(d=>!isDay(d)))return null;return {from:dates[0],to:dates[1]||dates[0],month:undefined};}
  const month=MONTHS.findIndex(m=>new RegExp(`(?:за|в|на)\\s+${m}\\p{L}*`,'iu').test(text));
  if(month>=0){
    const year=text.match(/\b(20\d{2})\b/u)?.[1] || (previous?.from?.slice(0,4)===previous?.to?.slice(0,4)?previous?.from?.slice(0,4):null);
    if(!year)return {clarification:'За какой год показать этот месяц?',needsYear:month+1};
    return {...monthRange(year,month+1,today),month:undefined};
  }
  if(/\b20\d{2}\b|\d|за\s+(?:год|период)|с\s+начала/iu.test(text))return null;
  return {};
};
function request(text,previous,today){
  text=String(text||'').trim().replace(/ё/g,'е');
  if(text.length>350||/запиши|прими|добавь|отправь|оформи|удали|измени|проведи|переведи|верни|когда|почему|сравни|договор|клиент[ауе]?(?:\s|$)/iu.test(text))return null;
  const followup=/^(?:а|теперь|тогда)\s|^(?:за|по\s+счету|по\s+всем\s+счетам|на\s+счете)/iu.test(text);
  const base=followup?clean(previous):undefined;
  let metric=metricOf(text);
  if(/прибыл|заработ/iu.test(text)&&/расход|потрат/iu.test(text)&&!/инвестор|начисл|выплат/iu.test(text))metric='summary';
  if(/начисл/iu.test(text)&&/выплат/iu.test(text))return null;
  if(!metric&&base&&(/^(?:(?:а|теперь|тогда)\s+)?(?:за|по\s+счету|по\s+всем\s+счетам)/iu.test(text)))metric=base.metric;
  if(!metric)return null;
  const scopeText=text.match(/(?:по\s+счету|на\s+счете|счет\s*:)\s*[«"]?(.+?)(?=\s+(?:за|в|на)\s|[»"?]|$)/iu)?.[1]?.trim();
  const investorText=text.match(/инвестор[а-яё]*\s+[«"]?(.+?)(?=\s+(?:за|в|по)\s|[»"?]|$)/iu)?.[1]?.trim();
  const periodText=text.replace(/(?:по\s+счету|на\s+счете|счет\s*:)\s*[«"]?.+?(?=\s+(?:за|в|на)\s|[»"?]|$)/giu,'').replace(/инвестор[а-яё]*\s+[«"]?.+?(?=\s+(?:за|в|по)\s|[»"?]|$)/giu,'');
  const range=periodOf(periodText,base,today);if(!range)return null;
  // Имена и прочие условия без явного поля не выбрасываем: пусть их разберёт модель.
  const stripped=text.replace(/(?:по\s+счету|на\s+счете|счет\s*:).*$/iu,'').replace(/инвестор[а-яё]*.*$/iu,'').replace(/за\s+вс[её]\s+время|с\s+начала\s+учета/giu,'');
  const allowed=new Set('и а теперь тогда покажи посчитай скажи сколько какая какие какой у меня мой моя моих мои наш наша по всем все счета счетам счетах прибыль прибыли расходы расход расходов потратил потрачено поступления поступлений получено получил от клиентов долг долги задолженность денег деньги на остаток сумма начисленная начислено выплаты выплачено выплатили доступно вывести забрать можно ожидаемая прогноз сводка учета отчет месяцам месяцы собрано собрал заработал за с начала время этот текущий прошлом прошлый месяц сегодня вчера в'.split(' '));
  if((stripped.toLowerCase().match(/\p{L}+/gu)||[]).some(word=>!allowed.has(word)&&!MONTHS.some(m=>new RegExp(`^${m}\\p{L}*$`,'iu').test(word))))return null;
  if(metric==='forecast'&&!base)return null;
  const out={...base,metric,tool:metric==='forecast'?'cash_forecast':metric==='accrued'||metric==='paid'||metric==='available'||investorText||base?.investor?'investor_profit':/по\s+месяц/iu.test(text)?'monthly_report':'get_summary',...range};
  if(scopeText){out.account=scopeText;delete out.accountId;}
  if(investorText){out.investor=investorText;if(metric==='profit')out.metric='accrued';}
  if(/по\s+всем\s+счетам|все\s+счета/iu.test(text)){delete out.account;delete out.accountId;out.allAccounts=true;}
  if(out.clarification)return out;
  if(metric==='available'&&(out.from||out.to))return {...out,clarification:'Доступная сумма определяется на сегодня. Показать текущий остаток или выплаты за указанный период?',semanticChoice:true};
  if(out.from&&out.from>today&&metric!=='forecast')return {...out,clarification:'Период ещё не наступил. Нужен прогноз или фактический отчёт за другой период?'};
  return out;
}
const remember = (name,args,raw,text,today) => {
  if(!TOOLS.has(name))return undefined;
  let r;try{r=typeof raw==='string'?JSON.parse(raw):raw;r=r?.data||r;}catch{return undefined;}
  if(!r||r.error||r.ambiguous||r.notFound||r.noAccount)return undefined;
  const metric=name==='investor_profit'?'accrued':name==='cash_forecast'?'forecast':metricOf(text)||'summary';
  return clean({tool:name,metric,accountId:args.accountId,investor:r.investorId||args.investor,from:r.period?.from||r.from||args.from,to:r.period?.to||r.to||args.to,month:args.month});
};
module.exports={TOOLS,METRICS,clean,metricOf,periodOf,monthRange,request,remember};
