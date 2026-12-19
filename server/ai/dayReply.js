const {table,money}=require('./reportTables');
const {myDay}=require('./myDay');
function dayIntent(text,state){
  const q=text.trim().toLowerCase().replace(/ё/g,'е').replace(/[.?!]+$/,'').trim();
  const past=state.task?.name==='day_list'? state.task.args : undefined;
  if(/^(мой день|учет за сегодня)$/.test(q))return {metric:'summary'};
  if(/^(какие (?:договоры|рассрочки) требуют (?:моего )?внимания|на какие договоры обратить внимание)$/.test(q))return {metric:'attention'};
  if(/^(?:покажи )?(?:должников|просрочки|просрочку|кто просрочил)$/.test(q))return {metric:'late'};
  if(/^(?:подготовь|отправь|разошли) (?:им|всем им) напоминани[ея]$/.test(q))
    return {metric:'draft'};
  if(!past)return null;
  const days=q.match(/^(?:оставь |покажи )?(?:только )?(?:просрочк[аиу] )?(?:больше|более|свыше) (\d{1,4}) дней$/);
  if(days)return {metric:'late',threshold:Number(days[1])};
  if(/^(?:а )?кто (?:из них )?обещал (?:оплатить|заплатить)$/.test(q))
    return {metric:'commitments',threshold:past.metric==='summary'?undefined:Number(past.threshold)||0};
  if(/^(?:покажи )?еще$/.test(q)&&['late','commitments','attention'].includes(past.metric))
    return {metric:past.metric,threshold:past.threshold,offset:Math.max(0,Math.floor(Number(past.offset)||0))+20};
  return null;
}
function dayText(data,request){
  const {items,totals,today}=myDay({...data,includeFuture:request.metric!=='attention',contractReasons:request.metric==='attention'});
  const {threshold,metric,offset=0}=request;
  if(metric==='attention'){
    const clean=require('./clientPaymentViews').safe;
    const rows=items.flatMap(person=>person.contracts.map(c=>{
      const reasons=[c.duplicate&&'Сверить похожие платежи',c.broken&&'Обещание просрочено',c.callback&&'Перезвонить',
        c.late&&'Просрочка '+c.daysLate+' дн.',c.due&&'Платёж сегодня',c.promised&&'Обещал сегодня',c.unsigned&&'Ждёт подписи'].filter(Boolean);
      return [clean(person.name)+' · '+clean(c.title),reasons.join(' · '),c.amount>0?money(c.amount):'—'];
    }));
    return ['### Договоры на '+today.split('-').reverse().join('.'),
      rows.length>offset?table(['Клиент и товар','Что проверить','По графику к оплате'],rows.slice(offset,offset+20),[false,false,true]):
        offset?'Список закончился.':'Нет договоров, требующих внимания.',
      rows.length>offset+20?'Показано '+(offset+1)+'–'+(offset+20)+' из '+rows.length+'. Напишите «Ещё».':''].filter(Boolean).join('\n\n');
  }
  if(metric==='summary')return ['### Мой день · '+today.split('-').reverse().join('.'),
    table(['Сегодня','Клиентов','Сумма'],[['По графику','due'],['Просрочка','late'],['Обещали','promised'],['Нарушили обещание','broken'],['Перезвонить','callback']].map(([label,key])=>[label,totals[key].count,key==='callback'?'—':money(totals[key].amount)])),
    'Группы могут пересекаться.'].join('\n\n');
  const rows=items.filter(x=>(threshold==null||x.daysLate>threshold)&&(metric==='commitments'?x.commitment>0:x.late>0));
  const promises=metric==='commitments';
  return ['### '+(promises?'Открытые обещания':'Просрочки')+(threshold?' · более '+threshold+' дн.':''),
    'Клиентов · '+rows.length,
    rows.length>offset?table(['Клиент','Дней просрочки',promises?'Обещано':'Просрочено'],rows.slice(offset,offset+20).map(r=>[r.name,r.daysLate,money(promises?r.commitment:r.late)])):'Нет записей.',
    rows.length>offset+20?'Показано '+(offset+1)+'–'+(offset+20)+'. Напишите «Ещё».':''].filter(Boolean).join('\n\n');
}
module.exports={dayIntent,dayText};

function profileText({customer,sales,customerRecords,promises}){
  const {openRows,mskDay}=require('./collections');
  const active=sales.filter(s=>s.type==='INSTALLMENT' && s.status==='ACTIVE' && s.remainingAmount>0);
  const item=myDay({customers:[customer],sales,customerRecords,promises,includeFuture:true}).items[0];
  const last=customerRecords.filter(r=>r.customerId===customer.id&&r.kind!=='NOTE').sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt))[0];
  const next=active.flatMap(openRows).filter(x=>x.day>=mskDay()).sort((a,b)=>a.day.localeCompare(b.day))[0];
  const safe=x=>String(x||'').replace(/[|*\r\n]/g,' ').slice(0,150);
  return ['### '+safe(customer.name),table(['Показатель','Значение'],[
    ['Активных договоров',active.length],
    ['Остаток долга',money(active.reduce((sum,s)=>sum+Number(s.remainingAmount),0))],
    ['Просрочено',money(item?.late||0)],
    ['Максимальная задержка',customer.history.maxDelayDays+' дн.'],
    ['Ближайший платёж',next?next.day.split('-').reverse().join('.')+' · '+money(next.open):'—'],
    ['Открытые обещания',money(item?.commitment||0)],
  ]),last?'Последний контакт · '+mskDay(last.createdAt).split('-').reverse().join('.')+' — '+safe(last.text):'',
  item?.callback?'Запланирован обратный звонок.':item?.broken?'Срок обещания прошёл. Уточните дату оплаты.':item?.late?'Проверьте просроченные платежи перед напоминанием.':''].filter(Boolean).join('\n\n');
}
module.exports.profileText=profileText;
