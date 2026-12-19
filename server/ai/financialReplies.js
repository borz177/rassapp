const F=require('./financialContext');
const {reportTable,table,money}=require('./reportTables');
const {mskDay,isDay}=require('./collections');
const {collectionPayments,isCustomerSale}=require('../../shared/collections.js');
const domain=require('../api/domain');

// Считаем по всем проводкам, а не по первой странице списка. «По графику»
// и фактически полученные суммы не смешиваются. Первый взнос виден отдельно.
async function paymentCountReport(loadItems,userId,args,scope,period,channel){
  const [sales,investors]=await Promise.all(['sales','investors'].map(type=>loadItems(userId,type)));
  const excluded=new Set(investors.map(i=>i.id));
  await domain.ready;
  const selected=args.accountId ? domain.expandFundedSales(sales).filter(s=>s.accountId===args.accountId) : sales;
  const regular={count:0,cents:0},initial={count:0,cents:0};
  const dayFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'});
  for(const s of selected){
    if(s.type!=='INSTALLMENT'||!isCustomerSale(s,excluded))continue;
    for(const p of collectionPayments(s)){
      if(!Number.isFinite(p.amount)||p.amount<=0||!(p.actualDate||p.date))continue;
      const time=new Date(p.actualDate||p.date).getTime();
      if(!Number.isFinite(time))continue;
      if(args.from||args.to){
        const day=dayFormat.format(time);
        if((args.from&&day<args.from)||(args.to&&day>args.to))continue;
      }
      const group=p.id===s.id+'_dp'?initial:regular;
      group.count++;
      group.cents+=Math.round(p.amount*100);
    }
  }
  const row=(name,g)=>[name,g.count,money(g.cents/100)];
  const rows=[row('Платежи',regular)];
  if(initial.count)rows.push(row('Первые взносы',initial),row('Итого',{count:regular.count+initial.count,cents:regular.cents+initial.cents}));
  const content=channel==='alice'?rows.map(([name,n,total])=>name+' — '+n+', '+total).join('. '):table(['Вид','Кол-во','Сумма'],rows);
  const heading=args.from && args.from===args.to ? args.from.split('-').reverse().join('.') : period;
  return ['### Получено по рассрочкам',scope+' · '+heading,content].join('\n\n');
}
const labels={summary:'Сводка',profit:'Полученная прибыль',expenses:'Расходы',collected:'Получено от клиентов',debt:'Долг клиентов',cash:'Деньги на счетах',accrued:'Начисленная прибыль',paid:'Выплаты прибыли',available:'Доступно к выводу',forecast:'Прогноз'};
const norm=v=>String(v||'').trim().toLowerCase().replace(/ё/g,'е');
const safePending=raw=>{
  const base=F.clean(raw);if(!base)return undefined;
  for(const key of ['account','clarification'])if(typeof raw[key]==='string')base[key]=raw[key].slice(0,200);
  if(Number.isInteger(raw.needsYear)&&raw.needsYear>=1&&raw.needsYear<=12)base.needsYear=raw.needsYear;
  if(raw.semanticChoice)base.semanticChoice=true;
  if(raw.needsAccount)base.needsAccount=true;
  if(base.tool==='compare_periods' && base.needsYear && Number.isInteger(raw.compareMonth) &&
      raw.compareMonth>0 && raw.compareMonth<base.needsYear)base.compareMonth=raw.compareMonth;
  if(raw.offerCompare && (base.compareFrom || base.compareMonth))base.offerCompare=true;
  return base;
};
function createFinancialReplies({loadItems,callV1,investorProfit,tools,newActionId,disabledTools}){
 return async ({userId,text,work,channel='app',step=()=>{}})=>{
  if(work.state.task?.name==='balance_threshold_pending'&&require('./reportIntent').thresholdIntent(text,work.state.task))return null;
  const today=mskDay();let match=String(text).match(/\[(finance:[^\]\r\n]+)\]\s*$/u);
  const pending=work.state.task?.name==='financial_pending' && safePending(work.state.financialPending);
  if(!match && pending){
    const value=norm(text).replace(/[.!?]+$/,'');
    if(pending.offerCompare && /^(?:да|сравни|сравнить|сравнить периоды)$/.test(value))match=[null,'finance:compare'];
    else if(pending?.needsYear&&/^20\d{2}$/.test(value))match=[null,'finance:year:'+value];
    else if(pending?.account || pending?.needsAccount){const found=(await loadItems(userId,'accounts')).filter(a=>norm(a.name)===value);if(found.length===1)match=[null,'finance:account:'+found[0].id];}
    else if(pending&&['accrued','paid','available'].includes(pending.metric)){const found=(await loadItems(userId,'investors')).filter(i=>norm(i.name)===value);if(found.length===1)match=[null,'finance:investor:'+found[0].id];}
  }
  const task=work.state.task?.name;
  const counted=task==='list_payments' && work.state.financial?.metric==='paymentCount';
  const active=(F.TOOLS.has(task)||counted) ? work.state.financial : undefined;
  let requested;
  if(match){
    if(!pending)return {reply:'Этот выбор устарел. Укажите счёт, показатель и период ещё раз.',actions:[]};
    requested={...pending};delete requested.clarification;
    const ref=match[1];
    if(pending.offerCompare && !pending.needsYear && ref==='finance:compare') delete requested.offerCompare;
    else if(pending.clarification && !pending.semanticChoice && !pending.needsYear)
      return {reply:pending.clarification,actions:[]};
    else if(ref.startsWith('finance:account:') && !pending.needsYear && !pending.semanticChoice && (pending.account||pending.accountId||pending.needsAccount)){
      const accountId=ref.slice('finance:account:'.length).trim();
      if(!accountId)return {reply:'Выберите счёт заново.',actions:[]};
      requested.accountId=accountId;
      delete requested.account;
      delete requested.needsAccount;
    }
    else if(ref.startsWith('finance:investor:') && !pending.needsYear && !pending.semanticChoice && ['accrued','paid','available'].includes(pending.metric))requested.investor=ref.slice('finance:investor:'.length);
    else if(/^finance:year:20\d{2}$/.test(ref)&&pending.needsYear){
      Object.assign(requested,F.monthRange(ref.slice(-4),pending.needsYear,today));
      if (pending.compareMonth) {
        const earlier=F.monthRange(ref.slice(-4),pending.compareMonth,today);
        requested.compareFrom=earlier.from;
        requested.compareTo=earlier.to;
        if(pending.offerCompare)requested.clarification='Сравнить эти месяцы? Для общего итога укажите даты начала и конца.';
        delete requested.compareMonth;
      }
      delete requested.needsYear;
    }
    else if(ref==='finance:metric:current'&&pending.metric==='available'){delete requested.from;delete requested.to;}
    else if(ref==='finance:metric:paid'&&pending.metric==='available')requested.metric='paid';
    else if(ref==='finance:metric:expenses'&&pending.metric==='expenses'){delete requested.investor;requested.tool='get_summary';}
    else if(ref==='finance:metric:paid'&&pending.metric==='expenses')requested.metric='paid';
    else return {reply:'Выбор не относится к текущему вопросу. Уточните условия отчёта.',actions:[]};
    delete requested.semanticChoice;
  }else {
    requested=F.request(text,active,today,{clarifyDates:true});
    // Когда уточняли только даты, ответ «за вчера» сохраняет исходный показатель и счёт.
    if(!requested && pending?.clarification && !pending.semanticChoice){
      const revised=F.request('А '+text,pending,today,{clarifyDates:true});
      if(revised && (revised.from || revised.needsYear || Object.hasOwn(revised,'from'))){
        requested=revised;
        if(pending.account && !requested.account && !requested.allAccounts)requested.account=pending.account;
      }
    }
  }
  if(!requested)return null;
  if(requested.metric==='forecast' && requested.to && requested.to<today)
    requested.clarification='Период прошёл. Уточните фактический показатель или будущий месяц.';
  if(disabledTools().has(requested.tool))return null;
  const clarify=(reply,options=[])=>{
    work.state.financialPending=safePending(requested);work.state.task={name:'financial_pending'};
    return {reply,actions:channel==='app'&&options.length?[{id:newActionId(),kind:'choices',title:reply,options}]:[]};
  };
  if(requested.needsYear){
    const year=Number(today.slice(0,4)) - (requested.needsYear>Number(today.slice(5,7)) && requested.metric!=='forecast' ? 1 : 0);
    return clarify(requested.clarification,[year,year-1].map(y=>({label:String(y),ref:'finance:year:'+y})));
  }
  if(requested.from>today && requested.metric!=='forecast' && !requested.semanticChoice){
    requested.clarification='Период ещё не наступил. Нужен прогноз или фактический отчёт за другой период?';
  }
  if(requested.semanticChoice)return clarify(requested.clarification,[{label:'Доступно сегодня',ref:'finance:metric:current'},{label:'Выплаты за период',ref:'finance:metric:paid'}]);
  if(requested.offerCompare && requested.to<=today)return clarify(requested.clarification,[{label:'Сравнить периоды',ref:'finance:compare'}]);
  if(requested.clarification)return clarify(requested.clarification);
  if(requested.tool==='compare_periods' && (!requested.compareFrom || !requested.compareTo || !requested.from || !requested.to))
    return clarify('Укажите оба периода для сравнения.');
  if(requested.metric==='expenses'&&requested.investor)return clarify('Показать расходы счёта или выплаты прибыли инвестору?',[{label:'Расходы счёта',ref:'finance:metric:expenses'},{label:'Выплаты инвестору',ref:'finance:metric:paid'}]);
  const accounts=(await loadItems(userId,'accounts')).filter(a=>!a.isArchived);
  if(requested.needsAccount){
    return clarify('Выберите счёт для отчёта',accounts.slice(0,6).map(a=>({label:a.name||'Счёт',ref:`finance:account:${a.id}`})));
  }
  if(requested.account){
    const exact=accounts.filter(a=>norm(a.name)===norm(requested.account));
    const found=exact.length?exact:accounts.filter(a=>norm(a.name).includes(norm(requested.account)));
    if(found.length!==1)return clarify(found.length?'Выберите счёт':'Счёт не найден. Выберите нужный счёт', (found.length?found:accounts).slice(0,6).map(a=>({label:a.name||'Счёт',ref:`finance:account:${a.id}`})));
    requested.accountId=found[0].id;delete requested.account;
  }
  if(requested.accountId&&!accounts.some(a=>a.id===requested.accountId))return clarify('Счёт недоступен. Выберите нужный счёт',accounts.slice(0,6).map(a=>({label:a.name||'Счёт',ref:`finance:account:${a.id}`})));
  let investorLabel;
  if(['accrued','paid'].includes(requested.metric)||requested.investor){
    const investors=await loadItems(userId,'investors'),q=norm(requested.investor);
    // Сохранённый идентификатор должен по-прежнему принадлежать этому владельцу.
    const byId=match?.[1]?.startsWith('finance:investor:') || (active?.investor && requested.investor===active.investor);
    if(byId && !investors.some(i=>i.id===requested.investor))return {reply:'Инвестор недоступен. Выберите его заново.',actions:[]};
    const found=investors.filter(i=>i.id===requested.investor||!byId&&q&&norm(i.name)===q);
    const candidates=found.length?found:investors.filter(i=>q&&norm(i.name).includes(q));
    if(candidates.length!==1)return clarify('Выберите инвестора',(candidates.length?candidates:investors).slice(0,6).map(i=>({label:i.name,ref:`finance:investor:${i.id}`})));
    investorLabel=candidates[0].name;
    requested.investor=candidates[0].id;requested.tool='investor_profit';if(requested.metric==='profit')requested.metric='accrued';
  }
  if(['debt','cash'].includes(requested.metric) && requested.from===today && requested.to===today){
    delete requested.from;delete requested.to;
  }
  const args=Object.fromEntries(['accountId','investor','from','to','compareFrom','compareTo'].filter(k=>requested[k]).map(k=>[k,requested[k]]));
  const scope=requested.accountId?accounts.find(a=>a.id===requested.accountId).name:'Все счета';
  // У сравнения обе пары дат подписаны перед таблицей.
  const period=requested.compareFrom ? '' :
    requested.from||requested.to?`${requested.from?.split('-').reverse().join('.')||'Начало учёта'} — ${requested.to?.split('-').reverse().join('.')||'сегодня'}`:'За всё время';
  let raw,reply;
  step('Сверяю условия отчёта…');
  if(['debt','cash'].includes(requested.metric)&&(requested.from||requested.to)){
    return clarify('Этот отчёт показывает остаток на сегодня. Уточните: нужен текущий остаток или история его изменений?');
  }
  if(requested.metric==='paymentCount'){
    reply=await paymentCountReport(loadItems,userId,args,scope,period,channel);
  }else if(requested.metric==='available'){
    // Не вычитаем выплаты из начислений сами: доступная выплата ещё ограничена
    // деньгами счёта, расходами, реинвестициями и расчётом месячного пула.
    reply='Доступная выплата проверяется в кассе: выберите счёт и получателя в разделе «Расход». Там учитываются деньги счёта, выплаты, расходы и реинвестиции. Начисленную прибыль нельзя выдавать за доступную к выводу сумму.';
  }else if(requested.metric==='paid'){
    const expenses=await loadItems(userId,'expenses');
    const own=accounts.filter(a=>!args.accountId||a.id===args.accountId);
    if(!own.length)return {reply:'У выбранного инвестора нет участия в этом счёте. Уточните счёт.',actions:[]};
    const ownIds=new Set(own.map(a=>a.id));
    const dayOf=e=>{try{return e.date?mskDay(e.date):null;}catch{return null;}};
    const relevant=expenses.filter(e=>ownIds.has(e.accountId)&&e.payoutType==='PROFIT'&&e.isRefund!==true);
    const invalid=relevant.some(e=>!isDay(dayOf(e))||!Number.isFinite(Number(e.amount)));
    const dated=relevant.filter(e=>isDay(dayOf(e))&&Number.isFinite(Number(e.amount))&&(!args.from||dayOf(e)>=args.from)&&(!args.to||dayOf(e)<=args.to));
    const unknown=dated.filter(e=>!e.investorId&&!accounts.find(a=>a.id===e.accountId)?.ownerId);
    const rows=dated.filter(e=>e.investorId===args.investor||!e.investorId&&accounts.find(a=>a.id===e.accountId)?.ownerId===args.investor);
    const total=rows.reduce((n,e)=>n+(Number(e.amount)||0),0);
    reply=['### Выплаты прибыли',scope,period,table(['Показатель','Сумма'],[['Записанные выплаты прибыли',money(total)]]),unknown.length||invalid?'Есть выплаты без даты, суммы или указанного получателя. Точный итог по инвестору подтвердить нельзя.':'По сохранённым расходам с видом «Выплата прибыли». Возврат вложений и реинвестиции сюда не входят.'].join('\n\n');
  }else if(requested.tool==='investor_profit'){
    raw=await investorProfit(userId,args);reply=channel==='alice'?require('./workContext').financialReply(raw):reportTable('investor_profit',raw);
  }else{
    if(requested.tool==='cash_forecast'){
      const month=requested.from?.slice(0,7);if(!month)return clarify('За какой месяц показать прогноз?');args.month=month;delete args.from;delete args.to;
    }
    const r=await callV1(userId,tools.find(t=>t.name===requested.tool),args);
    if(!r.ok)return {reply:'Не удалось получить отчёт по выбранным условиям. Попробуйте ещё раз.',actions:[]};
    raw=r.text;reply=reportTable(requested.tool,raw,{scope,args,metric:requested.metric});
  }
  if(!reply)return {reply:'Не удалось подтвердить показатель по выбранным условиям. Уточните запрос.',actions:[]};
  work.state.financial=F.clean({...requested,...args});delete work.state.financialPending;work.state.task={name:requested.tool};
  // Старый ответ инструмента мог относиться к другому инвестору или к начислению вместо выплаты.
  delete work.state.report;
  const reportContext={account:scope,period:['available','debt','cash'].includes(requested.metric)?'На сегодня':period,metric:requested.metric==='paymentCount'?'Получено по рассрочкам':labels[requested.metric],...(investorLabel?{investor:investorLabel}:{})};
  const compare=channel==='app' && requested.tool==='compare_periods';
  const details=channel==='app'&&requested.tool==='get_summary'&&['profit','collected','expenses','debt','cash'].includes(requested.metric);
  const otherMetrics={profit:'А прибыль?',collected:'А поступления?',expenses:'А расходы?'};
  const options=compare?[]:['Расшифруй сумму'];
  if(compare || Object.hasOwn(otherMetrics,requested.metric)){
    for(const [key,label] of Object.entries(otherMetrics))if(key!==requested.metric)options.push(label);
  }
  return {reply,reportContext,actions:(details||compare)?require('./breakdown').options(options):[],usage:{prompt:0,cached:0,completion:0,cost:0}};
 };
}
module.exports={createFinancialReplies,safePending};
