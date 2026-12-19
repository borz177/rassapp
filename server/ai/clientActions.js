// Операции, которые завершает приложение (PDF/форма), имеют отдельную квитанцию.
// Потерянный ответ не разрешает автоматически повторять отправку или создание.
const kinds = new Set(['contract_form','send_doc','delete_contract','reschedule']);
// И при повторном нажатии, и при загрузке истории показываем одну и ту же квитанцию.
function paymentReceiptState(id, entry) {
  const receipt = entry?.status === 'done' ? (entry.result?.queued ? 'queued' : 'done')
    : entry?.status === 'failed' ? 'error'
    : entry?.status === 'running' && Date.now() - new Date(entry.updated_at).getTime() < 120000 ? 'busy'
    : 'uncertain';
  return { receiptId: id, receipt, receiptResult: entry?.result?.text };
}
const createClientActions = pool => {
  let initialized;
  const ready = () => initialized ||= pool.query(`CREATE TABLE IF NOT EXISTS ai_client_actions(
    id TEXT PRIMARY KEY,user_id TEXT NOT NULL,kind TEXT NOT NULL,payload JSONB NOT NULL,status TEXT NOT NULL,
    result JSONB,created_at TIMESTAMPTZ DEFAULT NOW(),updated_at TIMESTAMPTZ DEFAULT NOW())`);
  const claimPaymentReceipt = async (userId, paymentId, retryAfter) => {
    await ready();
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      // Два устройства не должны создать две отправки. Блокировку отпускаем
      // до сборки PDF и обращения к WhatsApp. Срок отмены платежа не продлеваем.
      const payment = (await db.query(`SELECT id,payload,result,after_state,undo_data FROM ai_actions p
        WHERE user_id=$1 AND id=$2 AND status='done' AND result IS NOT NULL AND payload->>'tool'='create_payment'
          AND NOT EXISTS (SELECT 1 FROM ai_turns t, jsonb_array_elements(t.result->'actions') a
            WHERE t.user_id=p.user_id AND t.id=p.payload->>'turnId'
              AND a->>'kind'='send_doc' AND a->>'dependsOn'=p.id)
        FOR UPDATE`,
        [userId,paymentId])).rows[0];
      if (!payment) throw new Error('Платёж не найден или отменён. Чек не отправлен.');
      const id = payment.result?.receiptId;
      if (id) {
        const previous = (await db.query(`SELECT status,result,updated_at FROM ai_client_actions
          WHERE user_id=$1 AND id=$2 AND payload->>'dependsOn'=$3`, [userId,id,paymentId])).rows[0];
        // Повтор возможен только после явного отказа и с кнопки именно этой попытки.
        if (previous?.status !== 'failed' || retryAfter !== id) {
          await db.query('COMMIT');
          return { claimed:false, ...paymentReceiptState(id, previous) };
        }
      }
      const prepared = await require('./paymentTask').inlineReceipt(db,userId,payment);
      if (!prepared) throw new Error('Проверьте платёж, договор и номер клиента. Чек не отправлен.');
      const { card, document } = prepared;
      await db.query(`INSERT INTO ai_client_actions(id,user_id,kind,payload,status)
        VALUES($1,$2,'send_doc',$3,'running')`, [card.id,userId,JSON.stringify(card)]);
      await db.query(`UPDATE ai_actions SET result=result || jsonb_build_object('receiptId',$3::text)
        WHERE user_id=$1 AND id=$2`, [userId,paymentId,card.id]);
      await db.query('COMMIT');
      return { claimed:true, receiptId:card.id, document };
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    } finally { db.release(); }
  };
  const claim = async (userId,id,{cancelDocument=false,contractDelivery=true,receiptDelivery=false}={}) => {
    await ready();
    const previous = (await pool.query('SELECT status,result FROM ai_client_actions WHERE id=$1 AND user_id=$2',[id,userId])).rows[0];
    if (previous) return { claimed:false, result:previous.result ? {...previous.result,...(previous.status==='uncertain'?{uncertain:true}:{})} : { ok:false,uncertain:true,text:'Операция уже начата. Проверьте результат в приложении перед повтором.' } };
    const action = (await pool.query(`SELECT a AS action FROM ai_turns t CROSS JOIN LATERAL jsonb_array_elements(t.result->'actions') a
      WHERE t.user_id=$1 AND a->>'id'=$2 AND t.created_at>NOW()-INTERVAL '15 minutes' LIMIT 1`,[userId,id])).rows[0]?.action;
    if (!action || !kinds.has(action.kind) || (action.expiresAt && (!Number.isFinite(Date.parse(action.expiresAt)) || Date.parse(action.expiresAt)<=Date.now()))) throw new Error('Действие устарело. Подготовьте его заново.');
    let document;
    if(action.kind==='send_doc' && (action.doc==='contract'||action.boundReceipt && cancelDocument)){
      if(!contractDelivery)throw new Error('Обновите приложение для безопасной отправки договора. Документ не отправлен.');
      if(cancelDocument){
        const result={ok:false,cancelled:true,text:action.boundReceipt?'Отправка чека отменена.':'Отправка отменена. Договор не отправлен.'};
        const saved=await pool.query(`INSERT INTO ai_client_actions(id,user_id,kind,payload,status,result)
          VALUES($1,$2,'send_doc',$3,'cancelled',$4) ON CONFLICT DO NOTHING RETURNING id`,
          [id,userId,JSON.stringify(action),JSON.stringify(result)]);
        return {claimed:false,result:saved.rowCount?result:{ok:false,uncertain:true,text:'Операция уже начата. Проверьте статус в чате.'}};
      }
      const delivery=require('./contractDelivery');
      document=await delivery.verify(pool,userId,action);
      if(!document){
        const failed=await pool.query(`INSERT INTO ai_client_actions(id,user_id,kind,payload,status,result)
          VALUES($1,$2,'send_doc',$3,'failed',$4) ON CONFLICT DO NOTHING RETURNING id`,
          [id,userId,JSON.stringify(action),JSON.stringify({ok:false,text:delivery.changed})]);
        throw new Error(failed.rowCount?delivery.changed:'Действие уже начато. Проверьте статус отправки.');
      }
    }
    if(cancelDocument)throw new Error('Отмена недоступна.');
    if(action.boundReceipt){
      if(!receiptDelivery)throw new Error('Обновите приложение для безопасной отправки чека.');
      document=await require('./paymentTask').verifyReceipt(pool,userId,action);
      if(!document)throw new Error('Платёж, договор или получатель изменились. Чек не отправлен.');
    }
    if(action.kind==='send_doc'&&action.dependsOn&&!action.boundReceipt){
      const confirmed=(await pool.query("SELECT status,payload,after_state FROM ai_actions WHERE user_id=$1 AND id=$2",[userId,action.dependsOn])).rows[0];
      const args=confirmed?.payload?.args;
      if(confirmed?.status!=='done'||!(confirmed.payload.tool==='create_payment'&&args?.contractId===action.saleId||confirmed.payload.tool==='record_payments'&&args?.payments?.some(p=>p.contractId===action.saleId)))
        throw new Error('Для чека нужен подтверждённый платёж по этому договору.');
      const atPayment=confirmed.after_state?.rows?.find(r=>r.type==='sales'&&r.id===action.saleId);
      const sale=(await pool.query("SELECT data FROM data_items WHERE user_id=$1 AND type='sales' AND id=$2",[userId,action.saleId])).rows[0]?.data;
      if(!sale||!atPayment||require('./canonical').hash(sale)!==atPayment.hash)
        throw new Error('После платежа договор изменился. Проверьте историю платежей и запросите чек заново.');
    }
    const inserted = await pool.query("INSERT INTO ai_client_actions(id,user_id,kind,payload,status) VALUES($1,$2,$3,$4,'running') ON CONFLICT DO NOTHING RETURNING id",[id,userId,action.kind,JSON.stringify(require("./privateDraft").publicCopy(action))]);
    return { claimed:!!inserted.rowCount, ...(document && inserted.rowCount ? {document}:{}), ...(!inserted.rowCount ? { result:{ok:false,uncertain:true,text:'Действие уже выполняется на другом устройстве.'} } : {}) };
  };
  const finish = async (userId,id,input) => {
    await ready();
    const row = (await pool.query("SELECT * FROM ai_client_actions WHERE id=$1 AND user_id=$2 AND status='running'",[id,userId])).rows[0];
    if (!row) return;
    if(row.kind==='send_doc' && (row.payload?.doc==='contract'||row.payload?.boundReceipt) && row.payload.binding){
      // Старый клиент или потерянный ответ не могут объявить доставку успешной.
      if(row.payload.dispatching || input?.ok)return {ok:false,uncertain:true,text:'Проверьте результат отправки в WhatsApp.'};
      if(input?.refused===403||input?.refused===429){
        const reason=input.refused===429?'Достигнут лимит отправки. Повторите запрос позже.':'Проверьте доступ к WhatsApp.';
        return require('./contractOutbox').record(pool,userId,id,{ok:false,text:'Договор не отправлен. '+reason},row.payload.boundReceipt);
      }
      return require('./contractOutbox').record(pool,userId,id,{ok:false,text:row.payload.boundReceipt?'Чек не отправлен. Проверьте синхронизацию и повторите отправку чека.':'Договор не отправлен. Не удалось подготовить PDF. Проверьте синхронизацию и повторите запрос.'});
    }
    const result = { ok:input?.ok === true,text:String(input?.text || '').slice(0,1000) };
    if (row.kind === 'contract_form' && result.ok) {
      const sale = (await pool.query("SELECT data FROM data_items WHERE user_id=$1 AND type='sales' AND id=$2",[userId,String(input.saleId || '')])).rows[0]?.data;
      if (!sale) { result.ok=false; result.text='Договор пока не подтверждён сервером. Проверьте синхронизацию в приложении перед повтором.'; }
      else {require('./privateDraft').clear(userId);Object.assign(result,{saleId:sale.id,customerId:sale.customerId,number:sale.contractNumber,total:sale.totalAmount,monthly:input.monthly});}
    }
    if(row.kind==='send_doc'&&result.ok&&(input?.queued===true||/^Документ в очереди WhatsApp(?=[:\s]|$)/u.test(result.text)))result.queued=true;
    if(!result.ok)result.uncertain=true;
    await pool.query('UPDATE ai_client_actions SET status=$3,result=$4,updated_at=NOW() WHERE id=$1 AND user_id=$2 AND status=\'running\'',[id,userId,result.ok?'done':'uncertain',JSON.stringify(result)]);
    return result;
  };
  const list = async userId => { await ready(); return (await pool.query('SELECT * FROM ai_client_actions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100',[userId])).rows; };
  const forHistory = async (userId, ids) => {
    await ready();
    const entries = await pool.query('SELECT id,kind,status,result,updated_at FROM ai_client_actions WHERE user_id=$1 AND id=ANY($2::text[])',[userId,ids]);
    return new Map(entries.rows.map(entry => [entry.id,entry]));
  };
  return { ready,claim,claimPaymentReceipt,finish,list,forHistory };
};
module.exports = { createClientActions, paymentReceiptState };
