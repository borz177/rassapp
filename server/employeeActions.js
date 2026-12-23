const { randomUUID, createHash } = require('node:crypto');
const { isDeepStrictEqual: same } = require('node:util');
const { employeeRights } = require('../shared/employeeAccess.js');
const { reconcileSalePaymentPlan } = require('../shared/salePlan.js');
const { paid } = require('./employeePolicy');
const fail = (msg, status = 403) => {
  throw Object.assign(new Error(msg), { status });
};
const fingerprint = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
async function ensure(db) {
  await db.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS employee_session integer NOT NULL DEFAULT 0;
    CREATE TABLE IF NOT EXISTS employee_events (
      id text PRIMARY KEY,owner_id text NOT NULL,employee_id text NOT NULL,kind text NOT NULL,
      details jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
    CREATE INDEX IF NOT EXISTS employee_events_owner ON employee_events(owner_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS employee_requests (
      id text PRIMARY KEY,owner_id text NOT NULL,employee_id text NOT NULL,kind text NOT NULL,
      payload jsonb NOT NULL,details jsonb NOT NULL,version text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(owner_id,employee_id,version));
    CREATE TABLE IF NOT EXISTS employee_uploads (
      url text PRIMARY KEY,owner_id text NOT NULL,employee_id text NOT NULL);
  `);
}
const labels = {
  name: 'Имя',
  phone: 'Телефон',
  totalAmount: 'Сумма',
  downPayment: 'Взнос',
  remainingAmount: 'Остаток',
  amount: 'Сумма',
  productName: 'Товар',
  title: 'Название',
  quantity: 'Количество',
  stock: 'Остаток',
  price: 'Цена',
  date: 'Дата',
  isDone: 'Выполнено',
  installments: 'Срок',
  buyPrice: 'Закуп',
  status: 'Статус',
  guarantorName: 'Поручитель',
  secondGuarantorName: 'Второй поручитель',
};
function details(type, old, next) {
  const item = next || old;
  const changes =
    old && next
      ? Object.keys(labels)
          .filter((k) => !same(old[k], next[k]))
          .map((k) => [labels[k], old[k] ?? null, next[k] ?? null])
      : [];
  const previous = new Set(paid(old).map((p) => p.id));
  const added = type === 'sales' ? paid(next).filter((p) => !previous.has(p.id)) : [];
  return {
    type,
    itemId: item.id,
    accountId: item.accountId,
    title: String(item.name || item.productName || item.title || item.docNumber || '').slice(0, 120),
    amount: added.length
      ? added.reduce((total, p) => total + p.amount, 0)
      : (item.amount ?? item.totalAmount ?? item.total),
    changes,
  };
}
async function log(db, user, kind, info) {
  if (user.role !== 'employee') return;
  await db.query('INSERT INTO employee_events(id,owner_id,employee_id,kind,details) VALUES($1,$2,$3,$4,$5)', [
    randomUUID(),
    user.managerId,
    user.id,
    kind,
    info,
  ]);
}
function createActions({ db, policy, pools, getSubscriptionState, getInvestorLimitState, notify }) {
  const run = async (user, input, pending) => {
    const owner = user.managerId;
    if ((await getSubscriptionState(owner)).expired) fail('Продлите подписку.');
    const access = await policy.profile(user, true);
    if (!access) fail('Сотрудник заблокирован или доступ изменён.');
    const r = employeeRights(access.permissions);
    const kind = input.kind;
    if (!['deleteContract', 'reverse', 'expense'].includes(kind)) fail('Выберите операцию.', 400);
    const id = input.id;
    if (typeof id !== 'string' || !id || id.length > 200) fail('Проверьте запись.', 400);
    const expense = kind === 'expense',
      deleting = kind === 'deleteContract';
    const type = expense ? 'expenses' : 'sales';
    const old = (
      await db.query('SELECT data FROM data_items WHERE user_id=$1 AND id=$2 AND type=$3 FOR UPDATE', [owner, id, type])
    ).rows[0]?.data;
    if (expense ? !!old : !old) fail('Запись изменилась. Обновите данные.', 409);
    let next = null,
      amount,
      needsApproval;
    if (expense) {
      const { accountId, title, category, date, description, fromProfit } = input;
      if (
        !r.expense ||
        !r.expenseLimit ||
        input.amount < r.expenseLimit ||
        !Number.isFinite(input.amount) ||
        typeof title !== 'string' ||
        !title.trim() ||
        typeof category !== 'string' ||
        !Number.isFinite(Date.parse(date))
      )
        fail('Проверьте расход.');
      amount = input.amount;
      next = {
        id,
        userId: owner,
        createdByUserId: user.id,
        accountId,
        title,
        amount,
        category,
        date,
        description: description || '',
        fromProfit: !!fromProfit,
        ...(input.profitSource ? { profitSource: input.profitSource } : {}),
      };
      needsApproval = true;
    } else {
      if (old.type !== 'INSTALLMENT') fail('Выберите рассрочку.');
      if (deleting) {
        if (
          !r.deleteContract ||
          paid(old).length ||
          old.partnerDebtPaidAmount > 0 ||
          old.stockItems?.length ||
          old.productId
        )
          fail('Договор с оплатами или отгрузкой должен проверить владелец.');
        amount = old.totalAmount;
        needsApproval = r.approveDelete;
      } else {
        const payment = paid(old).find((p) => p.id === input.paymentId);
        if (!r.reverse || !payment) fail('Платёж недоступен.');
        amount = payment.amount;
        next = {
          ...reconcileSalePaymentPlan({ ...old, paymentPlan: old.paymentPlan.filter((p) => p.id !== input.paymentId) }),
          status: 'ACTIVE',
        };
        needsApproval = r.approveReverse;
      }
    }
    const check = await policy.check({
      user,
      type,
      itemId: id,
      item: expense ? next : old,
      isDelete: deleting,
      purpose: expense ? undefined : deleting ? 'delete' : 'reverse',
      approved: true,
    });
    if (!check.ok) fail(check.body.msg, check.status);
    const accounts = [(old || next).accountId, ...(old?.funding || []).map((f) => f.accountId)];
    const { lockedAccountIds = [] } = await getInvestorLimitState(owner);
    if (accounts.some((a) => lockedAccountIds.includes(a))) fail('Счёт недоступен по тарифу.');
    const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 200) : '';
    if (!expense && !reason) fail('Укажите причину.', 400);
    const info = {
      ...details(type, old, next),
      amount,
      reason,
      accountId: accounts[0],
      date: next?.date,
      category: next?.category,
      fromProfit: next?.fromProfit,
      profitSource: next?.profitSource,
    };
    const version = fingerprint([kind, old, expense ? next : null, input.paymentId || null, user.employeeSession || 0]);
    if (pending && pending.version !== version) fail('Запись изменилась. Отклоните запрос и создайте новый.', 409);
    if (needsApproval && !pending) {
      const result = await db.query(
        `INSERT INTO employee_requests(id,owner_id,employee_id,kind,payload,details,version)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(owner_id,employee_id,version) DO NOTHING`,
        [
          randomUUID(),
          owner,
          user.id,
          kind,
          { ...(expense ? next : { id, paymentId: input.paymentId }), kind, reason },
          info,
          version,
        ]
      );
      if (result.rowCount) {
        await log(db, user, 'request', { ...info, requested: kind });
        await notify(owner, 'TASK_DONE', 'Нужно подтверждение', 'Откройте раздел «Сотрудники».', { view: 'EMPLOYEES' });
      }
      return { pending: true };
    }
    await pools.guardWrite(owner, type, next, old, deleting);
    if (deleting) {
      // Связанные расходы меняются в одной транзакции с договором.
      for (const accountId of new Set(accounts)) {
        const purchaseId = 'exp_sale_' + id + (accountId === old.accountId ? '' : '__' + accountId);
        const purchase = (
          await db.query("SELECT data FROM data_items WHERE user_id=$1 AND id=$2 AND type='expenses'", [
            owner,
            purchaseId,
          ])
        ).rows[0]?.data;
        if (purchase) {
          if (purchase.accountId !== accountId) fail('Проверьте счёт закупки.', 409);
          await pools.guardWrite(owner, 'expenses', null, purchase, true);
          await db.query("DELETE FROM data_items WHERE user_id=$1 AND id=$2 AND type='expenses'", [owner, purchaseId]);
        }
      }
      const { fundingPieces } = await import('../shared/funding.js');
      for (const part of fundingPieces(old)) {
        if (!(part.downPayment > 0)) continue;
        const refund = {
          id: 'refund_' + randomUUID(),
          userId: owner,
          accountId: part.accountId,
          createdByUserId: user.id,
          title: 'Возврат: ' + old.productName,
          amount: part.downPayment,
          category: 'Возврат клиенту',
          date: new Date().toISOString(),
          isRefund: true,
        };
        await pools.guardWrite(owner, 'expenses', refund, null);
        await db.query("INSERT INTO data_items(id,user_id,type,data,updated_at) VALUES($1,$2,'expenses',$3,NOW())", [
          refund.id,
          owner,
          refund,
        ]);
      }
      await db.query("DELETE FROM data_items WHERE id=$1 AND user_id=$2 AND type='sales'", [id, owner]);
    } else if (expense) {
      await db.query("INSERT INTO data_items(id,user_id,type,data,updated_at) VALUES($1,$2,'expenses',$3,NOW())", [
        id,
        owner,
        next,
      ]);
    } else {
      await db.query("UPDATE data_items SET data=$3,updated_at=now() WHERE user_id=$1 AND id=$2 AND type='sales'", [
        owner,
        id,
        next,
      ]);
    }
    await log(db, user, kind, { ...info, approved: !!pending });
    return { success: true };
  };
  const handle = async (req, res) => {
    const actor = req.user;
    const owner = actor.role === 'employee' ? actor.managerId : actor.id;
    try {
      if (req.method === 'GET') {
        if (!['manager', 'admin'].includes(actor.role)) fail('Доступно владельцу.');
        const staff = req.query.employeeId || null;
        const requests = await db.query(
          'SELECT id,employee_id,kind,details,created_at FROM employee_requests WHERE owner_id=$1 AND ($2::text IS NULL OR employee_id=$2) ORDER BY created_at DESC',
          [owner, staff]
        );
        const events = await db.query(
          'SELECT id,employee_id,kind,details,created_at FROM employee_events WHERE owner_id=$1 AND ($2::text IS NULL OR employee_id=$2) ORDER BY created_at DESC,id DESC LIMIT 100',
          [owner, staff]
        );
        return res.json({ requests: requests.rows, events: events.rows });
      }
      if (actor.role === 'employee') return res.json(await run(actor, req.body));
      if (!['manager', 'admin'].includes(actor.role)) fail('Доступно владельцу.');
      const { kind, id } = req.body;
      if (kind === 'suspend' || kind === 'resume') {
        const result = await db.query(
          "UPDATE users SET blocked=$1,employee_session=employee_session+1 WHERE id=$2 AND manager_id=$3 AND role='employee'",
          [kind === 'suspend', id, owner]
        );
        if (!result.rowCount) fail('Сотрудник не найден.', 404);
        await log(db, { role: 'employee', id, managerId: owner }, kind, {});
        return res.json({ success: true });
      }
      if (!['approve', 'reject'].includes(kind)) fail('Выберите действие.');
      const request = (
        await db.query('SELECT * FROM employee_requests WHERE id=$1 AND owner_id=$2 FOR UPDATE', [id, owner])
      ).rows[0];
      if (!request) fail('Запрос уже обработан.', 409);
      const session = (
        await db.query("SELECT employee_session FROM users WHERE manager_id=$1 AND id=$2 AND role='employee'", [
          owner,
          request.employee_id,
        ])
      ).rows[0];
      const employee = {
        role: 'employee',
        id: request.employee_id,
        managerId: owner,
        employeeSession: session?.employee_session,
      };
      if (kind === 'approve') {
        if (!session) fail('Сотрудник удалён.');
        await run(employee, request.payload, request);
      } else await log(db, employee, 'reject', { ...request.details, requested: request.kind });
      await db.query('DELETE FROM employee_requests WHERE owner_id=$1 AND id=$2', [owner, id]);
      if (session)
        await notify(
          employee.id,
          'TASK_DONE',
          kind === 'approve' ? 'Запрос одобрен' : 'Запрос отклонён',
          request.details.title || 'Операция по договору'
        );
      res.json({ success: true });
    } catch (e) {
      res.status(e.status || 500).json({ msg: e.status ? e.message : 'Операция не выполнена. Обновите данные.' });
      if (!e.status) console.error('Employee action:', e.message);
    }
  };
  return { handle, run };
}
module.exports = { ensure, createActions, log, details };
