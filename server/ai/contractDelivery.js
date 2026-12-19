// Отправка договора из чата. В запросе может быть имя для поиска, но не адрес
// доставки. Выбор действует только в следующей реплике той же серверной ветки.
const {randomUUID}=require('node:crypto');
const {normalizePhone}=require('../phone-utils');
const {hash}=require('./canonical');
const {mskDay}=require('./collections');
const id=()=> 'act_'+randomUUID();
const compact=s=>String(s||'').replace(/[\r\n\t|<>*[\]]/g,' ').replace(/\s+/g,' ').trim().slice(0,96);
const norm=s=>String(s||'').toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ').trim().replace(/[.!?]+$/,'');
const reply=(text,extra={})=>({reply:text,actions:[],...extra});
const expired='Выбор устарел. Укажите клиента заново. Договор не отправлен.';
const changed='Договор или данные клиента изменились. Запросите договор заново. Ничего не отправлено.';
const offline='Договор не отправлен. Подключите WhatsApp в разделе «Настройки → Интеграции».';
const validPhone=value=>{
  if(!/^[+\d() .-]+$/.test(String(value||'').trim()))return null;
  const phone=normalizePhone(String(value)).phone;
  return phone && !/(\d)\1{8}/.test(phone) ? phone : null;
};
const keyFor=c=>hash([c.id,c.name||'',c.phone||null]);
const revision=(s,c)=>hash([s,c]);
const date=s=>{try{return mskDay(s.startDate).split('-').reverse().join('.');}catch{return '';}};
const details=s=>[s.startDate&&date(s),Number.isFinite(+s.totalAmount)?Number(s.totalAmount).toLocaleString('ru-RU')+' ₽':null,
  s.status==='ACTIVE'?'Активен':['COMPLETED','CLOSED'].includes(s.status)?'Закрыт':s.status==='DEFAULTED'?'Просрочен':null].filter(Boolean).join(' · ');
async function lookup(pool,userId,saleId) {
  const row=(await pool.query(`SELECT s.data AS sale,c.data AS customer FROM data_items s JOIN data_items c
    ON c.user_id=s.user_id AND c.type='customers' AND c.id=s.data->>'customerId'
    WHERE s.user_id=$1 AND s.type='sales' AND s.id=$2`,[userId,saleId])).rows[0];
  if(!row || row.sale?.status==='DRAFT' || row.sale?.id!==saleId || !row.customer?.id || row.sale.customerId!==row.customer.id ||
    String(row.customer.id).startsWith('system_'))return null;
  return row;
}
async function verify(pool,userId,action){
  if(action?.boundReceipt)return require('./paymentTask').verifyReceipt(pool,userId,action);
  if(!action?.binding || action.doc!=='contract' || action.kind!=='send_doc')return null;
  const row=await lookup(pool,userId,action.saleId);
  if(!row || revision(row.sale,row.customer)!==action.binding || !validPhone(row.customer.phone))return null;
  return row;
}
function card(sale,customer,auto=false){
  if(!sale || sale.status==='DRAFT' || !customer?.id || sale.customerId!==customer.id)return null;
  const phone=validPhone(customer.phone);
  if(!phone)return null;
  return {id:id(),kind:'send_doc',doc:'contract',saleId:sale.id,binding:revision(sale,customer),auto,
    title:'Договор в WhatsApp',summary:[compact(customer.name)+' · •••• '+phone.slice(-4),
      compact(sale.productName)||'Договор',details(sale)].filter(Boolean).join('\n')};
}

const sendVerb='(?:отправь(?:те)?|отправить|вышли(?:те)?|скинь(?:те)?|перешли(?:те)?|пришли(?:те)?)';
function intent(input){
  const q=norm(input).replace(/[, ]*пожалуйста[, ]*/gu,' ').trim().replace(/^можешь /,'');
  if(q.length>240 || !/(?:^| )договор(?:а|ы)?(?: |$)/u.test(q) || !new RegExp('^'+sendVerb+' ').test(q))return null;
  if(/на подпись|подписа(ть|ние)|ссылк|чек|оформи|создай|составь|прими |платеж|запиши |напомни |удали /u.test(q))return null;
  const body=q.replace(new RegExp('^'+sendVerb+' '),'').replace(/(?:^| )(?:в |на |через )?(?:whats\s*app|ва[тц]с?а[пб]+|вотсап|ватсапп|pdf|пдф)(?= |$)/gu,' ').replace(/\s+/g,' ').trim();
  if(/(?:^| )(?:не|нет|всем|всех|мне|поручителю|другому|другой|все|им|обоим|или|и|на номер)(?: |$)/u.test(body))return {blocked:true};
  const part=body.match(/^договор(?: (.+))?$/u) || body.match(/^(.+) договор$/u);
  if(!part)return {blocked:true};
  const who=(part[1]||'').replace(/^(?:для клиента |для |клиенту |клиента |по клиенту )/,'').trim();
  return {who:['','клиенту','ему','ей','этому клиенту','этому покупателю'].includes(who)?'':who};
}
function validQuery(q){
  return !!q && (/^[\p{L}][\p{L}'-]*(?: [\p{L}][\p{L}'-]*){0,4}$/u.test(q) &&
    q.length>=2 && q.length<=94 && !/(?:^| )(?:на|по|другой|в|и|отправь|мне|для|всем|не|без|вместо|покажи|расходы|прибыль|отмена|стоп|добавь|удали|прими|сравни|чек|привет|нет|да|когда|сколько|почему|зачем|что|где|как|какой|кто|у|он|она|его|ее|долг|платеж|платежи|просрочка|остаток|история|рассрочки|отчет|проверь|поступления|получено|итоги)(?: |$)/.test(q))
    || !!validPhone(q);
}
function askChoice(kind,items,extra={},offset=0){
  const token=randomUUID();
  const displayed=items.slice(offset,offset+6);
  const options=displayed.map(({label,description},i)=>({label,description,ref:`docpick:${token}:${i}`}));
  const next=offset+displayed.length<items.length;
  if(next)options.push({label:'Ещё договоры',ref:`docpick:${token}:next`});
  const text=kind==='customers'?'Кому отправить договор?':`Какой договор отправить? Клиент — ${extra.name}.`;
  return reply(text,{actions:[{id:id(),kind:'choices',title:text,options}],
    ...(kind==='sales'?{clientContext:{customerId:extra.customerId}}:{}),
    documentContext:{kind,token,options:displayed.map(({id,key,label})=>({id,key,label})),offset,next,...extra}});
}
const queryPrompt=()=>reply('Кому отправить договор? Напишите имя клиента или его телефон из карточки.',{documentContext:{kind:'name'}});
async function handle({text,previousTurn,screen,mode,disabled,userId,pool,assistant,canWrite,signal}){
  const marker=text.match(/\[docpick:([a-f0-9-]+):(\d+|next)\]\s*$/);
  // Имя и название товара в подписи кнопки — данные, даже если выглядят как команда.
  const command=marker?null:intent(text);
  const prev=previousTurn?.document;
  const q=norm(text);
  const fresh=previousTurn?.at<=Date.now()+1000 && Date.now()-previousTurn.at<10*60*1000;
  const ref=previousTurn?.documentStatus;
  if(!ref && /^(?:а )?(?:ты )?(?:отправил[аи]? договор|договор (?:ушел|отправлен|доставлен|дошел)|(?:ушел|дошел|отправлен|доставлен)(?: ли)? договор|статус отправки договора|(?:он|она|клиент) получил[а]? договор)$/.test(q))
    return reply('В этом диалоге не удалось подтвердить отправку договора. Проверьте карточку отправки или чат клиента в WhatsApp.');
  if(ref && /^(?:а )?(?:ты )?(?:отправил(?:а|и)?(?: договор)?|договор (?:ушел|отправлен|доставлен|дошел)|(?:ушел|дошел|отправлен|доставлен)(?: ли)? договор|(?:проверить|проверь) отправку|статус отправки(?: договора)?|(?:он|она|клиент) получил[а]?(?: договор)?|(?:ему|ей|клиенту) пришел(?: договор)?|получилось отправить|доставлено|сейчас|теперь)$/.test(q)){
    if(!fresh || !Number.isFinite(ref.at) || ref.at>Date.now()+1000 || Date.now()-ref.at>=10*60*1000)
      return reply('Срок проверки в чате истёк. Проверьте результат в карточке отправки или в WhatsApp.');
    const status=previousTurn.contractStatus;
    const client=previousTurn.client;
    if(screen && !(screen.kind==='sales' && screen.id===ref.saleId && screen.customerId===client?.customerId ||
      screen.kind==='customers' && screen.id===client?.customerId))
      return reply('Предыдущая отправка не относится к выбранной карточке. Проверьте статус в чате клиента.');
    const context={documentStatusContext:ref,...(client?.customerId && client.contractId===ref.saleId
      ? {clientContext:{customerId:client.customerId,contractId:ref.saleId}}:{})};
    if(!status)return reply('Договор ещё не отправлен. Проверьте получателя и нажмите «Отправить» в карточке.',context);
    if(status.status==='done' && status.result?.ok===true && !status.result.queued)
      return reply('WhatsApp подтвердил отправку договора. Получение и прочтение клиентом не проверялись.',context);
    if(status.status==='running'||status.result?.queued){
      const message=status.result?.queued?'Договор в очереди WhatsApp.':'Договор отправляется.';
      return reply(message+' Подтверждения пока нет. Повторять отправку не нужно.',{
        ...context,actions:[{id:id(),kind:'choices',title:'Статус договора',options:[{label:'Проверить отправку'}]}]});
    }
    return reply(status.result?.text || 'Подтверждения пока нет. Проверьте статус в карточке, не отправляйте повторно.',context);
  }
  if(!marker && fresh && prev && /^(?:отмена|отмени|стоп|не надо|не отправляй(?: договор)?)$/.test(q))
    return reply('Выбор отменён. Договор не отправлен.');
  if(!command&&!marker&&!prev)return null;
  if(!marker && !command && prev?.kind==='name' && require('./clientQuestions').readQuestion(q))return null;
  if(command && require('./language').clarify(text))return reply('Договор не отправлен. Уточните команду и имя клиента.');
  let customerId,customerKey,saleId,saleKey,query,offset=0,exact=false;
  if(marker){
    if(!fresh||marker[1]!==prev?.token)return reply(expired);
    if(marker[2]==='next' && prev.next && prev.kind==='sales')offset=prev.offset+6;
    else if(!prev.options?.[Number(marker[2])])return reply(expired);
  }else if(!command && !fresh)return null;
  if(command?.blocked)return reply('Договор можно отправить одному клиенту на номер из его карточки. Укажите имя клиента.');
  if(command){
    query=command.who;
    if(!query && screen?.kind==='sales' && screen.id)saleId=screen.id;
    if(!query)customerId=screen?.kind==='customers'?screen.id:screen?.customerId || (fresh && !previousTurn?.previousDocument ? previousTurn?.client?.customerId:null);
    if(!query&&!customerId&&!saleId)return queryPrompt();
  }else if(prev?.kind==='name' && validQuery(q))query=q;
  else if(prev?.options){
    const ordinal=['первый','второй','третий','четвертый','пятый','шестой'].indexOf(q.replace(/ договор$/,''));
    const matches=prev.options.filter(o=>norm(o.label).replace(/^\d+\. /,'')===q);
    const index=ordinal>=0?ordinal:/^\d{1,5}$/.test(q)?Number(q)-1-(prev.offset||0):-1;
    const pick=marker?prev.options[Number(marker[2])]:index>=0?prev.options[index]:matches.length===1?matches[0]:null;
    if(!pick && !marker && (matches.length>1 || ordinal>=0 || /^\d+$/.test(q)))
      return reply('Выберите один из предложенных вариантов. Договор не отправлен.',{documentContext:prev});
    if(!pick&&!offset)return marker?reply(expired):null;
    if(prev.kind==='customers'){customerId=pick.id;customerKey=pick.key;}
    else {customerId=prev.customerId;customerKey=prev.customerKey;saleId=pick?.id;saleKey=pick?.key;}
  }else return marker?reply(expired):null;
  if(disabled.has('send_document') || disabled.has('customer_overview') || !await canWrite())return reply('Договор не отправлен. Проверьте доступ к агенту и WhatsApp на вашем тарифе.');
  const raw=(await pool.query('SELECT whatsapp_settings FROM users WHERE id=$1',[userId])).rows[0]?.whatsapp_settings;
  const settings=typeof raw==='string'?JSON.parse(raw):raw;
  if(!settings?.enabled)return reply(offline,{actions:[{id:id(),kind:'open_view',view:'whatsapp',title:'Подключить WhatsApp',summary:'Настройки → Интеграции'}]});
  if(query){
    if(!validQuery(query))return queryPrompt();
    const result=JSON.parse(await assistant.customerOverview(userId,{query},null,{contactsOnly:true}));
    const candidates=result.count?result.customers:result.suggestions||[];
    const matches=validPhone(query)?candidates.filter(c=>validPhone(c.phone)===validPhone(query)):candidates;
    if(!matches.length)return reply('Клиент не найден. Проверьте имя или номер в карточке. Договор не отправлен.');
    if(matches.length>6)return reply('Слишком много совпадений. Уточните ФИО или номер клиента.',{documentContext:{kind:'name'}});
    if(!result.count||matches.length>1)return askChoice('customers',matches.map(c=>({
      id:c.id,key:keyFor(c),label:compact(c.name)||'Клиент',description:validPhone(c.phone)?'Телефон •••• '+validPhone(c.phone).slice(-4):'Без телефона'
    })));
    const c=matches[0];customerId=c.id;customerKey=keyFor(c);
    exact=!!command && (validPhone(query)?validPhone(query)===validPhone(c.phone):query.includes(' ') && norm(c.name)===query);
  }
  if(command && saleId){
    const current=await lookup(pool,userId,saleId);
    if(!current || customerId && customerId!==current.customer.id)return reply(changed);
    customerId=current.customer.id;
    saleId=undefined;
  }
  if(!customerId||String(customerId).startsWith('system_'))return reply('Клиент недоступен. Договор не отправлен.');
  const c=(await pool.query("SELECT data FROM data_items WHERE user_id=$1 AND type='customers' AND id=$2",[userId,customerId])).rows[0]?.data;
  if(c?.id!==customerId||customerKey&&keyFor(c)!==customerKey)return reply(changed);
  if(!validPhone(c.phone))return reply('Договор не отправлен. Проверьте телефон в карточке клиента.');
  const sales=(await pool.query(`SELECT id,data FROM data_items WHERE user_id=$1 AND type='sales'
    AND data->>'customerId'=$2 ORDER BY data->>'startDate' DESC,id`,[userId,customerId])).rows
    .filter(r=>r.id===r.data.id && r.data.status!=='DRAFT').map(r=>r.data);
  if(!sales.length)return reply('У клиента нет договоров. Отправлять нечего.');
  if(!saleId && (sales.length>1 || offset)){
    if(offset>=sales.length)return reply(changed);
    return askChoice('sales',sales.map((s,i)=>({id:s.id,key:revision(s,c),
      label:`${i+1}. ${compact(s.productName)||'Договор'}`,description:details(s)})),
      {customerId,customerKey:keyFor(c),name:compact(c.name)},offset);
  }
  const sale=saleId?sales.find(s=>s.id===saleId):sales[0];
  if(!sale || saleKey && revision(sale,c)!==saleKey || signal?.aborted)return reply(changed);
  // Для совпадения по части имени, склонению или контексту всегда показываем адресата.
  let auto=mode==='auto' && exact && !screen && sales.length===1;
  let note='Проверьте договор и получателя. Для отправки нажмите «Отправить».';
  if(auto){
    const previous=(await pool.query(`SELECT status,result FROM ai_client_actions
      WHERE user_id=$1 AND kind='send_doc' AND payload->>'doc'='contract' AND payload->>'saleId'=$2
        AND status IN ('running','uncertain','done') AND created_at>NOW()-INTERVAL '15 minutes'
      ORDER BY created_at DESC LIMIT 1`,[userId,sale.id])).rows[0];
    if(previous?.status==='running' || previous?.result?.queued)
      return reply('Договор уже в обработке. Проверьте статус предыдущей отправки в чате. Повторно ничего не отправлено.');
    if(previous || previousTurn?.previousDocument===sale.id){
      auto=false;
      if(previous)note='Этот договор уже запрашивали недавно. Сначала проверьте чат клиента. Повторная отправка только по кнопке.';
    }
  }
  return reply(auto?'Готовлю PDF. Результат отправки появится в карточке.':note,
    {actions:[card(sale,c,auto)],clientContext:{customerId,contractId:sale.id}});
}
module.exports={handle,intent,card,lookup,verify,validPhone,changed,offline};
