// Обещания клиентов заплатить («обещал 10 000 до пятницы»): записывает агент,
// очередь взыскания и утренняя сводка показывают, сдержано ли. Сдержано или нет —
// не хранится, а считается по платежам договора (collections.promiseStatus):
// платёж могут провести и руками в приложении.
//
// Своя таблица, а не data_items: приложению эти записи не нужны, и новый тип
// данных потребовал бы сборки iOS и desktop.

function combine(chat,records){
  const newest=new Map();
  const manual=records.filter(r=>r.outcome==='PROMISE'&&r.saleId).map(r=>({
    id:r.id,sale_id:r.saleId,customer_id:r.customerId,amount:r.amount,created_at:r.createdAt,
    due_date:r.dueDate,status:'active',priorPaymentIds:r.priorPaymentIds
  }));
  for(const p of [...chat,...manual]){
    if(p.status!=='active'||!p.sale_id||!p.due_date||!(p.amount>0))continue;
    const prev=newest.get(p.sale_id);
    if(!prev||Date.parse(p.created_at)>=Date.parse(prev.created_at))newest.set(p.sale_id,p);
  }
  return [...newest.values()];
}
const createPromises = (pool) => {
  let initialized;
  const ready = () => initialized ||= pool.query(`
    CREATE TABLE IF NOT EXISTS ai_payment_promises (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, sale_id TEXT NOT NULL, customer_id TEXT,
      amount NUMERIC NOT NULL, due_date TEXT NOT NULL, note TEXT,
      status TEXT NOT NULL DEFAULT 'active', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE ai_payment_promises ADD COLUMN IF NOT EXISTS prior_payment_ids JSONB;
    CREATE INDEX IF NOT EXISTS ai_payment_promises_owner ON ai_payment_promises(user_id, due_date);
  `).catch(e => { initialized = null; throw e; });

  const add = async (userId, { saleId, customerId, amount, dueDate, note, priorPaymentIds=[] }) => {
    await ready();
    const id = `prm_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    await pool.query(`INSERT INTO ai_payment_promises(id,user_id,sale_id,customer_id,amount,due_date,note,prior_payment_ids) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, userId, saleId, customerId || null, amount, dueDate, note || null, JSON.stringify(priorPaymentIds)]);
    return id;
  };
  const remove = async (userId, id) => {
    await ready();
    return (await pool.query('DELETE FROM ai_payment_promises WHERE user_id=$1 AND id=$2', [userId, id])).rowCount > 0;
  };
  // Свежие обещания (последние 120 дней): старше — уже не про текущую просрочку
  const list = async (userId,records) => {
    await ready();
    const chat=(await pool.query(`SELECT id, sale_id, customer_id, amount::float AS amount, due_date, note, status, created_at,prior_payment_ids AS "priorPaymentIds"
      FROM ai_payment_promises WHERE user_id=$1 AND created_at > NOW() - INTERVAL '120 days' ORDER BY created_at`, [userId])).rows;
    const manual=records??(await pool.query("SELECT data FROM data_items WHERE user_id=$1 AND type='customerRecords' AND data->>'outcome'='PROMISE'",[userId])).rows.map(r=>r.data);
    return combine(chat,manual);
  };
  return { ready, add, remove, list };
};

module.exports = { createPromises,combine };
