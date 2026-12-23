import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { expandFundedSales } from '../shared/funding.js';

const compiled = await build({
  stdin: { contents: `
    export { buildReportSnapshot } from './src/reportSnapshot';
    export { buildReportData } from './src/reportData';
    export { cashProfitLedgers } from './src/cashProfitLedger';
    export { indexContracts, contractMetrics } from './src/contractMetrics';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { buildReportSnapshot, buildReportData, cashProfitLedgers, indexContracts, contractMetrics } =
  await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].contents).toString('base64'));

const period = { start: '2026-11-01', end: '2026-11-30' };
const sale = {
  id: 's1', customerId: 'client', accountId: 'a', productName: 'Товар',
  type: 'INSTALLMENT', status: 'ACTIVE', startDate: '2026-10-25', buyPrice: 10000,
  totalAmount: 20000, downPayment: 0, remainingAmount: 12000,
  paymentPlan: [
    { id: 'd1', date: '2026-11-03', amount: 10000, isRealPayment: false },
    { id: 'd2', date: '2026-12-03', amount: 10000, isRealPayment: false },
    { id: 'p', date: '2026-11-05', amount: 8000, isRealPayment: true, isPaid: true, recordedByUserId: 'emp' },
  ],
};

function fixture() {
  return {
    filters: { accountId: 'ALL', period }, appSettings: {}, expenses: [], sales: [structuredClone(sale)],
    accounts: [{ id: 'a', type: 'INVESTOR', ownerId: 'i1' }, { id: 'b', type: 'INVESTOR', ownerId: 'i2' }],
    investors: [1, 2].map(n => ({
      id: 'i' + n, name: 'Участник ' + n, joinedDate: '2026-01-01', initialAmount: 10000, profitPercentage: n * 25,
    })),
  };
}

test('Снимок отчёта сохраняет доли совместного договора и учитывает премию сотрудника', () => {
  const f = fixture();
  f.sales = expandFundedSales([{ ...sale, funding: [{ accountId: 'a', amount: 6000 }, { accountId: 'b', amount: 4000 }] }]);
  f.employees = [{ id: 'emp', profitPercentage: 10, profitBase: 'PAYMENTS', profitSource: 'SHARED' }];
  const before = structuredClone(f);
  const all = buildReportSnapshot(f);
  assert.deepEqual(f, before);
  assert.deepEqual(all.data, buildReportData(f));
  assert.deepEqual(all.investors.map(row => [row.salesCount, row.expectedProfit, row.realizedProfit]),
    [[1, 1500, 600], [1, 2000, 800]]);
  for (const accountId of ['a', 'b', 'missing']) {
    const input = { ...f, filters: { accountId, period } };
    const filtered = buildReportSnapshot(input);
    assert.deepEqual(filtered.data, buildReportData(input));
    assert.deepEqual(filtered.investors, []);
    assert.equal(filtered.pool, null);
  }
  f.accounts[1].ownerId = 'i1';
  const single = buildReportSnapshot(f);
  assert.equal(single.investors[0].salesCount, 1);
  assert.equal(single.investors[0].realizedProfit, 1000);
  assert.equal(single.investors[1].realizedProfit, 0);
});

test('Общий пул — месячные начисления не дублируются и совпадают с кассой после смены периода', () => {
  const saved = Date.now;
  Date.now = () => Date.parse('2026-11-30T20:59:59Z');
  try {
    const f = fixture();
    const terms = { date: '2026-11-01', members: { i1: { rate: 25 }, i2: { rate: 50 } }, managerShareSplit: [] };
    f.accounts = [{ id: 'a', name: 'Пул', type: 'POOL', poolMemberIds: ['i1', 'i2'],
      poolAccounting: { version: 1, startMonth: '2026-11', openingTerms: terms, terms: [terms],
        closed: [], excludedSaleIds: [], reinvestments: [] } }];
    f.expenses.push({ id: 'cost', accountId: 'a', amount: 1000, category: 'Аренда',
      date: '2026-11-10', fromProfit: true, profitSource: 'SHARED' });
    const before = structuredClone(f);
    const ledger = cashProfitLedgers({ ...f, customers: [], period });
    const all = buildReportSnapshot(f);
    assert.deepEqual(all.data, buildReportData(f));
    for (const row of all.investors) assert.equal(row.realizedProfit, ledger.investors.get(row.inv.id).received);
    const selected = buildReportSnapshot({ ...f, filters: { accountId: 'a', period } });
    assert.equal(selected.pool.totalReceived, 3000);
    assert.equal(selected.pool.rows.find(r => r.isManager).received, ledger.manager.received);
    assert.deepEqual(f, before);
    const other = buildReportSnapshot({ ...f, filters: { accountId: 'ALL', period: { start: '2026-10-01', end: '2026-10-31' } } });
    assert.equal(other.data.realizedManagerProfit, 0);
    assert.equal(other.investors[0].realizedProfit, 0);
    f.sales[0].paymentPlan.pop();
    f.sales[0].remainingAmount = 20000;
    assert.equal(buildReportSnapshot(f).data.customerPaymentsInPeriod, 0);
  } finally { Date.now = saved; }
});

test('Список договоров исключает служебные операции, сохраняет просрочку и пересчитывает график после оплаты', () => {
  const today = new Date(2026, 10, 20);
  const active = { ...sale, id: 'active', remainingAmount: 10000 };
  const closed = { ...sale, id: 'closed', remainingAmount: 0, status: 'COMPLETED' };
  const clients = new Map([['client', {}]]);
  const rows = [sale, active, closed, { ...sale, customerId: 'system_deposit' }];
  const list = indexContracts(rows, clients, today);
  assert.deepEqual(list.groups.ALL, [sale, active, closed]);
  assert.deepEqual(list.groups.OVERDUE, [sale]);
  assert.deepEqual(list.groups.ACTIVE, [active]);
  assert.deepEqual(list.groups.ARCHIVE, [closed]);
  assert.equal(list.overdue.get(sale), 2000);
  for (const row of list.groups.ALL) {
    assert.deepEqual(list.metrics(row), contractMetrics(row, today));
    assert.equal(list.metrics(row), list.metrics(row));
  }
  const paid = { ...sale, remainingAmount: 0, status: 'COMPLETED' };
  assert.equal(indexContracts([paid], clients, today).overdue.get(paid), 0);
  assert.equal(indexContracts([sale], clients, new Date(2026, 10, 2)).groups.OVERDUE.length, 0);
});
