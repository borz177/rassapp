// Публиковать результат отправки может только сервер, получивший ответ транспорта.
const delivery=require('./contractDelivery');
const failure=text=>({ok:false,text});
const unknown=()=>({ok:false,uncertain:true,text:'WhatsApp не подтвердил отправку договора. Проверьте чат клиента перед повторной отправкой.'});
const reasonText=reason=>{
  const text=String(reason||'');
  if(/нет WhatsApp|не зарегистрирован/i.test(text))return 'У номера клиента нет WhatsApp.';
  if(/лимит/i.test(text))return 'Исчерпан лимит отправки WhatsApp.';
  if(/изменил|устарел/i.test(text))return 'Данные изменились. Проверьте карточку клиента.';
  if(/ист[её]к срок/i.test(text))return 'Время ожидания истекло. Проверьте подключение WhatsApp.';
  if(/отключ|выключ|подключен|доступ|Green API/i.test(text))return 'Проверьте подключение и доступ к WhatsApp в настройках.';
  return 'WhatsApp отклонил отправку. Проверьте подключение и номер клиента.';
};
function outcome(r){
  if(r?.unknown || r?.state==='unknown')return unknown();
  if(r?.queued)return {ok:true,queued:true,text:'Договор в очереди WhatsApp. Отправка ещё не подтверждена.'};
  if(r?.state==='sent'||r?.ok===true)return {ok:true,text:'Договор отправлен в WhatsApp.'};
  if(!r || r.ok!==false && !['failed','skipped'].includes(r.state))return unknown();
  return failure('Договор не отправлен. '+reasonText(r.reason));
}
async function record(pool,userId,id,result,receipt=false){
  if(receipt)result={...result,text:result.text.replace(/Договор/g,'Чек').replace(/договора/g,'чека')};
  const status=result.ok?'done':result.uncertain?'uncertain':'failed';
  const saved=await pool.query(`UPDATE ai_client_actions SET status=$3,result=$4,updated_at=NOW()
    WHERE user_id=$1 AND id=$2 AND kind='send_doc' AND (payload->>'doc'='contract' OR payload->>'boundReceipt'='true')
    AND (status='running' OR (result->>'queued'='true' AND $5) OR (status='uncertain' AND $5)) RETURNING result`,
    [userId,id,status,JSON.stringify(result),!result.queued&&!result.uncertain]);
  if(saved.rowCount)return saved.rows[0].result;
  return (await pool.query('SELECT result FROM ai_client_actions WHERE user_id=$1 AND id=$2',[userId,id])).rows[0]?.result || unknown();
}
async function send({pool,wa,userId,id,base64,fileName}){
  const lock=await pool.query(`UPDATE ai_client_actions SET payload=payload||'{"dispatching":true}'::jsonb
    WHERE user_id=$1 AND id=$2 AND status='running' AND kind='send_doc'
    AND (payload->>'doc'='contract' OR payload->>'boundReceipt'='true') AND payload ? 'binding' AND NOT payload ? 'dispatching'
    AND created_at>NOW()-INTERVAL '5 minutes' RETURNING payload`,[userId,id]);
  if(!lock.rowCount)return (await pool.query("SELECT result FROM ai_client_actions WHERE user_id=$1 AND id=$2 AND kind='send_doc'",[userId,id])).rows[0]?.result || unknown();
  const action=lock.rows[0].payload;
  const save=result=>record(pool,userId,id,result,action.boundReceipt);
  let attempted=false;
  try {
    if(typeof base64!=='string'||base64.length>24*1024*1024||!base64.startsWith('JVBERi0')||!/^[a-zA-Z0-9+/]+={0,2}$/.test(base64))
      return save(failure('Не удалось подготовить PDF. Договор не отправлен.'));
    const raw=(await pool.query('SELECT whatsapp_settings FROM users WHERE id=$1',[userId])).rows[0]?.whatsapp_settings;
    const settings=typeof raw==='string'?JSON.parse(raw):raw;
    if(!settings?.enabled || !await wa.isConfigured(userId,settings))return save(failure(delivery.offline));
    const state=await wa.getState(userId,settings);
    if(state!=='authorized')return save(failure(state==='reconnecting'||!state
      ? 'Договор не отправлен. Нет связи с WhatsApp. Проверьте подключение и повторите запрос.'
      : delivery.offline));
    const row=await delivery.verify(pool,userId,action);
    if(!row)return save(failure(delivery.changed));
    const filename=typeof fileName==='string' && /^[\p{L}\d ._()№-]{1,110}\.pdf$/iu.test(fileName)?fileName:'Договор.pdf';
    attempted=true;
    const response=await wa.sendDocument(userId,delivery.validPhone(row.customer.phone),base64,filename,'application/pdf',{
      operationKey:'ai-contract:'+id,settings,agentContract:{id,kind:action.kind,doc:action.doc,saleId:action.saleId,binding:action.binding,
        ...(action.boundReceipt?{boundReceipt:true,dependsOn:action.dependsOn}:{})},
      expiresAt:new Date(Date.now()+5*60_000),
    });
    return save(outcome(response));
  }catch{
    return save(attempted?unknown():failure('Договор не отправлен. Не удалось проверить данные и соединение с WhatsApp.'));
  }
}
module.exports={send,record,outcome};
