const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { employeeRights, employeeScope, filterDataForEmployee, employeeView } = require('../shared/employeeAccess.js');
const { createEmployeePolicy } = require('./employeePolicy');
const { reconcileSalePaymentPlan } = require('../shared/salePlan.js');
const { computeAccountBalances } = require('../shared/accountBalances.js');
const actions = require('./employeeActions');
const connectionString = process.env.POOL_TEST_DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5434/finuchet';
assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(connectionString).hostname));
const schema = 'team_' + randomUUID().replaceAll('-', '');
const raw = new Pool({ connectionString });
const db = new Pool({ connectionString, options: '-c search_path=' + schema });
const user = { id: 'staff', managerId: 'owner', role: 'employee' };
const owner = { id: 'owner', role: 'manager' };
const accounts = [
  { id: 'm', type: 'MAIN' },
  { id: 'office', type: 'CUSTOM' },
  { id: 'p', type: 'POOL', poolMemberIds: ['i'] },
  { id: 'a', type: 'INVESTOR', ownerId: 'i' },
];
const sale = reconcileSalePaymentPlan({
  id: 's',
  userId: 'owner',
  createdByUserId: 'staff',
  productName: 'Стол',
  accountId: 'm',
  type: 'INSTALLMENT',
  status: 'ACTIVE',
  customerId: 'c',
  buyPrice: 900,
  totalAmount: 1200,
  downPayment: 200,
  startDate: '2026-03-01',
  installments: 2,
  paymentPlan: [],
  guarantorPassportNumber: 'demo',
});
const client = {
  id: 'c',
  name: 'Клиент',
  createdByUserId: 'staff',
  passportNumber: 'demo',
  documents: [{ fileUrl: '/uploads/documents/demo' }],
};
const other = { ...sale, id: 'other', createdByUserId: 'owner', customerId: 'c2' };
const payment = {
  id: 'paid',
  saleId: 's',
  amount: 250,
  date: '2026-04-04',
  isPaid: true,
  isRealPayment: true,
  recordedByUserId: 'wrong',
};
const policy = createEmployeePolicy(db, (_, id) => id);
const service = actions.createActions({
  db,
  policy,
  pools: { guardWrite: async () => {} },
  getSubscriptionState: async () => ({}),
  getInvestorLimitState: async () => ({}),
  notify: async () => {},
});
const put = (type, item) =>
  db.query(
    "INSERT INTO data_items(id,user_id,type,data) VALUES($1,'owner',$2,$3) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
    [item.id, type, item]
  );
const get = async (id) => (await db.query('SELECT data FROM data_items WHERE id=$1', [id])).rows[0]?.data;
const rights = (p = {}, full = [], allowed = ['MAIN_ACCOUNT']) =>
  db.query("UPDATE users SET permissions=$1,allowed_investor_ids=$2,full_access_investor_ids=$3 WHERE id='staff'", [
    { version: 2, ...p },
    JSON.stringify(allowed),
    JSON.stringify(full),
  ]);
const check = (type, item, isDelete = false) =>
  policy.check({ user, type, itemId: item.id, item: structuredClone(item), isDelete });
const call = async (body, actor = owner) => {
  const response = {
    code: 200,
    status(c) {
      this.code = c;
      return this;
    },
    json(data) {
      this.body = data;
    },
  };
  await service.handle({ method: 'POST', body, user: actor }, response);
  return response;
};
const pending = async () => (await db.query('SELECT * FROM employee_requests')).rows;
before(async () => {
  await raw.query('CREATE SCHEMA ' + schema);
  await db.query(
    'CREATE TABLE users(id text PRIMARY KEY,role text,manager_id text,blocked boolean DEFAULT false,permissions jsonb,allowed_investor_ids jsonb,full_access_investor_ids jsonb);CREATE TABLE data_items(id text PRIMARY KEY,user_id text,type text,data jsonb,updated_at timestamptz DEFAULT now())'
  );
  await actions.ensure(db);
});
after(async () => {
  await db.end();
  await raw.query('DROP SCHEMA ' + schema + ' CASCADE');
  await raw.end();
});
beforeEach(async () => {
  await db.query(
    "TRUNCATE users,data_items,employee_events,employee_requests;INSERT INTO users(id,role,manager_id) VALUES('staff','employee','owner'),('owner','manager',NULL)"
  );
  for (const a of accounts) await put('accounts', a);
  await put('sales', sale);
  await put('sales', other);
  await put('customers', client);
  await put('customers', { id: 'c2', createdByUserId: 'owner' });
  await rights();
});
test('старые настройки не расширяют доступ, пулы и отдельные счета независимы', () => {
  assert.equal(employeeRights({ canCreate: true }).collect, false);
  assert.equal(employeeRights({ canEdit: true }).collect, true);
  assert.equal(employeeRights({ canEdit: true }).reverse, false);
  const old = employeeScope(accounts, ['MAIN_ACCOUNT', 'i'], ['i'], 'staff', {});
  assert.deepEqual([...old.levels.values()], [1, 0, 2, 2]);
  const scope = employeeScope(accounts, ['MAIN_ACCOUNT', 'i', 'ACCOUNT:p'], ['i', 'ACCOUNT:office'], 'staff', {
    version: 2,
  });
  assert.deepEqual([...scope.levels.values()], [1, 0, 1, 2]);
  assert.equal(scope.visible(other), false);
  assert.equal(scope.visible({ ...other, accountId: 'a' }), true);
  assert.equal(scope.writable({ ...other, funding: [{ accountId: 'office' }] }), false);
});
test('без счетов и магазина нет данных клиентов, поставщиков, настроек интеграций и товаров', () => {
  const data = filterDataForEmployee(
    {
      accounts,
      sales: [sale],
      customers: [client],
      products: [{}],
      suppliers: [{}],
      partnerships: [{}],
      settings: { whatsapp: { apiTokenInstance: 'test' }, sellerSignature: 'test' },
    },
    [],
    [],
    'staff',
    { version: 2 }
  );
  for (const key of ['accounts', 'sales', 'customers', 'products', 'suppliers', 'partnerships'])
    assert.equal(data[key].length, 0);
  assert.deepEqual(data.settings, {});
});
test('проверяет автора и старый и новый счёт для договора, расходов и клиента', async () => {
  await rights({
    canEdit: true,
    canDelete: true,
    editCustomer: true,
    editContract: true,
    deleteContract: true,
    expense: true,
    seeCost: true,
  });
  assert.equal((await check('sales', other)).ok, false);
  assert.equal((await check('sales', other, true)).ok, false);
  assert.equal((await check('sales', { ...sale, accountId: 'a' })).ok, false);
  assert.equal((await check('sales', { ...sale, funding: [{ accountId: 'office' }] })).ok, false);
  assert.equal((await check('sales', { ...sale, productName: 'Новый' })).ok, true);
  assert.equal((await check('customers', { id: 'c2' })).ok, false);
  await put('expenses', { id: 'e', accountId: 'm', createdByUserId: 'owner', amount: 50 });
  assert.equal((await check('expenses', { id: 'e', accountId: 'm', amount: 60 })).ok, false);
  assert.equal((await check('expenses', { id: 'e' }, true)).ok, false);
  await rights({ editContract: true, seeCost: true }, ['MAIN_ACCOUNT']);
  assert.equal((await check('sales', other)).ok, true);
});
test('только просмотр не даёт прав на настройки владельца или финансовые операции', async () => {
  for (const type of [
    'settings',
    'sales',
    'expenses',
    'accounts',
    'investors',
    'suppliers',
    'products',
    'tasks',
    'customers',
  ])
    assert.equal((await check(type, { id: 'new', accountId: 'm' })).ok, false);
});
test('приём без редактирования сохраняет закуп и паспорт, автора и остаток считает сервер', async () => {
  await rights({ collect: true });
  const visible = employeeView('sales', sale, { version: 2 });
  assert.equal(visible.buyPrice, 0);
  assert.equal(visible.guarantorPassportNumber, undefined);
  const next = { ...visible, paymentPlan: [...sale.paymentPlan, payment], remainingAmount: 1 };
  const result = await check('sales', next);
  assert.equal(result.ok, true);
  assert.equal(result.item.buyPrice, 900);
  assert.equal(result.item.remainingAmount, 750);
  assert.equal(result.item.paymentPlan.find((p) => p.id === 'paid').recordedByUserId, 'staff');
  assert.equal(result.item.guarantorPassportNumber, 'demo');
  assert.equal((await check('sales', { ...next, totalAmount: 900 })).ok, false);
  assert.equal((await check('sales', { ...next, paymentPlan: [{ ...payment, amount: 1100 }] })).ok, false);
  await put('sales', result.item);
  assert.equal((await check('sales', sale)).ok, false);
  await rights({ editContract: true, seeCost: true });
  assert.equal((await check('sales', sale)).ok, false);
});
test('редактирование клиента не теряет скрытые поля, автор не меняется', async () => {
  await rights({ editCustomer: true });
  const out = await check('customers', { id: 'c', createdByUserId: 'owner', name: 'Обновлено' });
  assert.equal(out.item.createdByUserId, 'staff');
  assert.equal(out.item.passportNumber, 'demo');
  assert.deepEqual(out.item.documents, client.documents);
  assert.equal(employeeView('customers', out.item, out.permissions).documents, undefined);
});
test('склады фильтруют чеки, остатки и перемещения, чужой остаток сохраняется', async () => {
  const p = { version: 2, canUseShop: true, shopWrite: true, allowedWarehouseIds: ['b'] };
  const item = { id: 'product', stock: 10, warehouseStocks: { main: 7, b: 3 }, buyPrice: 72 };
  const data = filterDataForEmployee(
    {
      accounts,
      warehouses: [{ id: 'main' }, { id: 'b' }],
      products: [item],
      stockMovements: ['main', 'b'].map((id) => ({ id, warehouseId: id, saleId: id, type: 'SALE' })),
      retailSales: ['main', 'b'].map((id) => ({ id, accountId: 'm', warehouseId: id })),
    },
    ['MAIN_ACCOUNT'],
    ['MAIN_ACCOUNT'],
    'staff',
    p
  );
  assert.deepEqual(
    data.retailSales.map((x) => x.id),
    ['b']
  );
  assert.equal(data.warehouses.length, 1);
  assert.equal(data.stockMovements.length, 1);
  assert.equal(data.products[0].stock, 3);
  assert.equal(data.products[0].buyPrice, undefined);
  await rights(p);
  await put('products', item);
  const out = await check('products', { ...data.products[0], stock: 2, warehouseStocks: { b: 2 } });
  assert.equal(out.item.stock, 9);
  assert.equal(out.item.buyPrice, 72);
  assert.equal((await check('stockMovements', { id: 'mov', warehouseId: 'b', toWarehouseId: 'main' })).ok, false);
  assert.equal((await check('retailSales', { id: 'receipt', warehouseId: 'main', accountId: 'm' })).ok, false);
});
test('расход свыше порога ждёт владельца, повторное одобрение не списывает дважды', async () => {
  await rights({ expense: true, expenseLimit: 500 });
  const input = {
    kind: 'expense',
    accountId: 'm',
    id: 'e',
    title: 'Транспорт',
    category: 'General',
    amount: 500,
    date: '2026-04-10',
  };
  assert.equal((await check('expenses', input)).ok, false);
  for (let n = 0; n < 2; n++) assert.equal((await call(input, user)).body.pending, true);
  assert.equal(await get('e'), undefined);
  assert.equal((await pending()).length, 1);
  const { id } = (await pending())[0];
  assert.equal((await call({ kind: 'approve', id }, { ...owner, id: 'other' })).code, 409);
  assert.equal((await call({ kind: 'approve', id })).code, 200);
  assert.equal((await get('e')).amount, 500);
  assert.equal((await call({ kind: 'approve', id })).code, 409);
});
test('отмена по id восстанавливает остаток, без повторного списания', async () => {
  await rights({ reverse: true, approveReverse: true });
  await put('sales', reconcileSalePaymentPlan({ ...sale, paymentPlan: [...sale.paymentPlan, payment] }));
  const result = await call({ kind: 'reverse', id: 's', paymentId: 'paid', reason: 'Ошибка' }, user);
  assert.equal(result.body.pending, true);
  assert.equal((await get('s')).remainingAmount, 750);
  assert.equal((await call({ kind: 'approve', id: (await pending())[0].id })).code, 200);
  assert.equal((await get('s')).remainingAmount, 1000);
  assert.equal((await db.query('SELECT count(*) FROM employee_events')).rows[0].count, '2');
});
test('изменения и отзыв прав останавливают согласование, отклонение не меняет договор', async () => {
  await rights({ deleteContract: true, approveDelete: true });
  const input = { kind: 'deleteContract', id: 's', reason: 'Дубликат' };
  await call(input, user);
  const { id } = (await pending())[0];
  await rights();
  assert.equal((await call({ kind: 'approve', id })).code, 403);
  await rights({ deleteContract: true, approveDelete: true });
  await put('sales', { ...sale, productName: 'Обновлено' });
  assert.equal((await call({ kind: 'approve', id })).code, 409);
  assert.equal((await call({ kind: 'reject', id })).code, 200);
  assert.ok(await get('s'));
});
test('удаление с возвратом и связанным закупом оставляет кассу без лишнего списания', async () => {
  await rights({ deleteContract: true });
  await put('expenses', { id: 'exp_sale_s', accountId: 'm', amount: 900, category: 'Себестоимость' });
  assert.equal((await call({ kind: 'deleteContract', id: 's', reason: 'Дубликат' }, user)).code, 200);
  assert.equal(await get('s'), undefined);
  assert.equal(await get('exp_sale_s'), undefined);
  const expenses = (await db.query("SELECT data FROM data_items WHERE type='expenses'")).rows.map((x) => x.data);
  assert.equal(expenses.length, 1);
  assert.equal(computeAccountBalances(accounts, [], expenses).m, 0);
});
test('блокировка отзывает сессию и после разблокировки старый вход недействителен', async () => {
  assert.ok(await policy.profile(user));
  assert.equal((await call({ kind: 'suspend', id: 'staff' })).code, 200);
  assert.equal(await policy.profile(user), null);
  await call({ kind: 'resume', id: 'staff' });
  assert.equal(await policy.profile(user), null);
  assert.ok(await policy.profile({ ...user, employeeSession: 2 }));
});
test('область доступа и лимит проверяются до записи прав', () => {
  const { validEmployeeGrants } = require('./employeePolicy');
  const grants = {
    permissions: { version: 2, canUseShop: true, allowedWarehouseIds: ['main'], expenseLimit: 50 },
    allowedInvestorIds: ['MAIN_ACCOUNT'],
    fullAccessInvestorIds: [],
  };
  assert.equal(validEmployeeGrants(grants), true);
  assert.equal(validEmployeeGrants({ ...grants, fullAccessInvestorIds: ['ACCOUNT:p'] }), false);
  assert.equal(validEmployeeGrants({ ...grants, profitPercentage: 101 }), false);
  for (const changes of [{ allowedWarehouseIds: [] }, { expenseLimit: -1 }, { approveDelete: 'нет' }])
    assert.equal(validEmployeeGrants({ ...grants, permissions: { ...grants.permissions, ...changes } }), false);
});
test('редактор не меняет остаток без оплаты, журнал фиксирует сумму поступления', async () => {
  await rights({ editContract: true, seeCost: true });
  const edit = await check('sales', { ...sale, remainingAmount: 0, status: 'COMPLETED' });
  assert.equal(edit.item.remainingAmount, 1000);
  assert.equal(edit.item.status, 'ACTIVE');
  assert.equal((await check('sales', { ...sale, type: 'CASH' })).ok, false);
  await rights({ collect: true });
  const next = await check('sales', {
    ...employeeView('sales', sale, { version: 2 }),
    paymentPlan: [...sale.paymentPlan, payment],
  });
  assert.equal(actions.details('sales', sale, next.item).amount, 250);
  await put('sales', next.item);
  const retry = await check('sales', employeeView('sales', next.item, { version: 2 }));
  assert.equal(retry.action, 'retry');
});
test('у поручения сотрудник меняет только отметку о выполнении', async () => {
  await rights({ canEdit: true });
  const item = { id: 'task1', assigneeId: 'staff', title: 'Позвонить', isDone: false };
  await put('tasks', item);
  const result = await check('tasks', { ...item, title: 'Изменено', assigneeId: 'other', isDone: true });
  assert.equal(result.item.isDone, true);
  assert.equal(result.item.assigneeId, 'staff');
  assert.equal(result.item.title, item.title);
});
test('оба решения владельца в одной очереди дают один расход, ошибка записи откатывает операцию', async () => {
  const txn = require('./pools/transactions').createPoolTransactions(db);
  let failNotify = false;
  const api = actions.createActions({
    db: txn.db,
    policy: createEmployeePolicy(txn.db, (_, id) => id),
    pools: { guardWrite: async () => {} },
    getSubscriptionState: async () => ({}),
    getInvestorLimitState: async () => ({}),
    notify: async () => {
      if (failNotify) throw Object.assign(new Error('offline'), { status: 503 });
    },
  });
  const invoke = (actor, body) =>
    new Promise((resolve) => {
      const req = { method: 'POST', originalUrl: '/api/team/actions', body, user: actor };
      const res = {
        statusCode: 200,
        status(c) {
          this.statusCode = c;
          return this;
        },
        end() {
          resolve(this.statusCode);
        },
        json() {
          resolve(this.statusCode);
        },
      };
      txn.middleware(req, res, () => api.handle(req, res));
    });
  await rights({ expense: true, expenseLimit: 100 });
  assert.equal(
    await invoke(user, {
      kind: 'expense',
      accountId: 'm',
      id: 'exp',
      title: 'Аренда',
      category: 'General',
      amount: 120,
      date: '2026-04-10',
    }),
    200
  );
  const { id } = (await pending())[0];
  const decision = { kind: 'approve', id };
  failNotify = true;
  assert.equal(await invoke(owner, decision), 503);
  assert.equal(await get('exp'), undefined);
  assert.equal((await pending()).length, 1);
  failNotify = false;
  assert.deepEqual((await Promise.all([invoke(owner, decision), invoke(owner, decision)])).sort(), [200, 409]);
  assert.equal((await get('exp')).amount, 120);
  assert.equal((await pending()).length, 0);
});

test('совместная закупка не даёт прав на изменение чужой записи на втором счёте', async () => {
  await rights({ editContract: true, seeCost: true }, ['MAIN_ACCOUNT'], ['MAIN_ACCOUNT', 'i']);
  const mixed = {
    ...other,
    funding: [
      { accountId: 'm', amount: 500 },
      { accountId: 'a', amount: 400 },
    ],
  };
  await put('sales', mixed);
  assert.equal((await check('sales', mixed)).ok, false);
  await rights({ editContract: true, seeCost: true }, ['MAIN_ACCOUNT', 'i'], ['MAIN_ACCOUNT', 'i']);
  assert.equal((await check('sales', mixed)).ok, true);
});
test('настройки расчёта передаются без ключей интеграции и подписи владельца', () => {
  const settings = {
    coFundingEnabled: true,
    markupFromNetBuyPrice: true,
    contractSigning: { autoSendWhatsApp: true },
    whatsapp: { provider: 'builtin', enabled: true, token: 'demo' },
    sellerSignature: { strokes: [] },
  };
  const read = (p) => filterDataForEmployee({ settings }, [], [], 'staff', { version: 2, ...p }).settings;
  assert.equal(read({}).markupFromNetBuyPrice, true);
  assert.equal(read({}).contractSigning, undefined);
  assert.equal(read({}).whatsapp, undefined);
  const granted = read({ documents: true, whatsapp: true });
  assert.equal(granted.contractSigning.autoSendWhatsApp, true);
  assert.equal(granted.whatsapp.token, undefined);
  assert.equal(granted.sellerSignature, undefined);
});
