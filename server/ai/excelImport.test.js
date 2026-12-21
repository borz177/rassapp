const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { planImport } = require('../excelImport/plan');
const { createExcelImport } = require('../excelImport/service');
const { suggest } = require('../excelImport/mapping');
const { createConversations } = require('./conversations');
const { createMeteredTurns } = require('./meteredTurns');
const { buildReminderPlans } = require('../waReminderPlan');
const sale = (line = 2, values = {}) => ({
  sheet: 0,
  line,
  role: 'sales',
  months: [],
  values: {
    ref: 'C' + line,
    name: 'Покупатель ' + line,
    phone: '7900' + String(line).padStart(7, '0'),
    start: '2024-01-31',
    term: 10,
    purchase: '8 000,00 ₽',
    total: 12000,
    down: 2000,
    product: 'Телефон',
    ...values,
  },
});
const payment = (line, values = {}) => ({
  sheet: 1,
  line,
  role: 'payments',
  months: [],
  values: { ref: 'C2', date: '29.02.2024', amount: 1000, ...values },
});
const input = (rows, opts = {}) => ({
  rows,
  options: { mode: 'contracts', accounts: { 'account:': 'a' }, ...opts },
});
const acc = { type: 'accounts', data: { id: 'a', type: 'MAIN', name: 'Основной', isMain: true } };
const plan = (rows, opts = {}, other = {}) =>
  planImport({
    input: input(rows, opts),
    userId: 'owner',
    items: [acc],
    limits: { contracts: -1, investors: 5 },
    batch: 'test',
    at: '2025-01-01T10:00:00Z',
    today: '2025-01-01',
    ...other,
  });
test('Excel · два договора, помесячные суммы, статусы и сверка до копейки', async () => {
  const result = await plan(
    [
      sale(2, { debt: 9000, paid: 3000 }),
      sale(3, { phone: '89000000002', name: 'Покупатель 2', product: 'Ноутбук', debt: 9750.25 }),
      payment(2),
      payment(3, { ref: 'C3', amount: '249,75' }),
      payment(4, { note: 'План' }),
      payment(5, { payStatus: 'Удалён' }),
      payment(6, { note: 'Первый взнос', amount: 2000, date: '31.01.2024' }),
    ],
    { purchase: true, paidIncludes: 'yes' }
  );
  assert.deepEqual(result.preview.issues, []);
  assert.deepEqual(result.preview.summary, {
    customers: 1,
    sales: 2,
    investors: 0,
    payments: 2,
    received: 1249.75,
    remaining: 18750.25,
    total: 24000,
    down: 4000,
    purchase: 16000,
    cash: -10750.25,
  });
  assert.equal(result.preview.ignored, 3);
  const s = result.records.find((r) => r.type === 'sales').data;
  assert.equal(s.paymentPlan.length, 11);
  assert.equal(s.paymentPlan[0].date.slice(0, 10), '2024-02-29');
  assert.equal(s.paymentPlan[0].isPaid, true);
  assert.equal(s.paymentPlan[1].isPaid, false);
  assert.equal(s.paymentPlan[10].isRealPayment, true);
  assert.equal(s.importInfo.purchaseMode, 'WITH_EXPENSE');
  const customer = result.records[0].data;
  assert.deepEqual(
    buildReminderPlans([s], [customer], { reminderDays: [0] }, Date.parse(s.paymentPlan[1].date)),
    {}
  );
  const m = sale(2, { debt: 8900 });
  m.months = [{ date: '2024-03-05', amount: 1100 }];
  assert.deepEqual((await plan([m], { monthly: true })).preview.issues, []);
  assert.equal((await plan([m])).preview.issues.length, 1);
});
test('Excel · отдельный перенос остатка не создаёт поступления и расходы', async () => {
  const row = sale(2, { debt: '3 000', paid: 9000 });
  const result = await plan([row, sale(3, { debt: 0, status: 'Закрыт' })], {
    mode: 'balance',
    asOf: '2025-01-01',
    next: '2025-01-10',
    months: 3,
    purchase: true,
  });
  assert.deepEqual(result.preview.issues, []);
  const s = result.records[1].data;
  assert.equal(result.preview.settled, 1);
  assert.equal(result.preview.rows[0].start, '2024-01-31');
  assert.equal(s.startDate.slice(0, 10), '2024-01-31');
  assert.equal(s.importInfo.openingAsOf, '2025-01-01');
  assert.equal(s.paymentPlan[0].date.slice(0, 10), '2025-01-10');
  assert.equal(s.totalAmount, s.buyPrice);
  assert.equal(s.remainingAmount, 3000);
  assert.equal(s.paymentPlan.length, 3);
  assert.equal(s.paymentPlan[0].amount, 1000);
  assert.equal(result.preview.summary.cash, 0);
  assert.equal(result.records.length, 2);
});
test('Excel · блокировка неоднозначных данных, дублей, счетов и превышения тарифа', async () => {
  const invalid = [
    [[sale(2, { debt: 9999 })]],
    [[sale(2, { term: '' })]],
    [[sale(2, { start: '31.02.2024' })]],
    [[sale(2, { total: '1e3' })]],
    [[sale(2, { status: 'Закрыт' })]],
    [[sale(2, { paid: 2000 })]],
    [[sale(2, { account: 'Основной 70% · Другой 30%' })]],
    [[sale(), payment(2), payment(3)]],
    [[sale(), payment(2, { amount: 11000 })]],
    [[sale(), payment(2, { date: '2030-01-01' })]],
    [[sale(), payment(2, { note: 'Первый взнос' })]],
    [[sale(), payment(2, { ref: 'unknown' })]],
    [
      [
        sale(),
        sale(3, { name: 'Покупатель 2', phone: '79000000002', product: 'ТВ' }),
        payment(2, { ref: '', name: 'Покупатель 2' }),
      ],
    ],
    [[sale(), sale(3, { name: 'Покупатель 2', phone: '79000000002' })]],
    [[sale(), sale(3, { phone: '79000000002' })]],
    [[sale()], {}, { locked: ['a'] }],
    [[sale()], {}, { items: [{ ...acc, data: { ...acc.data, type: 'POOL' } }] }],
    [[sale()], {}, { limits: { contracts: 0 } }],
    [[sale(2, { total: 2000 })], {}, { limits: { contracts: 0, contractsCountAll: true } }],
    [
      [sale(2, { account: 'Партнёр' })],
      { accounts: { 'account:Партнёр': 'new-investor' }, shares: { 'account:Партнёр': '35' } },
      { limits: { investors: 0 } },
    ],
  ];
  for (const [rows, opts, other] of invalid)
    assert.ok((await plan(rows, opts, other)).preview.issues.length, JSON.stringify([rows, other]));
  const partner = await plan([sale(2, { account: 'Партнёр' })], {
    accounts: { 'account:Партнёр': 'new-investor' },
    shares: { 'account:Партнёр': '35' },
  });
  assert.deepEqual(partner.preview.issues, []);
  assert.equal(partner.records.find((r) => r.type === 'investors').data.profitPercentage, 35);
});
const url = process.env.DATABASE_URL;
const local = url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
test('Excel · локальная БД', { skip: !local }, async (t) => {
  const { Pool } = require('pg');
  const admin = new Pool({ connectionString: url });
  const schema = 'xl_' + randomUUID().replace(/-/g, '');
  let pool;
  try {
    await admin.query('CREATE SCHEMA ' + schema);
    pool = new Pool({ connectionString: url, options: '-c search_path=' + schema });
    await pool.query(`
    CREATE TABLE users(id text PRIMARY KEY, name text, role text DEFAULT 'manager',blocked boolean DEFAULT false,subscription jsonb,ai_trial_used int DEFAULT 0);
    INSERT INTO users (id) VALUES ('owner'),('other'),('agent');
    INSERT INTO users (id,role) VALUES ('worker','employee');
    CREATE TABLE data_items(id text PRIMARY KEY,user_id text,type text,data jsonb,created_at timestamp default now(),updated_at timestamp default now());
    INSERT INTO data_items VALUES ('a','owner','accounts','{"id":"a","name":"Основной","type":"MAIN"}');
    CREATE TABLE ai_assistant_usage(user_id text,month text,requests int,prompt_tokens bigint,completion_tokens bigint,cost_usd numeric,cached_tokens bigint,PRIMARY KEY(user_id,month));
  `);
    const secret = randomUUID();
    const service = createExcelImport({
      pool,
      secret,
      getEffectivePlan: () => 'STANDARD',
      limits: { STANDARD: { contracts: 500, investors: 5 } },
      getInvestorLimitState: async () => ({ lockedAccountIds: [] }),
    });
    const count = async () => +(await pool.query('SELECT count(*) FROM data_items')).rows[0].count;
    await t.test('отказ сотруднику, чужие счета, повторная сверка при изменениях', async () => {
      await assert.rejects(service.info('worker'), { status: 403 });
      for (const invalid of [
        { ...input([sale()]), records: [] },
        input([{ ...sale(), userId: 'other' }]),
        input([sale()], { partial: 'yes' }),
        input([sale()], { accounts: { 'account:': { id: 'a' } } }),
      ])
        await assert.rejects(service.preview('owner', invalid), { status: 400 });
      const data = input([sale()]);
      assert.equal((await service.preview('other', data)).token, undefined);
      const p = await service.preview('owner', data);
      assert.ok(p.token);
      await assert.rejects(service.commit('other', data, p.token), { status: 409 });
      await assert.rejects(service.commit('owner', input([sale(2, { total: 9999 })]), p.token), {
        status: 409,
      });
      await pool.query('UPDATE data_items SET data=data||\'{"name":"Другой"}\' WHERE id=\'a\'');
      await assert.rejects(service.commit('owner', data, p.token), { status: 409 });
      assert.equal(await count(), 1);
    });
    await t.test('помесячная ведомость, ручная дата, проверка перед записью и отмена', async () => {
      const contract = {
        ...sale(2, { monthlyDue: 5000, term: 2, paid: 7000, debt: 5000 }),
        calendar: [
          { month: 2, due: '2024-02-29', amount: 5000, actual: '2024-02-12' },
          { month: 3, due: '2024-03-31', amount: '', actual: '' },
        ],
      };
      const data = input([contract], { monthly: true });
      for (const invalid of [{ userId: 'other' }, { month: 13 }, { amount: {} }, { actual: 123 }]) {
        const bad = structuredClone(data);
        Object.assign(bad.rows[0].calendar[0], invalid);
        await assert.rejects(service.preview('owner', bad), { status: 400 });
      }
      assert.equal((await service.preview('owner', input([contract]))).token, undefined);
      const p = await service.preview('owner', data);
      assert.ok(p.token);
      const other = structuredClone(data);
      other.rows[0].calendar[0].actual = '2024-02-13';
      await assert.rejects(service.commit('owner', other, p.token), { status: 409 });
      const saved = await service.commit('owner', data, p.token);
      const { rows } = await pool.query("SELECT data FROM data_items WHERE type='sales'");
      assert.equal(rows.length, 1);
      assert.equal(rows[0].data.remainingAmount, 5000);
      assert.equal(
        rows[0].data.paymentPlan.find((p) => p.isRealPayment).actualDate.slice(0, 10),
        '2024-02-12'
      );
      await service.undo('owner', saved.id);
      assert.equal(await count(), 1);
    });
    await t.test('500 клиентов и 3000 оплат, два подтверждения одновременно и отмена', async () => {
      const rows = [];
      for (let i = 2; i <= 501; i++) {
        const start = '2024-01-' + String(1 + (i % 31)).padStart(2, '0');
        rows.push(sale(i, { debt: 4000, start }));
        for (let j = 0; j < 6; j++)
          rows.push(payment(i * 10 + j, { ref: 'C' + i, date: '2024-0' + (j + 2) + '-15' }));
      }
      const data = input(rows, { purchase: true });
      const p = await service.preview('owner', data);
      assert.deepEqual(p.issues.slice(0, 3), []);
      assert.equal(p.summary.sales, 500);
      assert.equal(p.summary.payments, 3000);
      assert.equal(p.summary.remaining, 2000000);
      assert.equal(await count(), 1);
      const [a, b] = await Promise.all([
        service.commit('owner', data, p.token),
        service.commit('owner', data, p.token),
      ]);
      assert.equal(a.id, b.id);
      assert.ok(a.replayed || b.replayed);
      assert.equal(await count(), 1501);
      const persisted = await pool.query("SELECT data FROM data_items WHERE type='sales'");
      assert.equal(persisted.rowCount, 500);
      for (const { data: sale } of persisted.rows) {
        const line = Number(sale.importInfo.ref.slice(1));
        assert.equal(sale.startDate.slice(0, 10), '2024-01-' + String(1 + (line % 31)).padStart(2, '0'));
      }
      const copy = (await pool.query('SELECT backup FROM excel_imports WHERE id=$1', [a.id])).rows[0].backup;
      assert.ok(copy.length > 28 && !copy.includes('Другой'));
      const crypto = require('node:crypto');
      const cipher = crypto.createDecipheriv(
        'aes-256-gcm',
        crypto.hkdfSync('sha256', secret, 'owner', 'excel-backup-v1', 32),
        copy.subarray(0, 12)
      );
      cipher.setAAD(Buffer.from(a.id));
      cipher.setAuthTag(copy.subarray(-16));
      const previous = JSON.parse(
        require('node:zlib').gunzipSync(
          Buffer.concat([cipher.update(copy.subarray(12, -16)), cipher.final()])
        )
      );
      assert.equal(previous.length, 1);
      assert.equal(previous[0].data.name, 'Другой');
      assert.equal((await service.info('owner')).last.id, a.id);
      assert.equal((await service.preview('owner', input([sale(700)]))).token, undefined);
      assert.equal((await service.preview('owner', input([sale()]))).token, undefined);
      await assert.rejects(service.undo('other', a.id), { status: 404 });
      await service.undo('owner', a.id);
      assert.equal(await count(), 1);
      assert.equal((await service.info('owner')).last, null);
      await assert.rejects(service.commit('owner', data, p.token), { status: 409 });
    });

    await t.test('частичная запись исключает всю группу и не принимает изменённый список', async () => {
      const rows = [sale(), sale(3), payment(2, { amount: '?' }), payment(3, { ref: 'C3' })];
      const first = await service.preview('owner', input(rows));
      assert.ok(!first.token);
      assert.equal(first.available.sales, 1);
      const data = { ...input(rows, { partial: true }), file: '../../Проба.xlsx' };
      const p = await service.preview('owner', data);
      assert.ok(p.token);
      assert.equal(p.partial.excluded, 2);
      assert.equal(p.summary.customers, 1);
      assert.equal(p.summary.payments, 1);
      await assert.rejects(service.commit('owner', input(rows), p.token), { status: 409 });
      const saved = await service.commit('owner', data, p.token);
      assert.equal(saved.summary.file, 'Проба.xlsx');
      const list = await service.history('owner');
      assert.equal(list.items[0].id, saved.id);
      assert.equal(list.items[0].summary.excluded, 2);
      assert.doesNotMatch(JSON.stringify(list), /Покупатель|79000|backup|inserted/);
      assert.equal((await service.history('other')).items.length, 0);
      await assert.rejects(service.history('worker'), { status: 403 });
      assert.ok((await service.history('owner', saved.id)).items.length > 0);
      assert.equal(await count(), 3);
      await service.undo('owner', saved.id);
      assert.ok((await service.history('owner')).items[0].undone);
      assert.equal(await count(), 1);
    });
    await t.test(
      'повторная книга добавляет только новую оплату, отмена сохраняет первоначальную запись',
      async () => {
        const base = input([sale(), payment(2)], { purchase: true });
        const before = await service.preview('owner', base);
        const initial = await service.commit('owner', base, before.token);
        const saleData = async () =>
          (
            await pool.query(
              "SELECT data FROM data_items WHERE type='sales' AND data->'importInfo'->>'ref'='c2'"
            )
          ).rows[0].data;
        const existing = await saleData();
        const next = input([sale(), payment(2), payment(3, { date: '01.03.2024', amount: 250 })], {
          repeat: true,
          purchase: true,
        });
        const p = await service.preview('owner', next);
        assert.deepEqual(p.issues, []);
        assert.equal(p.summary.cash, 250);
        assert.equal(p.summary.payments, 1);
        assert.equal(p.summary.sales, 0);
        assert.equal(p.summary.purchase, 0);
        assert.deepEqual(p.delta, { updated: 1, unchanged: 0, existingPayments: 1, added: 250 });
        const bad = input([sale(), payment(3, { date: '01.03.2024', amount: 250 })], { repeat: true });
        assert.equal((await service.preview('owner', bad)).token, undefined);
        const change = input([sale(2, { total: 18000 }), payment(2)], { repeat: true });
        assert.equal((await service.preview('owner', change)).token, undefined);
        const [x, y] = await Promise.all([
          service.commit('owner', next, p.token),
          service.commit('owner', next, p.token),
        ]);
        assert.equal(x.id, y.id);
        const after = await saleData();
        assert.equal(after.id, existing.id);
        assert.equal(after.remainingAmount, 8750);
        assert.deepEqual(after.paymentPlan.filter((p) => p.isRealPayment)[0], existing.paymentPlan.at(-1));
        assert.equal(after.paymentPlan.length, 12);
        const same = await service.preview('owner', next);
        assert.equal(same.token, undefined);
        assert.equal(same.delta.unchanged, 1);
        assert.equal(same.summary.cash, 0);
        await assert.rejects(service.undo('owner', initial.id), { status: 409 });
        await pool.query('UPDATE data_items SET data=data||\'{"notes":"изменено"}\' WHERE type=\'sales\'');
        await assert.rejects(service.undo('owner', x.id), { status: 409 });
        assert.equal((await service.preview('owner', next)).token, undefined);
        await pool.query('UPDATE data_items SET data=$1 WHERE id=$2', [after, after.id]);
        await service.undo('owner', x.id);
        assert.deepEqual(await saleData(), existing);
        assert.equal(await count(), 4);
        await pool.query('DELETE FROM data_items WHERE id=$1', [existing.id]);
        const deleted = await service.preview('owner', next);
        assert.equal(deleted.token, undefined);
        assert.match(deleted.issues[0].message, /удалён/);
        // Сброс только синтетических строк теста.
        await pool.query("DELETE FROM data_items WHERE type<>'accounts';DELETE FROM excel_imports");
      }
    );
    await t.test('ошибка в конце транзакции не оставляет данных, правки блокируют откат', async () => {
      const data = input([sale()]);
      const p = await service.preview('owner', data);
      await pool.query("ALTER TABLE data_items ADD CONSTRAINT forced_failure CHECK (type<>'sales')");
      await assert.rejects(service.commit('owner', data, p.token));
      assert.equal(await count(), 1);
      assert.equal((await service.info('owner')).last, null);
      await pool.query('ALTER TABLE data_items DROP CONSTRAINT forced_failure');
      const saved = await service.commit('owner', data, p.token);
      await pool.query('UPDATE data_items SET data=data||\'{"notes":"изменено"}\' WHERE type=\'customers\'');
      await assert.rejects(service.undo('owner', saved.id), { status: 409 });
      assert.equal(await count(), 3);
    });
    await t.test('агент с подменой модели, согласие, проверка входа и единый лимит тарифа', async () => {
      let calls = 0,
        consent = false;
      const conversations = createConversations(pool);
      const state = async () => ({
        allowedRole: true,
        consent,
        trial: true,
        left:
          1 - (await pool.query("SELECT ai_trial_used FROM users WHERE id='agent'")).rows[0].ai_trial_used,
      });
      const runTurn = createMeteredTurns({ pool, state, conversations });
      const structure = [
        [
          ['клиент', 'text'],
          ['телефон', 'phone'],
        ],
      ];
      const mapping = [{ role: 'customers', fields: ['name', 'phone'] }];
      const args = {
        userId: 'agent',
        requestId: 'import_1234567',
        structure,
        runTurn,
        model: 'fake',
        callModel: async ({ messages }) => {
          calls++;
          assert.deepEqual(JSON.parse(messages[1].content), structure);
          return {
            choices: [{ message: { content: JSON.stringify({ sheets: mapping }) } }],
            usage: { prompt_tokens: 110 },
          };
        },
      };
      await assert.rejects(suggest({ ...args, structure: [[['Иван 79999999999', 'text']]] }), {
        status: 400,
      });
      await assert.rejects(suggest(args), { status: 403 });
      assert.equal(calls, 0);
      consent = true;
      const answer = await suggest(args);
      assert.deepEqual(answer.mapping, mapping);
      assert.equal(answer.left, 0);
      assert.deepEqual((await suggest(args)).mapping, mapping);
      assert.equal(calls, 1);
      await assert.rejects(suggest({ ...args, requestId: 'import_another' }), { status: 402 });
      assert.equal(
        (await pool.query("SELECT requests FROM ai_assistant_usage WHERE user_id='agent'")).rows[0].requests,
        1
      );
      assert.deepEqual(await conversations.history('agent', await conversations.thread('agent')), []);
    });
  } finally {
    await pool?.end();
    await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await admin.end();
  }
});

test('Excel · дата договора и дата переноса долга независимы', async () => {
  const opening = { mode: 'balance', asOf: '2024-12-01', next: '2024-12-31', months: 3 };
  const dated = sale(2, { debt: 12000, start: '19.02.2024' });
  const undated = sale(3, { debt: 2400 });
  delete undated.values.start;
  const result = await plan([dated, undated], { ...opening, useTransferDate: true });
  assert.deepEqual(result.preview.issues, []);
  assert.deepEqual(
    result.preview.rows.map((r) => [r.start, r.usedTransferDate]),
    [
      ['2024-02-19', false],
      ['2024-12-01', true],
    ]
  );
  const sales = result.records.filter((r) => r.type === 'sales').map((r) => r.data);
  assert.deepEqual(
    sales.map((s) => s.startDate.slice(0, 10)),
    ['2024-02-19', '2024-12-01']
  );
  assert.ok(
    sales.every(
      (s) => s.importInfo.openingAsOf === '2024-12-01' && s.paymentPlan[0].date.startsWith(opening.next)
    )
  );
  for (const [row, options] of [
    [undated, opening],
    [sale(3, { debt: 1200, start: '' }), { ...opening, useTransferDate: true }],
    [sale(3, { debt: 1200, start: '31.02.2024' }), { ...opening, useTransferDate: true }],
    [sale(3, { debt: 1200, start: '2024-12-02' }), opening],
    [dated, { ...opening, next: '2024-11-30' }],
    [dated, { ...opening, asOf: '2025-01-02' }],
    [undated, { mode: 'contracts', useTransferDate: true, asOf: '2024-12-01' }],
  ])
    assert.ok((await plan([row], options)).preview.issues.length);
});
test('Excel · два одинаковых товара у одного клиента, различаем по дате оформления', async () => {
  const customer = { name: 'Клиент Тестовый', phone: '79000000011' };
  const contracts = [
    sale(2, { ...customer, start: '31.01.2024' }),
    sale(3, { ...customer, start: '18.02.2024' }),
  ];
  const receipt = payment(2, { ...customer, ref: '', product: 'Телефон', start: '18.02.2024', amount: 750 });
  const result = await plan([...contracts, receipt]);
  assert.deepEqual(result.preview.issues, []);
  assert.deepEqual(
    result.preview.rows.map((r) => [r.start, r.received]),
    [
      ['2024-01-31', 0],
      ['2024-02-18', 750],
    ]
  );
  const bad = await plan([...contracts, payment(2, { ref: 'C2', start: '18.02.2024' })]);
  assert.match(bad.preview.issues[0].message, /Дата оформления/);
});

test('Excel · разные сроки по строкам, просрочка и отдельный неравномерный график', async () => {
  const opts = { mode: 'balance', asOf: '2025-01-01', confirmOverdue: true };
  const rows = [
    sale(2, { debt: 1200, next: '2024-12-10', left: 3, monthlyDue: 450 }),
    sale(3, { debt: 2600, next: '2025-01-21', left: 2 }),
  ];
  const res = await plan(rows, opts);
  assert.deepEqual(res.preview.issues, []);
  assert.equal(res.preview.rows[0].overdue, true);
  assert.deepEqual(
    res.records.filter((r) => r.type === 'sales').map((r) => r.data.paymentPlan.map((p) => p.amount)),
    [
      [450, 450, 300],
      [1300, 1300],
    ]
  );
  assert.ok((await plan(rows, { ...opts, confirmOverdue: false })).preview.issues.length);
  const slot = (line, scheduleDate, scheduleAmount) => ({
    role: 'schedule',
    sheet: 2,
    line,
    months: [],
    values: { ref: 'C2', scheduleDate, scheduleAmount },
  });
  const schedule = [slot(3, '2024-04-04', 7300), slot(2, '2024-02-13', 2700)];
  const full = await plan([sale(2, { term: 2 }), ...schedule, payment(2)]);
  assert.deepEqual(full.preview.issues, []);
  assert.equal(full.preview.summary.cash, 3000);
  assert.equal(full.preview.rows[0].first, '2024-02-13');
  assert.equal(full.records[1].data.paymentPlan[1].amount, 7300);
  const bad = await plan([sale(2, { term: 2 }), schedule[0], slot(2, '2024-02-13', 2699)]);
  assert.ok(bad.preview.issues.length);
  assert.ok(
    (await plan([sale(), sale(3), payment(4, { ref: '?' })], { partial: true })).preview.issues.length
  );
});
test('Excel · совместный закуп, проценты и доступ к счетам', async () => {
  const b = { type: 'accounts', data: { id: 'b', type: 'INVESTOR', name: 'Иван', ownerId: 'inv' } };
  const iv = { type: 'investors', data: { id: 'inv', name: 'Иван', profitPercentage: 30 } };
  const setup = { items: [acc, b, iv], limits: { cofund: true, contracts: 10, investors: 2 } };
  const opts = {
    accounts: { 'account:Касса': 'a', 'account:Иван': 'b' },
    confirmFunding: true,
    purchase: true,
  };
  const rows = [sale(2, { funding: 'Касса: 60%; Иван: 40%' })];
  const result = await plan(rows, opts, setup);
  assert.deepEqual(result.preview.issues, []);
  const s = result.records[1].data;
  assert.deepEqual(s.funding, [
    { accountId: 'a', amount: 4800 },
    { accountId: 'b', amount: 3200 },
  ]);
  assert.deepEqual(
    result.records.filter((r) => r.type === 'expenses').map((r) => r.data.amount),
    [4800, 3200]
  );
  assert.equal(result.preview.summary.cash, -6000);
  for (const bad of [
    { ...setup, locked: ['b'] },
    { ...setup, limits: { contracts: 10, investors: 2 } },
  ])
    assert.ok((await plan(rows, opts, bad)).preview.issues.length);
  for (const funding of [
    'Касса: 70%; Иван: 40%',
    'Касса: 3800; Иван: 4000',
    'Касса: 70%; Касса: 30%',
    'Касса: 100%; Иван: 0%',
  ])
    assert.ok((await plan([sale(2, { funding })], opts, setup)).preview.issues.length);
  assert.deepEqual((await plan([sale(2, { account: 'Иван', rate: 30 })], opts, setup)).preview.issues, []);
  assert.ok((await plan([sale(2, { account: 'Иван', rate: 35 })], opts, setup)).preview.issues.length);
});
test('Excel · дополнительные поля только в нужной карточке, в ответе нет паспорта', async () => {
  const fields = {
    phone2: '89000000123',
    phone3: '79000000123',
    notes: 'Обратить внимание',
    passportSeries: '00 44',
    passportNumber: '098768',
    passportIssuedBy: 'Выдан',
    birthDate: '1999-02-01',
    secondGuarantor: 'Друг',
    secondGuarantorPhone: '89000000456',
  };
  const p = await plan([sale(2, fields)]);
  assert.deepEqual(p.preview.issues, []);
  const c = p.records[0].data;
  assert.deepEqual(c.extraPhones, [{ phone: '79000000123' }]);
  assert.equal(c.passportSeries, '0044');
  assert.equal(c.passportNumber, '098768');
  assert.equal(p.records[1].data.secondGuarantorPhone, '79000000456');
  assert.doesNotMatch(JSON.stringify(p.preview), /098768|0044|Выдан|Обратить внимание/);
  assert.ok((await plan([sale(2, { passportNumber: '123' })])).preview.issues.length);
});
