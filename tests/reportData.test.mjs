import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { expandFundedSales } from '../shared/funding.js';

const compiled = await build({ entryPoints: ['src/reportData.ts'], bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent' });
const { buildReportData, scopeReportItems } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString('base64')}`);
const period = { start: '2026-11-01', end: '2026-11-30' };
function fixture() {
    const investors = [
        { id: 'alice', name: 'Первый', initialAmount: 10000, profitPercentage: 40, joinedDate: '2026-01-01' },
        { id: 'bob', name: 'Второй', initialAmount: 10000, profitPercentage: 75, joinedDate: '2026-01-01' },
    ];
    const accounts = [{ id: 'a', type: 'INVESTOR', ownerId: 'alice' }, { id: 'b', type: 'INVESTOR', ownerId: 'bob' }];
    const sale = (id, accountId, buyPrice, totalAmount, paid) => ({
        id, accountId, customerId: `client-${id}`, productName: id, type: 'INSTALLMENT', status: 'ACTIVE',
        buyPrice, totalAmount, downPayment: 0, remainingAmount: totalAmount - paid, startDate: '2026-11-01',
        paymentPlan: [{ id: `paid-${id}`, date: '2026-11-15', amount: paid, isPaid: true, isRealPayment: true, recordedByUserId: 'emp' }],
    });
    const raw = [sale('first', 'a', 1000, 1500, 600), sale('second', 'b', 2000, 3000, 900),
        { ...sale('shared', 'a', 1000, 1500, 600), funding: [{ accountId: 'a', amount: 600 }, { accountId: 'b', amount: 400 }] }];
    return { accounts, investors, sales: expandFundedSales(raw), expenses: [], appSettings: {} };
}
const report = (f, accountId) => buildReportData({ ...f, filters: { accountId, period } });
const near = (a, b) => assert(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

test('выбранный счёт: поступления и прибыль включают только его часть совместного договора', () => {
    const f = fixture();
    const before = JSON.stringify(f);
    assert.deepEqual(report(f, 'a'), { customerPaymentsInPeriod: 960, expectedManagerProfit: 480, expectedInvestorProfit: 320, realizedManagerProfit: 192, realizedInvestorProfit: 128 });
    const b = report(f, 'b');
    assert.equal(b.customerPaymentsInPeriod, 1140);
    near(b.expectedManagerProfit, 300); near(b.expectedInvestorProfit, 900);
    near(b.realizedManagerProfit, 95); near(b.realizedInvestorProfit, 285);
    assert.equal(JSON.stringify(f), before, 'отчёт не изменяет финансовые записи');
});

test('все счета: суммы равны сумме отдельных отчётов без повторного разбиения финансирования', () => {
    const f = fixture(), all = report(f, 'ALL'), a = report(f, 'a'), b = report(f, 'b');
    for (const key of Object.keys(all)) near(all[key], a[key] + b[key]);
    assert.equal(all.customerPaymentsInPeriod, 2100);
    assert.equal(new Set(scopeReportItems(f.sales, 'ALL').map(s => s.id)).size, 3);
    assert.equal(scopeReportItems(f.sales, 'a').length, 2);
});

test('расходы из прибыли и премии сотрудников не переносятся между счетами', () => {
    const f = fixture();
    f.expenses = [
        { id: 'cost-a', accountId: 'a', amount: 50, date: '2026-11-12', fromProfit: true, category: 'Аренда' },
        { id: 'cost-b', accountId: 'b', amount: 80, date: '2026-11-12', fromProfit: true, category: 'Аренда' },
    ];
    f.employees = [{ id: 'emp', profitPercentage: 10, profitBase: 'PAYMENTS', profitSource: 'MANAGER' }];
    const a = report(f, 'a'), b = report(f, 'b'), all = report(f, 'ALL');
    near(a.realizedManagerProfit, 162 - 19.2); near(a.realizedInvestorProfit, 108);
    near(b.realizedManagerProfit, 75 - 9.5); near(b.realizedInvestorProfit, 225);
    for (const key of Object.keys(all)) near(all[key], a[key] + b[key]);
    f.expenses[1].amount = 99999;
    assert.deepEqual(report(f, 'a'), a, 'изменение чужого расхода не влияет на выбранный счёт');
});

test('общая премия сохраняет раздельные доли инвестора и управляющего на каждом счёте', () => {
    const f = fixture();
    f.employees = [{ id: 'emp', profitPercentage: 10, profitBase: 'PAYMENTS', profitSource: 'SHARED' }];
    const a = report(f, 'a'), b = report(f, 'b');
    near(a.realizedManagerProfit, 192 * .9); near(a.realizedInvestorProfit, 128 * .9);
    near(b.realizedManagerProfit, 95 * .9); near(b.realizedInvestorProfit, 285 * .9);
});

test('пустой или удалённый счёт не возвращает данные остальных счетов', () => {
    const f = fixture();
    assert(Object.values(report(f, 'missing')).every(v => v === 0));
    assert.deepEqual(scopeReportItems(f.sales, 'missing'), []);
    assert.deepEqual(scopeReportItems(f.expenses, 'missing'), []);
});

test('границы периода — местные календарные сутки, включая ранние платежи и расходы', () => {
    const f = fixture(), sale = f.sales[0];
    const localDate = (day, h, m, sec, ms = 0) => new Date(2026, 10, day, h, m, sec, ms).toISOString();
    const dates = [localDate(1, 0, 0, 0), '2026-11-01', localDate(30, 23, 59, 59, 999), new Date(2026, 9, 31, 23, 59, 59, 999).toISOString(), new Date(2026, 11, 1, 0, 0, 0).toISOString()];
    f.sales = [{ ...sale, paymentPlan: dates.map((date, n) => ({ id: `p${n}`, date, amount: 100, isPaid: true, isRealPayment: true })) }];
    f.expenses = [{ id: 'early-cost', accountId: 'a', amount: 50, date: localDate(1, 0, 0, 0), fromProfit: true }];
    const r = report(f, 'a');
    assert.equal(r.customerPaymentsInPeriod, 300);
    near(r.realizedManagerProfit, 60 - 30); near(r.realizedInvestorProfit, 40 - 20);
});

test('настройка без первых взносов одинаково применяется к выбранному счёту', () => {
    const f = fixture(); f.sales = [{ ...f.sales[0], downPayment: 300, startDate: '2026-11-02' }];
    assert.equal(report(f, 'a').customerPaymentsInPeriod, 900);
    f.appSettings.collectedWithoutDownPayment = true;
    assert.equal(report(f, 'a').customerPaymentsInPeriod, 600);
    assert.equal(report(f, 'b').customerPaymentsInPeriod, 0);
});

test('месячный пул не получает операции другого счёта', () => {
    const f = fixture();
    const terms = { date: '2026-11-01', members: { alice: { rate: 40, disposition: 'PAYABLE' } }, managerShareSplit: [] };
    f.accounts[0] = { id: 'a', type: 'POOL', poolMemberIds: ['alice'], poolAccounting: { version: 1, startMonth: '2026-11', openingTerms: terms, terms: [terms], closed: [], excludedSaleIds: [], reinvestments: [] } };
    const originalNow = Date.now; Date.now = () => Date.parse('2026-12-01T00:00:00+03:00') - 1;
    try {
        const a = report(f, 'a');
        near(a.realizedManagerProfit, 192); near(a.realizedInvestorProfit, 128);
        f.sales.find(s => s.id === 'second').paymentPlan[0].amount = 9000000;
        f.expenses.push({ id: 'foreign-cost', accountId: 'b', fromProfit: true, amount: 200000, date: '2026-11-20' });
        assert.deepEqual(report(f, 'a'), a);
    } finally { Date.now = originalNow; }
});
