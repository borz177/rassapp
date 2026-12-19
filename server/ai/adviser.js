// Сводки и проверки используют расчёты приложения. Модель не вычисляет показатели.
const {resolvePeriods,comparePeriods,overdueOn}=require('./analytics');
const {mskDay,addDays,promiseStatus}=require('./collections');
const {customerDiscipline,slotDelays}=require('./discipline');
const {table,money}=require('./reportTables');
const domain=require('../api/domain');
const {isCustomerSale}=require('../../shared/collections.js');
const safe=s=>String(s||'').replace(/[|\n\r*<>]/g,' ').slice(0,90);
const signed=n=>(n>0?'+':'')+money(n);
const date=s=>s.split('-').reverse().join('.');
function comparison(data,today=mskDay(),weekly=false,accountId=null){
  const periods=weekly?{current:{from:addDays(today,-7),to:addDays(today,-1)},previous:{from:addDays(today,-14),to:addDays(today,-8)}}:resolvePeriods({},today);
  const report=comparePeriods({...data,accountId,withoutDownPayment:!!data.settings?.[0]?.collectedWithoutDownPayment,periods});
  const {current:c,previous:p,change,drivers}=report;
  const reasons=[];
  const extra=drivers.expenseCategories[0];
  if(extra) reasons.push('Изменение расходов по статье «'+safe(extra.category)+'» составляет '+signed(extra.delta)+'.');
  const shifts=[...drivers.paidMore,...drivers.paidLess].sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta));
  if(shifts.length)reasons.push('Больше всего изменилась сумма платежей — '+safe(shifts[0].customer)+' ('+signed(shifts[0].delta)+').');
  if(drivers.stoppedPaying.count)reasons.push('Без поступлений в этом периоде осталось клиентов с долгом — '+drivers.stoppedPaying.count+'. Ранее от них поступило '+money(drivers.stoppedPaying.total)+'.');
  const debts=new Map(),excluded=new Set(data.investors.map(i=>i.id));
  for(const s of domain.expandFundedSales(data.sales)){
    if((accountId&&s.accountId!==accountId)||s.type!=='INSTALLMENT'||!isCustomerSale(s,excluded))continue;
    const delta=overdueOn(s,c.to)-overdueOn(s,p.to);
    debts.set(s.customerId,(debts.get(s.customerId)||0)+delta);
  }
  const names=new Map(data.customers.map(c=>[c.id,c.name]));
  const top=[...debts].filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([id,n])=>[safe(names.get(id)||'Клиент'),signed(Math.round(n))]);
  const rows=[['collected','Поступления'],['profit','Прибыль'],['expenses','Расходы'],['overdueAtEnd','Просрочка'],['newContracts','Договоры']].map(([key,title])=>{
    const val=r=>key==='newContracts'?r.newContracts.count:money(r[key]);
    const {percent,delta}=change[key];
    // От нулевой базы процент не определён. Показываем сумму или число договоров.
    const absolute=key==='newContracts'?(delta>0?'+':'')+delta.toLocaleString('ru-RU'):signed(delta);
    const difference=percent===null?absolute:(percent>0?'+':'')+percent.toLocaleString('ru-RU')+'%';
    return [title,val(p),val(c),difference];
  });
  return {report,top,text:[
    '### '+(weekly?'Итоги недели':'Как идут дела'),
    date(p.from)+' — '+date(p.to)+' и '+date(c.from)+' — '+date(c.to),
    table(['Показатель','Было','Стало','Δ'],rows),
    ...reasons,top.length?'### Рост просрочки\n\n'+table(['Клиент','Изменение'],top):'',
    'Прибыль показана до расходов и распределения. Просрочка на конец дня восстановлена по текущим графикам. Включены платежи со сроком в этот день.'
  ].filter(Boolean).join('\n\n')};
}
function customerFacts(customerId,sales,commitments,today=mskDay()){
  const own=sales.filter(s=>s.customerId===customerId&&s.type==='INSTALLMENT'&&['ACTIVE','COMPLETED'].includes(s.status));
  const asOf=new Date(today+'T12:00:00+03:00');
  const d=customerDiscipline(own,asOf), byId=new Map(own.map(s=>[s.id,s]));
  const slots=own.flatMap(s=>slotDelays(s,asOf));
  const paid=slots.filter(x=>x.paidOn!==null && x.delay===0).length;
  const resolved=commitments.filter(p=>byId.has(p.sale_id)&&(!p.customer_id||p.customer_id===customerId))
    .map(p=>promiseStatus(p,byId.get(p.sale_id),today).status).filter(v=>v!=='pending');
  return {contracts:d.contracts,closed:d.completed,debt:Math.round(own.filter(s=>s.status==='ACTIVE').reduce((n,s)=>n+Number(s.remainingAmount||0),0)),
    punctual:slots.length?Math.round(paid*100/slots.length):null,maxDelay:d.maxDelayDays,kept:resolved.filter(x=>x==='kept').length,total:resolved.length};
}
function draftChecks(draft,rules){
  const warnings=[];
  const buy=Number(draft.buyPrice),sale=Number(draft.totalPrice);
  if(sale>0&&sale<buy)warnings.push('Цена продажи ниже закупа на '+money(buy-sale)+'.');
  const pct=draft.markupPercent!=null?Number(draft.markupPercent):sale>0&&buy>0?(sale-buy)/buy*100:null;
  if(pct!==null && (pct>=200 || rules.markup>0&&pct>=rules.markup*3&&pct>=rules.markup+20))
    warnings.push('Проверьте наценку '+Math.round(pct)+'%'+(rules.markup!=null?' при обычной '+rules.markup+'%':'')+'.');
  return warnings;
}
function operationWarning(name,args,items,today=mskDay()){
  const amount=Number(args.amount);
  if(!(amount>0))return '';
  if(name==='create_payment'){
    const s=items.find(s=>s.id===args.contractId);
    if((s?.paymentPlan||[]).some(p=>p.isRealPayment===true&&p.isPaid&&Number(p.amount)===amount&&
      [today,args.date&&mskDay(args.date)].includes(mskDay(p.actualDate||p.date))))
      return 'Похожий платёж уже есть в этом договоре. Сверьте чек перед подтверждением.';
  }
  if(name==='create_expense'){
    const sample=items.filter(e=>e.accountId===args.accountId&&!e.isRefund&&!e.payoutType&&e.category===args.category&&
      e.date&&mskDay(e.date)>=addDays(today,-90)&&mskDay(e.date)<=today&&Number(e.amount)>0).map(e=>Number(e.amount)).sort((a,b)=>a-b);
    const mid=Math.floor(sample.length/2);
    const median=sample.length%2?sample[mid]:(sample[mid]+sample[mid-1])/2;
    if(sample.length>=4&&amount>=median*3)return 'Расход значительно выше обычного. Медиана по этой статье за 90 дней — '+money(median)+'.';
  }
  return '';
}
async function loadBusiness(pool,userId,types=['sales','expenses','customers','investors','settings']){
  const data=Object.fromEntries(types.map(type=>[type,[]]));
  if(!types.length)return data;
  for(const row of (await pool.query('SELECT type,data FROM data_items WHERE user_id=$1 AND type=ANY($2::text[])',[userId,types])).rows)data[row.type].push(row.data);
  return data;
}
module.exports={comparison,customerFacts,draftChecks,operationWarning,loadBusiness};
