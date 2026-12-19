// Здесь только условия запроса. Финансовые суммы берутся из расчётов API.
const {isDay,addDays} = require('./collections');
const TOOLS = new Set(['get_summary','monthly_report','cash_forecast','investor_profit','account_movements','compare_periods','balance_threshold']);
const METRICS = new Set(['summary','profit','expenses','collected','debt','cash','accrued','paid','available','forecast']);
const clean = value => {
  if (!value || typeof value !== 'object') return undefined;
  // Контекст сводки поступлений не даёт доступ к выбору или изменению платежа.
  const count=value.tool==='list_payments' && value.metric==='paymentCount' && !value.investor;
  if (!count && !TOOLS.has(value.tool)) return undefined;
  const out={tool:value.tool,metric:count || METRICS.has(value.metric)?value.metric:'summary'};
  for(const field of ['accountId','investor'])if(typeof value[field]==='string'&&value[field].length<=120&&value[field])out[field]=value[field];
  for(const field of ['from','to'])if(isDay(value[field]))out[field]=value[field];
  if(out.from&&out.to&&out.from>out.to)return undefined;
  if (value.tool==='compare_periods' && out.from && out.to && isDay(value.compareFrom) &&
      isDay(value.compareTo) && value.compareFrom <= value.compareTo && value.compareTo < out.from) {
    out.compareFrom=value.compareFrom;
    out.compareTo=value.compareTo;
  }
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
const monthNames = [
  'январ[ьея]', 'феврал[ьея]', 'март[ае]?', 'апрел[ьея]', 'ма[йея]', 'июн[ьея]',
  'июл[ьея]', 'август[ае]?', 'сентябр[ьея]', 'октябр[ьея]', 'ноябр[ьея]', 'декабр[ьея]',
].map(name => new RegExp('^' + name + '$', 'u'));
const normalize = text => String(text || '').trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
const dateToken = /(?<![\d.])(?:20\d\d-\d\d-\d\d|\d{1,2}\.\d{1,2}\.20\d\d)(?![\d.])/gu;
function isoDate(value) {
  if (!value.includes('.')) return value;
  const [day,month,year] = value.split('.');
  return [year,month.padStart(2,'0'),day.padStart(2,'0')].join('-');
}

// Убираем только распознанный период. Оставшиеся условия проверяет request.
// Даты из двух разных запросов, например «вчера и сегодня», не склеиваем.
function extractPeriod(text, previous, today, clarifyDates=false) {
  const q = normalize(text).replace(/(прошлый|этот|текущий|предыдущий) и (этот|текущий|прошлый|предыдущий) месяц/u,'$1 месяц и $2 месяц');
  const periods = [];
  const dates = [...q.matchAll(dateToken)];
  if (dates.length) {
    if (dates.length > 2) return null;
    const invalidDate = dates.some(m => !isDay(isoDate(m[0])));
    if (invalidDate && !clarifyDates) return null;
    const first = dates[0], last = dates.at(-1);
    const from = isoDate(first[0]), to = isoDate(last[0]);
    const start = q.slice(0,first.index);
    const between = q.slice(first.index+first[0].length,last.index);
    const separate = /^(?: и | с )$/.test(between);
    if (dates.length === 2 && !separate && !/^(?: по | *[-–—] *)$/.test(between)) return null;
    if (dates.length === 1 && /(?:^| )(?:с|до|по) $/.test(start)) return null;
    if (separate && !invalidDate) {
      periods.push({literal:first[0],range:{from,to:from}}, {literal:last[0],range:{from:to,to}});
    } else {
      const literal = q.slice(first.index,last.index+last[0].length);
      periods.push({literal,range:invalidDate ? {clarification:'Такой даты нет в календаре. Укажите дату в формате ДД.ММ.ГГГГ.'} :
        from > to ? {clarification:'Начало периода позже окончания. Укажите даты по порядку.'} : {from,to}});
    }
  }
  const relative = /(?<!\p{L})(?:за все время|с начала учета|с начала (?:года|месяца|недели)|сегодня|вчера|позавчера|(?:за )?последни[ех] \d{1,3} (?:дня|дней|день)|(?:за )?\d{1,3} (?:дня|дней|день)|(?:этот|текущий|прошлый|предыдущий|этом|текущем|прошлом|предыдущем) месяц[е]?|(?:эту|текущую|прошлую|предыдущую|этой|текущей|прошлой|предыдущей) недел[юеи]|за месяц|за неделю)(?!\p{L})/gu;
  for (const [literal] of q.matchAll(relative)) {
    let from = today, to = today;
    const prior = /прошл|предыдущ/.test(literal);
    if (/все время|начала учета/.test(literal)) from = to = undefined;
    else if (literal === 'с начала года') from = today.slice(0,4)+'-01-01';
    else if (literal.includes('недел')) {
      const weekday = (new Date(today+'T12:00:00Z').getUTCDay()+6)%7;
      from = addDays(today,literal === 'за неделю' ? -6 : -weekday-(prior ? 7 : 0));
      if (prior) to = addDays(from,6);
    } else if (literal.includes('месяц')) {
      from = today.slice(0,7)+'-01';
      if (prior) { to = addDays(from,-1); from = to.slice(0,7)+'-01'; }
    } else if (literal.includes('вчера')) from = to = addDays(today,literal==='вчера' ? -1 : -2);
    else if (/\d/.test(literal)) {
      const days = Number(literal.match(/\d+/)[0]);
      if (!days || days > 366) return null;
      from = addDays(today,1-days);
    }
    periods.push({literal,range:{from,to}});
  }
  for (const match of q.matchAll(/(\p{L}+)(?: (20\d{2})(?: год[ау]?)?)?/gu)) {
    const month = monthNames.findIndex(pattern => pattern.test(match[1])) + 1;
    if (!month) continue;
    const year = match[2] || (previous?.from?.slice(0,4) === previous?.to?.slice(0,4) && previous?.from?.slice(0,4));
    periods.push({literal:match[0],month,explicitYear:match[2],range:year ? monthRange(year,month,today) :
      {clarification:'За какой год показать этот месяц?',needsYear:month}});
  }
  let rest = q;
  for (const p of periods) rest = rest.replace(p.literal,' ');
  if (/\d|за (?:год|период)|с начала|недел|квартал|месяц(?!ам|ы)/u.test(rest)) return null;
  if (periods.length === 2 && /(?:^| )(?:и|с) /.test(rest)) {
    const [a,b] = periods;
    // В «октябрь и ноябрь 2025» год относится к обоим месяцам. На границе года не угадываем.
    if (a.month && b.month && (!a.explicitYear || !b.explicitYear)) {
      if (a.month >= b.month) return {rest,range:{clarification:'Уточните год для каждого месяца.'}};
      const year=a.explicitYear || b.explicitYear;
      if (year) {
        a.range=monthRange(year,a.month,today);
        b.range=monthRange(year,b.month,today);
      } else if (a.range.needsYear && b.range.needsYear) {
        return {rest,range:{clarification:'За какой год показать оба месяца?',needsYear:b.month,compareMonth:a.month}};
      }
    }
    if (a.range.needsYear || b.range.needsYear) return {rest,range:{clarification:'Уточните оба месяца и год. Например, «Сравни октябрь и ноябрь 2025».'}};
    const [earlier,later] = a.range.from < b.range.from ? [a.range,b.range] : [b.range,a.range];
    if (earlier.from && earlier.to && later.from && later.to && earlier.to < later.from && later.to <= today) {
      return {rest, pair:{compareFrom:earlier.from,compareTo:earlier.to,from:later.from,to:later.to},
        range:{clarification:'Указано несколько периодов. Их можно сравнить. Для общего итога укажите даты начала и конца.'}};
    }
  }
  if (periods.length > 1) return {rest,range:{clarification:'Указано несколько периодов. Уточните даты начала и конца одного периода.'}};
  return {rest,range:periods.length ? {...periods[0].range,month:undefined} : {}};
}
const periodOf = (text,previous,today) => extractPeriod(text,previous,today)?.range ?? null;

const allowed = new Set(('и а теперь тогда покажи посчитай скажи сколько какая какие какой у меня мой моя моих мои наш наша ' +
  'по всем все счета счете счетам счетах прибыль прибыли расходы расход расходов потратил потрачено поступления поступлений ' +
  'получено получил от клиентов долг долги задолженность денег деньги на остаток сумма начисленная начислено выплаты ' +
  'выплачено выплатили доступно вывести забрать можно ожидаемая прогноз сводка учета отчет месяцам месяцы собрано ' +
  'я мы собрал собрали заработал заработали потратили получили за с в было была были только пожалуйста').split(' '));

function request(text,previous,today,{clarifyDates=false}={}) {
  text=String(text||'').trim().replace(/ё/gi,'е').replace(/\s+/g,' ').replace(/[.!?]+$/,'');
  const comparing=/^(?:(?:а|теперь) )?сравни(?:те)? /iu.test(text);
  if(comparing)text=text.replace(/^((?:(?:а|теперь) )?)сравни(?:те)? /iu,'$1');
  if(text.length>350 || /запиши|прими|добавь|отправь|оформи|удали|измени|проведи|переведи|верни|когда|почему|сравни|договор|клиент[ауе]?(?:\s|$)/iu.test(text))return null;
  // «По тому же счёту» — ссылка на предыдущий фильтр, не название кассы.
  const same=text.match(/^(?:(?:а|и|теперь) )?(?:(.+) )?по (?:тому же счету|этой же кассе|той же кассе|этому же счету)(?: (.+))?$/iu);
  const sameNeedsAccount=same && !clean(previous)?.accountId;
  if(same){
    if(/по всем счетам|все счета|по счету |на счете |инвестор/iu.test(text))return null;
    text='А '+[same[1],same[2]].filter(Boolean).join(' ');
    if(text==='А '){
      const last=clean(previous);
      if(!last)return {tool:'get_summary',metric:'summary',clarification:'Уточните, какой счёт и показатель использовать.'};
      return sameNeedsAccount ? {...last,needsAccount:true} : last;
    }
  }
  const accountPattern=/(?<!\p{L})(?:(?:по счету|на счете) |счет *: *)(?!(?:за|вчера|позавчера|сегодня|с начала)(?: |$))(?:«([^»]+)»|"([^"]+)"|(.+?)(?= (?:за |в |на |с |по |вчера|сегодня|позавчера|последни)|$))/iu;
  const investorPattern=/инвестор[а-я]* (?!за |в |по |с |вчера|сегодня|позавчера)(?:«([^»]+)»|"([^"]+)"|(.+?)(?= (?:за |в |по |с |вчера|сегодня|позавчера)|$))/iu;
  const account=text.match(accountPattern);
  const scopeText=account?.slice(1).find(Boolean)?.trim();
  const withoutAccount=text.replace(accountPattern,' ');
  const investorText=withoutAccount.match(investorPattern)?.slice(1).find(Boolean)?.trim();
  const withoutNames=withoutAccount.replace(investorPattern,' ').replace(/инвестор[а-я]*/iu,' ');
  const followup=/^(?:(?:а|и|теперь|тогда) |(?:за |в |на прошлой |на этой |по счету |по всем счетам|на счете |с начала |с \d))|^(?:вчера|позавчера|сегодня|\d[\d.-]*)$/iu.test(text);
  const shortMetric=/^(?:расходы|прибыль|поступления|сколько было платежей)$/iu.test(text);
  const repeatCount=previous?.metric==='paymentCount' && /^(?:сколько было платежей|сколько платежей было|количество платежей)(?: |$)/iu.test(text);
  const base=followup || shortMetric || repeatCount ? clean(previous) : undefined;
  const period=extractPeriod(withoutNames,base,today,clarifyDates);
  if(!period)return null;
  const {rest,range,pair}=period;
  const allAccounts=/по всем счетам|все счета/iu.test(withoutAccount);
  const countQuestion=/^(?:(?:а|и|теперь|тогда) )?(?:покажи )?(?:сколько было платежей|сколько платежей было|количество платежей)(?: (?:за|в))?$/iu.test(rest.replace(/по всем счетам|все счета/iu,' ').trim().replace(/\s+/g,' '));
  if(countQuestion && !investorText && !comparing && !pair && !range.compareMonth && !base?.investor && !/инвестор/iu.test(withoutAccount)){
    const out={tool:'list_payments',metric:'paymentCount',from:base?.from,to:base?.to,...range};
    if(sameNeedsAccount)out.needsAccount=true;
    if(allAccounts && scopeText)return null;
    if(allAccounts)out.allAccounts=true;
    else if(scopeText)out.account=scopeText;
    else if(base?.accountId)out.accountId=base.accountId;
    return out;
  }
  if(comparing && !pair && !range.clarification)return null;
  if(/[^\p{L}\s,]/u.test(rest) || (rest.match(/\p{L}+/gu)||[]).some(word=>!allowed.has(word)))return null;
  let metric=metricOf(withoutAccount);
  if(base?.investor && /^(?:а |и |теперь )?(?:сколько )?(?:выплатили|выплачено|выплаты)(?: |$)/iu.test(withoutAccount))metric='paid';
  if (!metric && /получил[иа]? от клиентов/iu.test(withoutNames))metric='collected';
  if (/остаток на счете|деньги на счете|сколько (?:денег )?на счете/iu.test(text)) metric='cash';
  const metrics=[/прибыл|заработ/iu,/расход|потрат/iu,/поступлен|получен|собрал|собрано/iu];
  if(metrics.filter(re=>re.test(withoutAccount)).length>1 && !/инвестор|начисл|выплат|прогноз|ожидаем/iu.test(withoutAccount))metric='summary';
  if(comparing && !metric && !base)metric='summary';
  if(/начисл/iu.test(withoutAccount)&&/выплат/iu.test(withoutAccount))return null;
  if(!metric&&base&&(scopeText||/по всем счетам|все счета/iu.test(text)||Object.keys(range).length))metric=base.metric;
  if(sameNeedsAccount && !metric && !base && (range.from||range.to))metric='summary';
  if(!metric || (metric==='forecast' && !base))return null;
  // Из короткого уточнения нельзя получить факт по условиям будущего прогноза.
  if(metric==='forecast' && (base?.investor || base?.metric!=='forecast'))return null;
  if(base?.investor && !investorText && metric==='profit')metric='accrued';
  const aboutInvestor=['accrued','paid','available'].includes(metric) || investorText || base?.investor;
  const tool=metric==='paymentCount' ? 'list_payments' : metric==='forecast' ? 'cash_forecast' : aboutInvestor ? 'investor_profit'
    : /по\s+месяц/iu.test(text) ? 'monthly_report' : 'get_summary';
  const out={...base,metric,tool,...range};
  if(sameNeedsAccount)out.needsAccount=true;
  if(scopeText){out.account=scopeText;delete out.accountId;}
  if(investorText){out.investor=investorText;if(metric==='profit')out.metric='accrued';}
  if(/по всем счетам|все счета/iu.test(withoutAccount)){delete out.account;delete out.accountId;out.allAccounts=true;}
  const canCompare = out.tool==='get_summary' && ['profit','expenses','collected','summary'].includes(metric);
  if(comparing && !canCompare)return null;
  if(range.compareMonth) {
    if(!canCompare)return null;
    delete out.compareFrom;delete out.compareTo;
    out.tool='compare_periods';
    out.offerCompare=!comparing;
  }else if(pair && canCompare){
    Object.assign(out,pair,{tool:'compare_periods'});
    if(comparing)delete out.clarification;
    else out.offerCompare=true;
  }else if(canCompare && base?.compareFrom && !Object.keys(range).length){
    out.tool='compare_periods';
  }else{
    delete out.compareFrom; delete out.compareTo;
  }
  if(out.clarification)return out;
  if(out.investor && !['accrued','paid','available','expenses'].includes(out.metric))return null;
  if(metric==='forecast' && out.from && out.from<today && out.to<today)return {...out,clarification:'Этот период уже прошёл. Укажите фактический показатель или будущий месяц.'};
  if(metric==='forecast' && out.from && out.to && (out.from.slice(0,7)!==out.to.slice(0,7) ||
      !out.from.endsWith('-01') || out.to!==monthRange(out.from.slice(0,4),Number(out.from.slice(5,7)),today).to))
    return {...out,clarification:'Для прогноза укажите месяц и год. Для фактических поступлений укажите прошедшие даты.'};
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
