import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const bundle = await build({
  entryPoints: ['src/poolOwner.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  logLevel: 'silent',
});
const { ownerSummary, ownerHistory, ownerMonth, ownerPayoutArchive } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
);
const day = '2025-05-10';
const owner = {
  id: 'o',
  name: 'Владелец',
  initialAmount: 1050,
  joinedDate: day,
  isOwner: true,
  profitPercentage: 50,
  investmentPeriods: [
    {
      id: 'p',
      joinedDate: day,
      initialAmount: 1050,
      capitalChanges: [
        { id: 'c1', sourceId: 'r', delta: 100, date: day },
        { id: 'c2', sourceId: 'back', delta: -50, date: day },
      ],
    },
  ],
};
const other = { id: 'i', name: 'Инвестор', initialAmount: 1050, joinedDate: day, profitPercentage: 50 };
const terms = { date: day, members: { o: { rate: 50 }, i: { rate: 50 } } };
const account = {
  id: 'test',
  type: 'POOL',
  poolMemberIds: ['o', 'i'],
  poolAccounting: {
    version: 1,
    startMonth: '2025-05',
    terms: [terms],
    openingTerms: terms,
    closed: [],
    excludedSaleIds: [],
    reinvestments: [
      { id: 'r', date: day, investorId: 'o', amount: 100, managerAmount: 70 },
      { id: 'r2', date: day, investorId: 'i', amount: 250 },
    ],
  },
};
const report = {
  date: day,
  month: '2025-05',
  status: 'CLOSED',
  allocations: [
    { id: 'o', amount: 200 },
    { id: '__manager__', amount: 300 },
    { id: 'i', amount: 200 },
  ],
};
const pool = {
  account,
  investors: [owner, other],
  cash: 160,
  reports: [report],
  balances: {
    investors: { o: { earned: 200, paid: 100, reinvested: 30, available: 70, pending: 0 } },
    manager: { earned: 300, paid: 20, reinvested: 70, available: 210, pending: 0 },
  },
};
test('архив выплат показывается только в своём пуле и не создаёт повторных операций', () => {
  const months = [{ month: '2025-03', amount: 10.15 }, { month: '2025-04', amount: 25.20 }];
  const saved = { ...owner, ownerPayoutArchive: { accountId: account.id, months } };
  const snapshot = { ...pool, investors: [saved, other] };
  assert.deepEqual(ownerPayoutArchive(account, saved), { total: 35.35, months: [months[1], months[0]] });
  assert.equal(months[0].month, '2025-03');
  assert.equal(ownerPayoutArchive({ ...account, id: 'other' }, saved), null);
  assert.equal(ownerPayoutArchive(account, { ...saved, userId: 'other' }), null);
  assert.equal(ownerPayoutArchive(account, { ...saved, isOwner: false }), null);
  for (const bad of [months[0], { month: '2025-13', amount: 50 }, { month: '2025-06', amount: -1 }]) {
    assert.equal(ownerPayoutArchive(account, { ...saved, ownerPayoutArchive: { accountId: account.id, months: [...months, bad] } }), null);
  }
  assert.deepEqual(ownerSummary(snapshot, saved), ownerSummary(pool, owner));
  assert.deepEqual(ownerHistory(snapshot, saved, [], [], []), ownerHistory(pool, owner, [], [], []));
});

test('обзор владельца разделяет начисления, остаток и ограниченную кассой выплату', () => {
  assert.deepEqual(ownerSummary(pool, owner), {
    capital: 1050,
    share: 50,
    earned: 500,
    paid: 120,
    reinvested: 100,
    available: 280,
    withdrawable: 160,
  });
  assert.equal(ownerSummary({ ...pool, cash: -1 }, owner).withdrawable, 0);
  assert.equal(ownerMonth(report, 'o').total, 500);
});
test('история исключает чужие операции и не дублирует возврат, реинвестирование и общую выплату', () => {
  const e = {
    accountId: 'test',
    date: day,
    category: 'Выплата инвестора',
    investorId: 'o',
    payoutType: 'PROFIT',
    amount: 100,
  };
  const rows = ownerHistory(
    pool,
    owner,
    [],
    [
      { ...e, id: 'owner_investor_1' },
      {
        ...e,
        id: 'owner_manager_1',
        investorId: undefined,
        payoutType: undefined,
        category: 'Моя выплата',
        amount: 20,
      },
      { ...e, id: 'back', amount: 50, payoutType: 'INVESTMENT' },
      { ...e, id: 'other', investorId: 'i' },
      { ...e, id: 'else', accountId: 'else' },
    ],
    []
  );
  const amounts = (kind) =>
    rows
      .filter((row) => row.kind === kind)
      .map((row) => row.amount)
      .sort((a, b) => a - b);
  assert.deepEqual(amounts('capital'), [1000]);
  assert.deepEqual(amounts('reinvest'), [100]);
  assert.deepEqual(amounts('payout'), [-120, -50]);
  assert.deepEqual(amounts('profit'), [500]);
});

test('подпись режима учитывает будущие условия и последнее сохранение на одну дату', async () => {
  const built = await build({
    entryPoints: ['src/poolDispositionLabel.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'silent',
  });
  const { poolDispositionSummary } = await import(
    'data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].contents).toString('base64')
  );
  const now = Date.parse('2026-12-13T14:00:00+03:00');
  const patch = (date, disposition, id = 'o') => ({ date, members: { [id]: { disposition, rate: 50 } } });
  const jan = '2026-12-31T21:00:00.000Z';
  const feb = '2027-01-31T21:00:00.000Z';
  const terms = [
    patch(jan, 'REINVEST_ALL', 'other'),
    patch(jan, 'REINVEST'),
    patch(jan, 'PAYABLE'),
    patch(feb, 'REINVEST_ALL'),
  ];
  const source = { poolAccounting: { terms, openingTerms: patch('2026-11-01', 'PAYABLE') } };
  const read = (at = now) => poolDispositionSummary(source, 'o', true, at);
  assert.equal(read().month, '2027-02');
  assert.match(read().label, /вложений и за управление/);
  terms.push(patch(jan, 'REINVEST'));
  assert.equal(read().month, '2027-01');
  assert.match(read().label, /только прибыль с вложений/);
  assert.equal(read(Date.parse(jan)).month, '2027-02');
  assert.equal(read(Date.parse(feb)).month, undefined);
  assert.match(read(Date.parse(feb)).label, /вложений и за управление/);
  terms.push(patch(jan, 'PAYABLE'), patch(feb, 'PAYABLE'));
  assert.equal(read().label, 'Оставлять для выплаты');
});
