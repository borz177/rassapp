const {randomUUID}=require('node:crypto');
const {mskDay,addDays,isDay,promiseStatus}=require('./collections');
const {loadBusiness,comparison}=require('./adviser');
const {money,table}=require('./reportTables');
const {accountBalances}=require('../api/domain');
const {createPromises}=require('./promises');
const {hash}=require('./canonical');
const norm=v=>String(v||'').toLowerCase().replace(/ё/g,'е').trim().replace(/\s+/g,' ');
const limits={term:[1,120],markup:[0,1000],minCash:[1,1e12],reserve:[0,1e12],payoutDay:[1,31]};
const switches=['weekly','promises','receipt','short','tables'];
// Только явно исправленный стиль. В память идёт один переключатель после
// подтверждения владельцем, без исходной фразы, имён и финансовых данных.
const preferences=[
  [/^(?:(?:отвечай|пиши|говори) (?:кратко|коротко|короче|покороче|без лишних слов)|слишком много текста)$/,'short',true,'Отвечать коротко'],
  [/^(?:отвечай|пиши) (?:подробно|подробнее|развернуто)$/,'short',false,'Отключить короткие ответы'],
  [/^(?:показывай|выводи|давай|пиши) (?:всегда )?(?:(?:цифры|суммы|отчеты|ответы) )?(?:в таблице|таблицей|в виде таблицы|таблицами)$/,'tables',true,'Показывать суммы в таблице'],
  [/^(?:не показывай суммы в таблице|не надо таблиц|без таблиц|убери таблицы)$/,'tables',false,'Сбросить предпочтение таблиц'],
  [/^(?:не предлагай|хватит предлагать) (?:мне )?(?:чек|чеки)(?: после (?:платежа|оплаты))?$/,'receipt',false,'Не предлагать чек после платежа'],
  [/^предлагай (?:мне )?(?:чек|чеки)(?: после (?:платежа|оплаты))?$/,'receipt',true,'Предлагать чек после платежа'],
];
function clean(raw={}){
  const out={};
  for(const key of switches)if(raw?.[key]===true)out[key]=true;
  for(const [key,[lo,hi]] of Object.entries(limits)){
    const n=raw?.[key];
    if(Number.isSafeInteger(n)&&n>=lo&&n<=hi)out[key]=n;
  }
  if(typeof raw?.accountId==='string'&&raw.accountId.length<=150&&raw.accountId)out.accountId=raw.accountId;
  return out;
}
const dateOf=(value,today)=>{
  if(value==='сегодня')return today;
  if(value==='завтра')return addDays(today,1);
  const i=['воскресенье','понедельник','вторник','среду','четверг','пятницу','субботу'].indexOf(value);
  if(i>=0)return addDays(today,(i+7-new Date(today+'T12:00:00Z').getUTCDay())%7);
  const day=value.split('.').reverse().join('-');
  return isDay(day)&&day>=today?day:null;
};
function intent(text,today=mskDay()){
  const q=norm(text).replace(/[.!?]+$/,'').replace(/^запомни[, :]+(?:обычную )?наценку /,'запомни наценка ');
  if(q.length>320)return null;
  const style=q.replace(/^(?:нет|лучше|пожалуйста)[, ]+/, '').replace(/^(?:запомни|впредь|всегда|дальше)[, :]+/,'')
    .replace(/^(?:теперь |всегда )/,'').replace(/[, ]+пожалуйста$/,'');
  for(const [pattern,setting,value,label] of preferences){
    if(pattern.test(style))return {setting,value,label,preference:true};
  }
  if(/^(?:покажи )?(?:мои правила|мои наблюдения|мои автоматизации)$/.test(q))return {list:true};
  if(/^(?:следи за этим договором|сообщи,? когда (?:он |она )?(?:полностью )?(?:закроет долг|погасит долг)|сообщи о закрытии договора)$/.test(q))return {kind:'close'};
  if(/^сообщи,? если (?:он |клиент )?нарушит обещание$/.test(q))return {kind:'broken'};
  let m=q.match(/^напомни (?:мне )?проверить (?:оплату|платеж)(?: у)?(?: ([а-яa-zӏ -]+?))? (?:в |на )?(завтра|сегодня|понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье|\d{2}\.\d{2}\.\d{4})(?:[,.]? если он оплатит раньше,? напоминать не надо)?$/u);
  if(m)return {kind:'check',person:['в','на'].includes(m[1])?undefined:m[1],day:dateOf(m[2],today)};
  m=q.match(/^сообщи,? когда на счете(?: [«"]?(.+?)[»"]?)? (?:будет|накопится) ([\d ]+)(?: (тыс|тысяч|млн|миллион))?(?: руб(?:лей)?| ₽)?$/);
  if(m)return {kind:'target',account:m[1],amount:Number(m[2].replace(/ /g,''))*(m[3]?.startsWith('м')?1e6:m[3]?1000:1)};
  m=q.match(/^сообщи,? если в кассе (?:будет )?меньше ([\d ]+)(?: (тыс|тысяч|млн))?(?: руб(?:лей)?| ₽)?$/);
  if(m)return {setting:'minCash',value:Number(m[1].replace(/ /g,''))*(m[2]==='млн'?1e6:m[2]?1000:1),label:q};
  m=q.match(/^(?:напоминай|включи напоминание) о выплатах инвесторам (\d{1,2})(?: числа)?(?: каждого месяца)?$/);
  if(m)return {setting:'payoutDay',value:Number(m[1]),label:q};
  m=q.match(/^(включи|отключи|выключи) (еженедельный (?:анализ|отчет)|контроль обещаний|утреннюю сводку|проверку учета|короткие ответы|предложение чека)$/);
  if(m)return {setting:({'контроль обещаний':'promises','утреннюю сводку':'morningDigest','проверку учета':'anomalyAlerts','короткие ответы':'short','предложение чека':'receipt'})[m[2]]||'weekly',value:m[1]==='включи',label:q};
  m=q.match(/^запомни[, :] *(?:обычн(?:ый|ая) )?(срок|наценка|резерв|минимум кассы|день выплат) (?:на )?(\d+)(?:%| мес(?:яц(?:а|ев)?)?| руб(?:лей)?| ₽)?$/);
  if(m)return {setting:({'срок':'term','наценка':'markup','резерв':'reserve','минимум кассы':'minCash','день выплат':'payoutDay'})[m[1]],value:Number(m[2]),label:q};
  m=q.match(/^запомни[, :] *(?:основной )?счет [«"]?([^"»]+)[»"]?$/);
  if(m)return {setting:'accountId',account:m[1],label:q};
  if(/^(?:запомни|следи за|напомни (?:мне )?проверить оплату|сообщи,? когда на счете|сообщи,? если клиент нарушит)/.test(q))return {help:true};
  return null;
}
const watches=s=>Array.isArray(s?.agentWatches)?s.agentWatches:[];
const revision=s=>hash([clean(s?.rules),!!s?.morningDigest,!!s?.anomalyAlerts,watches(s).map(w=>w.id)]);
const prior=s=>(s.paymentPlan||[]).filter(p=>p.isPaid&&p.isRealPayment===true&&Number(p.amount)>0).map(p=>p.id);
const mainFields=['morningDigest','anomalyAlerts'];
const dataOf=async(pool,id,type)=> (await loadBusiness(pool,id,[type]))[type];
async function propose(pool,userId,request,context={}){
  const settings=(await pool.query('SELECT ai_settings FROM users WHERE id=$1',[userId])).rows[0]?.ai_settings||{};
  const current=watches(settings);
  if(request.list){
    const r=clean(settings.rules);
    const main=r.accountId&&(await dataOf(pool,userId,'accounts')).find(a=>a.id===r.accountId&&!a.isArchived);
    const rows=[
      ['Срок',r.term&&r.term+' мес.'],['Наценка',r.markup!=null&&r.markup+'%'],
      ['Основной счёт',r.accountId&&(main?.name||'Недоступен')],['Резерв',r.reserve!=null&&money(r.reserve)],
      ['Минимум кассы',r.minCash&&money(r.minCash)],['Выплаты инвесторам',r.payoutDay&&r.payoutDay+' числа'],
      ...[['Краткие ответы',r.short],['Суммы в таблице',r.tables],['Предлагать чек',r.receipt],['Итоги недели',r.weekly],['Контроль обещаний',r.promises],
        ['Утренняя сводка',settings.morningDigest],['Проверка учёта',settings.anomalyAlerts]].map(([key,on])=>[key,on&&'Да'])
    ].filter(([,value])=>value);
    return {info:['### Мои правила',rows.length?table(['Настройка','Значение'],rows):'Сохранённых правил нет.',
      ...current.map(w=>(w.finished?w.result:'В работе')+' · '+w.label),'Изменить условия можно в настройках агента.'].join('\n\n')};
  }
  if(request.help)return {info:'Укажите одно условие. Например, «Запомни наценку 30%» или «Напомни проверить оплату Иванова завтра».'};
  const args={version:revision(settings)};
  if(request.kind==='target'||request.setting==='accountId'){
    const all=(await dataOf(pool,userId,'accounts')).filter(x=>!x.isArchived);
    const matches=request.account?all.filter(a=>norm(a.name)===norm(request.account)):context.accountId?all.filter(a=>a.id===context.accountId):all;
    if(matches.length!==1)return {info:'Уточните название счёта. Например, «Сообщи, когда на счёте Касса будет 500 тысяч».'};
    const account=matches[0];
    args.accountId=account.id;
    if(request.setting)request={...request,value:account.id};
    else{
      if(!Number.isSafeInteger(request.amount)||request.amount<=0||request.amount>1e12)return {info:'Уточните сумму в рублях.'};
      args.watch={kind:'target',accountId:account.id,amount:request.amount,label:'«'+account.name+'» · остаток от '+money(request.amount)};
    }
  }
  if(request.setting){
    const {setting,value}=request;
    if(!mainFields.includes(setting)&&clean({[setting]:value})[setting]!==value&&!(switches.includes(setting)&&value===false))
      return {info:'Проверьте значение правила в настройках агента.'};
    return {args:{...args,setting,value},summary:request.label};
  }
  if(!args.watch){
    if(request.kind==='check'&&!request.day)return {info:'Укажите будущую дату в формате ДД.ММ.ГГГГ.'};
    const {customers,sales}=await loadBusiness(pool,userId,['customers','sales']);
    const words=norm(request.person).split(' ').filter(Boolean);
    const people=words.length?customers.filter(c=>words.every(w=>norm(c.name).split(' ').some(n=>n===w||n+'а'===w||n+'у'===w))):customers.filter(c=>c.id===context.customerId);
    const active=sales.filter(s=>s.type==='INSTALLMENT'&&s.status==='ACTIVE'&&s.remainingAmount>0&&s.customerId===people[0]?.id&&
       (words.length||!context.contractId||s.id===context.contractId));
    if(people.length!==1||active.length!==1)return {info:'Откройте нужный договор и выберите «Следить» или повторите запрос из его карточки. Наблюдение не создано.'};
    const s=active[0];
    const title=request.kind==='check'?'Проверить оплату '+request.day.split('-').reverse().join('.')+' · при поступлении закрыть автоматически':
      request.kind==='broken'?'Нарушение обещания':'Полное погашение';
    args.customerId=s.customerId;args.contractId=s.id;
    args.watch={kind:request.kind,day:request.day,saleId:s.id,customerId:s.customerId,label:[people[0].name,s.productName,title].join(' · ')};
  }
  return {args,summary:args.watch.label};
}
async function apply(pool,userId,args){
  const s=(await pool.query('SELECT ai_settings FROM users WHERE id=$1 AND ai_consent_at IS NOT NULL AND NOT COALESCE(blocked,false)',[userId])).rows[0]?.ai_settings;
  if(s===undefined||revision(s)!==args.version)return {ok:false,text:'Правила изменились. Подготовьте действие заново.'};
  if(args.accountId&&!(await dataOf(pool,userId,'accounts')).some(a=>a.id===args.accountId&&!a.isArchived))
    return {ok:false,text:'Счёт недоступен.'};
  let patch;
  if(args.setting)patch=mainFields.includes(args.setting)?{[args.setting]:args.value}:{rules:clean({...s?.rules,[args.setting]:args.value})};
  else{
    const list=watches(s).filter(w=>!w.finished);
    const w=args.watch;
    if(!w||list.length>=40||list.some(a=>a.kind===w.kind&&a.day===w.day&&a.saleId===w.saleId&&a.accountId===w.accountId&&a.amount===w.amount))
      return {ok:false,text:'Такое наблюдение уже есть или достигнут лимит в 40 наблюдений.'};
    const sale=w.saleId&&(await dataOf(pool,userId,'sales')).find(x=>x.id===w.saleId&&x.customerId===w.customerId&&x.status==='ACTIVE');
    if(w.saleId&&!sale)return {ok:false,text:'Договор недоступен.'};
    patch={agentWatches:[...list,{...w,id:randomUUID(),...(w.kind==='check'?{prior:prior(sale)}:{})}]};
  }
  const result=await pool.query("UPDATE users SET ai_settings=coalesce(ai_settings,'{}'::jsonb)||$2::jsonb WHERE id=$1 AND ai_settings IS NOT DISTINCT FROM $3::jsonb",[userId,JSON.stringify(patch),s&&JSON.stringify(s)]);
  return result.rowCount?{ok:true,text:args.setting?'Правило сохранено.':'Наблюдение включено.'}:{ok:false,text:'Данные изменились. Повторите настройку.'};
}


function evaluate(settings,data,commitments,today,hour){
  const rules=clean(settings.rules),sent={...settings.ruleSent},events=[];
  const scheduled=hour>=(settings.digestHour??9);
  const bySale=new Map(data.sales.map(s=>[s.id,s]));
  const accounts=data.accounts.filter(a=>!a.isArchived);
  const balances=accountBalances(accounts,data.sales,data.expenses,data.retailSales);
  const broken=new Set(commitments.filter(p=>{
    const sale=bySale.get(p.sale_id);
    return sale?.status==='ACTIVE'&&(!p.customer_id||sale.customerId===p.customer_id)&&promiseStatus(p,sale,today).status==='broken';
  }).map(p=>p.sale_id));
  const list=watches(settings).map(w=>{
    if(w.finished)return w;
    let result='',notify=false;
    if(w.kind==='target'){
      if(!Object.hasOwn(balances,w.accountId))result='Счёт недоступен';
      else if(balances[w.accountId]>=w.amount){result='Сумма достигнута';notify=true;}
    }else{
      const sale=bySale.get(w.saleId);
      if(!sale||sale.customerId!==w.customerId)result='Договор недоступен';
      else if(sale.status==='COMPLETED'||Number(sale.remainingAmount)===0){
        result='Договор погашен';notify=w.kind==='close';
      }else if(w.kind==='check'){
        if(prior(sale).some(id=>id&&!(w.prior||[]).includes(id)))result='Платёж поступил';
        else if(today>w.day||today===w.day&&scheduled){result='Проверьте оплату';notify=true;}
      }else if(w.kind==='broken'&&broken.has(w.saleId)){result='Обещание просрочено';notify=true;}
    }
    if(!result)return w;
    if(notify)events.push([result,w.label]);
    return {...w,finished:today,result};
  });
  const once=(key,period,title,text)=>{
    if(sent[key]===period)return;
    sent[key]=period;events.push([title,text]);
  };
  if(scheduled){
    const date=new Date(today+'T12:00:00Z');
    const month=today.slice(0,7),last=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();
    if(rules.weekly&&date.getUTCDay()===1&&sent.weekly!==today){
      const {report:{current:c,change}}=comparison(data,today,true);
      once('weekly',today,'Итоги недели','Поступления '+money(c.collected)+', прибыль '+money(c.profit)+' (изменение '+money(change.profit.delta)+'), договоров '+c.newContracts.count+'. Подробности — «Итоги недели» в чате.');
    }
    if(rules.promises&&broken.size)once('promises',today,'Проверьте обещания','Просрочено обещаний по договорам — '+broken.size+'. Подробности в «Мой день».');
    if(rules.payoutDay&&date.getUTCDate()===Math.min(last,rules.payoutDay))
      once('payout',month,'Выплаты инвесторам','Сегодня выбранный вами день выплат. Проверьте суммы в кассе.');
    const cash=Object.values(balances).reduce((sum,n)=>sum+n,0);
    if(rules.minCash&&accounts.length&&cash<rules.minCash)
      once('cash',today,'Касса ниже минимума','На активных счетах '+money(cash)+'. Ваш минимум — '+money(rules.minCash)+'.');
  }
  return {list,sent,events};
}
function createRuleMonitor({pool,createNotification,allowed}){
  let running=false;
  const promises=createPromises(pool);
  const tick=async(now=new Date())=>{
    if(running)return;
    running=true;
    try{
      const today=mskDay(now),hour=Number(now.toLocaleString('en-GB',{hour:'2-digit',hourCycle:'h23',timeZone:'Europe/Moscow'}));
      const owners=(await pool.query(`SELECT id,role,ai_settings FROM users WHERE ai_consent_at IS NOT NULL AND NOT COALESCE(blocked,false)
        AND (ai_settings->'rules' ?| ARRAY['weekly','minCash','payoutDay','promises']
          OR jsonb_path_exists(coalesce(ai_settings->'agentWatches','[]'::jsonb),'$[*] ? (!exists(@.finished))'))`)).rows;
      for(const user of owners){
        if(!allowed(user.role))continue;
        try{
          const original=user.ai_settings,r=clean(original.rules),active=watches(original).filter(w=>!w.finished);
          const scheduled=hour>=(original.digestHour??9);
          const week=scheduled&&r.weekly&&original.ruleSent?.weekly!==today&&new Date(today+'T12:00Z').getUTCDay()===1;
          const needPromises=scheduled&&r.promises&&original.ruleSent?.promises!==today||active.some(w=>w.kind==='broken');
          const cash=scheduled&&r.minCash&&original.ruleSent?.cash!==today||active.some(w=>w.kind==='target');
          if(!active.length&&!week&&!needPromises&&!cash&&!(scheduled&&r.payoutDay&&original.ruleSent?.payout!==today.slice(0,7)))continue;
          const targeted=active.length&&!cash&&!week&&!(scheduled&&r.promises&&original.ruleSent?.promises!==today);
          const types=[...(!targeted&&(cash||week||needPromises||active.length)?['sales']:[]),...(cash||week?['expenses']:[]),...(cash?['accounts','retailSales']:[]),...(week?['customers','investors','settings']:[])];
          const data={sales:[],accounts:[],expenses:[],retailSales:[],...await loadBusiness(pool,user.id,types)};
          if(targeted){
            const ids=active.map(w=>w.saleId).filter(Boolean);
            data.sales=(await pool.query("SELECT data FROM data_items WHERE user_id=$1 AND type='sales' AND id=ANY($2::text[])",[user.id,ids])).rows.map(row=>row.data);
          }
          const check=evaluate(original,data,needPromises?await promises.list(user.id):[],today,hour);
          if(!check.events.length&&hash(watches(original))===hash(check.list))continue;
          // Сравниваем прежние настройки перед захватом события. Два процесса не дублируют уведомления.
          const claim=await pool.query(`UPDATE users SET ai_settings=ai_settings||$2::jsonb
            WHERE id=$1 AND ai_settings=$3 AND ai_consent_at IS NOT NULL AND NOT COALESCE(blocked,false)`,
            [user.id,JSON.stringify({agentWatches:check.list,ruleSent:check.sent}),JSON.stringify(original)]);
          if(claim.rowCount)for(const [title,body] of check.events)
            await createNotification(user.id,'AI_DIGEST',title,body,{url:'/app?open=ai',reason:'agent_rule'});
        }catch(e){console.error('AI rule check:',e.code||e.name);}
      }
    }finally{running=false;}
  };
  return {tick,start(){const timer=setInterval(()=>tick().catch(e=>console.error('AI rules:',e.code||e.name)),15*60000);timer.unref();return ()=>clearInterval(timer);}};
}
module.exports={intent,clean,propose,apply,watches,prior,evaluate,createRuleMonitor};
