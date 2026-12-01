import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import * as F from '../shared/funding.js';
import * as P from '../shared/profit.js';

const require = createRequire(import.meta.url);
const domain = require('../server/api/domain.js');
await domain.ready;
const compiled = await build({ entryPoints: ['src/cashProfitLedger.ts', 'src/utils.ts'], bundle: true, platform: 'node', format: 'esm', write: false, outdir: 'unused-tests', logLevel: 'silent' });
const [L, U] = await Promise.all(compiled.outputFiles.map(file => import(`data:text/javascript;base64,${Buffer.from(file.contents).toString('base64')}`)));
const cents = amount => Math.round(amount * 100);
const fixture = (rates = [70, 50]) => ({
  accounts: [{ id: 'a', name: 'Первый счёт', type: 'INVESTOR', ownerId: 'ia', initialBalance: 100000 }, { id: 'b', name: 'Второй счёт', type: 'INVESTOR', ownerId: 'ib', initialBalance: 100000 }],
  investors: [{ id: 'ia', name: 'Первый', initialAmount: 100000, profitPercentage: rates[0], joinedDate: '2026-01-01' }, { id: 'ib', name: 'Второй', initialAmount: 100000, profitPercentage: rates[1], joinedDate: '2026-01-01' }],
  sales: [{ id: 'sale', type: 'INSTALLMENT', accountId: 'a', customerId: 'client', productName: 'Товар', startDate: '2026-11-01', status: 'ACTIVE', buyPrice: 100000, totalAmount: 200000, downPayment: 20000, remainingAmount: 160000,
    funding: [{ accountId: 'a', amount: 60000 }, { accountId: 'b', amount: 40000 }], paymentPlan: [
      { id: 'planned', date: '2026-11-15', amount: 180000, isPaid: true, isRealPayment: false },
      { id: 'paid', date: '2026-11-15', amount: 20000, isPaid: true, isRealPayment: true },
    ] }],
  expenses: [{ id: 'exp_sale_sale', accountId: 'a', amount: 60000, date: '2026-11-01', category: 'Себестоимость' }, { id: 'exp_sale_sale__b', accountId: 'b', amount: 40000, date: '2026-11-01', category: 'Себестоимость' }],
});
const ledger = input => L.cashProfitLedgers({ ...input, sales: F.expandFundedSales(input.sales), customers: [], period: { start: '2026-01-01', end: '2026-12-31' } });

test('совместный закуп: приход и списание одинаковы в кассе приложения и API', () => {
  const f = fixture(), original = structuredClone(f), pieces = F.expandFundedSales(f.sales);
  assert.deepEqual(pieces.map(p => p.paymentPlan.find(p => p.id === 'paid').amount), [12000, 8000]);
  assert.deepEqual(domain.accountBalances(f.accounts, f.sales, f.expenses), { a: 64000, b: 76000 });
  assert.deepEqual(U.computeAccountBalances(f.accounts, pieces, f.expenses), { a: 64000, b: 76000 });
  assert.equal(pieces.reduce((n, p) => n + domain.collected(p), 0), 40000);
  assert.deepEqual(f, original);
});

test('свой процент каждого инвестора применяется к прибыли его счёта, остаток получает управляющий', () => {
  for (const a of [0, 40, 50, 70, 100]) for (const b of [0, 40, 50, 70, 100]) {
    const f = fixture([a, b]), result = ledger(f);
    // Пришло 40000, половина — прибыль; счета профинансировали 60% и 40% закупа.
    assert.equal(result.investors.get('ia')?.received || 0, 12000 * a / 100);
    assert.equal(result.investors.get('ib')?.received || 0, 8000 * b / 100);
    assert.equal(result.manager.received, 12000 * (100 - a) / 100 + 8000 * (100 - b) / 100);
    assert.equal(result.manager.received + [...result.investors.values()].reduce((n, l) => n + l.received, 0), 20000);
  }
});

test('основной счёт без инвестора получает свою прибыль целиком, второй сохраняет условие 50/50', () => {
  const f = fixture(); f.accounts[0] = { ...f.accounts[0], type: 'MAIN', ownerId: undefined };
  const result = ledger(f);
  assert.equal(result.investors.get('ia')?.received || 0, 0);
  assert.equal(result.investors.get('ib').received, 4000);
  assert.equal(result.manager.received, 16000);
});

test('месячный пул в совместном договоре распределяет только свою долю, включая управленческую долю участника', t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-30T12:00:00+03:00'));
  const f = fixture();
  const opening = { date: '2026-11-01T00:00:00+03:00', members: { x: { rate: 80, disposition: 'PAYABLE' }, y: { rate: 40, disposition: 'PAYABLE' } }, managerShareSplit: [{ investorId: 'y', percent: 50 }] };
  f.accounts[1] = { id: 'b', name: 'Месячный пул', type: 'POOL', initialBalance: 100000, poolMemberIds: ['x', 'y'], poolAccounting: { version: 1, startMonth: '2026-11', openingTerms: opening, terms: [opening], closed: [], reinvestments: [], excludedSaleIds: [] } };
  f.investors = [f.investors[0], ...['x', 'y'].map(id => ({ id, name: id, initialAmount: 100000, profitPercentage: opening.members[id].rate, joinedDate: '2026-01-01' }))];
  const result = ledger(f);
  assert.equal(result.investors.get('ia').received, 8400);
  assert.equal(result.investors.get('x').received, 3200);
  assert.equal(result.investors.get('y').received, 3200);
  assert.equal(result.manager.received, 5200);
  const report = P.poolMonthlyReports(f.accounts[1], f.investors, F.expandFundedSales(f.sales), f.expenses, Date.now())[0];
  assert.equal(report.gross, 8000);
  assert.deepEqual(report.issues, []);
  assert.equal(report.allocations.reduce((n, r) => n + r.amount, 0), 8000);
});

test('скидка из прибыли и режим без прибыли с первого взноса сохраняют доли сторон', () => {
  for (const profitFromPaymentsOnly of [false, true]) {
    const f = fixture();
    f.sales[0].paymentPlan[1] = { ...f.sales[0].paymentPlan[1], amount: 15000, discountAmount: 5000, discountFromProfit: true };
    const result = ledger({ ...f, profitFromPaymentsOnly });
    const profit = domain.moneyIn(f.sales[0]).reduce((sum, payment) => sum + P.moneyInProfit(f.sales[0], payment, profitFromPaymentsOnly), 0);
    assert.equal(cents(result.investors.get('ia').received), cents(profit * .6 * .7));
    assert.equal(cents(result.investors.get('ib').received), cents(profit * .4 * .5));
    assert.equal(cents(result.manager.received), cents(profit * (.6 * .3 + .4 * .5)));
  }
});

test('шесть счетов: суммы закупа, первого взноса, оплаты и долга не теряются при округлении', () => {
  const amounts = [400000, 650000, 450000, 400000, 125000, 350000];
  const sale = { ...fixture().sales[0], buyPrice: 2375000, totalAmount: 3060000, downPayment: 600000, remainingAmount: 2000000, funding: amounts.map((amount, i) => ({ accountId: String(i), amount })), paymentPlan: [{ id: 'paid', amount: 460000, date: '2026-11-01', isPaid: true, isRealPayment: true }] };
  const pieces = F.fundingPieces(sale);
  assert.deepEqual(pieces.map(p => p.buyPrice), amounts);
  for (const key of ['buyPrice', 'totalAmount', 'downPayment', 'remainingAmount']) assert.equal(pieces.reduce((n, p) => n + cents(p[key]), 0), cents(sale[key]));
  assert.equal(pieces.reduce((n, p) => n + cents(p.paymentPlan[0].amount), 0), 46000000);
  assert.deepEqual(pieces.map(p => p.paymentPlan[0].amount), [77473.69, 125894.74, 87157.89, 77473.68, 24210.53, 67789.47]);
});

test('копеечная оплата с четырёх счетов не создаёт отрицательное поступление', () => {
  const shares = [.01, .33, .33, .33].map((share, i) => ({ accountId: String(i), share }));
  for (const amount of [.01, .02, .03, .04, .05]) {
    const parts = F.splitByShares(amount, shares);
    assert(parts.every(p => p >= 0), JSON.stringify({ amount, parts }));
    assert.equal(parts.reduce((n, p) => n + cents(p), 0), cents(amount));
  }
});

test('округление малых оплат и скидок сохраняет сумму и знак для двух–восьми счетов', () => {
  for (let count = 2; count <= 8; count++) {
    const weights = Array.from({ length: count }, (_, i) => i === 0 ? 1 : 33 + i), total = weights.reduce((a, b) => a + b, 0);
    const shares = weights.map((weight, i) => ({ accountId: String(i), share: weight / total }));
    for (let amount = 1; amount <= 200; amount++) for (const sign of [1, -1]) {
      const parts = F.splitByShares(sign * amount / 100, shares);
      assert(parts.every(p => p * sign >= 0), JSON.stringify({ count, amount, sign, parts }));
      assert.equal(parts.reduce((n, p) => n + cents(p), 0), sign * amount);
    }
  }
});
