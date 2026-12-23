const { test, before, after } = require('node:test');
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const { Pool } = require('pg');
const { createPoolService } = require('./service');
const { hash } = require('../ai/canonical');
const url = process.env.POOL_TEST_DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5434/finuchet';
if (!['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname))
    throw Error('Pool tests require a LOCAL isolated database.');
const raw = new Pool({ connectionString: url }), schema = `pool_test_${crypto.randomBytes(7).toString('hex')}`;
let db, P, F;
before(async () => {
    await raw.query(`CREATE SCHEMA ${schema}`);
    db = new Pool({ connectionString: url, options: `-c search_path=${schema}`, max: 8 });
    await db.query("CREATE TABLE users(id text PRIMARY KEY,name text,email text UNIQUE,password text,role text,manager_id text,phone text,permissions jsonb,blocked boolean DEFAULT false)");
    await db.query("CREATE TABLE data_items(id text PRIMARY KEY,user_id text NOT NULL REFERENCES users(id),type text NOT NULL,data jsonb NOT NULL,updated_at timestamptz DEFAULT now())");
    P = await import('../../shared/profit.js');
    F = await import('../../shared/funding.js');
});
after(async () => { if (db)
    await db.end(); await raw.query(`DROP SCHEMA ${schema} CASCADE`); await raw.end(); });
let seq = 0;
const req = () => `request_${++seq}_${crypto.randomUUID()}`;
const save = async (owner, type, data) => db.query('INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4)', [data.id, owner, type, JSON.stringify(data)]);
async function fixture({ monthly = true, now = '2026-12-01T09:00:00+03:00', auto = false } = {}) {
    const owner = `owner_${++seq}`, id = `pool_${owner}`, iid = `a_${owner}`, bid = `b_${owner}`;
    await db.query("INSERT INTO users(id,name,role) VALUES($1,'Тест','manager')", [owner]);
    const ii = [{ id: iid, name: 'Первый', initialAmount: 1e6, profitPercentage: 50, joinedDate: '2026-11-01T00:00:00+03:00' }, { id: bid, name: 'Второй', initialAmount: 1e6, profitPercentage: 50, joinedDate: '2026-11-01T00:00:00+03:00' }];
    const terms = { date: '2026-11-01T00:00:00+03:00', members: Object.fromEntries(ii.map(i => [i.id, { rate: 50, disposition: auto && i.id === iid ? 'REINVEST' : 'PAYABLE' }])), managerShareSplit: [] };
    const account = { id, userId: owner, name: 'Общий', type: 'POOL', initialBalance: 2000000, poolMemberIds: ii.map(i => i.id), ...(monthly ? { poolAccounting: { version: 1, startMonth: '2026-11', openingTerms: terms, terms: [terms], closed: [], excludedSaleIds: [], reinvestments: [], requests: [] } } : {}) };
    const sale = { id: `sale_${owner}`, accountId: id, type: 'INSTALLMENT', customerId: 'client', productName: 'Товар', startDate: '2026-11-01', buyPrice: 100000, totalAmount: 200000, downPayment: 0, paymentPlan: [{ id: 'p', date: '2026-11-20T12:00:00+03:00', amount: 200000, isPaid: true, isRealPayment: true }] };
    await save(owner, 'accounts', account);
    for (const i of ii)
        await save(owner, 'investors', i);
    await save(owner, 'sales', sale);
    const svc = createPoolService({ pool: db, checkFeatureAccess: async () => ({ allowed: true }), getSubscriptionState: async () => ({ expired: false }), now: () => Date.parse(now) });
    return { owner, id, iid, bid, ii, account, sale, svc, call: (action, data) => svc.mutate(owner, id, action, { requestId: req(), ...data }) };
}
test('повтор одного пополнения при потере ответа и 8 параллельных запросах даёт одну запись', async () => { const f = await fixture(), input = { requestId: req(), investorId: f.iid, amount: 10000, kind: 'DEPOSIT' }; await Promise.all(Array.from({ length: 8 }, () => f.svc.mutate(f.owner, f.id, 'capital', input))); const v = await f.svc.preview(f.owner, f.id); assert.equal(v.investors.find(i => i.id === f.iid).initialAmount, 1010000); assert.equal((await db.query("SELECT id FROM data_items WHERE user_id=$1 AND type='sales'", [f.owner])).rows.length, 2); });
test('параллельные разные пополнения не перезаписывают капитал друг друга', async () => { const f = await fixture(); await Promise.all(Array.from({ length: 6 }, () => f.call('capital', { investorId: f.iid, amount: 1000, kind: 'DEPOSIT' }))); const v = await f.svc.preview(f.owner, f.id); assert.equal(v.investors.find(i => i.id === f.iid).initialAmount, 1006000); });
test('один requestId с другой суммой отвергается', async () => { const f = await fixture(), input = { requestId: req(), investorId: f.iid, amount: 1000, kind: 'DEPOSIT' }; await f.svc.mutate(f.owner, f.id, 'capital', input); await assert.rejects(f.svc.mutate(f.owner, f.id, 'capital', { ...input, amount: 2000 }), e => e.status === 409); });
test('закрытие месяца сохраняет начисления, повторный запрос не создаёт второе реинвестирование', async () => { const f = await fixture({ auto: true }); const preview = await f.svc.preview(f.owner, f.id), report = preview.reports.find(r => r.month === '2026-11'); const input = { requestId: req(), month: '2026-11', confirmed: true, fingerprint: report.fingerprint }; await f.svc.mutate(f.owner, f.id, 'close', input); await f.svc.mutate(f.owner, f.id, 'close', input); const v = await f.svc.preview(f.owner, f.id); assert.equal(v.account.poolAccounting.closed.length, 1); assert.equal(v.account.poolAccounting.reinvestments.length, 1); assert.equal(v.investors.find(i => i.id === f.iid).initialAmount, 1025000); assert.equal(v.balances.investors[f.iid].available, 0); assert.equal((await db.query("SELECT id FROM data_items WHERE user_id=$1 AND type='sales'", [f.owner])).rows.length, 1); });
test('зафиксированный автоматически месяц не меняется от повторного запроса старого клиента', async () => { const f=await fixture();const p=await f.svc.preview(f.owner,f.id);const snapshot=p.account.poolAccounting.closed[0];const changed=structuredClone(f.sale);changed.paymentPlan[0].amount=100000;await db.query('UPDATE data_items SET data=$1 WHERE id=$2',[JSON.stringify(changed),changed.id]);const v=await f.call('close',{month:'2026-11',confirmed:true,fingerprint:p.reports[0].fingerprint});assert.deepEqual(v.account.poolAccounting.closed[0],snapshot); });
test('текущий месяц не фиксируется, завершённый рассчитывается без подтверждения',async()=>{const f=await fixture({now:'2026-11-20T10:00:00+03:00'});await assert.rejects(f.call('close',{month:'2026-11',confirmed:true}),e=>e.status===409);const g=await fixture();const v=await g.svc.preview(g.owner,g.id);assert.equal(v.account.poolAccounting.closed.length,1);assert.equal(v.balances.investors[g.iid].available,25000);});

async function previewEntryDate(f, entryDate) {
    const input = { investorId: f.bid, entryDate };
    const { entryDateCorrection } = await f.svc.preview(f.owner, f.id, { entryDateCorrection: input });
    return { input: { ...input, confirmed: true, fingerprint: entryDateCorrection.fingerprint }, review: entryDateCorrection };
}

test('остаток для формы выплаты совпадает с проверкой пула и исключает будущие операции', async () => {
    const f=await fixture();
    const first=await f.svc.preview(f.owner,f.id);
    assert.equal(first.cash,2200000);
    await save(f.owner,'sales',{...f.sale,id:`future_income_${f.owner}`,paymentPlan:[{id:'future',amount:50000,isPaid:true,isRealPayment:true,date:'2027-01-01'}]});
    await save(f.owner,'expenses',{id:`future_expense_${f.owner}`,accountId:f.id,amount:20000,category:'Аренда',date:'2027-01-01'});
    const future=await f.svc.preview(f.owner,f.id);
    assert.equal(future.cash,first.cash);
    assert.deepEqual(future.balances,first.balances);
    await f.call('capital',{investorId:f.iid,amount:1000,kind:'WITHDRAW'});
    assert.equal((await f.svc.preview(f.owner,f.id)).cash,first.cash-1000);
});

test('профиль участника месячного пула защищён при удалении через управление пользователями', async () => {
    const monthly = await fixture();
    const legacy = await fixture({ monthly: false });
    await assert.rejects(monthly.svc.guardMemberDeletion(db, monthly.owner, monthly.iid), error =>
        error.status === 409 && /Учёт общего пула/.test(error.message));
    await monthly.svc.guardMemberDeletion(db, monthly.owner, legacy.iid);
    await legacy.svc.guardMemberDeletion(db, legacy.owner, legacy.iid);
    const preview = await monthly.svc.preview(monthly.owner, monthly.id);
    assert(preview.investors.some(investor => investor.id === monthly.iid));
    assert.equal(preview.balances.investors[monthly.iid].earned, 25000);
});

test('при выходе возвращается капитал один раз, а прошлый расчёт и карточка сохраняются', async () => {
    const f = await fixture();
    const { account } = await f.svc.preview(f.owner, f.id);
    const [closed] = account.poolAccounting.closed;
    const { ready, accountBalances } = require('../api/domain');
    await ready;
    const cash = ({ accounts, sales, expenses, retailSales }) => accountBalances(accounts, sales, expenses, retailSales)[f.id];
    const initialCash = cash(await f.svc.load(db, f.owner));
    const withdraw = { requestId: req(), investorId: f.iid, kind: 'WITHDRAW', amount: 1000000 };
    const first = await f.svc.mutate(f.owner, f.id, 'capital', withdraw);
    assert.equal(first.changed.expenses[0].payoutType, 'INVESTMENT');
    assert.equal(first.changed.expenses[0].fromProfit, false);
    assert((await f.svc.mutate(f.owner, f.id, 'capital', withdraw)).replayed);
    const exit = await f.call('exit', { investorId: f.iid });
    assert.equal(exit.changed.expenses.length, 0);
    assert.deepEqual(exit.account.poolAccounting.closed, [closed]);
    assert.equal(exit.balances.investors[f.iid].available, 25000);
    assert(exit.investors.find(i => i.id === f.iid).leftPoolDate);
    const data = await f.svc.load(db, f.owner);
    assert.equal(cash(data), initialCash - 1000000);
    assert.deepEqual(data.expenses.map(e => e.amount), [1000000]);
    assert.deepEqual(data.sales, [f.sale]);
    await assert.rejects(f.svc.guardMemberDeletion(db, f.owner, f.iid), { status: 409 });
});

for (const firstDate of ['2026-11-10', '2026-12-01']) {
    test(`новый пул с первым входом ${firstDate} принимает более раннего инвестора`, async () => {
        const f = await fixture();
        const add = (accountId, input) => f.svc.mutate(f.owner, accountId, 'addInvestor', input);
        const first = await add('new', {
            requestId: req(), newPoolName: 'Новый пул', name: 'Первый',
            amount: 100000, rate: 100, date: firstDate,
        });
        const id = first.account.id;
        assert.equal(first.account.poolAccounting.startMonth, firstDate.slice(0, 7));
        assert.equal(P.poolDay(first.changed.sales[0].startDate), firstDate);
        assert.deepEqual((await f.svc.preview(f.owner, id)).account.poolAccounting.closed, []);

        const secondInput = { requestId: req(), name: 'Второй', amount: 100000, rate: 100, date: '2026-10-05' };
        const second = await add(id, secondInput);
        assert.equal(second.account.poolAccounting.startMonth, '2026-10');
        assert.equal(P.poolDay(second.changed.sales[0].startDate), secondInput.date);
        assert.equal(P.poolDay(second.account.poolAccounting.openingTerms.date), '2026-10-01');
        assert.equal(P.poolDay(second.investors.find(i => i.name === 'Первый').joinedDate), firstDate);
        const replay = await add(id, secondInput);
        assert.equal(replay.replayed, true);
        assert.equal(replay.changed.sales.length, 2);
        assert.deepEqual(replay.account.poolAccounting.closed, []);

        await save(f.owner, 'sales', {
            ...f.sale, id: `opening_sale_${f.owner}`, accountId: id, startDate: '2026-11-15',
        });
        const settled = await f.svc.preview(f.owner, id);
        const { closed } = settled.account.poolAccounting;
        assert.deepEqual(closed.map(r => r.month), ['2026-10', '2026-11']);
        const [a, b] = ['Первый', 'Второй'].map(name => settled.investors.find(i => i.name === name).id);
        const expectedFirst = firstDate === '2026-11-10' ? 50000 : 0;
        assert.equal(settled.balances.investors[a].earned, expectedFirst);
        assert.equal(settled.balances.investors[b].earned, 100000 - expectedFirst);
        await assert.rejects(add(id, { ...secondInput, requestId: req(), date: '2026-09-01' }), e => e.status === 409);
        assert.deepEqual((await f.svc.preview(f.owner, id)).account.poolAccounting.closed, closed);
    });
}

test('в новом пуле договор текущего месяца и пустой рассчитанный месяц не блокируют ранний вход', async () => {
    const f = await fixture();
    const first = await f.svc.mutate(f.owner, 'new', 'addInvestor', {
        requestId: req(), newPoolName: 'Новый пул', name: 'Первый', amount: 100000, rate: 100, date: '2026-11-10',
    });
    const id = first.account.id;
    await save(f.owner, 'sales', {
        ...f.sale, id: `current_sale_${f.owner}`, accountId: id, startDate: '2026-12-01',
        paymentPlan: [{ ...f.sale.paymentPlan[0], date: '2026-12-01T08:00:00+03:00' }],
    });
    const before = await f.svc.preview(f.owner, id);
    assert.deepEqual(before.account.poolAccounting.closed.map(report => [report.month, report.gross]), [['2026-11', 0]]);
    const second = await f.svc.mutate(f.owner, id, 'addInvestor', {
        requestId: req(), name: 'Второй', amount: 100000, rate: 100, date: '2026-10-20',
    });
    assert.equal(second.account.poolAccounting.startMonth, '2026-10');
    assert.equal(P.poolDay(second.changed.sales[0].startDate), '2026-10-20');
    const after = await f.svc.preview(f.owner, id);
    assert.deepEqual(after.account.poolAccounting.closed.map(report => [report.month, report.gross]), [['2026-10', 0], ['2026-11', 0]]);
    assert.equal(after.reports.find(report => report.month === '2026-12').gross, 100000);
    assert.equal(after.balances.manager.earned, 0);
    const third = await f.svc.mutate(f.owner, id, 'addInvestor', {
        requestId: req(), name: 'Третий', amount: 100000, rate: 100, date: '2026-11-18',
    });
    const final = await f.svc.preview(f.owner, id);
    const thirdId = third.changed.investors[0].id;
    const november = final.account.poolAccounting.closed.find(report => report.month === '2026-11');
    assert.equal(november.gross, 0);
    assert(november.shares.some(row => row.investorId === thirdId));
    const amounts = Object.values(final.balances.investors).map(row => Math.round(row.earned * 100));
    assert.deepEqual(amounts.sort((a, b) => a - b), [3333333, 3333333, 3333334]);
});

// Второй капитал участвует 15 дней. База графика — 51 день, месячная — 20 дней.
for (const [basis, expectedSecond] of [['MONTH', 18750], ['SCHEDULE_PERIOD', 7352.94]]) {
    test(`исправление первого входа в открытом месяце по способу ${basis}`, async () => {
        const f = await fixture({ now: '2026-11-26T09:00:00+03:00' });
        f.account.poolAccounting.openingTerms.profitBasis = basis;
        f.account.poolAccounting.terms[0].profitBasis = basis;
        await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [JSON.stringify(f.account), f.id]);
        f.ii[0].joinedDate = '2026-10-01T00:00:00+03:00';
        await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [JSON.stringify(f.ii[0]), f.iid]);
        f.sale.startDate = '2026-10-01';
        f.sale.paymentPlan = [
            { id: 'planned', date: '2026-11-21', amount: 200000, isPaid: true, isRealPayment: false },
            { ...f.sale.paymentPlan[0], date: '2026-11-21' },
        ];
        await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [JSON.stringify(f.sale), f.sale.id]);
        const plan = await previewEntryDate(f, '2026-11-06');
        assert.equal(plan.review.rows.find(r => r.id === f.bid).after, expectedSecond);
        assert.deepEqual(plan.review.months, []);
        assert.equal((await f.svc.preview(f.owner, f.id)).investors.find(i => i.id === f.bid).joinedDate, f.ii[1].joinedDate);
        const result = await f.call('correctEntryDate', plan.input);
        assert.equal(result.balances.investors[f.bid].earned, expectedSecond);
        assert.equal(result.balances.investors[f.iid].earned, 50000 - expectedSecond);
        assert.equal(result.balances.manager.earned, 50000);
        assert.equal(result.changed.sales.length + result.changed.expenses.length, 0);
        assert.equal(result.account.poolAccounting.entryDateAdjustments[0].parts.length, 0);
    });
}

test('закрытый месяц сохраняется, поправка видна в текущем месяце и не применяется повторно', async () => {
    const f = await fixture({ auto: true });
    const initial = await f.svc.preview(f.owner, f.id);
    const snapshot = initial.account.poolAccounting.closed[0];
    await save(f.owner, 'expenses', { id: `payout_${f.owner}`, accountId: f.id, investorId: f.bid, payoutType: 'PROFIT', date: '2026-12-01', amount: 10000 });
    const plan = await previewEntryDate(f, '2026-11-21');
    assert.deepEqual(plan.review.months, ['2026-11']);
    assert.equal(plan.review.rows.find(r => r.id === f.bid).availableAfter, -10000);
    const input = { ...plan.input, requestId: req() };
    const result = await f.svc.mutate(f.owner, f.id, 'correctEntryDate', input);
    const replay = await f.svc.mutate(f.owner, f.id, 'correctEntryDate', input);
    assert(replay.replayed);
    assert.deepEqual(result.account.poolAccounting.closed[0], snapshot);
    assert.deepEqual(result.account.poolAccounting.reinvestments, initial.account.poolAccounting.reinvestments);
    assert.equal(replay.account.poolAccounting.entryDateAdjustments.length, 1);
    assert.equal(result.balances.investors[f.iid].earned, 50000);
    assert.equal(result.balances.investors[f.bid].available, -10000);
    const current = result.reports.find(r => r.month === '2026-12');
    assert.equal(current.distributable, 0);
    assert.equal(current.allocations.reduce((sum, row) => sum + row.amount, 0), 0);
    assert.equal(P.poolAllocationDetails(current, f.bid)[0].amount, -25000);
    assert.equal(P.poolAllocationDetails(current, '__manager__', 25000, undefined, f.iid)[0].amount, 25000);
    assert.equal(result.changed.sales.length + result.changed.expenses.length, 0);
    const reverse = await previewEntryDate(f, '2026-11-01');
    const restored = await f.call('correctEntryDate', reverse.input);
    assert.equal(restored.balances.investors[f.bid].earned, 25000);
    assert.equal(restored.account.poolAccounting.entryDateAdjustments.length, 2);
    assert.deepEqual(restored.account.poolAccounting.closed[0], snapshot);
});

test('исправление даты требует свежего сравнения, проверяет календарь и существующие движения капитала', async () => {
    const f = await fixture();
    for (const day of ['2026-11-31', '2026-12-02', '2026-11-01'])
        await assert.rejects(previewEntryDate(f, day), e => e.status === 400);
    const review = await previewEntryDate(f, '2026-11-21');
    await f.call('capital', { investorId: f.bid, kind: 'DEPOSIT', amount: 1000 });
    await assert.rejects(f.call('correctEntryDate', review.input), e => e.status === 409 && /заново/.test(e.message));
    const older = await fixture({ now: '2026-11-26T09:00:00+03:00' });
    await older.call('capital', { investorId: older.bid, kind: 'DEPOSIT', date: '2026-11-04', amount: 1000 });
    await assert.rejects(previewEntryDate(older, '2026-11-06'), e => e.status === 409 && /капиталом/.test(e.message));
});
test('одна правка пересчитывает открытый месяц и переносит разницу из закрытого отдельно', async () => {
    const f = await fixture({ now: '2026-12-25T09:00:00+03:00' });
    f.ii[1].joinedDate = '2026-12-20T00:00:00+03:00';
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [JSON.stringify(f.ii[1]), f.bid]);
    await save(f.owner, 'sales', { ...f.sale, id: `${f.sale.id}_dec`, paymentPlan: [
        { ...f.sale.paymentPlan[0], id: 'early', date: '2026-12-10', amount: 100000 },
        { ...f.sale.paymentPlan[0], id: 'late', date: '2026-12-22', amount: 100000 },
    ] });
    const plan = await previewEntryDate(f, '2026-11-15');
    const second = plan.review.rows.find(row => row.id === f.bid);
    assert.deepEqual([second.before, second.openDelta, second.closedDelta, second.after], [12500, 12500, 25000, 50000]);
    const result = await f.call('correctEntryDate', plan.input);
    assert.equal(result.reports[0].allocations.find(row => row.id === f.bid).amount, 0);
    assert.equal(result.reports[1].allocations.find(row => row.id === f.bid).amount, 50000);
    assert.equal(result.balances.investors[f.bid].available, second.availableAfter);
    assert.equal(result.reports.reduce((sum, report) => sum + report.allocations.reduce((n, row) => n + row.amount, 0), 0), 200000);
    const followingMonth = createPoolService({ pool: db, now: () => Date.parse('2027-01-04T09:00:00+03:00') });
    const settled = await followingMonth.preview(f.owner, f.id);
    assert.equal(settled.account.poolAccounting.closed[1].entryDateAdjustments.length, 1);
    assert.equal(settled.balances.investors[f.bid].available, second.availableAfter);
});

test('первый вход до начала месячного учёта можно уточнить, пока не затронуты прежние начисления', async () => {
    const f = await fixture({ now: '2026-11-25T09:00:00+03:00' });
    f.ii[1].joinedDate = '2026-10-01T00:00:00+03:00';
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [JSON.stringify(f.ii[1]), f.bid]);
    const plan = await previewEntryDate(f, '2026-10-20');
    await save(f.owner, 'sales', {
        ...f.sale, id: `${f.sale.id}_legacy`, startDate: '2026-10-10',
        paymentPlan: [{ ...f.sale.paymentPlan[0], date: '2026-10-15' }],
    });
    await assert.rejects(f.call('correctEntryDate', plan.input), e => e.status === 409 && /старую историю/.test(e.message));
});
test('ручное реинвестирование доступной текущей прибыли не создаёт приход денег',async()=>{const f=await fixture({now:'2026-11-25T12:00:00+03:00'});await f.call('reinvest',{investorId:f.iid,amount:10000});const p=await f.svc.preview(f.owner,f.id);assert.equal(p.balances.investors[f.iid].available,15000);assert.equal(p.investors.find(i=>i.id===f.iid).initialAmount,1010000);await assert.rejects(f.call('reinvest',{investorId:f.iid,amount:15000.01}),e=>e.status===409);assert.equal((await db.query("SELECT id FROM data_items WHERE user_id=$1 AND type='sales'",[f.owner])).rows.length,1);});
test('выплата после реинвестирования не может повторно использовать те же деньги', async () => { const f = await fixture(); let p = await f.svc.preview(f.owner, f.id); await f.call('close', { month: '2026-11', confirmed: true, fingerprint: p.reports[0].fingerprint }); await f.call('reinvest', { investorId: f.iid, amount: 20000 }); const e = { id: 'payout', accountId: f.id, investorId: f.iid, payoutType: 'PROFIT', amount: 5000.01, date: '2026-12-01T09:00:00+03:00' }; await assert.rejects(f.svc.guardWrite(f.owner, 'expenses', e), e => e.status === 409); await f.svc.guardWrite(f.owner, 'expenses', { ...e, amount: 5000 }); });
test('старая форма не меняет капитал, условия, закрытый платёж или сам журнал', async () => { const f = await fixture(); await assert.rejects(f.svc.guardWrite(f.owner, 'investors', { ...f.ii[0], initialAmount: 2e6 }, f.ii[0]), e => e.status === 409); await f.svc.guardWrite(f.owner, 'investors', { ...f.ii[0], phone: '123' }, f.ii[0]); await assert.rejects(f.svc.guardWrite(f.owner, 'accounts', { ...f.account, poolAccounting: undefined }, f.account), e => e.status === 409); let p = await f.svc.preview(f.owner, f.id); await f.call('close', { month: '2026-11', confirmed: true, fingerprint: p.reports[0].fingerprint }); await assert.rejects(f.svc.guardWrite(f.owner, 'sales', { ...f.sale, totalAmount: 300000 }, f.sale), e => e.status === 409); const future = { ...f.sale, paymentPlan: [...f.sale.paymentPlan, { id: 'new', amount: 1000, date: '2026-12-01T09:00:00+03:00', isPaid: true, isRealPayment: true }] }; await f.svc.guardWrite(f.owner, 'sales', future, f.sale); });

for (const basis of ['MONTH', 'SCHEDULE_PERIOD']) {
    test(`договор задним числом без поступлений можно добавить и исправить после закрытия месяца (${basis})`, async () => {
        const f = await fixture();
        f.account.poolAccounting.openingTerms.profitBasis = basis;
        f.account.poolAccounting.terms[0].profitBasis = basis;
        await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [f.account, f.id]);
        const before = await f.svc.preview(f.owner, f.id);
        assert.equal(P.poolProfitBasis(before.account, '2026-12-01'), basis);
        const historical = { ...f.sale, id: req(), startDate: '2026-11-10',
            paymentPlan: [{ id: 'planned', date: '2026-11-25', amount: 200000, isPaid: false, isRealPayment: false }] };
        await f.svc.guardWrite(f.owner, 'sales', historical);
        await save(f.owner, 'sales', historical);
        const edited = { ...historical, buyPrice: 120000, totalAmount: 240000,
            paymentPlan: [{ ...historical.paymentPlan[0], amount: 240000 }] };
        await f.svc.guardWrite(f.owner, 'sales', edited, historical);
        await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [edited, edited.id]);
        const after = await f.svc.preview(f.owner, f.id);
        assert.deepEqual(after.account.poolAccounting.closed, before.account.poolAccounting.closed);
        assert.deepEqual(after.balances, before.balances);
        assert.equal(after.reports.find(r => r.month === '2026-12').gross, 0);
        // Первый фактический платёж — в открытом месяце, без повторного начисления ноября.
        const paid = { ...edited, paymentPlan: [...edited.paymentPlan,
            { id: 'received', date: '2026-12-01T08:00:00+03:00', amount: 20000, isPaid: true, isRealPayment: true }] };
        await f.svc.guardWrite(f.owner, 'sales', paid, edited);
        await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [paid, paid.id]);
        const result = await f.svc.preview(f.owner, f.id);
        assert.deepEqual(result.account.poolAccounting.closed, before.account.poolAccounting.closed);
        assert.equal(result.reports.find(r => r.month === '2026-12').gross, 10000);
        assert.equal(result.balances.investors[f.iid].earned, 27500);
        assert.equal(result.balances.investors[f.bid].earned, 27500);
        assert.equal(result.balances.manager.earned, 55000);
    });
}

test('дата неоплаченного договора может быть раньше начала месячного учёта; обычный счёт не ограничен', async () => {
    const f = await fixture();
    await f.svc.preview(f.owner, f.id);
    const sale = { ...f.sale, id: req(), startDate: '2026-10-05', paymentPlan: [] };
    await f.svc.guardWrite(f.owner, 'sales', sale);
    await save(f.owner, 'sales', sale);
    await f.svc.guardWrite(f.owner, 'sales', null, sale, true);
    const ordinary = { ...f.sale, id: req(), accountId: 'ordinary-account', downPayment: 10000 };
    await f.svc.guardWrite(f.owner, 'sales', ordinary);
});

test('связанный закуп исторического договора сохраняется один раз и не меняет прибыль закрытого месяца', async () => {
    const f = await fixture();
    const before = await f.svc.preview(f.owner, f.id);
    const cash = async () => {
        const { ready, accountBalances } = require('../api/domain');
        await ready;
        const d = await f.svc.load(db, f.owner);
        return accountBalances(d.accounts, d.sales, d.expenses, d.retailSales)[f.id];
    };
    const initialCash = await cash();
    const sale = { ...f.sale, id: req(), paymentPlan: [] };
    await f.svc.guardWrite(f.owner, 'sales', sale);
    await save(f.owner, 'sales', sale);
    const expense = { id: `exp_sale_${sale.id}`, accountId: f.id, date: sale.startDate,
        category: 'Себестоимость', amount: sale.buyPrice, isRefund: false };
    await f.svc.guardWrite(f.owner, 'expenses', expense);
    await save(f.owner, 'expenses', expense);
    assert.equal(await cash(), initialCash - sale.buyPrice);
    const replay = { ...expense, poolRevision: undefined };
    await f.svc.guardWrite(f.owner, 'expenses', replay, expense);
    assert.equal(replay.poolRevision, expense.poolRevision);
    const changed = { ...sale, buyPrice: 120000 };
    await f.svc.guardWrite(f.owner, 'sales', changed, sale);
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [changed, changed.id]);
    const changedExpense = { ...expense, amount: changed.buyPrice };
    await f.svc.guardWrite(f.owner, 'expenses', changedExpense, expense);
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [changedExpense, changedExpense.id]);
    assert.equal(await cash(), initialCash - changed.buyPrice);
    const after = await f.svc.preview(f.owner, f.id);
    assert.deepEqual(after.account.poolAccounting.closed, before.account.poolAccounting.closed);
    assert.deepEqual(after.balances, before.balances);
    await f.svc.guardWrite(f.owner, 'sales', null, changed, true);
    await db.query('DELETE FROM data_items WHERE id=$1', [changed.id]);
    await f.svc.guardWrite(f.owner, 'expenses', null, changedExpense, true);
    await db.query('DELETE FROM data_items WHERE id=$1', [changedExpense.id]);
    assert.equal(await cash(), initialCash);
});

test('исключение закупа не пропускает произвольные расходы и списания прибыли задним числом', async () => {
    const f = await fixture();
    await f.svc.preview(f.owner, f.id);
    const purchase = { id: `exp_sale_${f.sale.id}`, accountId: f.id, date: '2026-11-05',
        amount: f.sale.buyPrice, category: 'Себестоимость', isRefund: false };
    for (const patch of [{ id: req() }, { id: 'exp_sale_unknown' }, { amount: 1 },
        { fromProfit: true }, { category: 'Прочее' }, { isRefund: true }]) {
        await assert.rejects(f.svc.guardWrite(f.owner, 'expenses', { ...purchase, ...patch }), { status: 409 });
    }
    const oldCost = { ...purchase, fromProfit: true };
    await save(f.owner, 'expenses', oldCost);
    await assert.rejects(f.svc.guardWrite(f.owner, 'expenses', purchase, oldCost), { status: 409 });
});

test('исторический совместный договор списывает с пула только его долю закупа', async () => {
    const f = await fixture();
    const before = await f.svc.preview(f.owner, f.id);
    const sale = { ...f.sale, id: req(), accountId: 'ordinary-account', paymentPlan: [],
        funding: [{ accountId: 'ordinary-account', amount: 40000 }, { accountId: f.id, amount: 60000 }] };
    await f.svc.guardWrite(f.owner, 'sales', sale);
    await save(f.owner, 'sales', sale);
    const purchase = { id: `exp_sale_${sale.id}__${f.id}`, accountId: f.id, date: sale.startDate,
        amount: 60000, category: 'Себестоимость', isRefund: false };
    await assert.rejects(f.svc.guardWrite(f.owner, 'expenses', { ...purchase, amount: sale.buyPrice }), { status: 409 });
    await f.svc.guardWrite(f.owner, 'expenses', purchase);
    await save(f.owner, 'expenses', purchase);
    const paid = { ...sale, paymentPlan: [{ id: 'received', date: '2026-12-01T08:00:00+03:00',
        amount: 20000, isPaid: true, isRealPayment: true }] };
    await f.svc.guardWrite(f.owner, 'sales', paid, sale);
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [paid, paid.id]);
    const result = await f.svc.preview(f.owner, f.id);
    assert.equal(result.reports.find(r => r.month === '2026-12').gross, 6000);
    assert.equal(result.balances.investors[f.iid].earned, 26500);
    assert.deepEqual(result.account.poolAccounting.closed, before.account.poolAccounting.closed);
});

test('после выплат нельзя дополнять закрытые поступления; перенос уже проведённого платежа защищён', async () => {
    const f = await fixture();
    await save(f.owner, 'expenses', { id: req(), accountId: f.id, date: '2026-12-01',
        investorId: f.iid, payoutType: 'PROFIT', amount: 1000 });
    const before = await f.svc.preview(f.owner, f.id);
    const unpaid = { ...f.sale, id: req(), paymentPlan: [] };
    await assert.rejects(f.svc.guardWrite(f.owner, 'sales', { ...unpaid, downPayment: 10000 }), e =>
        e.status === 409 && /Первый взнос/.test(e.message));
    await assert.rejects(f.svc.guardWrite(f.owner, 'sales', { ...unpaid, type: 'CASH' }), { status: 409 });
    await assert.rejects(f.svc.guardWrite(f.owner, 'sales', { ...f.sale, id: req() }), e =>
        e.status === 409 && /Платёж/.test(e.message));
    await f.svc.guardWrite(f.owner, 'sales', unpaid);
    await save(f.owner, 'sales', unpaid);
    await assert.rejects(f.svc.guardWrite(f.owner, 'sales', { ...unpaid, downPayment: 10000 }, unpaid), { status: 409 });
    const paid = { ...unpaid, paymentPlan: [{ id: 'today', date: '2026-12-01T08:00:00+03:00', amount: 10000, isPaid: true, isRealPayment: true }] };
    await f.svc.guardWrite(f.owner, 'sales', paid, unpaid);
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [paid, paid.id]);
    await assert.rejects(f.svc.guardWrite(f.owner, 'sales', { ...paid,
        paymentPlan: [{ ...paid.paymentPlan[0], date: '2026-11-25' }] }, paid), { status: 409 });
    assert.deepEqual((await f.svc.preview(f.owner, f.id)).account.poolAccounting.closed, before.account.poolAccounting.closed);
});

test('ввод истории продолжается после первого платежа: новые договоры, первый взнос и несколько прошлых поступлений', async () => {
    const f = await fixture();
    const first = await f.svc.mutate(f.owner, 'new', 'addInvestor', { requestId: req(),
        newPoolName: 'Ввод истории', name: 'Первый', amount: 1000000, rate: 50, date: '2026-10-01' });
    const id = first.account.id;
    const second = await f.svc.mutate(f.owner, id, 'addInvestor', { requestId: req(),
        name: 'Второй', amount: 1000000, rate: 50, date: '2026-10-01' });
    const add = async sale => { await f.svc.guardWrite(f.owner, 'sales', sale); await save(f.owner, 'sales', sale); };
    const received = (paymentId, date, amount) => ({ id: paymentId, date, amount, isPaid: true, isRealPayment: true });
    const one = { ...f.sale, id: req(), accountId: id, startDate: '2026-10-05',
        paymentPlan: [received('first', '2026-11-20', 20000)] };
    await add(one);
    const afterOne = await f.svc.preview(f.owner, id);
    assert.equal(afterOne.balances.manager.earned, 5000);
    assert.equal(afterOne.account.poolAccounting.closed.length, 2);
    const two = { ...one, id: req(), downPayment: 10000,
        poolRevision: undefined, _poolWriteHash: undefined,
        paymentPlan: [received('second', '2026-11-10', 20000)] };
    await add(two);
    const updated = { ...one, paymentPlan: [...one.paymentPlan, received('third', '2026-11-25', 20000)] };
    await f.svc.guardWrite(f.owner, 'sales', updated, one);
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [updated, updated.id]);
    const result = await f.svc.preview(f.owner, id);
    assert.deepEqual(result.account.poolAccounting.closed.map(r => r.gross), [5000, 30000]);
    assert.equal(result.balances.manager.earned, 17500);
    assert(second.investors.every(i => result.balances.investors[i.id].earned === 8750));
    const replay = structuredClone(updated);
    await f.svc.guardWrite(f.owner, 'sales', replay, updated);
    assert.deepEqual((await f.svc.preview(f.owner, id)).balances, result.balances);
    await assert.rejects(f.svc.guardWrite(f.owner, 'sales', { ...updated,
        paymentPlan: updated.paymentPlan.slice(1) }, updated), { status: 409 });
});
test('атомарное создание инвестора: ошибка сохранения депозита откатывает весь состав', async () => { const f = await fixture(); await db.query(`CREATE FUNCTION fail_pool_deposit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.user_id='${f.owner}' AND NEW.type='sales' AND NEW.data->>'productName'='Вложение в общий пул' THEN RAISE EXCEPTION 'test rollback'; END IF; RETURN NEW; END $$`); await db.query('CREATE TRIGGER fail_deposit BEFORE INSERT ON data_items FOR EACH ROW EXECUTE FUNCTION fail_pool_deposit()'); try {
    await assert.rejects(f.call('addInvestor', { name: 'Третий', amount: 1000, rate: 50, disposition: 'PAYABLE' }));
    const v = await f.svc.preview(f.owner, f.id);
    assert.equal(v.investors.length, 2);
    assert.equal(v.account.poolMemberIds.length, 2);
}
finally {
    await db.query('DROP TRIGGER fail_deposit ON data_items');
    await db.query('DROP FUNCTION fail_pool_deposit()');
} });
test('новый пул и инвестор с логином создаются одной транзакцией и сохраняют идентичность при повторе', async () => { const f = await fixture(), id = req(), input = { requestId: id, newPoolName: 'Новый', name: 'Инвестор', amount: 1000, rate: 50, email: `${id}@example.test`, password: 'test12345', disposition: 'REINVEST' }; const a = await f.svc.mutate(f.owner, 'new', 'addInvestor', input), b = await f.svc.mutate(f.owner, 'new', 'addInvestor', input); assert.equal(a.account.id, b.account.id); assert.equal(b.investors.length, 1); assert.equal(b.investors[0].initialAmount, 1000); assert.equal((await db.query('SELECT id FROM users WHERE manager_id=$1', [f.owner])).rows.length, 1); });
test('контакты и выдача логина пассивному инвестору не меняют id и деньги', async () => { const f = await fixture(); await f.call('profile', { investorId: f.iid, name: 'Новое имя', email: `${f.owner}@example.test`, password: 'test12345', permissions: { canViewHistory: true } }); const v = await f.svc.preview(f.owner, f.id); assert.equal(v.investors.find(i => i.id === f.iid).initialAmount, 1e6); assert(v.account.poolMemberIds.includes(f.iid)); assert.equal((await db.query('SELECT manager_id FROM users WHERE id=$1', [f.iid])).rows[0].manager_id, f.owner); });
test('выход после возврата капитала и повторный вход сохраняют старые периоды', async () => { const f = await fixture(); await assert.rejects(f.call('exit', { investorId: f.iid }), e => e.status === 409); await f.call('capital', { investorId: f.iid, kind: 'WITHDRAW', amount: 1e6 }); await f.call('exit', { investorId: f.iid }); await f.call('reentry', { investorId: f.iid, amount: 500000 }); const i = (await f.svc.preview(f.owner, f.id)).investors.find(i => i.id === f.iid); assert.equal(i.investmentPeriods.length, 2); assert.equal(i.initialAmount, 500000); assert.equal(i.leftPoolDate, undefined); });
test('переход существующего пула только с будущего месяца; до перехода вложения доступны', async () => { const f = await fixture({ monthly: false, now: '2026-11-20T10:00:00+03:00' }); await assert.rejects(f.call('enable', { startMonth: '2026-11', confirmed: true, excludedSaleIds: [] }), e => e.status === 400); await f.call('enable', { startMonth: '2026-12', confirmed: true, excludedSaleIds: [] }); await f.call('capital', { investorId: f.iid, amount: 1000, kind: 'DEPOSIT' }); assert.equal((await f.svc.preview(f.owner, f.id)).investors.find(i => i.id === f.iid).initialAmount, 1001000); });

test('способ начисления сохраняется на будущий месяц и не меняет закрытый расчёт', async () => {
    const f = await fixture();
    const original = await f.svc.preview(f.owner, f.id);
    const snapshot = original.account.poolAccounting.closed[0];
    assert.equal(P.poolProfitBasis(original.account, '2026-12-01'), 'MONTH');
    await assert.rejects(f.call('profitBasis', { month: '2026-12', basis: 'SCHEDULE_PERIOD' }), e => e.status === 400);
    await assert.rejects(f.call('profitBasis', { month: '2027-01', basis: 'INVALID' }), e => e.status === 400);
    const scheduled = await f.call('profitBasis', { month: '2027-01', basis: 'SCHEDULE_PERIOD' });
    assert.equal(P.poolProfitBasis(scheduled.account, '2026-12-31'), 'MONTH');
    assert.equal(P.poolProfitBasis(scheduled.account, '2027-01-01'), 'SCHEDULE_PERIOD');
    assert.deepEqual(scheduled.account.poolAccounting.closed[0], snapshot);
    await f.call('terms', { month: '2027-01', investorId: f.iid, rate: 55, disposition: 'PAYABLE' });
    const reloaded = await f.svc.preview(f.owner, f.id);
    assert.equal(P.poolProfitBasis(reloaded.account, '2027-01-01'), 'SCHEDULE_PERIOD');
    assert.equal(P.poolTermsAt(reloaded.account, '2027-01-01').members[f.iid].rate, 55);
    const restored = await f.call('profitBasis', { month: '2027-01', basis: 'MONTH' });
    assert.equal(P.poolProfitBasis(restored.account, '2027-01-01'), 'MONTH');
});
test('чужой владелец и сотрудник не могут менять пул', async () => { const f = await fixture(), g = await fixture(); await assert.rejects(g.svc.mutate(g.owner, f.id, 'capital', { requestId: req(), investorId: f.iid, kind: 'DEPOSIT', amount: 1000 }), e => e.status === 404); await db.query("UPDATE users SET role='employee' WHERE id=$1", [f.owner]); await assert.rejects(f.call('capital', { investorId: f.iid, kind: 'DEPOSIT', amount: 1000 }), e => e.status === 403); });
async function httpRun(f, run, { v1 = false, atomic = false } = {}) {
    const express = require('express'), app = express(), { createPoolTransactions } = require('./transactions'), tx = createPoolTransactions(db);
    const svc = createPoolService({ pool: tx.db, now: () => Date.parse('2026-12-01T09:00:00+03:00') });
    app.use(express.json());
    app.use((req, res, next) => { req.apiAuth = { userId: f.owner, scopes: ['read', 'write'] }; next(); });
    app.use(tx.middleware);
    if (atomic) {
        await db.query('CREATE TABLE IF NOT EXISTS api_idempotency(user_id text,key text,endpoint text,request_hash text,status int,response jsonb,PRIMARY KEY(user_id,key))');
        const writes = require('../api/atomicWrites').createAtomicWrites(tx.db);
        app.use(writes.middleware);
    }
    if (v1)
        app.use('/v1', require('../api/v1').createApiV1Router({ pool: tx.db, poolAccountingService: svc,
            checkContractLimit: async () => ({ allowed: true }) }));
    else
        app.post('/payout', async (req, res) => { try {
            const e = { id: `payout_${req.body.id}`, accountId: f.id, investorId: f.iid, payoutType: 'PROFIT', amount: req.body.amount, date: '2026-12-01T09:00:00+03:00' };
            await svc.guardWrite(f.owner, 'expenses', e);
            await tx.db.query('INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4)', [e.id, f.owner, 'expenses', JSON.stringify(e)]);
            res.json({ ok: true });
        }
        catch (e) {
            res.status(e.status || 500).json({ msg: e.message });
        } });
    const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    try {
        await run(`http://127.0.0.1:${server.address().port}`);
    }
    finally {
        await new Promise(resolve => server.close(resolve));
    }
}
test('HTTP: параллельные выплаты не расходуют одну подтверждённую прибыль дважды', async () => { const f = await fixture(); const p = await f.svc.preview(f.owner, f.id); await f.call('close', { month: '2026-11', confirmed: true, fingerprint: p.reports[0].fingerprint }); await httpRun(f, async (url) => { const post = id => fetch(url + '/payout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, amount: 15000 }) }); const results = await Promise.all([post(req()), post(req())]); assert.deepEqual(results.map(r => r.status).sort(), [200, 409]); }); assert.equal((await f.svc.preview(f.owner, f.id)).balances.investors[f.iid].available, 10000); });
test('HTTP: вложенная транзакция идемпотентности возвращает один результат и один расход', async () => { const f = await fixture(); const p = await f.svc.preview(f.owner, f.id); await f.call('close', { month: '2026-11', confirmed: true, fingerprint: p.reports[0].fingerprint }); await httpRun(f, async (url) => { const body = { id: req(), amount: 1000 }, key = req(), options = { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(body) }; assert.equal((await fetch(url + '/payout', options)).status, 200); const repeat = await fetch(url + '/payout', options); assert.equal(repeat.status, 200); assert.equal(repeat.headers.get('idempotent-replay'), 'true'); }, { atomic: true }); assert.equal((await f.svc.preview(f.owner, f.id)).balances.investors[f.iid].available, 24000); });
test('HTTP API/ИИ: закрытый платёж нельзя удалить через отдельный маршрут платежей', async () => { const f = await fixture(); const p = await f.svc.preview(f.owner, f.id); await f.call('close', { month: '2026-11', confirmed: true, fingerprint: p.reports[0].fingerprint }); await httpRun(f, async (url) => { const r = await fetch(url + '/v1/payments/p', { method: 'DELETE' }); assert.equal(r.status, 409); assert.match((await r.json()).error.message, /закрытый месяц/); }, { v1: true }); assert.equal((await db.query('SELECT data FROM data_items WHERE id=$1', [f.sale.id])).rows[0].data.paymentPlan.length, 1); });

test('HTTP: параллельный ввод прошлых платежей пересчитывает месяц без потери денег и повторных начислений', async () => {
    const f = await fixture();
    await f.svc.preview(f.owner, f.id);
    const sale = { ...f.sale, id: req(), paymentPlan: [], remainingAmount: 200000 };
    await save(f.owner, 'sales', sale);
    await httpRun(f, async url => {
        const post = amount => fetch(url + '/v1/payments', { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ contractId: sale.id, date: '2026-11-25', amount }) });
        const results = await Promise.all([post(10000), post(20000)]);
        for (const r of results) assert.equal(r.status, 201, JSON.stringify(await r.json()));
    }, { v1: true });
    const v = await f.svc.preview(f.owner, f.id);
    assert.equal(v.balances.manager.earned, 57500);
    assert.equal(v.balances.investors[f.iid].earned, 28750);
    const saved = (await db.query('SELECT data FROM data_items WHERE id=$1', [sale.id])).rows[0].data;
    assert.equal(saved.paymentPlan.filter(p => p.isPaid).length, 2);
    assert.equal(saved.remainingAmount, 170000);
});

test('HTTP: отказ сохранения платежа откатывает пересчитанный закрытый месяц', async () => {
    const f = await fixture();
    const before = await f.svc.preview(f.owner, f.id);
    const sale = { ...f.sale, id: req(), paymentPlan: [], remainingAmount: 200000 };
    await save(f.owner, 'sales', sale);
    await db.query(`CREATE FUNCTION fail_history_payment() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.id='${sale.id}' THEN RAISE EXCEPTION 'test history rollback'; END IF; RETURN NEW; END $$`);
    await db.query('CREATE TRIGGER history_payment BEFORE UPDATE ON data_items FOR EACH ROW EXECUTE FUNCTION fail_history_payment()');
    try {
        await httpRun(f, async url => {
            const r = await fetch(url + '/v1/payments', { method: 'POST', headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ contractId: sale.id, date: '2026-11-25', amount: 10000 }) });
            assert.equal(r.status, 500);
        }, { v1: true });
        const after = await f.svc.preview(f.owner, f.id);
        assert.deepEqual(after.account.poolAccounting, before.account.poolAccounting);
        assert.deepEqual(after.balances, before.balances);
        assert.deepEqual((await db.query('SELECT data FROM data_items WHERE id=$1', [sale.id])).rows[0].data.paymentPlan, []);
    } finally {
        await db.query('DROP TRIGGER history_payment ON data_items');
        await db.query('DROP FUNCTION fail_history_payment()');
    }
});

test('ввод прошлых платежей не переписывает проведённое реинвестирование', async () => {
    const f = await fixture({ auto: true });
    const before = await f.svc.preview(f.owner, f.id);
    await assert.rejects(f.svc.guardWrite(f.owner, 'sales', { ...f.sale, id: req() }), { status: 409 });
    const after = await f.svc.preview(f.owner, f.id);
    assert.deepEqual(after.account, before.account);
    assert.deepEqual(after.investors, before.investors);
});

test('прошлый платёж до входа второго инвестора не начисляет ему прибыль', async () => {
    const f = await fixture();
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [
        { ...f.ii[1], joinedDate: '2026-11-15T00:00:00+03:00' }, f.bid]);
    const before = await f.svc.preview(f.owner, f.id);
    const sale = { ...f.sale, id: req(), paymentPlan: [
        { id: 'early', date: '2026-11-05', amount: 10000, isPaid: true, isRealPayment: true }] };
    await f.svc.guardWrite(f.owner, 'sales', sale);
    await save(f.owner, 'sales', sale);
    const after = await f.svc.preview(f.owner, f.id);
    assert.equal(after.balances.investors[f.iid].earned - before.balances.investors[f.iid].earned, 2500);
    assert.equal(after.balances.investors[f.bid].earned, before.balances.investors[f.bid].earned);
    assert.equal(after.balances.manager.earned - before.balances.manager.earned, 2500);
});

test('HTTP API/ИИ: договор с прошлой датой сохраняется после автоматического закрытия месяца', async () => {
    const f = await fixture();
    await save(f.owner, 'customers', { id: `customer_${f.owner}`, name: 'Тестовый клиент' });
    const before = await f.svc.preview(f.owner, f.id);
    await httpRun(f, async url => {
        const result = await fetch(url + '/v1/contracts', { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ customerId: `customer_${f.owner}`, accountId: f.id,
                productName: 'Исторический товар', buyPrice: 100000, totalAmount: 200000,
                startDate: '2026-11-05', installments: 4 }) });
        const body = await result.json();
        assert.equal(result.status, 201, JSON.stringify(body));
        const persisted = (await db.query('SELECT data FROM data_items WHERE id=$1', [body.data.id])).rows[0].data;
        assert.equal(P.poolDay(persisted.startDate), '2026-11-05');
        assert.equal(persisted.remainingAmount, 200000);
        assert(persisted.paymentPlan.every(row => !row.isPaid));
    }, { v1: true });
    const after = await f.svc.preview(f.owner, f.id);
    assert.deepEqual(after.account.poolAccounting.closed, before.account.poolAccounting.closed);
    assert.deepEqual(after.balances, before.balances);
});
test('предварительное сравнение старого пула не сохраняет новый режим', async () => { const f = await fixture({ monthly: false, now: '2026-11-25T10:00:00+03:00' }), before = await db.query('SELECT data FROM data_items WHERE id=$1', [f.id]); const p = await f.svc.preview(f.owner, f.id); assert(p.comparison); assert.equal(p.comparison.rows.find(r => r.id === f.iid).proposed, 25000); assert.deepEqual((await db.query('SELECT data FROM data_items WHERE id=$1', [f.id])).rows, before.rows); });

test('переход с историей пересчитывает все месяцы, сохраняет выплаты и не меняет операции', async () => {
    const f = await fixture({ monthly: false });
    for (const i of f.ii) await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [{ ...i, joinedDate: '2026-10-01T00:00:00+03:00' }, i.id]);
    await save(f.owner, 'sales', { ...f.sale, id: req(), startDate: '2026-10-05', paymentPlan: [{ ...f.sale.paymentPlan[0], date: '2026-10-25' }] });
    await save(f.owner, 'expenses', { id: req(), accountId: f.id, date: '2026-11-25', investorId: f.iid, payoutType: 'PROFIT', amount: 5000 });
    const records = () => db.query("SELECT id,data FROM data_items WHERE user_id=$1 AND type<>'accounts' ORDER BY id", [f.owner]);
    const before = await records();
    const { comparison } = await f.svc.preview(f.owner, f.id, { history: true });
    assert.equal(comparison.startMonth, '2026-10');
    assert.deepEqual(comparison.issues, []);
    assert.equal(comparison.rows.find(r => r.id === f.iid).paid, 5000);
    const input = { requestId: req(), confirmed: true, fingerprint: comparison.fingerprint };
    const result = await f.svc.mutate(f.owner, f.id, 'enableHistory', input);
    assert.deepEqual(result.account.poolAccounting.closed.map(r => r.month), ['2026-10', '2026-11']);
    assert.equal(result.account.poolAccounting.closed[0].status, 'CLOSED');
    assert.equal(result.balances.investors[f.iid].available, 45000);
    assert.equal(result.balances.investors[f.iid].paid, 5000);
    assert.deepEqual((await records()).rows, before.rows);
    const replay = await f.svc.mutate(f.owner, f.id, 'enableHistory', input);
    assert(replay.replayed);
    assert.equal(replay.account.poolAccounting.closed.length, 2);
});

test('новые данные после сравнения требуют повторного расчёта, сомнительный капитал блокирует перенос', async () => {
    const f = await fixture({ monthly: false });
    const { comparison } = await f.svc.preview(f.owner, f.id, { history: true });
    const changed = { ...f.sale, totalAmount: 190000 };
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [JSON.stringify(changed), f.sale.id]);
    await assert.rejects(f.call('enableHistory', { fingerprint: comparison.fingerprint, confirmed: true }), e => e.status === 409 && /История изменилась/.test(e.message));
    await save(f.owner, 'sales', { id: req(), accountId: f.id, type: 'CASH', customerId: `system_deposit_${f.iid}`, startDate: '2026-11-03', totalAmount: 300, downPayment: 300, buyPrice: 0 });
    const preview = await f.svc.preview(f.owner, f.id, { history: true });
    assert(preview.comparison.issues.some(s => /операций капитала/.test(s)));
    await assert.rejects(f.call('enableHistory', { fingerprint: preview.comparison.fingerprint, confirmed: true }), e => e.status === 409 && /операций капитала/.test(e.message));
    assert.equal((await f.svc.preview(f.owner, f.id)).account.poolAccounting, undefined);
});
test('корректировка не двигает деньги и не переписывает закрытый результат', async () => { const f = await fixture(), p = await f.svc.preview(f.owner, f.id); await f.call('close', { month: '2026-11', confirmed: true, fingerprint: p.reports[0].fingerprint }); const snapshot = JSON.stringify((await f.svc.preview(f.owner, f.id)).account.poolAccounting.closed); await f.call('adjustment', { amount: -10000, reason: 'Уточнение прошлого периода', confirmed: true }); const v = await f.svc.preview(f.owner, f.id); assert.equal(JSON.stringify(v.account.poolAccounting.closed), snapshot); assert.equal(v.reports.find(r => r.month === '2026-12').costs, 10000); assert.equal((await db.query("SELECT id FROM data_items WHERE user_id=$1 AND type='expenses'", [f.owner])).rows.length, 0); await assert.rejects(f.call('adjustment', { amount: 100, reason: 'Без подтверждения' }), e => e.status === 400); });
test('устаревшая версия договора с другого устройства не стирает новый платёж', async () => { const f = await fixture({ now: '2026-11-25T12:00:00+03:00' }), first = structuredClone(f.sale); first.paymentPlan.push({ id: 'extra', date: '2026-11-24', amount: 1000, isPaid: true, isRealPayment: true }); await f.svc.guardWrite(f.owner, 'sales', first, f.sale); await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [JSON.stringify(first), first.id]); await assert.rejects(f.svc.guardWrite(f.owner, 'sales', structuredClone(f.sale), first), e => e.status === 409 && /другом устройстве/.test(e.message)); assert.equal((await db.query('SELECT data FROM data_items WHERE id=$1', [first.id])).rows[0].data.paymentPlan.length, 2); });
test('повтор сохранения договора после потерянного ответа распознаётся по хешу без второго изменения', async () => { const f = await fixture({ now: '2026-11-25T12:00:00+03:00' }), input = { ...structuredClone(f.sale), productName: 'Обновлено' }, first = structuredClone(input); await f.svc.guardWrite(f.owner, 'sales', first, f.sale); const replay = structuredClone(input); await f.svc.guardWrite(f.owner, 'sales', replay, first); assert.equal(replay.poolRevision, first.poolRevision); assert.equal(replay._poolWriteHash, first._poolWriteHash); });
test('текущую прибыль можно выплатить без подтверждения, сверх доступного нельзя',async()=>{const f=await fixture({now:'2026-11-25T12:00:00+03:00'});const e={id:'current',accountId:f.id,investorId:f.iid,payoutType:'PROFIT',amount:1000,date:'2026-11-25'};await f.svc.guardWrite(f.owner,'expenses',e);await assert.rejects(f.svc.guardWrite(f.owner,'expenses',{...e,id:'over-current',poolRevision:undefined,amount:25000.01}),e=>e.status===409&&/доступной/.test(e.message));});
test('будущая оплата клиента не финансирует сегодняшний возврат капитала', async () => { const f = await fixture({ now: '2026-11-25T12:00:00+03:00' }); f.account.initialBalance = 0; f.sale.paymentPlan[0].date = '2026-12-20'; await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [JSON.stringify(f.account), f.id]); await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [JSON.stringify(f.sale), f.sale.id]); await assert.rejects(f.call('capital', { investorId: f.iid, amount: 1000, kind: 'WITHDRAW' }), e => e.status === 409 && /недостаточно денег/.test(e.message)); assert.equal((await f.svc.preview(f.owner, f.id)).investors.find(i => i.id === f.iid).initialAmount, 1e6); });
test('истёкшая подписка, закрытый тариф и архив не обходятся прямым запросом', async () => { const f = await fixture(); for (const opts of [{ getSubscriptionState: async () => ({ expired: true }) }, { checkFeatureAccess: async () => ({ allowed: false }) }]) {
    const svc = createPoolService({ pool: db, ...opts });
    await assert.rejects(svc.mutate(f.owner, f.id, 'capital', { requestId: req(), investorId: f.iid, amount: 1000, kind: 'DEPOSIT' }), e => e.status === 403);
} f.account.isArchived = true; await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [JSON.stringify(f.account), f.id]); await assert.rejects(f.call('capital', { investorId: f.iid, amount: 1000, kind: 'DEPOSIT' }), e => e.status === 409); });
test('повтор старого добавления после перехода не создаёт второго участника и не сбрасывает пополнения', async () => { const f = await fixture({ monthly: false, now: '2026-11-25T12:00:00+03:00' }), input = { requestId: req(), name: 'Новый', amount: 10000, rate: 50, disposition: 'PAYABLE' }; const first = await f.svc.mutate(f.owner, f.id, 'addInvestor', input), id = first.investors.find(i => i.name === 'Новый').id; await f.call('enable', { startMonth: '2026-12', excludedSaleIds: [], confirmed: true }); await f.call('capital', { investorId: id, amount: 1000, kind: 'DEPOSIT' }); const replay = await f.svc.mutate(f.owner, f.id, 'addInvestor', input); assert.equal(replay.replayed, true); assert.equal(replay.investors.length, 3); assert.equal(replay.investors.find(i => i.id === id).initialAmount, 11000); assert(replay.changed.sales.some(s => s.totalAmount === 1000)); assert.equal(replay.account.poolAccounting.revision, 2); });

test('ответ параллельной операции содержит согласованные версии капитала и пула', async () => { const f = await fixture(); const results = await Promise.all(Array.from({ length: 4 }, () => f.call('capital', { investorId: f.iid, kind: 'DEPOSIT', amount: 1000 }))); for (const r of results) {
    const member = r.investors.find(i => i.id === f.iid);
    assert.equal(member.initialAmount, r.changed.investors[0].initialAmount);
    assert.equal(member.initialAmount, 1000000 + (r.account.poolAccounting.revision - 1) * 1000);
} });

const records=async f=>(await db.query('SELECT type,data FROM data_items WHERE user_id=$1 ORDER BY id',[f.owner])).rows;
async function automaticFixture(auto=false){
    const f=await fixture({now:'2027-01-15T12:00:00+03:00',auto});
    const december={...structuredClone(f.sale),id:`dec_${f.owner}`,startDate:'2026-12-01',paymentPlan:[{id:'dec',date:'2026-12-20',amount:200000,isPaid:true,isRealPayment:true}]};
    const january={...structuredClone(f.sale),id:`jan_${f.owner}`,startDate:'2027-01-01',paymentPlan:[{id:'jan',date:'2027-01-05',amount:20000,isPaid:true,isRealPayment:true}]};
    await save(f.owner,'sales',december);await save(f.owner,'sales',january);return {...f,december,january};
}
test('автоматический расчёт всех завершённых месяцев и текущая прибыль доступны без подтверждения',async()=>{
    const f=await automaticFixture(),before=await records(f),v=await f.svc.preview(f.owner,f.id);
    assert.deepEqual(v.account.poolAccounting.closed.map(r=>r.month),['2026-11','2026-12']);assert.equal(v.reports.find(r=>r.month==='2027-01').status,'PRELIMINARY');
    assert.equal(v.balances.investors[f.iid].earned,52500);assert.equal(v.balances.investors[f.iid].available,52500);assert.equal(v.balances.manager.available,105000);
    assert.deepEqual((await records(f)).filter(r=>['sales','expenses'].includes(r.type)),before.filter(r=>['sales','expenses'].includes(r.type)));
    const after=await records(f);await f.svc.preview(f.owner,f.id);assert.deepEqual(await records(f),after);
});
test('6 параллельных автоматических расчётов фиксируют месяцы и реинвестирование один раз',async()=>{
    const f=await automaticFixture(true);await Promise.all(Array.from({length:6},()=>f.svc.settleOwner(f.owner)));
    const v=await f.svc.preview(f.owner,f.id);assert.equal(v.account.poolAccounting.closed.length,2);assert.equal(v.account.poolAccounting.reinvestments.length,2);assert.equal(v.account.poolAccounting.revision,1);
    assert.equal(v.investors.find(i=>i.id===f.iid).initialAmount,1050308.64);assert(v.balances.investors[f.iid].available>0);
    assert.equal(v.balances.investors[f.iid].available,v.balances.investors[f.iid].pending);
});
test('выплаченная текущая прибыль не реинвестируется второй раз в конце месяца',async()=>{
    const f=await fixture({auto:true,now:'2026-11-25T12:00:00+03:00'});
    const payout={id:req(),accountId:f.id,payoutType:'PROFIT',investorId:f.iid,date:'2026-11-25',amount:10000};await f.svc.guardWrite(f.owner,'expenses',payout);await save(f.owner,'expenses',payout);
    const before=await records(f),endService=createPoolService({pool:db,now:()=>Date.parse('2026-12-01T09:00:00+03:00')});
    const v=await endService.preview(f.owner,f.id);assert.equal(v.investors.find(i=>i.id===f.iid).initialAmount,1015000);assert.equal(v.account.poolAccounting.reinvestments[0].amount,15000);assert.equal(v.balances.investors[f.iid].available,0);
    assert.deepEqual((await records(f)).filter(r=>['sales','expenses'].includes(r.type)),before.filter(r=>['sales','expenses'].includes(r.type)));
});
test('ошибка позднего месяца не сохраняет часть истории или капитал; исправление позволяет повторить автоматически',async()=>{
    const f=await automaticFixture(true);f.december.paymentPlan[0].amount='invalid';await db.query('UPDATE data_items SET data=$1 WHERE id=$2',[JSON.stringify(f.december),f.december.id]);
    const before=await records(f),failed=await f.svc.settleOwner(f.owner);assert.equal(failed.issues.length,1);assert.deepEqual(await records(f),before);
    f.december.paymentPlan[0].amount=200000;await db.query('UPDATE data_items SET data=$1 WHERE id=$2',[JSON.stringify(f.december),f.december.id]);
    assert.equal((await f.svc.preview(f.owner,f.id)).account.poolAccounting.closed.length,2);
});
test('ошибка записи автоматического расчёта откатывает весь журнал и капитал',async()=>{
    const f=await automaticFixture(true),before=await records(f);
    await db.query(`CREATE FUNCTION fail_automatic_pool() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.user_id='${f.owner}' AND NEW.type='accounts' THEN RAISE EXCEPTION 'automatic rollback'; END IF; RETURN NEW; END $$`);
    await db.query('CREATE TRIGGER fail_automatic_pool BEFORE UPDATE ON data_items FOR EACH ROW EXECUTE FUNCTION fail_automatic_pool()');
    try{await assert.rejects(f.svc.settleOwner(f.owner));assert.deepEqual(await records(f),before)}finally{await db.query('DROP TRIGGER fail_automatic_pool ON data_items');await db.query('DROP FUNCTION fail_automatic_pool()')}
});
test('защита от устаревшей карточки инвестора сохраняет капитал после автоматического реинвестирования',async()=>{
    const f=await fixture({auto:true});await assert.rejects(f.svc.guardWrite(f.owner,'investors',{...f.ii[0],phone:'123'},f.ii[0]),e=>e.status===409);
    assert.equal((await f.svc.preview(f.owner,f.id)).investors.find(i=>i.id===f.iid).initialAmount,1025000);
});
test('новый месяц фиксирует только завершённый результат; будущие оплаты не становятся текущей прибылью',async()=>{
    const f=await fixture({now:'2026-11-25T12:00:00+03:00'});f.sale.paymentPlan[0].date='2026-12-20';await db.query('UPDATE data_items SET data=$1 WHERE id=$2',[JSON.stringify(f.sale),f.sale.id]);
    assert.equal((await f.svc.preview(f.owner,f.id)).balances.investors[f.iid].available,0);
    const endService=createPoolService({pool:db,now:()=>Date.parse('2026-11-30T21:00:00Z')});const v=await endService.preview(f.owner,f.id);assert.equal(v.account.poolAccounting.closed.length,1);assert.equal(v.balances.investors[f.iid].available,0);
});
test('старые пулы без нового режима не меняются, сотрудник не запускает фиксацию',async()=>{
    const f=await fixture({monthly:false}),before=await records(f);await f.svc.settleOwner(f.owner);assert.deepEqual(await records(f),before);
    const g=await fixture();await db.query("UPDATE users SET role='employee' WHERE id=$1",[g.owner]);const employeeBefore=await records(g);await g.svc.settleOwner(g.owner);assert.deepEqual(await records(g),employeeBefore);
});
test('повреждённая прежняя выплата блокирует автоматическую фиксацию, не создавая частичного результата',async()=>{
    const f=await automaticFixture();await save(f.owner,'expenses',{id:req(),accountId:f.id,payoutType:'PROFIT',investorId:f.iid,date:'2026-12-25',amount:'invalid'});const before=await records(f);
    const failed=await f.svc.settleOwner(f.owner);assert.equal(failed.issues.length,1);assert.deepEqual(await records(f),before);
});
test('текущая выплата после автоматического реинвестирования ограничена доступной суммой',async()=>{
    const f=await automaticFixture(true),v=await f.svc.preview(f.owner,f.id),available=v.balances.investors[f.iid].available;
    const e={id:req(),accountId:f.id,payoutType:'PROFIT',investorId:f.iid,date:'2027-01-15',amount:available};await f.svc.guardWrite(f.owner,'expenses',e);
    await assert.rejects(f.svc.guardWrite(f.owner,'expenses',{...e,id:req(),poolRevision:undefined,amount:Math.round((available+0.01)*100)/100}),e=>e.status===409);
});

test('полный ввод истории: два инвестора задним числом, затем договоры через обычную запись', async () => {
    const f = await fixture();
    const firstInput = {requestId:req(),newPoolName:'Исторический',name:'Ранний',amount:100000,rate:50,date:'2026-10-01'};
    const first = await f.svc.mutate(f.owner,'new','addInvestor',firstInput);
    const id=first.account.id;
    // Открытие кассы и фоновый расчёт между добавлениями.
    await f.svc.preview(f.owner,id);
    await f.svc.settleOwner(f.owner,id);
    const secondInput={requestId:req(),name:'Поздний',amount:100000,rate:50,date:'2026-11-10'};
    const second=await f.svc.mutate(f.owner,id,'addInvestor',secondInput);
    await f.svc.mutate(f.owner,id,'addInvestor',secondInput);
    const before=await f.svc.preview(f.owner,id);
    assert.equal(before.account.poolAccounting.closed.length,0);
    assert.equal(before.account.poolMemberIds.length,2);
    const early=first.changed.investors[0].id, late=second.changed.investors[0].id;
    for(const [n,day] of [[1,'2026-11-05'],[2,'2026-11-20']]) {
        const sale={...f.sale,id:`historical_${f.owner}_${n}`,accountId:id,startDate:day,
            paymentPlan:[{id:`plan_${n}`,date:day,amount:100000,isPaid:false,isRealPayment:false}]};
        sale.buyPrice=50000;
        sale.totalAmount=100000;
        await f.svc.guardWrite(f.owner,'sales',sale);
        await save(f.owner,'sales',sale);
    }
    const empty=await f.svc.preview(f.owner,id);
    assert.equal(empty.account.poolAccounting.closed.length,0);
    // Неоплаченные договоры не должны закрывать прошлые месяцы до ввода платежей.
    const current=await f.svc.load(db,f.owner);
    const saved=current.sales.find(s=>s.id===`historical_${f.owner}_1`);
    const paid={...saved,paymentPlan:[...saved.paymentPlan,{id:'paid',date:'2026-11-05',amount:100000,isPaid:true,isRealPayment:true}]};
    await f.svc.guardWrite(f.owner,'sales',paid,saved);
    await db.query("UPDATE data_items SET data=$1 WHERE id=$2",[paid,paid.id]);
    const result=await f.svc.preview(f.owner,id);
    assert.equal(result.balances.investors[early].earned,25000);
    assert.equal(result.balances.investors[late].earned,0);
    assert.equal(result.balances.manager.earned,25000);
    assert.equal(before.investors.find(i=>i.id===late).initialAmount,100000);
    assert.equal(result.account.poolMemberIds.length,2);
    const data=await f.svc.load(db,f.owner);
    assert.equal(data.sales.filter(s=>s.accountId===id&&s.type==='CASH').reduce((sum,s)=>sum+s.totalAmount,0),200000);
});

test('исправления даты без денежных поправок и пустые закрытые месяцы разрешают раннего инвестора', async () => {
    const f = await fixture();
    const first=await f.svc.mutate(f.owner,'new','addInvestor',{requestId:req(),newPoolName:'Без договоров',name:'Первый',date:'2026-11-01',amount:100000,rate:50});
    const id=first.account.id;
    const investorId=first.changed.investors[0].id;
    const initial=await f.svc.preview(f.owner,id);
    await f.svc.mutate(f.owner,id,'close',{requestId:req(),month:'2026-11',confirmed:true,fingerprint:initial.reports[0].fingerprint});
    const correction=await f.svc.preview(f.owner,id,{entryDateCorrection:{investorId,entryDate:'2026-11-02'}});
    const changed=await f.svc.mutate(f.owner,id,'correctEntryDate',{requestId:req(),investorId,entryDate:'2026-11-02',confirmed:true,fingerprint:correction.entryDateCorrection.fingerprint});
    assert.equal(changed.account.poolAccounting.entryDateAdjustments.length,1);
    const next=await f.svc.mutate(f.owner,id,'addInvestor',{requestId:req(),name:'Раньше',date:'2026-10-15',amount:50000,rate:50});
    assert.equal(next.account.poolAccounting.startMonth,'2026-10');
    assert.equal(next.investors.length,2);
    assert.equal(next.account.poolAccounting.entryDateAdjustments.length,1);
    const final=await f.svc.preview(f.owner,id);
    assert(final.reports.every(report=>!report.issues.length && report.gross===0));
    assert.equal(final.balances.investors[investorId].earned,0);
});

async function previewPaymentUndo(f, saleId = f.sale.id, paymentId = 'p') {
    const input = { saleId, paymentId };
    const { paymentUndo } = await f.svc.preview(f.owner, f.id, { paymentUndo: input });
    return { input: { ...input, confirmed: true, fingerprint: paymentUndo.fingerprint }, review: paymentUndo };
}

test('подтверждённое удаление закрытого платежа восстанавливает долг, график, деньги и прибыль', async () => {
    const f = await fixture();
    const scheduled = { id: 'scheduled', date: '2026-11-20', amount: 200000, isPaid: true, isRealPayment: false };
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [{ ...f.sale, status: 'COMPLETED', remainingAmount: 0,
        paymentPlan: [scheduled, ...f.sale.paymentPlan] }, f.sale.id]);
    const before = await f.svc.preview(f.owner, f.id), undo = await previewPaymentUndo(f);
    assert.equal(undo.review.amount, 200000);
    assert.equal(undo.review.rows.find(r => r.id === f.iid).earnedAfter, 0);
    assert.deepEqual((await f.svc.preview(f.owner, f.id)).account, before.account, 'Просмотр не меняет расчёт');
    await assert.rejects(f.call('undoPayment', { ...undo.input, confirmed: false }), { status: 400 });
    const result = await f.call('undoPayment', undo.input);
    const sale = result.changed.sales[0];
    assert.equal(sale.remainingAmount, 200000);
    assert.equal(sale.status, 'ACTIVE');
    assert.deepEqual(sale.paymentPlan, [{ ...scheduled, isPaid: false }]);
    assert.equal(result.cash, before.cash - 200000);
    assert.equal(result.balances.investors[f.iid].available, 0);
    assert.equal(result.balances.manager.earned, 0);
    assert.equal(result.account.poolAccounting.closed[0].gross, 0);
    assert.equal(result.account.poolAccounting.paymentUndos[0].paymentId, 'p');
    assert.equal(sale.poolRevision, 1);
});

test('отмена закрытого платежа пересчитывает автоматический капитал и повторяется без второго списания', async () => {
    const f = await fixture({ auto: true });
    const before = await f.svc.preview(f.owner, f.id);
    assert.equal(before.investors.find(i => i.id === f.iid).initialAmount, 1025000);
    const undo = await previewPaymentUndo(f), input = { requestId: req(), ...undo.input };
    const results = await Promise.all(Array.from({ length: 4 }, () => f.svc.mutate(f.owner, f.id, 'undoPayment', input)));
    assert.equal(results.filter(r => r.replayed).length, 3);
    const after = await f.svc.preview(f.owner, f.id);
    assert.equal(after.investors.find(i => i.id === f.iid).initialAmount, 1000000);
    assert.deepEqual(after.account.poolAccounting.reinvestments, []);
    assert.equal(after.cash, before.cash - 200000);
    assert.equal(after.account.poolAccounting.paymentUndos.length, 1);
    assert.equal(after.balances.investors[f.iid].available, 0);
});

test('удаление закрытого платежа сохраняет выплату, показывает минус и не разрешает повторно вывести прибыль', async () => {
    const f = await fixture();
    await f.svc.preview(f.owner, f.id);
    await save(f.owner, 'expenses', { id: req(), accountId: f.id, investorId: f.iid, payoutType: 'PROFIT', amount: 10000, date: '2026-12-01T08:00:00+03:00' });
    const undo = await previewPaymentUndo(f);
    assert.equal(undo.review.rows.find(r => r.id === f.iid).availableAfter, -10000);
    const after = await f.call('undoPayment', undo.input);
    assert.equal(after.balances.investors[f.iid].paid, 10000);
    assert.equal(after.balances.investors[f.iid].available, -10000);
    assert.equal((await f.svc.load(db, f.owner)).expenses.length, 1);
    await assert.rejects(f.svc.guardWrite(f.owner, 'expenses', { id: req(), accountId: f.id, investorId: f.iid, payoutType: 'PROFIT', amount: 1, date: '2026-12-01T09:00:00+03:00' }), { status: 409 });
});

test('изменение данных между просмотром и удалением требует нового подтверждения', async () => {
    const f = await fixture();
    const undo = await previewPaymentUndo(f);
    await f.call('capital', { investorId: f.iid, amount: 1000, kind: 'DEPOSIT' });
    await assert.rejects(f.call('undoPayment', undo.input), e => e.status === 409 && /Данные изменились/.test(e.message));
    assert.equal((await f.svc.load(db, f.owner)).sales.find(s => s.id === f.sale.id).paymentPlan.length, 1);
    const fresh = await previewPaymentUndo(f);
    await f.call('undoPayment', fresh.input);
});

test('отмена скидки возвращает долг без выдуманного движения денег и восстанавливает прибыль', async () => {
    const f = await fixture();
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [{ ...f.sale, remainingAmount: 0, paymentPlan: [
        { ...f.sale.paymentPlan[0], amount: 150000 },
        { id: 'discount', date: '2026-11-25', amount: 0, discountAmount: 50000, discountFromProfit: true, isPaid: true, isRealPayment: true },
    ] }, f.sale.id]);
    const before = await f.svc.preview(f.owner, f.id);
    const undo = await previewPaymentUndo(f, f.sale.id, 'discount');
    const after = await f.call('undoPayment', undo.input);
    assert.equal(after.cash, before.cash);
    assert.equal(after.changed.sales[0].remainingAmount, 50000);
    assert.equal(after.account.poolAccounting.closed[0].gross, 75000);
});

test('отмена пересчитывает последующие месяцы, убыток и автоматическое реинвестирование', async () => {
    const f = await fixture({ auto: true, now: '2027-01-10T09:00:00+03:00' });
    await save(f.owner, 'expenses', { id: req(), accountId: f.id, fromProfit: true, amount: 20000, date: '2026-11-10' });
    await save(f.owner, 'sales', { ...f.sale, id: req(), paymentPlan: [{ ...f.sale.paymentPlan[0], id: 'dec', date: '2026-12-20' }] });
    const undo = await previewPaymentUndo(f);
    const after = await f.call('undoPayment', undo.input);
    const [nov, dec] = after.account.poolAccounting.closed;
    assert.equal(nov.carryOut, 20000);
    assert.equal(dec.carryIn, 20000);
    assert.equal(dec.distributable, 80000);
    assert.equal(after.investors.find(i => i.id === f.iid).initialAmount, 1020000);
    assert.equal(after.account.poolAccounting.reinvestments.length, 1);
    assert.equal(after.account.poolAccounting.reinvestments[0].month, '2026-12');
});

test('отмена после исправления даты входа не начисляет корректировку второй раз', async () => {
    const f = await fixture();
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [{ ...f.ii[1], joinedDate: '2026-11-15' }, f.bid]);
    const correction = await previewEntryDate(f, '2026-11-01');
    await f.call('correctEntryDate', correction.input);
    const undo = await previewPaymentUndo(f);
    const after = await f.call('undoPayment', undo.input);
    assert(after.account.poolAccounting.entryDateAdjustments[0].supersededBy);
    assert.equal(after.balances.investors[f.iid].earned, 0);
    assert.equal(after.balances.investors[f.bid].earned, 0);
    assert.equal(after.balances.manager.earned, 0);
});

test('отказ сохранения отмены откатывает платёж, месяцы и реинвестирование вместе', async () => {
    const f = await fixture({ auto: true });
    const before = await f.svc.preview(f.owner, f.id), undo = await previewPaymentUndo(f);
    await db.query(`CREATE FUNCTION fail_payment_undo() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='${f.sale.id}' THEN RAISE EXCEPTION 'test undo rollback'; END IF; RETURN NEW; END $$`);
    await db.query('CREATE TRIGGER payment_undo BEFORE UPDATE ON data_items FOR EACH ROW EXECUTE FUNCTION fail_payment_undo()');
    try {
        await assert.rejects(f.call('undoPayment', undo.input), /test undo rollback/);
        const after = await f.svc.preview(f.owner, f.id);
        assert.deepEqual(after.account, before.account);
        assert.deepEqual(after.investors, before.investors);
        assert.deepEqual(after.balances, before.balances);
        assert.equal((await f.svc.load(db, f.owner)).sales[0].paymentPlan.length, 1);
    } finally {
        await db.query('DROP TRIGGER payment_undo ON data_items');
        await db.query('DROP FUNCTION fail_payment_undo()');
    }
});

test('чужой договор, плановая строка и сотрудник не могут использовать подтверждённую отмену', async () => {
    const f = await fixture(), other = await fixture();
    await assert.rejects(previewPaymentUndo(f, other.sale.id), { status: 404 });
    await assert.rejects(previewPaymentUndo(f, f.sale.id, 'missing'), { status: 404 });
    const undo = await previewPaymentUndo(f);
    await db.query("UPDATE users SET role='employee' WHERE id=$1", [f.owner]);
    await assert.rejects(f.call('undoPayment', undo.input), { status: 403 });
});

test('отмена текущего платежа не переписывает прошлые месяцы и капитал', async () => {
    const f = await fixture({ auto: true });
    const before = await f.svc.preview(f.owner, f.id);
    await save(f.owner, 'sales', { ...f.sale, id: `${f.sale.id}_current`, startDate: '2026-12-01', paymentPlan: [
        { ...f.sale.paymentPlan[0], id: 'current', date: '2026-12-01T08:00:00+03:00', amount: 10000 },
    ] });
    const undo = await previewPaymentUndo(f, `${f.sale.id}_current`, 'current');
    assert.deepEqual(undo.review.months, []);
    const after = await f.call('undoPayment', undo.input);
    assert.deepEqual(after.account.poolAccounting.closed, before.account.poolAccounting.closed);
    assert.deepEqual(after.account.poolAccounting.reinvestments, before.account.poolAccounting.reinvestments);
    assert.equal(after.investors.find(i => i.id === f.iid).initialAmount, 1025000);
});

test('один платёж совместного договора отменяется во всех пулах атомарно', async () => {
    const f = await fixture();
    const second = { ...structuredClone(f.account), id: `${f.id}_second`, name: 'Второй пул', poolMemberIds: [`c_${f.owner}`] };
    const investor = { ...f.ii[0], id: second.poolMemberIds[0], name: 'Третий' };
    const terms = { ...second.poolAccounting.terms[0], members: { [investor.id]: { rate: 50, disposition: 'PAYABLE' } } };
    second.poolAccounting.openingTerms = terms;
    second.poolAccounting.terms = [terms];
    await save(f.owner, 'accounts', second);
    await save(f.owner, 'investors', investor);
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [{ ...f.sale, funding: [{ accountId: f.id, amount: 50000 }, { accountId: second.id, amount: 50000 }] }, f.sale.id]);
    const before = await f.svc.preview(f.owner, f.id);
    assert.equal(before.account.poolAccounting.closed[0].gross, 50000);
    const undo = await previewPaymentUndo(f);
    const after = await f.call('undoPayment', undo.input);
    assert.equal(after.changed.accounts.length, 2);
    assert(after.changed.accounts.every(a => a.poolAccounting.closed[0].gross === 0));
    assert.equal((await f.svc.preview(f.owner, second.id)).balances.investors[investor.id].earned, 0);
    assert.equal(after.changed.sales[0].remainingAmount, 200000);
    assert.equal(after.cash, before.cash - 100000);
});

test('повтор после отмены и старое сохранение не возвращают удалённый платёж', async () => {
    const f = await fixture();
    const undo = await previewPaymentUndo(f);
    await f.call('undoPayment', undo.input);
    await assert.rejects(previewPaymentUndo(f), { status: 404 });
    const current = (await f.svc.load(db, f.owner)).sales.find(s => s.id === f.sale.id);
    await assert.rejects(f.svc.guardWrite(f.owner, 'sales', structuredClone(f.sale), current), e => e.status === 409 && /другом устройстве/.test(e.message));
});

async function previewContractDeletion(f, saleId = f.sale.id) {
    const { contractDeletion } = await f.svc.preview(f.owner, f.id, { contractDeletion: { saleId } });
    return { input: { saleId, confirmed: true, fingerprint: contractDeletion.fingerprint }, review: contractDeletion };
}
async function contractDeletionFixture(options = {}) {
    const f = await fixture(options);
    f.sale = { ...f.sale, downPayment: 20000, remainingAmount: 0, status: 'COMPLETED',
        productId: `product_${f.owner}`, stockWarehouseId: 'warehouse', stockItems: [{ productId: `product_${f.owner}`, name: 'Товар', quantity: 2, price: 50000 }],
        paymentPlan: [{ ...f.sale.paymentPlan[0], amount: 180000 }] };
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [f.sale, f.sale.id]);
    f.product = { id: f.sale.productId, name: 'Товар', stock: 4, warehouseStocks: { warehouse: 4 } };
    f.movement = { id: `mv_sale_${f.sale.id}_${f.product.id}`, productId: f.product.id, quantity: -2, type: 'SALE', warehouseId: 'warehouse', saleId: f.sale.id, contractId: f.sale.id };
    f.purchase = { id: `exp_sale_${f.sale.id}`, accountId: f.id, amount: 100000, category: 'Себестоимость', date: f.sale.startDate, title: 'Закуп: Товар' };
    await save(f.owner, 'products', f.product);
    await save(f.owner, 'stockMovements', f.movement);
    await save(f.owner, 'expenses', f.purchase);
    return f;
}

test('договор пула удаляется с первым взносом и платежами, закупом, складом и пересчётом прибыли', async () => {
    const f = await contractDeletionFixture({ auto: true });
    const unrelated = { ...f.purchase, id: `unrelated_${f.owner}` };
    const record = { id: `record_${f.owner}`, customerId: f.sale.customerId, saleId: f.sale.id, saleTitle: f.sale.productName, text: 'История клиента' };
    await save(f.owner, 'expenses', unrelated);
    await save(f.owner, 'customerRecords', record);
    const before = await f.svc.preview(f.owner, f.id), deletion = await previewContractDeletion(f);
    assert.equal(deletion.review.amount, 200000);
    assert.equal(deletion.review.purchaseAmount, 100000);
    assert.equal(deletion.review.stockQuantity, 2);
    assert.deepEqual((await f.svc.load(db, f.owner)).products[0], f.product, 'Просмотр не возвращает товар на склад');
    const after = await f.call('deleteContract', deletion.input);
    assert.deepEqual(after.changed.deleted, { sales: [f.sale.id], expenses: [f.purchase.id], stockMovements: [f.movement.id] });
    assert.equal(after.changed.products[0].stock, 6);
    assert.deepEqual(after.changed.products[0].warehouseStocks, { warehouse: 6 });
    assert.equal(after.cash, before.cash + 100000 - 200000, 'Возврат поступлений не списывается второй раз');
    assert.equal(after.account.poolAccounting.closed[0].gross, 0);
    assert.equal(after.balances.investors[f.iid].available, 0);
    assert.equal(after.investors.find(i => i.id === f.iid).initialAmount, 1000000);
    assert.deepEqual(after.account.poolAccounting.reinvestments, []);
    const data = await f.svc.load(db, f.owner);
    assert.deepEqual(data.sales, []);
    assert.deepEqual(data.stockMovements, []);
    assert.deepEqual(data.expenses, [unrelated], 'Похожий закуп другого договора сохраняется');
    assert.deepEqual((await db.query('SELECT data FROM data_items WHERE id=$1', [record.id])).rows[0].data, record);
});

test('удаление договора требует подтверждения и актуального расчёта', async () => {
    const f = await contractDeletionFixture();
    const deletion = await previewContractDeletion(f);
    await assert.rejects(f.call('deleteContract', { ...deletion.input, confirmed: false }), { status: 400 });
    await f.call('capital', { investorId: f.iid, amount: 1000, kind: 'DEPOSIT' });
    await assert.rejects(f.call('deleteContract', deletion.input), e => e.status === 409 && /Данные изменились/.test(e.message));
    const data = await f.svc.load(db, f.owner);
    assert(data.sales.some(s => s.id === f.sale.id));
    assert.equal(data.products[0].stock, 4);
    assert.equal(data.stockMovements.length, 1);
});

test('повтор удаления договора после потери ответа и параллельных запросов не возвращает товар дважды', async () => {
    const f = await contractDeletionFixture({ auto: true });
    const deletion = await previewContractDeletion(f), input = { requestId: req(), ...deletion.input };
    const results = await Promise.all(Array.from({ length: 4 }, () => f.svc.mutate(f.owner, f.id, 'deleteContract', input)));
    assert.equal(results.filter(r => r.replayed).length, 3);
    for (const result of results) {
        assert.equal(result.changed.products[0].stock, 6);
        assert.deepEqual(result.changed.deleted.sales, [f.sale.id]);
    }
    const data = await f.svc.load(db, f.owner);
    assert.equal(data.products[0].stock, 6);
    assert.equal(data.accounts[0].poolAccounting.contractDeletions.length, 1);
});

test('ошибка удаления договора откатывает закуп, склад, инвесторов и все закрытые месяцы', async () => {
    const f = await contractDeletionFixture({ auto: true });
    const deletion = await previewContractDeletion(f), before = await f.svc.load(db, f.owner);
    await db.query(`CREATE FUNCTION fail_contract_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.id='${f.sale.id}' THEN RAISE EXCEPTION 'test delete rollback'; END IF; RETURN OLD; END $$`);
    await db.query('CREATE TRIGGER contract_delete BEFORE DELETE ON data_items FOR EACH ROW EXECUTE FUNCTION fail_contract_delete()');
    try {
        await assert.rejects(f.call('deleteContract', deletion.input), /test delete rollback/);
        const after = await f.svc.load(db, f.owner);
        for (const type of ['sales', 'expenses', 'products', 'stockMovements', 'investors', 'accounts'])
            assert.deepEqual(after[type].sort((a,b) => a.id.localeCompare(b.id)), before[type].sort((a,b) => a.id.localeCompare(b.id)), type);
    } finally {
        await db.query('DROP TRIGGER contract_delete ON data_items');
        await db.query('DROP FUNCTION fail_contract_delete()');
    }
});

test('старый клиент не может восстановить удалённый договор, закуп и отгрузку', async () => {
    const f = await contractDeletionFixture();
    const deletion = await previewContractDeletion(f);
    await f.call('deleteContract', deletion.input);
    for (const [type, item] of [['sales', f.sale], ['expenses', f.purchase], ['stockMovements', f.movement]])
        await assert.rejects(f.svc.guardWrite(f.owner, type, structuredClone(item)), e => e.status === 409 && /уже удалён/.test(e.message));
    await assert.rejects(previewContractDeletion(f), { status: 404 });
});

test('договор без поступлений из закрытого месяца можно удалить', async () => {
    const f = await fixture();
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [{ ...f.sale, paymentPlan: [], remainingAmount: 200000 }, f.sale.id]);
    const deletion = await previewContractDeletion(f);
    assert.equal(deletion.review.amount, 0);
    const after = await f.call('deleteContract', deletion.input);
    assert.deepEqual(after.changed.deleted.sales, [f.sale.id]);
    assert.equal(after.cash, 2000000);
});

test('договор нельзя удалить вместе с проведённой оплатой поставщику или непроверенной отгрузкой', async () => {
    const f = await contractDeletionFixture();
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [{ ...f.sale, supplierId: 'supplier', partnerDebtPaidAmount: 1000 }, f.sale.id]);
    await assert.rejects(previewContractDeletion(f), e => e.status === 409 && /поставщику/.test(e.message));
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [f.sale, f.sale.id]);
    await db.query('DELETE FROM data_items WHERE id=$1', [f.movement.id]);
    await assert.rejects(previewContractDeletion(f), e => e.status === 409 && /сверьте склад/.test(e.message));
    assert.equal((await f.svc.load(db, f.owner)).products[0].stock, 4);
});

test('удаление договора сохраняет выплаченную прибыль и показывает возникший минус', async () => {
    const f = await contractDeletionFixture();
    await save(f.owner, 'expenses', { id: `paid_${f.owner}`, accountId: f.id, investorId: f.iid, payoutType: 'PROFIT', amount: 10000, date: '2026-11-25' });
    const deletion = await previewContractDeletion(f);
    assert.equal(deletion.review.rows.find(r => r.id === f.iid).availableAfter, -10000);
    const after = await f.call('deleteContract', deletion.input);
    assert.equal(after.balances.investors[f.iid].paid, 10000);
    assert.equal(after.balances.investors[f.iid].available, -10000);
    assert.equal((await f.svc.load(db, f.owner)).expenses.length, 1);
});

test('удаление договора с двумя пулами убирает оба закупа и пересчитывает оба результата', async () => {
    const f = await fixture();
    const second = { ...structuredClone(f.account), id: `${f.id}_second`, name: 'Второй пул', poolMemberIds: [`c_${f.owner}`] };
    const investor = { ...f.ii[0], id: second.poolMemberIds[0], name: 'Третий' };
    const terms = { ...second.poolAccounting.terms[0], members: { [investor.id]: { rate: 50, disposition: 'PAYABLE' } } };
    second.poolAccounting.openingTerms = terms;
    second.poolAccounting.terms = [terms];
    await save(f.owner, 'accounts', second);
    await save(f.owner, 'investors', investor);
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [{ ...f.sale, funding: [{ accountId: f.id, amount: 50000 }, { accountId: second.id, amount: 50000 }] }, f.sale.id]);
    for (const [id, accountId] of [[`exp_sale_${f.sale.id}`, f.id], [`exp_sale_${f.sale.id}__${second.id}`, second.id]])
        await save(f.owner, 'expenses', { id, accountId, amount: 50000, category: 'Себестоимость', date: f.sale.startDate });
    const deletion = await previewContractDeletion(f);
    const after = await f.call('deleteContract', deletion.input);
    assert.equal(after.changed.accounts.length, 2);
    assert(after.changed.accounts.every(a => a.poolAccounting.closed[0].gross === 0));
    assert.equal(after.changed.deleted.expenses.length, 2);
    assert.deepEqual((await f.svc.load(db, f.owner)).expenses, []);
});

async function combinedOwner(split = 0) {
    const f = await fixture({ now: '2026-11-25T10:00:00+03:00' });
    await f.call('profile', { investorId: f.iid, name: 'Владелец', isOwner: true });
    const terms = { investorId: f.iid, rate: 50, month: '2026-12', disposition: 'REINVEST_ALL' };
    await assert.rejects(f.call('terms', { ...terms, investorId: f.bid }), { status: 409 });
    await f.call('terms', terms);
    if (split) await f.call('management', { month: terms.month, split: [{ investorId: f.bid, percent: split }] });
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2', [{ ...f.sale, startDate: '2026-12-01',
        paymentPlan: [{ ...f.sale.paymentPlan[0], date: '2026-12-20' }] }, f.sale.id]);
    const service = date => createPoolService({ pool: db, now: () => Date.parse(date + 'T09:00:00+03:00') });
    return { ...f, service, svc: service('2027-01-05') };
}

test('вся прибыль владельца одним переводом увеличивает капитал и не доступна для повторной выплаты', async () => {
    const f = await combinedOwner();
    await Promise.all(Array.from({length: 4}, () => f.svc.preview(f.owner, f.id)));
    const v = await f.svc.preview(f.owner, f.id);
    assert.equal(v.cash, 2200000);
    assert.equal(v.account.poolAccounting.reinvestments.length, 1);
    assert.equal(v.account.poolAccounting.reinvestments[0].amount, 75000);
    assert.equal(v.balances.manager.reinvested, 50000);
    assert.equal(v.balances.manager.available, 0);
    assert.equal(v.balances.investors[f.iid].reinvested, 25000);
    assert.equal(v.balances.investors[f.iid].available, 0);
    assert.equal(v.balances.investors[f.bid].available, 25000);
    assert.equal(v.investors.find(i => i.id === f.iid).initialAmount, 1075000);
    await assert.rejects(f.svc.guardWrite(f.owner,'expenses',{id:req(),accountId:f.id,category:'Моя выплата',amount:1,date:'2027-01-03'}), {status:409});
    await save(f.owner,'sales',{...f.sale,id:req(),paymentPlan:[{...f.sale.paymentPlan[0],id:'jan',date:'2027-01-02'}]});
    const jan = await f.svc.preview(f.owner,f.id);
    assert.equal(jan.balances.investors[f.iid].pending,25903.61);
    const undo = await previewPaymentUndo(f);
    const after = await f.svc.mutate(f.owner,f.id,'undoPayment',{requestId:req(),...undo.input});
    assert.equal(after.investors.find(i=>i.id===f.iid).initialAmount,1000000);
    assert.equal(after.balances.manager.reinvested,0);
    assert.equal(after.balances.investors[f.iid].pending,25000);
});

test('совместный режим учитывает долю второго управляющего, выплаты и личные расходы', async () => {
    const f = await combinedOwner(20);
    for (const e of [{category:'Моя выплата',amount:10000},{fromProfit:true,profitSource:'MANAGER',amount:3000},
        {payoutType:'PROFIT',investorId:f.iid,amount:5000}])
        await save(f.owner,'expenses',{id:req(),accountId:f.id,date:'2026-12-24',...e});
    const v=await f.svc.preview(f.owner,f.id);
    assert.equal(v.balances.investors[f.bid].available,35000);
    assert.equal(v.balances.manager.reinvested,27000);
    assert.equal(v.balances.investors[f.iid].reinvested,20000);
    assert.equal(v.balances.manager.available,0);
    assert.equal(v.investors.find(i=>i.id===f.iid).initialAmount,1047000);
});

test('снятие отметки владельца отключает совместный режим без изменения закрытой истории',async()=>{
    const f=await combinedOwner();
    const before=await f.svc.preview(f.owner,f.id);
    const v=await f.svc.mutate(f.owner,f.id,'profile',{requestId:req(),investorId:f.iid,name:'Первый',isOwner:false});
    assert.equal(P.poolProfitDisposition(v.account,f.iid,'2026-12-15'),'REINVEST_ALL');
    assert.equal(P.poolProfitDisposition(v.account,f.iid,'2027-01-10'),'REINVEST');
    assert.deepEqual(v.account.poolAccounting.closed,before.account.poolAccounting.closed);
});

test('только один владелец получает управленческую прибыль, частичное обновление профиля сохраняет режим',async()=>{
    const f=await combinedOwner(100);
    await assert.rejects(f.call('profile',{investorId:f.bid,name:'Второй',isOwner:true}),{status:409});
    const profile=await f.call('profile',{investorId:f.iid,name:'Обновлено'});
    assert.equal(profile.investors.find(i=>i.id===f.iid).isOwner,true);
    const v=await f.svc.preview(f.owner,f.id);
    assert.equal(v.balances.manager.reinvested,0);
    assert.equal(v.balances.investors[f.bid].available,75000);
    assert.equal(v.investors.find(i=>i.id===f.iid).initialAmount,1025000);
});

test('прошлая прибыль владельца переносится сегодня, без текущих начислений и движения кассы', async () => {
    const f = await fixture();
    await f.call('profile', { investorId: f.iid, name: 'Я', isOwner: true });
    await save(f.owner,'sales',{...f.sale,id:req(),paymentPlan:[{...f.sale.paymentPlan[0],id:'current',date:'2026-12-01T08:00:00+03:00'}]});
    const before = await f.svc.preview(f.owner, f.id);
    const input = { investorId:f.iid, includeManagement:true, historical:true, confirmed:true, amount:75000, managerAmount:50000 };
    await assert.rejects(f.call('reinvest',{...input,amount:75001}),{status:409});
    await assert.rejects(f.call('reinvest',{...input,investorId:f.bid}),{status:403});
    const v=await f.call('reinvest',input);
    assert.deepEqual(v.account.poolAccounting.closed,before.account.poolAccounting.closed);
    assert.equal(v.cash,before.cash);
    assert.equal(v.balances.manager.available,50000);
    assert.equal(v.balances.investors[f.iid].available,25000);
    assert.equal(v.investors.find(i=>i.id===f.iid).initialAmount,1075000);
    assert.equal(P.poolDay(v.account.poolAccounting.reinvestments[0].date),'2026-12-01');
    await assert.rejects(f.call('reinvest',input),{status:409});
});

test('единая выплата владельцу списывает обе части ровно один раз и уменьшает доступное за прошлые месяцы',async()=>{
    const f=await fixture();
    const before=await f.call('profile',{investorId:f.iid,name:'Я',isOwner:true});
    const input={requestId:req(),investorId:f.iid,amount:35000,managerAmount:10000,confirmed:true};
    await assert.rejects(f.call('ownerPayout',{...input,confirmed:false}),{status:409});
    await assert.rejects(f.call('ownerPayout',{...input,investorId:f.bid}),{status:403});
    const v=await f.call('ownerPayout',input);
    assert.equal(v.cash,before.cash-35000);
    assert.equal(v.balances.manager.available,40000);
    assert.equal(v.balances.investors[f.iid].available,0);
    assert.equal(v.changed.expenses.length,2);
    assert.equal((await f.call('ownerPayout',input)).cash,v.cash);
    const after=await f.call('reinvest',{investorId:f.iid,amount:40000,managerAmount:40000,confirmed:true,historical:true,includeManagement:true});
    assert.equal(after.cash,v.cash);
    assert.equal(after.balances.manager.available,0);
    assert.equal(after.balances.investors[f.iid].available,0);
});

test('прогноз капитала и доли совпадает с закрытием месяца при обоих режимах и выплате', async () => {
    for (const mode of ['PAYABLE', 'REINVEST', 'REINVEST_ALL']) {
        const f = await combinedOwner();
        await f.call('terms', { investorId: f.iid, rate: 50, month: '2026-12', disposition: mode });
        await f.call('terms', { investorId: f.bid, rate: 50, month: '2026-12', disposition: 'REINVEST' });
        await save(f.owner, 'expenses', { id: req(), accountId: f.id, date: '2026-12-22',
            category: 'Моя выплата', managerPayoutSource: 'PROFIT', amount: 10000 });
        const december = f.service('2026-12-25');
        await december.mutate(f.owner, f.id, 'terms', {requestId:req(), investorId:f.iid, rate:50,
            month:'2027-01', disposition:mode==='PAYABLE'?'REINVEST_ALL':'PAYABLE'});
        const before = await december.preview(f.owner, f.id);
        const forecast = P.poolCapitalForecast(before.account, before.investors, before.balances, Date.parse('2026-12-25'));
        const after = await f.svc.preview(f.owner, f.id);
        assert.equal(forecast.projections.find(row=>row.id===f.iid).reinvestAmount,
            {PAYABLE:0,REINVEST:25000,REINVEST_ALL:65000}[mode]);
        assert.equal(forecast.total, after.investors.reduce((n,i)=>n+i.initialAmount,0));
        for (const row of forecast.projections) {
            assert.equal(row.capital,after.investors.find(i=>i.id===row.id).initialAmount);
            const share=P.getCapitalShares(after.account,after.investors,forecast.start).find(r=>r.investor.id===row.id);
            assert.ok(Math.abs(share.percentage - row.capital/forecast.total*100)<1e-9);
        }
    }
});

test('отмена автоматического реинвестирования сохраняет прошлый отчёт; отмена платежа пересчитывает и обратную запись',async()=>{
 const f=await fixture({auto:true});const before=await f.svc.preview(f.owner,f.id);
 const entry=before.account.poolAccounting.reinvestments[0];
 const undone=await f.call('cancelReinvestment',{entryId:entry.id,confirmed:true,revision:before.account.poolAccounting.revision});
 assert.equal(undone.investors.find(i=>i.id===f.iid).initialAmount,1000000);
 assert.equal(undone.balances.investors[f.iid].available,25000);
 assert.deepEqual(undone.account.poolAccounting.closed,before.account.poolAccounting.closed);
 const review=await f.svc.preview(f.owner,f.id,{paymentUndo:{saleId:f.sale.id,paymentId:'p'}});
 const cancelled=await f.call('undoPayment',{saleId:f.sale.id,paymentId:'p',confirmed:true,fingerprint:review.paymentUndo.fingerprint});
 assert.equal(cancelled.investors.find(i=>i.id===f.iid).initialAmount,1000000);
 assert.equal(cancelled.balances.investors[f.iid].available,0);
 assert.equal(cancelled.account.poolAccounting.reinvestments.find(r=>r.reversalOf===entry.id).amount,0);
});

test('Исправление через агента не меняет платёж закрытого месяца даже при явном подтверждении',async()=>{
    const f=await fixture();
    const sale={...f.sale,status:'COMPLETED',remainingAmount:0};
    await db.query("UPDATE data_items SET data=$1 WHERE user_id=$2 AND id=$3",[sale,f.owner,sale.id]);
    const preview=await f.svc.preview(f.owner,f.id);
    await f.call('close',{month:'2026-11',confirmed:true,fingerprint:preview.reports[0].fingerprint});
    const latest=(await db.query('SELECT data FROM data_items WHERE user_id=$1 AND id=$2',[f.owner,sale.id])).rows[0].data;
    const client=await db.connect();
    try {
        await client.query('BEGIN');
        const args={contractId:sale.id,customerId:sale.customerId,paymentId:'p',before:200000,amount:150000,version:hash(latest)};
        const result=await require('../ai/correctPayment').apply(client,f.owner,args,f.svc);
        assert.equal(result.ok,false);assert.match(result.text,/пула/);
        assert.deepEqual((await client.query('SELECT data FROM data_items WHERE user_id=$1 AND id=$2',[f.owner,sale.id])).rows[0].data,latest);
    }finally{await client.query('ROLLBACK');client.release();}
});

test('разовый перевод из прибыли управляющего сохраняет кассу, условия и закрытые месяцы', async () => {
    const f = await fixture();
    const before = await f.svc.preview(f.owner,f.id);
    const input = {requestId:req(), investorId:f.iid, confirmed:true, destination:"PROFIT", amount:10000.23,
        revision:before.account.poolAccounting.revision || 0, managerBefore:50000, investorBefore:25000};
    const transfer = (changes={}) => f.call('transferProfit',{...input,...changes});
    for (const payload of [{confirmed:false},{amount:0},{amount:-1},{amount:1.123},{amount:50000.01},
        {investorId:'outside'},{revision:777},{managerBefore:50001},{investorBefore:25001}])
        await assert.rejects(transfer(payload),err=>[400,409].includes(err.status));
    await Promise.all([transfer(),transfer(),transfer()]);
    await assert.rejects(transfer({amount:100}),err=>err.status===409);
    await assert.rejects(transfer({requestId:req()}),err=>err.status===409);
    const after = await f.svc.preview(f.owner,f.id);
    assert.equal(after.account.poolAccounting.profitTransfers.length,1);
    assert.equal(after.balances.manager.available,39999.77);
    assert.equal(after.balances.investors[f.iid].available,35000.23);
    assert.deepEqual(after.balances.investors[f.bid],before.balances.investors[f.bid]);
    assert.deepEqual(after.account.poolAccounting.closed,before.account.poolAccounting.closed);
    assert.deepEqual(after.account.poolAccounting.terms,before.account.poolAccounting.terms);
    assert.deepEqual(after.investors,before.investors);
    assert.equal(after.cash,before.cash);
    assert.equal(after.balances.manager.paid,0);
    const {poolAccountForViewer} = require('./view');
    assert.equal(poolAccountForViewer(after.account,{role:'investor',id:f.bid}).poolAccounting.profitTransfers.length,0);
    assert.equal(poolAccountForViewer(after.account,{role:'investor',id:f.iid}).poolAccounting.profitTransfers.length,1);
    await assert.rejects(f.svc.guardWrite(f.owner,'accounts',before.account,after.account),e=>e.status===409);
    const e={id:'profit',accountId:f.id,category:'Моя выплата',managerPayoutSource:'PROFIT',amount:39999.78,date:'2026-12-01T09:00:00+03:00'};
    await assert.rejects(f.svc.guardWrite(f.owner,'expenses',e),err=>err.status===409);
    const next=await f.call('reinvest',{investorId:f.iid,amount:35000.23});
    assert.equal(Math.abs(next.balances.investors[f.iid].available),0);
    assert.equal(next.balances.manager.available,39999.77);
});

test('нельзя передать предварительную прибыль пула или назначить получателем самого владельца',async()=>{
    const f=await fixture({now:'2026-11-25T10:00:00+03:00'});
    const input={investorId:f.iid,amount:1,destination:"PROFIT",revision:0,confirmed:true,managerBefore:50000,investorBefore:25000};
    await assert.rejects(f.call('transferProfit',input),err=>err.status===409 && /подтверждённой/.test(err.message));
    await db.query('UPDATE data_items SET data=$1 WHERE id=$2',[{...f.ii[0],isOwner:true}, f.iid]);
    await assert.rejects(f.call('transferProfit',input),err=>err.status===409 && /инвестора/.test(err.message));
});

test('во вложение из прибыли управляющего — одна запись, капитал с даты перевода, отмена возвращает управляющему',async()=>{
    const f=await fixture(), before=await f.svc.preview(f.owner,f.id);
    const input={requestId:req(), investorId:f.iid, confirmed:true, destination:'CAPITAL', amount:10000.23,
        revision:before.account.poolAccounting.revision || 0, managerBefore:50000, investorBefore:25000, capitalBefore:1e6};
    await assert.rejects(f.call('transferProfit',{...input,capitalBefore:0}),err=>err.status===409);
    await Promise.all([f.call('transferProfit',input),f.call('transferProfit',input)]);
    const after=await f.svc.preview(f.owner,f.id);
    assert.equal(after.balances.manager.available,39999.77);
    assert.equal(after.balances.investors[f.iid].available,25000);
    assert.equal(after.balances.investors[f.iid].reinvested,0);
    assert.equal(after.cash,before.cash);
    assert.deepEqual(after.account.poolAccounting.closed,before.account.poolAccounting.closed);
    const investor=after.investors.find(i=>i.id===f.iid);
    assert.equal(investor.initialAmount,1010000.23);
    assert.equal(P.getInvestorAmountAt(investor,Date.parse('2026-11-27')),1e6);
    assert.equal(after.account.poolAccounting.reinvestments.length,1);
    const entry=after.account.poolAccounting.reinvestments[0];
    assert.equal(entry.managerAmount,input.amount);
    const other=require('./view').poolAccountForViewer(after.account,{role:'investor',id:f.bid});
    assert.equal(other.poolAccounting.reinvestments.length,0);
    const cancel=await f.call('cancelReinvestment',{entryId:entry.id,revision:after.account.poolAccounting.revision,confirmed:true});
    assert.equal(cancel.balances.manager.available,50000);
    assert.equal(cancel.balances.investors[f.iid].available,25000);
    assert.equal(cancel.investors.find(i=>i.id===f.iid).initialAmount,1e6);
    assert.equal(cancel.cash,before.cash);
});

test('перевод во вклад не затрагивает другой счёт, параллельные переводы защищены ревизией',async()=>{
    const f=await fixture(), before=await f.svc.preview(f.owner,f.id);
    await save(f.owner,'accounts',{id:'other_'+f.id,ownerId:f.iid,type:'INVESTOR'});
    const input={investorId:f.iid, confirmed:true, destination:'CAPITAL', amount:40000,
        revision:before.account.poolAccounting.revision || 0, managerBefore:50000, investorBefore:25000, capitalBefore:1e6};
    await assert.rejects(f.call('transferProfit',input),err=>err.status===409 && /другим счётом/.test(err.message));
    const results=await Promise.allSettled([f.iid,f.bid].map(investorId=>
        f.call('transferProfit',{...input,investorId,destination:'PROFIT'})));
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert.equal((await f.svc.preview(f.owner,f.id)).balances.manager.available,10000);
});

test('при следующем закрытии пула автореинвестирование сохраняет перевод в прибыль доступным к выплате',async()=>{
    const f=await fixture({auto:true});
    const before=await f.svc.preview(f.owner,f.id);
    await f.call('transferProfit',{investorId:f.iid, confirmed:true, destination:'PROFIT', amount:1234.56,
        revision:before.account.poolAccounting.revision, managerBefore:50000, investorBefore:0});
    await save(f.owner,'sales',{...f.sale,id:'dec_'+f.sale.id,startDate:'2026-12-03',
        paymentPlan:[{...f.sale.paymentPlan[0],date:'2026-12-20'}]});
    const next=createPoolService({pool:db,now:()=>Date.parse('2027-01-02T09:00:00+03:00')});
    const view=await next.preview(f.owner,f.id);
    const earned=view.reports.find(r=>r.month==='2026-12').allocations.find(r=>r.id===f.iid).amount;
    assert.ok(earned>0);
    assert.equal(view.balances.investors[f.iid].available,1234.56);
    assert.equal(view.account.poolAccounting.reinvestments.find(r=>r.month==='2026-12').amount,earned);
    assert.equal(view.account.poolAccounting.profitTransfers.length,1);
});

test('увеличение вложения с даты перевода влияет на будущие начисления, прежние доли сохраняются', async()=>{
    const f=await fixture(), before=await f.svc.preview(f.owner,f.id);
    await f.call('transferProfit',{investorId:f.iid, confirmed:true, destination:'CAPITAL', amount:50000,
        revision:before.account.poolAccounting.revision, managerBefore:50000, investorBefore:25000, capitalBefore:1e6});
    await save(f.owner,'sales',{...f.sale,id:'dec_'+f.sale.id,startDate:'2026-12-03',
        paymentPlan:[{...f.sale.paymentPlan[0],date:'2026-12-20'}]});
    const next=createPoolService({pool:db,now:()=>Date.parse('2027-01-02T09:00:00+03:00')});
    const view=await next.preview(f.owner,f.id);
    const alloc=month=>view.reports.find(r=>r.month===month).allocations;
    const profit=(month,id)=>alloc(month).find(r=>r.id===id).amount;
    assert.equal(profit('2026-11',f.iid),profit('2026-11',f.bid));
    assert.ok(profit('2026-12',f.iid)>profit('2026-12',f.bid));
    assert.equal(Math.round(alloc('2026-12').reduce((n,r)=>n+r.amount,0)*100),10000000);
    assert.equal(view.balances.manager.reinvested,50000);
});
