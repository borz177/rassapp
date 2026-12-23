const shared = import('../shared/customerRecords.js');
const fail = (status, message) => Object.assign(new Error(message), { status });

function createCustomerRecordHandlers({pool, getTargetUserId, canAccessUserData, getSubscriptionState, filterDataForEmployee, logEmployee}) {
  const access = async (client, user, customerId, saleId, action) => {
    const owner = getTargetUserId(user);
    if (!owner || !['admin','manager','employee'].includes(user.role) || !canAccessUserData(user, owner)) throw fail(403,'Нет доступа к истории общения.');
    if ((await getSubscriptionState(owner)).expired) throw fail(403,'Срок действия подписки истёк.');
    let data = { customers:[], sales:[], accounts:[] };
    const result = user.role==='employee'
      ? await client.query("SELECT type,data FROM data_items WHERE user_id=$1 AND type=ANY($2)", [owner,['customers','sales','accounts']])
      : await client.query("SELECT type,data FROM data_items WHERE user_id=$1 AND ((type='customers' AND id=$2) OR (type='sales' AND id=$3))",[owner,customerId,saleId||null]);
    for (const row of result.rows) data[row.type].push(row.data);
    let actor;
    if (user.role === 'employee') {
      actor = (await client.query('SELECT name,permissions,allowed_investor_ids,full_access_investor_ids FROM users WHERE id=$1',[user.id])).rows[0];
      if (!actor) throw fail(403,'Профиль сотрудника не найден.');
      const parse = (value, fallback) => typeof value === 'string' ? JSON.parse(value) : value || fallback;
      const perms = parse(actor.permissions, {});
      if (!(action==='delete' ? perms.canDelete : perms.canCreate)) throw fail(403,'Нет прав на это действие.');
      data = filterDataForEmployee(data,parse(actor.allowed_investor_ids,[]),parse(actor.full_access_investor_ids,[]),user.id,perms);
    } else {
      actor = (await client.query('SELECT name FROM users WHERE id=$1',[user.id])).rows[0];
    }
    const customer = data.customers.find(c=>c.id===customerId);
    if (!customer) throw fail(404,'Клиент не найден или недоступен.');
    const sale = saleId ? data.sales.find(s=>s.id===saleId&&s.customerId===customerId) : null;
    if (saleId && !sale) throw fail(404,'Договор не найден или недоступен.');
    return {owner, actorName:actor?.name || 'Пользователь', sale};
  };
  const execute = fn => async (req,res) => {
    let client;
    try { client=await pool.connect();await client.query('BEGIN');const value=await fn(req,client);await client.query('COMMIT');res.json(value); }
    catch(e){if(client)await client.query('ROLLBACK').catch(()=>{});if(!e.status)console.error('Customer record:',e.message);res.status(e.status||500).json({code:e.code,msg:e.status?e.message:'Не удалось сохранить запись. Попробуйте ещё раз.'});}
    finally{client?.release();}
  };
  return {
    save: execute(async(req,client)=>{
      const input=req.body;
      if (!input || Array.isArray(input) || typeof input.id!=='string' || !/^[\w-]{8,100}$/.test(input.id) || typeof input.customerId!=='string' || !input.customerId || input.customerId.length>200 || (input.saleId!=null && (typeof input.saleId!=='string'||input.saleId.length>200))) throw fail(400,'Проверьте данные записи.');
      let content;try{content=(await shared).customerRecordContent(input);}catch(e){throw fail(400,e.message);}
      const saleId=input.saleId||undefined;
      if(content.outcome==='PROMISE'&&!saleId)throw fail(400,'Выберите договор.');
      const {owner,actorName,sale}=await access(client,req.user,input.customerId,saleId,'create');
      if(input.createdAt!=null&&(typeof input.createdAt!=='string'||input.createdAt.length>64))throw fail(400,'Проверьте дату записи.');
      const createdAt=new Date(input.createdAt||Date.now());
      if (!Number.isFinite(createdAt.getTime()) || createdAt.getTime()>Date.now()+300000 || createdAt.getTime()<0) throw fail(400,'Проверьте дату записи.');
      const record={id:input.id,userId:owner,customerId:input.customerId,...(saleId?{saleId,saleTitle:sale.productName||'Договор'}:{}),...content,createdAt:createdAt.toISOString(),createdByUserId:req.user.id,createdByName:actorName};
      if(content.outcome==='PROMISE'){
        if(sale.type!=='INSTALLMENT'||sale.status!=='ACTIVE'||!(sale.remainingAmount>=content.amount)){
          // После первой успешной записи остаток мог измениться до повтора.
          const prior=await client.query("SELECT 1 FROM data_items WHERE user_id=$1 AND id=$2 AND type='customerRecords'",[owner,record.id]);
          if(!prior.rowCount)throw fail(400,'Проверьте договор и остаток долга.');
        }
        // Оплаты, уже проведённые в день разговора, не выполняют новое обещание.
        const {mskDay}=require('./ai/collections');
        const day=mskDay(createdAt);
        record.priorPaymentIds=(sale.paymentPlan||[]).filter(p=>p.isPaid&&p.isRealPayment&&mskDay(p.actualDate||p.date)===day).map(p=>p.id);
      }
      const inserted=await client.query("INSERT INTO data_items(id,user_id,type,data,updated_at) VALUES($1,$2,'customerRecords',$3,NOW()) ON CONFLICT(id) DO NOTHING RETURNING data",[record.id,owner,JSON.stringify(record)]);
      if (inserted.rows.length) {
        await logEmployee?.(client,req.user,'create',{type:'customerRecords',itemId:record.id,title:record.saleTitle});
        return inserted.rows[0].data;
      }
      const existing=(await client.query("SELECT data FROM data_items WHERE id=$1 AND user_id=$2 AND type='customerRecords'",[record.id,owner])).rows[0]?.data;
      // Повтор после обрыва связи возвращает ту же запись, не создавая дубль.
      if (!existing || existing.createdByUserId!==req.user.id || existing.customerId!==record.customerId || (existing.saleId||'')!==(saleId||'') || ['kind','text','outcome','amount','dueDate'].some(key=>existing[key]!==content[key])) throw Object.assign(fail(409,'Запись с этим идентификатором уже существует.'),{code:'ID_TAKEN'});
      return existing;
    }),
    remove: execute(async(req,client)=>{
      const owner=getTargetUserId(req.user);
      if (!owner || !['admin','manager','employee'].includes(req.user.role) || !canAccessUserData(req.user,owner)) throw fail(403,'Нет доступа к истории общения.');
      const existing=(await client.query("SELECT data FROM data_items WHERE id=$1 AND user_id=$2 AND type='customerRecords' FOR UPDATE",[req.params.id,owner])).rows[0]?.data;
      if (!existing) return {success:true,id:req.params.id};
      await access(client,req.user,existing.customerId,existing.saleId,'delete');
      if(req.user.role==='employee'&&existing.createdByUserId!==req.user.id)throw fail(403,'Можно удалить только свою запись.');
      await client.query("DELETE FROM data_items WHERE id=$1 AND user_id=$2 AND type='customerRecords'",[req.params.id,owner]);
      await logEmployee?.(client,req.user,'delete',{type:'customerRecords',itemId:existing.id,title:existing.saleTitle});
      return {success:true,id:req.params.id};
    }),
  };
}
module.exports={createCustomerRecordHandlers};
