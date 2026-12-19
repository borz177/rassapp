// Уточнения к «Как идут дела?». Храним только условия, при каждом ответе
// заново ограничиваем данные владельцем и пересчитываем оба периода.
const {randomUUID} = require('node:crypto');
const {mskDay, isDay} = require('./collections');
const {comparison, loadBusiness} = require('./adviser');
const {paymentsAboveMonthly} = require('./analytics');
const {money, table} = require('./reportTables');
const domain = require('../api/domain');
const {periodOf} = require('./financialContext');

const norm = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
const display = s => String(s || '').replace(/[|\r\n*<>]/g,' ').trim().slice(0,80);
const ru = day => day.split('-').reverse().join('.');
const signed = n => (n > 0 ? '+' : '') + money(n);
const titles = {
  overview:'Общий итог', payments:'Кто платил меньше?', overdue:'Рост просрочки',
  expenses:'Расходы по статьям', profit:'Прибыль', net:'После расходов из прибыли',
};
const buttons = options => [{id:'act_'+randomUUID(),kind:'choices',title:'Уточнить отчёт',
  options:options.map(o=>typeof o==='string'?{label:o}:o)}];
const pageSize = 6;
const accountLabel = (a, list) => display(a.name) +
  (list.some(b=>b.id!==a.id && norm(b.name)===norm(a.name)) ? ' · …'+display(a.id.slice(-5)) : '');

function viewOf(part) {
  if(/^(?:общий итог|к сводке|обзор)$/.test(part))return 'overview';
  if(/^(?:расходы(?: по статьям)?|на что ушли деньги|почему (?:выросли|изменились) расходы)$/.test(part))return 'expenses';
  if(/^(?:прибыль|изменение прибыли)$/.test(part))return 'profit';
  if(/^(?:просрочк[аиу]|рост просрочки|у кого выросла просрочка|кто стал просрочивать)$/.test(part))return 'overdue';
  if(/^(?:кто (?:стал платить меньше|платил меньше|перестал платить)|поступления|почему (?:упали|снизились) поступления)$/.test(part))return 'payments';
  return null;
}

function request(text, previous, today=mskDay(), now=Date.now()) {
  const q=norm(text).replace(/[.!?]+$/,'');
  if (!q || q.length>200) return null;
  const direct=q.match(/^(?:а )?(почему (?:в этом месяце )?прибыль (?:меньше|упала|снизилась|выросла)|почему (?:упала|снизилась|выросла) прибыль|(?:кто стал|какие клиенты стали) платить (?:хуже|меньше)|сколько (?:вышло |получилось )?чистыми(?: вышло)?|чистая прибыль)(?: за (прошлый месяц|этот месяц|(?:январь|февраль|март|апрель|май|июнь|июль|август|сентябрь|октябрь|ноябрь|декабрь)(?: 20\d\d)?))?(?: по счету [«"]?([^»"]+)[»"]?)?$/);
  if(direct){
    const view=direct[1].includes('чист')?'net':direct[1].includes('платить')?'payments':'profit';
    const past=previous && isDay(previous.day)&&Number.isFinite(previous.at)&&now>=previous.at&&now-previous.at<1800000?previous:null;
    if(previous && !past && !direct[3] && (previous.accountId || q.startsWith('а ')))return {expired:true};
    const month=direct[2];
    const explicit=month||direct[1].includes('этом месяце');
    const period=month && month!=='этот месяц' ? periodOf('за '+month,{from:today,to:today},today):null;
    if(month && month!=='этот месяц' && (!period?.to||period.from>today))return {future:true};
    const day=period?.to && period.to<today?period.to:explicit?today:past?.day||today;
    return {day,view,weekly:!explicit && !!past?.weekly,accountId:past?.accountId||null,...(direct[3]?{name:direct[3]}:{})};
  }
  const first=/^(?:как (?:идут )?(?:мои )?дела|анализ бизнеса|итоги недели|сравни месяцы|итоги месяца)$/.test(q);
  if(first) return {day:today,weekly:q==='итоги недели',view:'overview',accountId:null};
  if (!previous || !isDay(previous.day) || !Object.hasOwn(titles,previous.view)) return null;
  const next={day:previous.day,weekly:previous.weekly,view:previous.view,accountId:previous.accountId};
  // Допускаем сочетания «А прибыль за ноябрь?» и «Расходы по счёту Касса».
  // Извлекаем только известную тему в начале. Названия счетов не являются командами.
  let part=q.replace(/^(?:а |теперь )?(?:покажи )?/,'');
  const topic=part.match(/^(.+?) ((?:за |по счету(?: |$)|по всем счетам$).*)$/);
  if(topic && viewOf(topic[1])){
    next.view=viewOf(topic[1]);
    part=topic[2];
  }
  const number=part.match(/^счет №(\d{1,5})$/);
  const named=part.match(/^(?:только )?по счету [«"]?([^»"]+)[»"]?$/);
  if(number){
    const id=previous.choices?.[Number(number[1])-1-previous.offset];
    if(!id)return {invalid:true};
    next.accountId=id;
  } else if (named) next.name=named[1];
  else if (/^(?:по счету|выбрать счет|сменить счет|другой счет)$/.test(part)) next.offset=0;
  else if(part==='еще счета' && previous.choices)next.offset=previous.offset+pageSize;
  else if(part==='предыдущие счета' && previous.choices)next.offset=Math.max(0,previous.offset-pageSize);
  else if(/^(?:по всем счетам|все счета|по всем)$/.test(part))next.accountId=null;
  else if(/^(?:за неделю|за 7 дней|за месяц|за этот месяц)$/.test(part)){
    next.weekly=/неделю|7 дней/.test(part);next.day=today;
  } else if(/^за (?:прошлый месяц|текущий месяц|(?:январь|февраль|март|апрель|май|июнь|июль|август|сентябрь|октябрь|ноябрь|декабрь)(?: 20\d\d)?)$/.test(part)){
    const period=periodOf(part,{from:previous.day,to:previous.day},today);
    if(!period?.to||period.to>today)return {future:true};
    next.weekly=false;
    next.day=period.to;
  } else {
    const view=viewOf(part);
    if(!view)return null;
    next.view=view;
  }
  if (!Number.isFinite(previous.at)||now-previous.at>30*60*1000||previous.at>now+60000)return {expired:true};
  return next;
}

function details(view,{report,top},data,accountId) {
  const {current:c,previous:p,drivers:d,change}=report;
  const totals = rows => table(['Показатель','Было','Стало','Изменение'],
    rows.map(([name,key])=>[name,money(p[key]),money(c[key]),signed(change[key].delta)]));
  const parts=[];
  if(view==='expenses'){
    parts.push('### Расходы по статьям',totals([['Всего','expenses'],['Закуп','purchases'],['Остальные','otherExpenses']]));
    if(d.expenseCategories.length)parts.push('Наибольшие изменения без закупа',
      table(['Статья','Было','Стало','Изменение'],d.expenseCategories.map(x=>[display(x.category),money(x.previous),money(x.current),signed(x.delta)])));
    if(d.biggestExpenses.length)parts.push('Крупнейшие расходы без закупа за текущий период',
      table(['Статья','Дата','Сумма'],d.biggestExpenses.map(x=>[display(x.category),ru(x.date),money(x.amount)])));
  }else if(view==='payments'){
    parts.push('### Изменение поступлений',totals([['Поступления','collected']]));
    const stopped=d.stoppedPaying;
    if(stopped.count)parts.push('Без новых платежей при открытом долге — '+stopped.count+'. Ранее внесли '+money(stopped.total)+'.',
      table(['Клиент','Ранее вносил'],stopped.customers.map(x=>[display(x.customer),money(x.previousPaid)])));
    if(d.paidLess.length)parts.push('Платили меньше, чем в прошлом периоде',
      table(['Клиент','Было','Стало','Изменение'],d.paidLess.map(x=>[display(x.customer),money(x.previous),money(x.current),signed(x.delta)])));
    const above=paymentsAboveMonthly(data,c,accountId);
    if(above.length)parts.push('Платили больше месячного взноса',
      table(['Клиент','По графику','Внесено','Сверх'],above.map(x=>[display(x.customer),money(x.scheduled),money(x.paid),signed(x.extra)])));
    if(top.length)parts.push('У кого выросла просрочка',table(['Клиент','Прирост долга в просрочке'],top));
    parts.push('В списках показаны крупнейшие изменения без первых взносов. Отсутствие платежа само по себе не означает просрочку.');
  }else if(view==='overdue'){
    parts.push('### Просрочка',totals([['На конец периода','overdueAtEnd']]),
      top.length?'Наибольший рост по клиентам':'Рост просрочки по клиентам не найден.');
    if(top.length)parts.push(table(['Клиент','Прирост'],top));
    parts.push('Сравнение на конец каждого периода по действующим графикам.');
  }else if(view==='net'){
    // Вычитаем только расходы, явно списанные из прибыли. Закуп уже учтён в марже.
    const expenses=data.expenses.filter(e=>!accountId||e.accountId===accountId);
    const line=period=>{
      const cost=expenses.filter(e=>e.fromProfit===true && !e.isRefund && !e.payoutType && !String(e.id).startsWith('exp_sale_')
        && e.date && mskDay(e.date)>=period.from && mskDay(e.date)<=period.to).reduce((n,e)=>n+Number(e.amount||0),0);
      return [money(period.profit),money(cost),money(period.profit-cost)];
    };
    const before=line(p),after=line(c);
    parts.push('### После расходов из прибыли',table(['Показатель','Было','Стало'],
      ['Прибыль с платежей','Расходы из прибыли','Осталось'].map((label,i)=>[label,before[i],after[i]])),
      'Учтены расходы с отметкой «Из прибыли». Сумма до распределения между участниками. Личная выплата продавца рассчитывается отдельно.');
  }else if(view==='profit'){
    const delta=change.profit.delta;
    parts.push(delta?'Прибыль '+(delta<0?'снизилась':'выросла')+' на '+money(Math.abs(delta))+'.':'Прибыль за два периода одинакова.');
    if(d.profitChanges?.length)parts.push('Наибольшие изменения прибыли по клиентам',table(['Клиент','Было','Стало','Изменение'],
      d.profitChanges.map(x=>[display(x.customer),money(x.previous),money(x.current),signed(x.delta)])));
    parts.push('### Прибыль с полученных платежей',totals([['Прибыль','profit'],['Поступления','collected']]),
      'Прибыль показана до вычета расходов и распределения между участниками.');
  }
  return parts.join('\n\n');
}

async function answer(pool,userId,req){
  const info=reply=>({reply,actions:buttons(['Как идут дела?','Итоги недели'])});
  if(req.future)return info('Для сравнения нужны уже прошедшие даты. Уточните месяц и год.');
  if(req.expired||req.invalid)return info('Обновите сводку и выберите счёт заново.');
  const {day,weekly,view}=req;
  const ctx={day,weekly,view,accountId:req.accountId,at:Date.now()};
  const choose=req.offset!=null;
  const data=await loadBusiness(pool,userId,choose?['accounts']:['accounts','sales','expenses','investors','customers','settings']);
  const accounts=data.accounts.filter(a=>!a.isArchived);
  const find=id=>accounts.find(a=>a.id===id);
  if(choose){
    if(!accounts.length)return info('Нет активных счетов для выбора.');
    accounts.sort((a,b)=>norm(a.name).localeCompare(norm(b.name),'ru')||a.id.localeCompare(b.id));
    const offset=req.offset<accounts.length?req.offset:0;
    const page=accounts.slice(offset,offset+pageSize);
    const options=page.map((a,i)=>({label:'Счёт №'+(offset+i+1),description:accountLabel(a,accounts)}));
    if(offset)options.push('Предыдущие счета');
    if(offset+page.length<accounts.length)options.push('Ещё счета');
    options.push('Все счета');
    return {reply:'Выберите счёт для сравнения.',actions:buttons(options),
      reviewContext:{...ctx,offset,choices:page.map(a=>a.id)}};
  }
  if(req.name){
    const matches=accounts.filter(a=>norm(a.name)===req.name);
    if(matches.length!==1)return {reply:matches.length?'Есть несколько счетов с этим названием.':'Такой активный счёт не найден.',
      actions:buttons(['Выбрать счёт']),reviewContext:ctx};
    ctx.accountId=matches[0].id;
  }
  const account=ctx.accountId&&find(ctx.accountId);
  if(ctx.accountId&&!account)return {reply:'Выбранный счёт больше недоступен.',actions:buttons(['Выбрать счёт','Все счета']),reviewContext:ctx};
  await domain.ready;
  const result=comparison(data,day,weekly,ctx.accountId);
  const {previous:p,current:c}=result.report;
  const scope=account?accountLabel(account,accounts):'Все счета';
  const period=ru(p.from)+' — '+ru(p.to)+' и '+ru(c.from)+' — '+ru(c.to);
  const reply=view==='overview'?result.text:[period,details(view,result,data,ctx.accountId)].join('\n\n');
  const options=view==='overview'?[titles.payments,titles.expenses,titles.overdue,titles.profit]:['К сводке'];
  if(view==='profit')options.push('Показать договоры','По счетам','По инвесторам');
  if(['expenses','payments','overdue'].includes(view))options.push('Расшифруй сумму');
  if(accounts.length>1)options.push(account?'Сменить счёт':'По счёту');
  if(account)options.push('Все счета');
  options.push(weekly?'За месяц':'За 7 дней');
  return {reply:scope+'\n\n'+reply,reviewContext:ctx,reportContext:{account:scope,period,metric:titles[view]},actions:buttons(options)};
}

module.exports={request,answer};
