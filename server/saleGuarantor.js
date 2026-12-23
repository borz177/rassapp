const normalization = import('../shared/saleGuarantor.js');
function createGuarantorHandler({pool, getTargetUserId, canAccessUserData, getSubscriptionState, checkEmployeeWriteAccess}) {
  return async (req, res) => {
    let client;
    try {
      const owner = getTargetUserId(req.user);
      if (!owner || req.user.role === 'investor' || !canAccessUserData(req.user, owner)) return res.status(403).json({msg:'Нет доступа к изменению договора.'});
      if ((await getSubscriptionState(owner)).expired) return res.status(403).json({code:'SUBSCRIPTION_EXPIRED',msg:'Срок действия подписки истёк.'});
      let patch;
      try { patch = (await normalization).normalizeGuarantor(req.body); }
      catch (error) { return res.status(400).json({msg:error.message}); }
      client = await pool.connect();
      await client.query('BEGIN');
      const current = (await client.query("SELECT data FROM data_items WHERE id=$1 AND user_id=$2 AND type='sales' FOR UPDATE",[req.params.id,owner])).rows[0]?.data;
      if (!current || current.status === 'DELETED') {
        await client.query('ROLLBACK');
        return res.status(404).json({msg:'Договор не найден.'});
      }
      const access = await checkEmployeeWriteAccess({user:req.user,type:'sales',itemId:req.params.id,accountId:current.accountId,isDelete:false,item:current,purpose:'guarantor'});
      if (!access.ok) {
        await client.query('ROLLBACK');
        return res.status(access.status).json(access.body);
      }
      // Частичный UPDATE под блокировкой: ни старый снимок договора, ни график
      // с устройства не могут заменить актуальные платежи на сервере.
      const saved = (await client.query("UPDATE data_items SET data=data || $3::jsonb, updated_at=NOW() WHERE id=$1 AND user_id=$2 AND type='sales' RETURNING data",[req.params.id,owner,JSON.stringify(patch)])).rows[0]?.data;
      if (!saved) throw new Error('Договор не сохранён.');
      if(req.user.role==='employee') {
        const actions=require('./employeeActions');
        await actions.log(client,req.user,'edit',actions.details('sales',current,saved));
      }
      await client.query('COMMIT');
      return res.json(req.user.role==='employee'?require('./employeePolicy').employeeView('sales',saved,access.permissions):saved);
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(()=>{});
      console.error('Guarantor update failed:',error.message);
      return res.status(500).json({msg:'Не удалось сохранить поручителя. Повторите ещё раз.'});
    } finally { client?.release(); }
  };
}
module.exports = {createGuarantorHandler};
