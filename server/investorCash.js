const domain = require('./api/domain');
const profit = import('../shared/profit.js');
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const cents = n => Math.round(n * 100);
const validAmount = n => Number.isFinite(n) && n > 0 && Number.isSafeInteger(cents(n)) && cents(n) / 100 === n;

// В одной транзакции сохраняются запись счёта и датированное изменение вклада.
// Денежных поступлений и расходов здесь нет.
function capitalize(account, investor, source, amount, date, id, month) {
  const entry = { id, date, amount, kind: 'REINVEST', ...(month ? { month } : {}) };
  if (source === 'investor') {
    entry.investorId = investor.id;
    const periods = investor.investmentPeriods?.length ? investor.investmentPeriods : [{
      id: 'legacy', joinedDate: investor.joinedDate, leftPoolDate: investor.leftPoolDate, initialAmount: investor.initialAmount,
    }];
    const period = periods.find(p => Date.parse(p.joinedDate) <= Date.parse(date)
      && (!p.leftPoolDate || Date.parse(p.leftPoolDate) > Date.parse(date)));
    if (!period) fail(409, 'На эту дату у инвестора нет действующего вклада.');
    period.capitalChanges = [...(period.capitalChanges || []), { id: 'cap_' + id, sourceId: id, date, delta: amount }];
    period.initialAmount = (cents(period.initialAmount || 0) + cents(amount)) / 100;
    investor.investmentPeriods = periods;
    investor.initialAmount = (cents(investor.initialAmount || 0) + cents(amount)) / 100;
  }
  account.cashEntries = [...(account.cashEntries || []), entry];
}

async function changeInvestorCash(deps, user, body, automatic = false) {
  const { accountId, investorId, kind, source, requestId, amount, revision, planId } = body || {};
  if (!['manager','admin'].includes(user.role)) fail(403, 'Доступно владельцу счёта.');
  if (!automatic && (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestId) ||
    (kind === 'MANUAL' ? !validAmount(amount) || !['investor','manager'].includes(source)
      : kind !== 'PLAN' || typeof body.investor !== 'boolean' || typeof body.manager !== 'boolean')))
    fail(400, 'Проверьте источник и сумму.');
  const owner = user.id;
  const [P, sub, limits] = await Promise.all([profit, deps.getSubscriptionState(owner), deps.getInvestorLimitState(owner), domain.ready]);
  if (sub.expired || limits.lockedAccountIds.includes(accountId)) fail(403, 'Счёт недоступен.');
  const db = await deps.pool.connect();
  try {
    await db.query('BEGIN');
    await db.query("SET LOCAL lock_timeout='10s'");
    const current = (await db.query('SELECT role,blocked FROM users WHERE id=$1 FOR UPDATE',[owner])).rows[0];
    if (!current || current.blocked || !['manager','admin'].includes(current.role)) fail(403,'Нет доступа к счёту.');
    const rows = (await db.query(`SELECT type,data FROM data_items WHERE user_id=$1 AND type IN
      ('accounts','investors','partnerships','settings','sales','expenses') ORDER BY id FOR UPDATE`,[owner])).rows;
    const list = type => rows.filter(r => r.type === type).map(r => r.data);
    const accounts = list('accounts');
    const a = accounts.find(x => x.id === accountId);
    const i = list('investors').find(x => x.id === investorId);
    if (!P.isInvestorCash(a) || a.isArchived || !i || a.ownerId !== i.id ||
        list('partnerships').some(p => p.accountId === a.id)) fail(403, 'Выберите отдельный счёт инвестора.');
    if (limits.lockedIds?.includes(i.id)) fail(403,'Инвестор сверх лимита.');
    const linked = accounts.some(x => x.id !== a.id && (x.poolMemberIds?.includes(i.id) || x.ownerId === i.id));
    const now = deps.now ? deps.now() : Date.now();
    const month = P.poolMonth(now);
    const plan = a.reinvestPlan;
    const sales = domain.expandFundedSales(list('sales')), expenses = list('expenses');
    const balance = (to,from) => P.investorCashProfit(a,i,sales,expenses,!!list('settings')[0]?.profitFromPaymentsOnly,to,from);
    const initialCount = a.cashEntries?.length || 0;
    if (automatic && (!plan || plan.month >= month || !(plan.manager || plan.investor))) {
      await db.query('COMMIT');
      return {accounts:[a],investors:[i]};
    }
    const previous = !automatic && a.cashEntries?.find(r=>r.id===requestId);
    if (previous || (!automatic && plan?.id === requestId)) {
      const same = previous ? kind === 'MANUAL' && previous.amount === amount && source === (previous.investorId ? 'investor' : 'manager')
        : kind === 'PLAN' && plan.manager === body.manager && plan.investor === body.investor;
      if (!same) fail(409,'Запрос уже исполнен с другими параметрами.');
    } else {
      if (!automatic && (initialCount !== revision || (plan?.id || '') !== planId))
        fail(409,'Данные счёта изменились. Обновите данные.');
      // Месяц закрывается по Москве, включая пропущенные месяцы после простоя.
      // Поздние выплаты тоже ограничивают доступную сумму при догоняющем расчёте.
      if (plan && (plan.manager || plan.investor)) {
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(plan.month)) fail(409,'Проверьте настройки автоперевода.');
        while (plan.month < month) {
          const next = P.nextPoolMonth(plan.month), end = P.poolMonthStart(next) - 1;
          const net = balance(end, P.poolMonthStart(plan.month)), available = balance(end), today = balance(now);
          for (const side of ['manager','investor']) {
            if (!plan[side] || !P.isPoolMemberActiveAt(i,end) || (side === 'investor' && linked)) continue;
            const value = Math.min(net[side], available[side], today[side]);
            if (validAmount(value)) capitalize(a,i,side,value,new Date(end).toISOString(),
              'auto_' + a.id + '_' + plan.month + '_' + side,plan.month);
          }
          plan.month = next;
        }
      }
      if (!automatic) {
        if (linked && (source === 'investor' || body.investor)) fail(409,'Вклад связан с другим счётом или пулом.');
        if (kind === 'PLAN') {
          if ((body.investor || body.manager) && !P.isPoolMemberActiveAt(i,now))
            fail(409,'Нет действующего вклада.');
          a.reinvestPlan = { id:requestId, month, manager:body.manager, investor:body.investor };
        } else {
          if (!P.isPoolMemberActiveAt(i,now)) fail(409,'Нет действующего вклада.');
          const limit = balance(now)[source];
          if (!Number.isFinite(limit) || amount > limit) fail(409,'Недостаточно прибыли. Обновите данные.');
          capitalize(a,i,source,amount,new Date(now).toISOString(),requestId);
        }
      }
      const save = async (type,item) => {
        const result = await db.query(`UPDATE data_items SET data=$3,updated_at=NOW()
          WHERE user_id=$1 AND type=$2 AND data->>'id'=$4`,[owner,type,JSON.stringify(item),item.id]);
        if (result.rowCount !== 1) fail(409,'Данные изменились. Обновите данные.');
      };
      await save('accounts',a);
      if (a.cashEntries?.slice(initialCount).some(r=>r.investorId)) await save('investors',i);
    }
    await db.query('COMMIT');
    return { accounts:[a], investors:[i] };
  } catch (e) {
    await db.query('ROLLBACK').catch(()=>{});
    throw e;
  } finally { db.release(); }
}

async function settleInvestorCash(deps, owner = null) {
  const month = (await profit).poolMonth(deps.now ? deps.now() : Date.now());
  const pending = await deps.pool.query(`SELECT user_id, data->>'id' AS account, data->>'ownerId' AS investor
    FROM data_items WHERE type='accounts' AND ($1::text IS NULL OR user_id=$1)
    AND data->'reinvestPlan'->>'month' < $2 AND (data->'reinvestPlan'->>'manager'='true'
      OR data->'reinvestPlan'->>'investor'='true') AND data->>'isArchived' IS DISTINCT FROM 'true'`,[owner,month]);
  for (const row of pending.rows) {
    try {
      await changeInvestorCash(deps,{id:row.user_id,role:'manager'},{accountId:row.account,investorId:row.investor},true);
    } catch (e) {
      if (e.status !== 403) console.error('Ошибка реинвестирования',row.account,e.code || e.message);
    }
  }
}

function registerInvestorCash(app,deps) {
  app.post('/api/cash/investor',deps.auth,async (req,res)=>{
    try { res.json(await changeInvestorCash(deps,req.user,req.body)); }
    catch(e) { res.status(e.status || 503).json({msg:e.status ? e.message : 'Не удалось подтвердить операцию. Повторите запрос.'}); }
  });
}
module.exports = {changeInvestorCash, settleInvestorCash, registerInvestorCash};
