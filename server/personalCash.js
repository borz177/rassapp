const domain = require('./api/domain');
const personal = import('../shared/personalCash.js');
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

async function applyCashEntry({ pool, getSubscriptionState, getInvestorLimitState }, user, body) {
  if (!['manager', 'admin'].includes(user.role)) fail(403, 'Доступно владельцу счёта.');
  const { accountId, destinationId, amount, kind, requestId, revision } = body || {};
  if (!['TRANSFER','REINVEST'].includes(kind) || !accountId || typeof accountId !== 'string'
    || typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestId)
    || (kind === 'TRANSFER' ? typeof destinationId !== 'string' || !destinationId || destinationId === accountId : destinationId != null)
    || !Number.isFinite(amount) || amount <= 0 || !Number.isSafeInteger(Math.round(amount * 100))
    || Math.round(amount * 100) / 100 !== amount) fail(400, 'Проверьте счета и сумму.');
  const owner = user.id;
  const [{ isPersonalCashAccount, personalProfitLimit }, sub, limits] = await Promise.all([
    personal, getSubscriptionState(owner), getInvestorLimitState(owner), domain.ready,
  ]);
  if (sub.expired) fail(403, 'Срок действия подписки истёк.');
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query("SET LOCAL lock_timeout='10s'");
    const current = (await db.query('SELECT role,blocked FROM users WHERE id=$1 FOR UPDATE', [owner])).rows[0];
    if (!current || current.blocked || !['manager','admin'].includes(current.role)) fail(403, 'Нет доступа к счёту.');
    const rows = (await db.query(`SELECT type,data FROM data_items WHERE user_id=$1
      AND type IN ('accounts','partnerships','sales','expenses','retailSales','settings') ORDER BY id FOR UPDATE`, [owner])).rows;
    const list = type => rows.filter(r => r.type === type).map(r => r.data);
    const accounts = list('accounts');
    const pick = id => {
      const a = accounts.find(a => a.id === id);
      if (!isPersonalCashAccount(a) || limits.lockedAccountIds.includes(id)
        || list('partnerships').some(p => p.accountId === id)) fail(403, 'Выберите личный счёт.');
      return a;
    };
    const source = pick(accountId), target = destinationId ? pick(destinationId) : null;
    const changed = target ? [source, target] : [source];
    const previous = accounts.flatMap(a => (a.cashEntries || []).filter(e => e.id === requestId).map(e => ({ a, e })));
    if (previous.length) {
      if (!previous.some(({a,e}) => a.id === accountId && e.kind === (target ? 'OUT' : 'REINVEST')
        && e.amount === amount && e.peerId === destinationId)) fail(409, 'Повторный запрос отличается от первого.');
    } else {
      if ((source.cashEntries?.length || 0) !== revision) fail(409, 'Остаток изменился. Обновите данные.');
      const sales = list('sales'), expenses = list('expenses');
      const limit = target ? domain.accountBalances([source], sales, expenses, list('retailSales'))[accountId]
        : personalProfitLimit(source, domain.expandFundedSales(sales), expenses, !!list('settings')[0]?.profitFromPaymentsOnly);
      if (!Number.isFinite(limit) || Math.round(amount * 100) > Math.round(limit * 100)) fail(409, target ? 'На счёте недостаточно денег.' : 'Недостаточно прибыли. Обновите данные.');
      const entry = { id: requestId, date: new Date().toISOString(), amount };
      for (const account of changed) {
        const side = !target ? { kind } : account === source
          ? { kind: 'OUT', peerId: target.id } : { kind: 'IN', peerId: source.id };
        account.cashEntries = [...(account.cashEntries || []), { ...entry, ...side }];
        const result = await db.query(`UPDATE data_items SET data=$3,updated_at=NOW()
          WHERE user_id=$1 AND type='accounts' AND data->>'id'=$2`, [owner, account.id, JSON.stringify(account)]);
        if (result.rowCount !== 1) fail(409, 'Счёт изменился. Обновите данные.');
      }
    }
    await db.query('COMMIT');
    return { accounts: changed };
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { db.release(); }
}
function registerCashRoutes(app, deps) {
  require('./investorCash').registerInvestorCash(app,deps);
  app.post('/api/cash/reinvestments/cancel',deps.auth,async(req,res)=>{
    try{res.json(await require('./reinvestmentUndo').cancelCashReinvestment(deps,req.user,req.body));}
    catch(e){res.status(e.status||503).json({msg:e.status?e.message:'Не удалось отменить реинвестицию. Повторите запрос.'});}
  });
  app.post('/api/cash/entries', deps.auth, async (req,res) => {
    try { res.json(await applyCashEntry(deps, req.user, req.body)); }
    catch (e) { res.status(e.status || 503).json({msg:e.status ? e.message : 'Не удалось подтвердить операцию. Повторите запрос.'}); }
  });
}
module.exports = { applyCashEntry, registerCashRoutes };
