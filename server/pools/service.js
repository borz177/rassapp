const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const modulePromise = import(pathToFileURL(path.resolve(__dirname, '../../shared/profit.js')).href);
const fundingPromise = import(pathToFileURL(path.resolve(__dirname, '../../shared/funding.js')).href);
const salePlanPromise = import(pathToFileURL(path.resolve(__dirname, '../../shared/salePlan.js')).href);
const { hash } = require('../ai/canonical');
const round = n => Math.round(n * 100) / 100;
const fail = (status, message) => { throw Object.assign(new Error(message), { status, poolAccounting: true }); };
const money = n => { if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 1e11 || Math.round(n * 100) !== n * 100 && Math.abs(Math.round(n * 100) - n * 100) > 1e-5)
    fail(400, 'Укажите сумму с точностью до копеек.'); return Math.round(n * 100) / 100; };
const rate = n => { if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 100)
    fail(400, 'Доля прибыли должна быть от 0 до 100%.'); return n; };
const validMonth = m => typeof m === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(m);
const disposition = d => { if (!['PAYABLE', 'REINVEST'].includes(d))
    fail(400, 'Выберите, что делать с прибылью.'); return d; };

function isPoolOpening(data, account) {
    const config = account.poolAccounting;
    if (Number(account.initialBalance || 0) !== 0 || account.lossEvents?.length
        || data.expenses.some(e => e.accountId === account.id)
        || data.retailSales.some(s => s.accountId === account.id)) return false;
    if (config && (config.closed?.length || config.adjustments?.length || config.entryDateAdjustments?.length
        || config.reinvestments?.length || config.profitTransfers?.length || Object.keys(config.openingTerms?.members || {}).length)) return false;
    const deposits = new Map();
    for (const id of account.poolMemberIds || []) {
        const investor = data.investors.find(i => i.id === id);
        const periods = investor?.investmentPeriods;
        if (!/^(?:u_)?inv_pool_[a-f0-9]{20}$/.test(id) || periods?.length !== 1
            || investor.leftPoolDate || periods[0].leftPoolDate || periods[0].capitalChanges?.length) return false;
        deposits.set(`dep_${id.replace(/^u_/, '')}`, `system_deposit_${id}`);
    }
    return data.sales.every(sale => {
        if (sale.accountId !== account.id && !sale.funding?.some(f => f.accountId === account.id)) return true;
        // Ввод договоров без поступлений — продолжение начального ввода истории.
        // Первый проведённый платёж включает обычное закрытие месяцев.
        if (sale.type === 'INSTALLMENT' && Number(sale.downPayment || 0) === 0
            && !(sale.paymentPlan || []).some(p => p.isPaid && p.isRealPayment !== false)) return true;
        return sale.accountId === account.id && sale.type === 'CASH' && sale.buyPrice === 0
            && !sale.funding?.length && deposits.has(sale.id) && deposits.get(sale.id) === sale.customerId;
    });
}

function canExtendPoolOpening(data, account, P) {
    const config = account.poolAccounting;
    if (!config || Number(account.initialBalance || 0) !== 0 || Object.keys(config.openingTerms?.members || {}).length
        || config.adjustments?.length || config.entryDateAdjustments?.some(change =>
            change.months?.length || change.parts?.some(part => Number(part.amount) !== 0)
            || change.managerOrigins?.some(part => Number(part.amount) !== 0)) || config.reinvestments?.length
        || config.profitTransfers?.length || account.lossEvents?.length) return false;
    if (config.closed.some(report => report.sources?.length || report.costRows?.length || report.issues?.length
        || [report.gross, report.costs, report.distributable, report.carryIn, report.carryOut, report.unallocated,
            ...report.allocations.map(row => row.amount), ...(report.managerAllocations || []).map(row => row.amount)]
            .some(amount => Number(amount || 0) !== 0))) return false;

    const start = P.poolMonthStart(config.startMonth);
    const beforeStart = date => !(P.poolTime(date) >= start);
    const deposits = new Map((account.poolMemberIds || []).map(id => [`dep_${id.replace(/^u_/, '')}`, `system_deposit_${id}`]));
    return !data.expenses.some(e => e.accountId === account.id && beforeStart(e.date))
        && !data.retailSales.some(s => s.accountId === account.id && (beforeStart(s.date) || s.payments?.some(p => beforeStart(p.date))))
        && !data.sales.some(s => {
            if (s.accountId !== account.id && !s.funding?.some(f => f.accountId === account.id)) return false;
            if (s.accountId === account.id && s.type === 'CASH' && s.buyPrice === 0
                && deposits.has(s.id) && deposits.get(s.id) === s.customerId && !s.funding?.length) return false;
            return beforeStart(s.startDate) || P.poolMoneyIn(s).some(p => beforeStart(p.date));
        });
}

function historyIssues(P, account, members, sales, expenses, reports, rows) {
    const issues = [];
    const capitalIssues = [];
    if (!validMonth(reports[0]?.month)) issues.push('Проверьте дату начала истории пула.');
    if ((account.poolMemberIds || []).some(id => !members.some(i => i.id === id))) issues.push('В пуле есть отсутствующий участник.');
    if (expenses.some(e => e.payoutType === 'PROFIT' && !members.some(i => i.id === e.investorId))) issues.push('В истории есть выплата без участника пула.');
    for (const i of members) {
        const periods = i.investmentPeriods?.length ? i.investmentPeriods : [i];
        const links = new Map(periods.flatMap(p => (p.capitalChanges || []).filter(e => e.sourceId).map(e => [e.sourceId, e])));
        const matches = (id, date, amount) => {
            const change = links.get(id);
            return change && Math.abs(Number(change.delta) - amount) < 0.005 && P.poolTime(change.date) === P.poolTime(date);
        };
        const openings = new Map(periods.map(p => [p, Number(p.initialAmount) - (p.capitalChanges || []).reduce((sum, e) => sum + Number(e.delta), 0)]));
        const deposits = sales.filter(s => s.type === 'CASH' && s.totalAmount > 0 && [i.id, `system_deposit_${i.id}`].includes(s.customerId));
        const returns = expenses.filter(e => e.investorId === i.id && e.payoutType === 'INVESTMENT' && e.amount > 0);
        const unmatchedDeposits = deposits.filter(s => {
            if (links.has(s.id)) return !matches(s.id, s.startDate, s.totalAmount);
            const opening = [...openings].find(([p, amount]) => Math.abs(amount - s.totalAmount) < 0.005 && Math.abs(P.poolTime(p.joinedDate) - P.poolTime(s.startDate)) < 86400000);
            if (opening) openings.delete(opening[0]);
            return !opening;
        });
        const unmatchedReturns = returns.filter(e => !matches(e.id, e.date, -Number(e.amount)));
        const unresolved = unmatchedDeposits.length + unmatchedReturns.length;
        if (unresolved) issues.push(`${i.name}: операций капитала, требующих сверки — ${unresolved}.`);
        capitalIssues.push(
            ...unmatchedDeposits.map(s => ({ investor: i.name, type: 'deposit', date: s.startDate, amount: Number(s.totalAmount) })),
            ...unmatchedReturns.map(e => ({ investor: i.name, type: 'return', date: e.date, amount: Number(e.amount) })),
        );
    }
    for (const report of reports) {
        if (report.issues.length) issues.push(`${report.month}: ${report.issues[0]}`);
        if (report.unallocated > 0) issues.push(`${report.month}: есть прибыль без подтверждённого капитала.`);
    }
    for (const row of rows) {
        const paid = expenses.filter(e => row.id === '__manager__'
            ? e.category === 'Моя выплата' && e.managerPayoutSource !== 'CAPITAL'
            : e.payoutType === 'PROFIT' && e.investorId === row.id).reduce((sum, e) => sum + Number(e.amount), 0);
        row.paid = round(paid);
        const personal = row.id === '__manager__' ? expenses.filter(e => e.fromProfit && e.profitSource === 'MANAGER' && e.category !== 'Моя выплата' && !['PROFIT', 'INVESTMENT'].includes(e.payoutType)).reduce((sum, e) => sum + Number(e.amount), 0) : 0;
        if (![row.current, row.proposed, paid, personal].every(Number.isFinite)) issues.push(`${row.name}: проверьте суммы начислений и выплат.`);
        if (paid > 0 && row.proposed < round(paid + personal)) issues.push(`${row.name}: по новому расчёту не хватает прибыли на проведённые выплаты.`);
    }
    return { issues: [...new Set(issues)], capitalIssues };
}

const projection = (item, cutoff, P) => !item ? null : item.type === 'CASH' ? item : {
    accountId: item.accountId, funding: item.funding, customerId: item.customerId, type: item.type, buyPrice: item.buyPrice, totalAmount: item.totalAmount,
    downPayment: item.downPayment, startDate: item.startDate,
    payments: (item.paymentPlan || []).filter(p => p.isPaid && p.isRealPayment !== false && P.poolTime(p.date) < cutoff)
        .map(p => ({ id: p.id, date: p.date, amount: p.amount, discountAmount: p.discountAmount, discountFromProfit: p.discountFromProfit })).sort((a, b) => a.id.localeCompare(b.id)),
};
const applyCapitalChange = (P, investor, delta, date, sourceId, floor, at) => {
    const time = P.poolTime(date);
    if (!Number.isFinite(time) || time < floor || time > at + 1000)
        fail(409, 'Выберите дату открытого периода, не позднее сегодняшней.');
    const periods = investor.investmentPeriods?.length ? investor.investmentPeriods : [{ id: 'legacy', joinedDate: investor.joinedDate, leftPoolDate: investor.leftPoolDate, initialAmount: investor.initialAmount, capitalChanges: [] }];
    const period = periods.find(p => P.periodActiveAt(p, time));
    if (!period)
        fail(409, 'На выбранную дату инвестор не участвует в пуле.');
    if (delta < 0)
        for (const c of period.capitalChanges || [])
            if (P.poolTime(c.date) > time && P.getInvestorAmountAt({ ...investor, investmentPeriods: periods }, P.poolTime(c.date)) + delta < 0)
                fail(409, 'Возврат создаёт отрицательный капитал в истории. Проверьте дату.');
    const next = money(Number(period.initialAmount) + delta);
    if (next < 0 || P.getInvestorAmountAt({ ...investor, investmentPeriods: periods }, time) + delta < 0)
        fail(409, 'Недостаточно вложенного капитала.');
    period.initialAmount = next;
    period.capitalChanges = [...(period.capitalChanges || []), { id: `cap_${sourceId}`, date: new Date(time).toISOString(), delta, sourceId }];
    investor.investmentPeriods = periods;
    investor.initialAmount = money(Number(investor.initialAmount) + delta);
};
function createPoolService({ pool, checkFeatureAccess, getSubscriptionState, getInvestorLimitState, now = () => Date.now() }) {
    const load = async (db, owner) => { const types = ['accounts', 'investors', 'sales', 'expenses', 'settings', 'retailSales', 'products', 'stockMovements']; const rows = (await db.query("SELECT type,data FROM data_items WHERE user_id=$1 AND type=ANY($2::text[])", [owner, types])).rows; return Object.fromEntries(types.map(type => [type, rows.filter(r => r.type === type).map(r => r.data)])); };
    const save = async (db, owner, type, item) => { item.userId = owner; const r = await db.query(`INSERT INTO data_items(id,user_id,type,data,updated_at) VALUES($1,$2,$3,$4,NOW()) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data,updated_at=NOW() WHERE data_items.user_id=EXCLUDED.user_id AND data_items.type=EXCLUDED.type RETURNING id`, [item.id, owner, type, JSON.stringify(item)]); if (!r.rows.length)
        fail(409, 'Запись уже существует. Обновите данные.'); };
    const reports = async (data, account, at = now()) => { const P = await modulePromise, F = await fundingPromise; return P.poolMonthlyReports(account, data.investors, F.expandFundedSales(data.sales), data.expenses, at, !!data.settings[0]?.profitFromPaymentsOnly); };
    const cashAvailable = async (data, account) => {
        const P = await modulePromise, domain = require('../api/domain');
        await domain.ready;
        const cutoff = now(), sales = data.sales.map(s => ({ ...s, downPayment: P.poolTime(s.startDate) <= cutoff ? s.downPayment : 0, paymentPlan: (s.paymentPlan || []).filter(p => P.poolTime(p.date) <= cutoff) }));
        const retail = (data.retailSales || []).filter(r => P.poolTime(r.date) <= cutoff).map(r => ({ ...r, payments: (r.payments || []).filter(p => P.poolTime(p.date) <= cutoff) }));
        return domain.accountBalances(data.accounts, sales, data.expenses.filter(e => P.poolTime(e.date) <= cutoff), retail)[account.id] || 0;
    };
    const balances = async (data, account, at = now()) => {
        const P = await modulePromise, F = await fundingPromise, ss = F.expandFundedSales(data.sales), start = P.poolMonthStart(account.poolAccounting.startMonth), paymentsOnly = account.poolAccounting.profitFromPaymentsOnly ?? !!data.settings[0]?.profitFromPaymentsOnly;
        const scoped = data.expenses.filter(e => e.accountId === account.id && P.poolTime(e.date) <= at);
        const investorBalances = {};
        for (const id of account.poolMemberIds || []) {
            const accr = P.investorProfitAccruals(account, data.investors, ss, id, paymentsOnly, scoped, at);
            const confirmed = accr.filter(a => !a.preliminary).reduce((n, a) => n + a.amount, 0), pending = accr.filter(a => a.preliminary).reduce((n, a) => n + a.amount, 0);
            const paid = scoped.filter(e => e.payoutType === 'PROFIT' && e.investorId === id).reduce((n, e) => n + Number(e.amount || 0), 0);
            const legacyCosts = scoped.filter(e => P.poolTime(e.date) < start && e.fromProfit && e.profitSource !== 'MANAGER' && e.payoutType !== 'PROFIT' && e.payoutType !== 'INVESTMENT')
                .reduce((n, e) => n + Number(e.amount || 0) * (P.getAccountShares(account, data.investors, e.date).find(s => s.investor.id === id)?.percentage || 0) / 100, 0);
            const reinvested = P.poolReinvested(account, id, -Infinity, at);
            investorBalances[id] = { earned: round(confirmed + pending), confirmed: round(confirmed), pending: round(pending), paid: round(paid), reinvested: round(reinvested), available: round(confirmed + pending - paid - legacyCosts - reinvested) };
        }
        let managerEarned = 0;
        for (const r of P.profitTransfers(account)) {
            if (P.poolTime(r.date) <= at) managerEarned -= r.amount;
        }
        for (const s of ss.filter(s => s.accountId === account.id && s.buyPrice > 0 && s.totalAmount > s.buyPrice))
            for (const p of P.poolMoneyIn(s)) {
                if (P.poolTime(p.date) > at || P.monthlyPoolApplies(account, p.date) && !account.poolAccounting.excludedSaleIds.includes(s.id))
                    continue;
                managerEarned += P.moneyInProfit(s, p, paymentsOnly) * P.paymentManagerPercent(account, data.investors, s, p) / 100;
            }
        const monthlyReports = await reports(data, account, at);
        const managerPending = monthlyReports.filter(r => r.status !== 'CLOSED').reduce((n, r) => n + (r.allocations.find(a => a.id === '__manager__')?.amount || 0), 0);
        managerEarned += monthlyReports.filter(r => r.status === 'CLOSED').reduce((n, r) => n + (r.allocations.find(a => a.id === '__manager__')?.amount || 0), 0);
        const managerOut = scoped.reduce((n, e) => {
            if (e.category === 'Моя выплата')
                return n + (e.managerPayoutSource === 'CAPITAL' ? 0 : Number(e.amount || 0));
            if (!e.fromProfit || e.payoutType === 'PROFIT' || e.payoutType === 'INVESTMENT')
                return n;
            if (e.profitSource === 'MANAGER')
                return n + Number(e.amount || 0);
            return n + (P.poolTime(e.date) < start ? Number(e.amount || 0) * P.getManagerSharePercent(account, data.investors, e.date) / 100 : 0);
        }, 0);
        const managerPaid = scoped.filter(e => e.category === 'Моя выплата' && e.managerPayoutSource !== 'CAPITAL').reduce((n, e) => n + Number(e.amount || 0), 0);
        const reinvested = round(P.poolReinvested(account, '__manager__', -Infinity, at));
        return { investors: investorBalances, manager: { reinvested, earned: round(managerEarned + managerPending), pending: round(managerPending), confirmed: round(managerEarned), paid: round(managerPaid), other: round(managerOut - managerPaid), available: round(managerEarned + managerPending - managerOut - reinvested) } };
    };
    const closeReport = async (data, account, report, changedInvestors, P, at) => {
        if (report?.issues?.length) fail(409, `${report.month}: ${report.issues[0]}`);
        if (!report || report.unallocated > 0 || ![report.gross, report.costs, report.distributable, report.carryOut, ...report.allocations.map(r => r.amount)].every(Number.isFinite))
            fail(409, 'Проверьте капитал участников: есть нераспределённая прибыль.');
        account.poolAccounting.closed.push({ ...report, status: 'CLOSED' });
        const end = P.poolMonthStart(P.nextPoolMonth(report.month)) - 1;
        const management = report.allocations.find(r => r.id === '__manager__')?.amount || 0;
        let endBalances;
        for (const row of report.allocations) {
            if (row.id === '__manager__') continue;
            const mode = P.poolProfitDisposition(account, row.id, end);
            if (mode !== 'REINVEST' && mode !== 'REINVEST_ALL') continue;
            const investor = data.investors.find(i => i.id === row.id), date = new Date(P.poolMonthStart(P.nextPoolMonth(report.month))).toISOString();
            if (!P.isPoolMemberActiveAt(investor, P.poolTime(date))) continue;
            endBalances ??= await balances(data, account, end);
            const { reinvestAmount, managerAmount } = P.poolAutoTransfer(mode, row.amount, management,
                endBalances.investors[row.id], endBalances.manager);
            if (!reinvestAmount) continue;
            applyCapitalChange(P, investor, reinvestAmount, date, `reinvest_${report.month}_${row.id}`, P.poolMonthStart(report.month), at);
            // При пересчёте автоматической записи пересчитывается и её отмена.
            // Иначе отменённая прибыль превращалась бы в возврат собственного вклада.
            const reversal=account.poolAccounting.reinvestments.find(r=>r.reversalOf===`reinvest_${report.month}_${row.id}`);
            if (reversal) {
                applyCapitalChange(P,investor,-reinvestAmount,reversal.date,reversal.id,P.poolMonthStart(report.month),at);
                reversal.amount=-reinvestAmount;
                if (managerAmount) reversal.managerAmount=-managerAmount; else delete reversal.managerAmount;
            }
            if (!changedInvestors.includes(investor)) changedInvestors.push(investor);
            account.poolAccounting.reinvestments.push({ id: `reinvest_${report.month}_${row.id}`, investorId: row.id, date, amount: reinvestAmount, ...(managerAmount ? { managerAmount } : {}), month: report.month });
        }
    };
    // Просмотр и подтверждение проходят одни и те же месяцы последовательно.
    // Реинвестирование раннего месяца участвует в расчёте последующих уже в сводке.
    const completedPlan = async (source, id, requestedThrough) => {
        const P = await modulePromise, F = await fundingPromise, at = now();
        const data = structuredClone(source), account = data.accounts.find(a => a.id === id);
        if (!P.isMonthlyPool(account)) fail(409, 'Сначала включите месячный учёт.');
        const config = account.poolAccounting, current = P.poolMonth(at);
        const throughMonth = requestedThrough ?? P.poolMonth(P.poolMonthStart(current) - 1);
        if (!validMonth(throughMonth) || throughMonth >= current) fail(400, 'Подтверждать можно только завершённые месяцы.');
        const last = [...config.closed].sort((a, b) => a.month.localeCompare(b.month)).at(-1);
        let month = last ? P.nextPoolMonth(last.month) : config.startMonth;
        const fromMonth = month, months = [], changedInvestors = [];
        const sales = F.expandFundedSales(data.sales);
        while (month <= throughMonth) {
            const report = P.poolMonthlyReport(account, data.investors, sales, data.expenses, month, at, !!data.settings[0]?.profitFromPaymentsOnly);
            await closeReport(data, account, report, changedInvestors, P, at);
            months.push(report);
            month = P.nextPoolMonth(month);
        }
        const before = await balances(source, source.accounts.find(a => a.id === id)), after = await balances(data, account);
        const rows = ['__manager__', ...(account.poolMemberIds || [])].map(id => {
            const b = id === '__manager__' ? before.manager : before.investors[id];
            const a = id === '__manager__' ? after.manager : after.investors[id];
            return { id, name: id === '__manager__' ? 'Моя прибыль' : data.investors.find(i => i.id === id)?.name || 'Участник',
                amount: round(months.reduce((n, r) => n + (r.allocations.find(a => a.id === id)?.amount || 0), 0)),
                confirmed: a.confirmed, paid: a.paid || 0, reinvested: a.reinvested || 0,
                other: round(a.confirmed - (a.paid || 0) - (a.reinvested || 0) - a.available),
                availableBefore: b.available, availableAfter: a.available };
        });
        if (rows.some(row => ['amount', 'confirmed', 'paid', 'reinvested', 'other', 'availableBefore', 'availableAfter'].some(key => !Number.isFinite(row[key]))))
            fail(409, 'Проверьте суммы выплат и расходов пула.');
        const confirmation = { fromMonth, throughMonth, count: months.length, lastConfirmedMonth: last?.month, rows,
            fingerprint: hash({ id, revision: config.revision || 0, throughMonth, months, rows, investors: changedInvestors }) };
        return { data, account, changedInvestors, confirmation };
    };
    const entryDatePlan = async (data, account, input, at) => {
        const P = await modulePromise, F = await fundingPromise;
        if (!P.isMonthlyPool(account)) fail(409, 'Сначала включите месячный учёт.');
        const config = account.poolAccounting;
        const investor = data.investors.find(i => i.id === input.investorId && account.poolMemberIds.includes(i.id));
        if (!investor) fail(404, 'Инвестор не найден.');
        if (data.accounts.some(a => a.id !== account.id && (a.ownerId === investor.id || a.poolMemberIds?.includes(investor.id) || a.partners?.includes(investor.id))))
            fail(409, 'Инвестор связан с другим счётом. Сначала проверьте его участие.');

        const updated = structuredClone(investor);
        const first = updated.investmentPeriods?.length
            ? [...updated.investmentPeriods].sort((a, b) => P.poolTime(a.joinedDate) - P.poolTime(b.joinedDate))[0]
            : updated;
        const originalTime = P.poolTime(first.joinedDate);
        const time = typeof input.entryDate === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(input.entryDate) ? P.poolTime(input.entryDate) : NaN;
        if (!Number.isFinite(time) || time > at || P.poolDay(time) !== input.entryDate)
            fail(400, 'Укажите корректную дату входа, не позднее сегодняшней.');
        if (!Number.isFinite(originalTime) || P.poolDay(originalTime) === input.entryDate)
            fail(400, 'Укажите новую дату первого входа.');
        if (first.leftPoolDate && time >= P.poolTime(first.leftPoolDate))
            fail(400, 'Дата входа должна быть раньше первого выхода.');
        if ((first.capitalChanges || []).some(change => P.poolTime(change.date) < time))
            fail(409, 'После изменения часть операций с капиталом окажется раньше входа.');

        const entryDate = new Date(time).toISOString();
        const previousDate = first.joinedDate;
        first.joinedDate = updated.joinedDate = entryDate;
        const investors = data.investors.map(i => i.id === updated.id ? updated : i);
        const sales = F.expandFundedSales(data.sales);
        const start = P.poolMonthStart(config.startMonth);
        const paymentsOnly = config.profitFromPaymentsOnly ?? !!data.settings[0]?.profitFromPaymentsOnly;
        if (Math.min(time, originalTime) < start) {
            const distributionChanged = calculate => {
                const weights = members => calculate(members).filter(row => row.percentage).map(row => [row.investor.id, row.percentage]).sort();
                return hash(weights(data.investors)) !== hash(weights(investors));
            };
            const changesLegacyPayments = sales.some(sale => sale.accountId === account.id && sale.buyPrice > 0
                && P.poolMoneyIn(sale).some(payment => P.poolTime(payment.date) < start && P.poolTime(payment.date) <= at
                    && P.moneyInProfit(sale, payment, paymentsOnly) && (
                        distributionChanged(members => P.paymentProfitShares(account, members, sale, payment))
                        || distributionChanged(members => P.paymentManagerOriginShares(account, members, sale, payment))
                    )));
            const changesLegacyCosts = data.expenses.some(expense => expense.accountId === account.id && expense.fromProfit
                && expense.profitSource !== 'MANAGER' && expense.category !== 'Моя выплата' && !['INVESTMENT', 'PROFIT'].includes(expense.payoutType)
                && P.poolTime(expense.date) < start && P.poolTime(expense.date) <= at
                && distributionChanged(members => P.getAccountShares(account, members, expense.date)));
            if (changesLegacyPayments || changesLegacyCosts)
                fail(409, 'Дата меняет начисления до начала месячного учёта. Сначала сверьте старую историю.');
        }
        // Сравниваем только эффект новой даты. Прошлые поправки и проведённое
        // реинвестирование остаются в журнале и не начисляются повторно.
        const model = { ...account, poolAccounting: { ...config, closed: [], entryDateAdjustments: [] } };
        const before = P.poolMonthlyReports(model, data.investors, sales, data.expenses, at, paymentsOnly);
        const after = P.poolMonthlyReports(model, investors, sales, data.expenses, at, paymentsOnly);
        const closed = new Map(config.closed.map(report => [report.month, report]));
        const closedTotals = new Map(), openTotals = new Map(), origins = new Map();
        const differences = (oldRows, newRows, totals) => {
            const delta = new Map();
            for (const [sign, rows] of [[-1, oldRows], [1, newRows]]) {
                for (const row of rows || [])
                    delta.set(row.id, (delta.get(row.id) || 0) + sign * Math.round(row.amount * 100));
            }
            for (const [id, cents] of delta)
                totals.set(id, (totals.get(id) || 0) + cents);
            return [...delta.values()].some(cents => cents !== 0);
        };
        const months = [];
        for (const [index, next] of after.entries()) {
            const old = before[index];
            const frozen = closed.get(next.month);
            if (next.issues.length || next.unallocated || (frozen && (old.issues.length || old.unallocated)))
                fail(409, `${next.month}: ${next.issues[0] || old.issues[0] || 'проверьте нераспределённую прибыль перед изменением даты.'}`);
            const changed = differences(old.allocations, next.allocations, frozen ? closedTotals : openTotals);
            if (!frozen) continue;
            const originChanged = differences(old.managerAllocations, next.managerAllocations, origins);
            if (changed || originChanged) {
                if (['gross', 'costs', 'distributable', 'carryOut'].some(key => Math.round(old[key] * 100) !== Math.round(frozen[key] * 100)))
                    fail(409, `${next.month}: исходные суммы отличаются от закрытого расчёта. Сначала сверьте историю.`);
                months.push(next.month);
            }
        }
        if (months.length && P.poolMonth(at) < config.startMonth)
            fail(409, 'Пока нет открытого месяца для проведения корректировки.');
        if ([...closedTotals.values()].reduce((sum, value) => sum + value, 0) !== 0)
            fail(409, 'Сумма прибыли пула изменилась. Проверьте исходные данные.');
        const current = await balances(data, account, at);
        const rows = ['__manager__', ...account.poolMemberIds].map(id => {
            const balance = id === '__manager__' ? current.manager : current.investors[id];
            const closedDelta = (closedTotals.get(id) || 0) / 100, openDelta = (openTotals.get(id) || 0) / 100;
            return { id, name: id === '__manager__' ? 'Моя прибыль' : data.investors.find(i => i.id === id)?.name || 'Участник',
                before: balance.earned, after: round(balance.earned + closedDelta + openDelta), closedDelta, openDelta,
                availableAfter: round(balance.available + closedDelta + openDelta) };
        });
        const toParts = totals => [...totals].filter(([, cents]) => cents !== 0).map(([id, cents]) => ({ id, amount: cents / 100 }));
        const journal = { investorId: investor.id, previousDate, entryDate, months, parts: toParts(closedTotals), managerOrigins: toParts(origins) };
        const fingerprint = hash({ poolId: account.id, revision: config.revision || 0, month: P.poolMonth(at), investor: updated, journal, rows });
        return { updated, journal, entryDateCorrection: { previousDate: P.poolDay(originalTime), entryDate: input.entryDate, months, rows, fingerprint } };
    };
    const poolRemovalPlan = async (source, accountId, input, deleteContract = false) => {
        const P = await modulePromise, { reconcileSalePaymentPlan } = await salePlanPromise;
        const original = source.sales.find(s => s.id === input.saleId && (s.type === 'INSTALLMENT' || deleteContract && s.type === 'CASH'));
        const touches = a => original && (original.accountId === a.id || original.funding?.some(f => f.accountId === a.id));
        if (!original || !source.accounts.some(a => a.id === accountId && P.isMonthlyPool(a) && touches(a)))
            fail(404, 'Договор этого пула не найден.');
        if (deleteContract && (String(original.customerId || '').startsWith('system_')
            || original.type === 'CASH' && source.accounts.some(a => P.isMonthlyPool(a) && touches(a) && a.poolMemberIds.includes(original.customerId))))
            fail(409, 'Операции капитала удаляются через учёт пула, а не как договор.');
        if (deleteContract && (Number(original.partnerDebtPaidAmount || 0) > 0
            || original.supplierId && original.isPartnerDebtPaid && Number(original.buyPrice) > 0
            || source.expenses.some(e => e.saleId === original.id && (e.supplierId || e.category === 'Оплата партнёру'))))
            fail(409, 'Сначала отмените связанные оплаты поставщику, затем удалите договор.');
        const receipts = P.poolMoneyIn(original).filter(p => Number(p.amount) > 0 || Number(p.discountAmount) > 0);
        const payment = deleteContract ? { date: receipts.map(p => p.date).sort((a, b) => P.poolTime(a) - P.poolTime(b))[0] || original.startDate,
            amount: round(receipts.reduce((sum, p) => sum + Number(p.amount || 0), 0)),
            discountAmount: round(receipts.reduce((sum, p) => sum + Number(p.discountAmount || 0), 0)) }
            : original.paymentPlan?.find(p => p.id === input.paymentId && p.isPaid && p.isRealPayment !== false);
        if (!payment) fail(404, 'Платёж уже удалён или не найден. Обновите данные.');
        const data = structuredClone(source), at = now();
        const updated = deleteContract ? null : reconcileSalePaymentPlan({ ...structuredClone(original),
            paymentPlan: original.paymentPlan.filter(p => p.id !== payment.id), status: 'ACTIVE' }, 0);
        if (updated) {
            updated.poolRevision = Number(original.poolRevision || 0) + 1;
            delete updated._poolWriteHash;
            data.sales = data.sales.map(s => s.id === updated.id ? updated : s);
        } else data.sales = data.sales.filter(s => s.id !== original.id);
        const deleted = { sales: deleteContract ? [original.id] : [], expenses: [], stockMovements: [] }, products = [];
        let purchaseAmount = 0;
        if (deleteContract) {
            const linked = data.expenses.filter(e => (e.id === `exp_sale_${original.id}` || e.id.startsWith(`exp_sale_${original.id}__`)
                || e.saleId === original.id && e.category === 'Себестоимость') && !e.fromProfit && !e.payoutType && !e.isRefund);
            deleted.expenses = linked.map(e => e.id);
            purchaseAmount = round(linked.reduce((sum, e) => sum + Number(e.amount || 0), 0));
            data.expenses = data.expenses.filter(e => !deleted.expenses.includes(e.id));
            const movements = data.stockMovements.filter(m => m.contractId === original.id || m.saleId === original.id);
            if (movements.some(m => m.type !== 'SALE' || !Number.isFinite(m.quantity) || m.quantity >= 0))
                fail(409, 'Проверьте связанные складские движения перед удалением договора.');
            const stockItems = original.stockItems || [];
            if (stockItems.some(item => !movements.some(m => m.productId === item.productId)))
                fail(409, 'Не найдена отгрузка по одной из позиций договора. Сначала сверьте склад.');
            const { applyDelta } = require('../ai/stock');
            const restore = (productId, warehouseId, quantity) => {
                const index = data.products.findIndex(p => p.id === productId);
                if (index < 0) fail(409, 'Товар договора не найден. Сначала восстановите карточку товара.');
                const updated = applyDelta(data.products[index], warehouseId || 'main', quantity, new Date(at).toISOString());
                data.products[index] = updated;
                const changed = products.findIndex(p => p.id === productId);
                if (changed < 0) products.push(updated);
                else products[changed] = updated;
            };
            for (const movement of movements) restore(movement.productId, movement.warehouseId, -movement.quantity);
            if (!movements.length && !stockItems.length && original.productId)
                restore(original.productId, original.stockWarehouseId, 1);
            deleted.stockMovements = movements.map(m => m.id);
            data.stockMovements = data.stockMovements.filter(m => !deleted.stockMovements.includes(m.id));
        }
        const affected = data.accounts.filter(a => P.isMonthlyPool(a) && touches(a));
        const rebuilding = new Set(affected.filter(a => !a.poolAccounting.excludedSaleIds.includes(original.id)
            && a.poolAccounting.closed.some(r => P.poolTime(payment.date) < P.poolMonthStart(P.nextPoolMonth(r.month)))).map(a => a.id));
        const changedIds = new Set(), rows = [], months = [];
        // Сначала убираем только автоматически созданный капитал. Ручные
        // вложения, выплаты и реинвестирование остаются фактическими операциями.
        for (const account of affected) {
            if (account.isArchived) fail(409, 'Сначала верните затронутый пул из архива.');
            if (!rebuilding.has(account.id)) continue;
            const config = account.poolAccounting;
            const automatic = config.reinvestments.filter(r => r.month);
            const reversals=config.reinvestments.filter(r=>automatic.some(a=>r.reversalOf===a.id));
            for (const entry of [...automatic,...reversals]) {
                const investor = data.investors.find(i => i.id === entry.investorId);
                const period = investor?.investmentPeriods?.find(p => p.capitalChanges?.some(c => c.sourceId === entry.id));
                const changes = period?.capitalChanges.filter(c => c.sourceId === entry.id);
                if (!period || changes.length !== 1 || money(changes[0].delta) !== money(entry.amount))
                    fail(409, 'Проверьте журнал автоматического реинвестирования перед отменой платежа.');
                period.initialAmount = round(period.initialAmount - entry.amount);
                period.capitalChanges = period.capitalChanges.filter(c => c.sourceId !== entry.id);
                investor.initialAmount = round(investor.initialAmount - entry.amount);
                changedIds.add(investor.id);
            }
            for (const reversal of reversals) {reversal.amount=0;delete reversal.managerAmount;}
            config.reinvestments = config.reinvestments.filter(r => !r.month);
            months.push(...config.closed.map(r => `${account.name}: ${r.month}`));
            config.closed = [];
            // После полного пересчёта даты входа уже входят в сами месяцы.
            // Сохраняем прежнюю корректировку в журнале без второго начисления.
            for (const entry of config.entryDateAdjustments || [])
                if (!entry.supersededBy) entry.supersededBy = deleteContract ? `contract_delete_${input.saleId}` : `payment_undo_${input.saleId}_${input.paymentId}`;
        }
        for (const affectedAccount of affected) {
            const before = await balances(source, source.accounts.find(a => a.id === affectedAccount.id));
            if (rebuilding.has(affectedAccount.id)) {
                const plan = await completedPlan(data, affectedAccount.id);
                Object.assign(affectedAccount, plan.account);
                for (const investor of plan.changedInvestors) {
                    data.investors = data.investors.map(i => i.id === investor.id ? investor : i);
                    changedIds.add(investor.id);
                }
            }
            const after = await balances(data, affectedAccount);
            for (const id of ['__manager__', ...affectedAccount.poolMemberIds]) {
                const old = id === '__manager__' ? before.manager : before.investors[id];
                const next = id === '__manager__' ? after.manager : after.investors[id];
                rows.push({ accountId: affectedAccount.id, id, name: id === '__manager__' ? 'Моя прибыль' : data.investors.find(i => i.id === id)?.name,
                    earnedBefore: old.earned, earnedAfter: next.earned, availableAfter: next.available });
            }
            const open = await reports(data, affectedAccount);
            if (open.some(r => r.issues?.length || r.unallocated > 0))
                fail(409, 'После отмены есть ошибки расчёта пула. Проверьте капитал и условия участников.');
        }
        for (const id of changedIds) {
            const investor = data.investors.find(i => i.id === id);
            const periods = investor.investmentPeriods || [investor];
            if (investor.initialAmount < 0 || periods.some(p => p.initialAmount < 0 || (p.capitalChanges || []).some(c =>
                round(p.initialAmount - p.capitalChanges.filter(next => P.poolTime(next.date) > P.poolTime(c.date))
                    .reduce((sum, next) => sum + next.delta, 0)) < 0)))
                fail(409, 'Отмена создаёт отрицательный капитал: ранее реинвестированная прибыль уже выведена. Сначала исправьте возврат капитала.');
        }
        return { data, accounts: affected, investors: data.investors.filter(i => changedIds.has(i.id)), sale: updated, products, deleted,
            review: { productName: original.productName, amount: payment.amount, discountAmount: payment.discountAmount || 0, paymentDate: payment.date,
                purchaseAmount, stockQuantity: deleted.stockMovements.length ? source.stockMovements.filter(m => deleted.stockMovements.includes(m.id)).reduce((sum, m) => sum - m.quantity, 0) : products.length,
                months, rows, fingerprint: hash({ source, accountId, saleId: input.saleId, paymentId: input.paymentId, deleteContract, month: P.poolMonth(at) }) } };
    };
    const previewData = async (data, id, options = {}, applyHistory) => {
        const P = await modulePromise, account = data.accounts.find(a => a.id === id && a.type === 'POOL');
        if (!account)
            fail(404, 'Пул не найден.');
        const historicalContracts = data.sales.filter(s => s.type === 'INSTALLMENT' && (s.accountId === id || s.funding?.some(f => f.accountId === id))).map(s => ({ id: s.id, productName: s.productName, date: s.startDate, previouslyPersonal: !P.getAccountShares(account, data.investors, s.startDate).length }));
        let comparison;
        if (!account.poolAccounting) {
            const to = now(), month = P.poolMonth(to), history = options.history === true;
            const excluded = options.excludedSaleIds || historicalContracts.filter(s => s.previouslyPersonal).map(s => s.id);
            if (!Array.isArray(excluded) || excluded.some(id => !historicalContracts.some(s => s.id === id)))
                fail(400, 'Проверьте список личных договоров.');
            const F = await fundingPromise, ss = F.expandFundedSales(data.sales).filter(s => s.accountId === id);
            const members = data.investors.filter(i => (account.poolMemberIds || []).includes(i.id));
            const expenses = data.expenses.filter(e => e.accountId === id);
            const paymentsOnly = !!data.settings[0]?.profitFromPaymentsOnly;
            const dates = [to];
            if (history) {
                for (const i of members) for (const p of i.investmentPeriods?.length ? i.investmentPeriods : [i]) dates.push(P.poolTime(p.joinedDate));
                for (const s of ss) for (const p of P.poolMoneyIn(s)) if (p.amount > 0 || p.discountAmount > 0) dates.push(P.poolTime(p.date));
                for (const e of expenses) dates.push(P.poolTime(e.date));
            }
            const startMonth = P.poolMonth(dates.reduce((min, date) => Number.isFinite(date) ? Math.min(min, date) : min, to));
            const from = P.poolMonthStart(startMonth), inside = date => P.poolTime(date) >= from && P.poolTime(date) <= to;
            const terms = { date: new Date(from).toISOString(), members: Object.fromEntries(members.map(i => [i.id, { rate: Number(i.profitPercentage), disposition: 'PAYABLE' }])), managerShareSplit: account.managerShareSplit || [] };
            const proposal = { ...account, poolAccounting: { version: 1, startMonth, profitFromPaymentsOnly: paymentsOnly, openingTerms: terms, terms: [terms], closed: [], reinvestments: [], excludedSaleIds: [...new Set(excluded)].sort(), requests: [] } };
            const monthly = P.poolMonthlyReports(proposal, data.investors, ss, expenses, to, paymentsOnly);
            const proposedProfit = recipient => monthly.reduce((sum, r) => sum + (r.allocations.find(a => a.id === recipient)?.amount || 0), 0);
            const shared = data.expenses.filter(e => e.accountId === id && inside(e.date) && e.fromProfit && e.profitSource !== 'MANAGER' && e.category !== 'Моя выплата' && e.payoutType !== 'PROFIT' && e.payoutType !== 'INVESTMENT');
            const legacyGross = new Map();
            const profitableSales = ss.filter(s => s.buyPrice > 0 && s.totalAmount > s.buyPrice);
            for (const s of profitableSales) for (const p of P.poolMoneyIn(s)) {
                if (!inside(p.date) || !(p.amount > 0 || p.discountAmount > 0)) continue;
                const profit = P.moneyInProfit(s, p, paymentsOnly);
                const shares = P.paymentProfitShares(account, data.investors, s, p);
                const managerPct = Math.max(0, 100 - shares.reduce((sum, row) => sum + row.percentage, 0));
                legacyGross.set('__manager__', (legacyGross.get('__manager__') || 0) + profit * managerPct / 100);
                for (const { investor, percentage } of shares) legacyGross.set(investor.id, (legacyGross.get(investor.id) || 0) + profit * percentage / 100);
            }
            const rows = members.map(i => {
                const gross = legacyGross.get(i.id) || 0;
                const cost = shared.reduce((n, e) => n + Number(e.amount || 0) * (P.getAccountShares(account, data.investors, e.date).find(s => s.investor.id === i.id)?.percentage || 0) / 100, 0);
                return { id: i.id, name: i.name, current: round(gross - cost), proposed: round(proposedProfit(i.id)) };
            });
            const managerCost = shared.reduce((n, e) => n + Number(e.amount || 0) * P.getManagerSharePercent(account, data.investors, e.date) / 100, 0);
            const personal = profitableSales.filter(s => excluded.includes(s.id)).reduce((n, s) => n + P.poolMoneyIn(s).filter(p => inside(p.date)).reduce((n, p) => n + P.moneyInProfit(s, p, paymentsOnly), 0), 0);
            rows.push({ id: '__manager__', name: 'За управление и личные договоры', current: round((legacyGross.get('__manager__') || 0) - managerCost), proposed: round(proposedProfit('__manager__') + personal) });
            comparison = { month, asOf: new Date(to).toISOString(), rows };
            if (history) {
                const { issues, capitalIssues } = historyIssues(P, account, members, ss.filter(s => inside(s.startDate)), expenses.filter(e => inside(e.date)), monthly, rows);
                const sort = items => [...items].sort((a, b) => a.id.localeCompare(b.id));
                const sources = monthly.map(r => ({ month: r.month, sources: r.sources.map(s => [s.saleId, s.paymentId]).sort(), costs: r.costRows.map(e => e.id).sort() }));
                const fingerprint = hash({ account, terms, excluded: proposal.poolAccounting.excludedSaleIds, paymentsOnly, month, investors: sort(members), sales: sort(ss), expenses: sort(expenses), sources, rows: sort(rows) });
                comparison = { ...comparison, startMonth, issues, capitalIssues: capitalIssues.sort((a, b) => P.poolTime(b.date) - P.poolTime(a.date)).slice(0, 20), fingerprint };
                if (applyHistory && !issues.length)
                    applyHistory({ ...proposal.poolAccounting, closed: monthly.filter(r => r.month < month).map(r => ({ ...r, status: 'CLOSED' })) });
            }
        }
        const confirmation = options.closeCompleted ? (await completedPlan(data, id)).confirmation : undefined;
        const entryDateCorrection = options.entryDateCorrection
            ? (await entryDatePlan(data, account, options.entryDateCorrection, now())).entryDateCorrection
            : undefined;
        const paymentUndo = options.paymentUndo ? (await poolRemovalPlan(data, id, options.paymentUndo)).review : undefined;
        const contractDeletion = options.contractDeletion ? (await poolRemovalPlan(data, id, options.contractDeletion, true)).review : undefined;
        return { account, investors: data.investors.filter(i => account.poolMemberIds?.includes(i.id)), balances: account.poolAccounting ? await balances(data, account) : undefined, cash: account.poolAccounting ? await cashAvailable(data,account) : undefined, confirmation, entryDateCorrection, paymentUndo, contractDeletion,
            historicalContracts, comparison,
            reports: account.poolAccounting ? (await reports(data, account)).map(r => ({ ...r, fingerprint: hash(r) })) : [] };
    };
    const settleOwner = async (owner, accountId = null) => {
        const P = await modulePromise, current = P.poolMonth(now()), previousMonth = P.poolMonth(P.poolMonthStart(current) - 1);
        const changed = { accounts: [], investors: [] }, issues = [];
        const due = await pool.query(`SELECT 1 FROM data_items WHERE user_id=$1 AND type='accounts'
          AND ($2::text IS NULL OR id=$2) AND data->'poolAccounting'->>'version'='1'
          AND data->'poolAccounting'->>'startMonth'<$3
          AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(data->'poolAccounting'->'closed','[]'::jsonb)) r WHERE r->>'month'=$4) LIMIT 1`,[owner,accountId,current,previousMonth]);
        if (!due.rows.length) return { changed, issues };
        const db = await pool.connect();
        try {
            await db.query('BEGIN');
            await db.query("SET LOCAL lock_timeout='10s'"); await db.query("SET LOCAL statement_timeout='30s'");
            const user = (await db.query('SELECT id,role,blocked FROM users WHERE id=$1 FOR UPDATE',[owner])).rows[0];
            if (!user || user.blocked || !['manager','admin'].includes(user.role)) { await db.query('COMMIT'); return { changed, issues }; }
            await db.query('SELECT id FROM data_items WHERE user_id=$1 ORDER BY id FOR UPDATE',[owner]);
            const data = await load(db,owner);
            for (const account of data.accounts.filter(a=>P.isMonthlyPool(a)&&(!accountId||a.id===accountId))) {
                // Пока введены только начальные вложения, владелец ещё может
                // заносить историю состава пула. Закрывать пустые месяцы рано.
                if (account.poolAccounting.startMonth>=current || account.poolAccounting.closed?.some(r=>r.month===previousMonth)
                    || isPoolOpening(data, account)) continue;
                try {
                    const plan = await completedPlan(data,account.id,previousMonth);
                    if (!plan.confirmation.count) continue;
                    account.poolAccounting = plan.account.poolAccounting;
                    account.poolAccounting.revision = Number(account.poolAccounting.revision||0)+1;
                    changed.accounts.push(account);
                    for (const investor of plan.changedInvestors) {
                        data.investors[data.investors.findIndex(i=>i.id===investor.id)] = investor;
                        const index=changed.investors.findIndex(i=>i.id===investor.id);
                        if(index<0)changed.investors.push(investor);else changed.investors[index]=investor;
                    }
                } catch(e) { if(!e.poolAccounting)throw e;issues.push({accountId:account.id,message:e.message}); }
            }
            for (const investor of changed.investors) await save(db,owner,'investors',investor);
            for (const account of changed.accounts) await save(db,owner,'accounts',account);
            await db.query('COMMIT');
            return { changed, issues };
        } catch(e) { await db.query('ROLLBACK').catch(()=>{});throw e; }
        finally { db.release(); }
    };
    const settlePaymentPools = async (owner, accountId, saleId) => {
        const data = await load(pool, owner), sale = data.sales.find(s => s.id === saleId);
        const ids = new Set([accountId, ...data.accounts.filter(a => sale
            && (sale.accountId === a.id || sale.funding?.some(f => f.accountId === a.id))).map(a => a.id)]);
        const changed = { accounts: [], investors: [] }, issues = [];
        for (const id of ids) {
            const result = await settleOwner(owner, id);
            issues.push(...result.issues);
            for (const type of ['accounts', 'investors'])
                for (const item of result.changed[type]) {
                    const index = changed[type].findIndex(previous => previous.id === item.id);
                    if (index < 0) changed[type].push(item);
                    else changed[type][index] = item;
                }
        }
        return { changed, issues };
    };
    const preview = async (owner, id, options = {}) => {
        const removal = options.paymentUndo || options.contractDeletion;
        const automatic = removal ? await settlePaymentPools(owner, id, removal.saleId) : await settleOwner(owner,id);
        return { ...await previewData(await load(pool,owner),id,options), settlementIssues:automatic.issues,
            ...(automatic.changed.accounts.length?{changed:automatic.changed}:{}) };
    };
    // Вызывается в транзакции под той же блокировкой владельца, что и операции пула.
    const guardMemberDeletion = async (db, owner, memberId) => {
        const { rows } = await db.query(`
            SELECT 1 FROM data_items
            WHERE user_id = $1 AND type = 'accounts' AND data->>'type' = 'POOL'
              AND data->'poolAccounting'->>'version' = '1' AND data->'poolMemberIds' ? $2
            LIMIT 1`, [owner, memberId]);
        if (rows.length)
            fail(409, 'Оформите выход инвестора через «Учёт общего пула». Его карточка нужна для сохранения истории.');
    };
    const guardWrite = async (owner, type, item, previous = null, isDelete = false, validationDb = null) => {
        if (!['accounts', 'investors', 'sales', 'expenses', 'settings', 'retailSales', 'stockMovements'].includes(type))
            return;
        const P = await modulePromise;
        // В просмотре исправления и под блокировкой договора нужна только проверка.
        if (!validationDb) await settleOwner(owner);
        const data = await load(validationDb || pool, owner), active = data.accounts.filter(P.isMonthlyPool);
        if (!isDelete && item && active.some(a => (a.poolAccounting.contractDeletions || []).some(entry =>
            type === 'sales' ? entry.saleId === item.id : type === 'stockMovements' ? entry.saleId === item.contractId || entry.saleId === item.saleId
                : type === 'expenses' && entry.expenseIds?.includes(item.id))))
            fail(409, 'Договор уже удалён. Обновите данные; для нового договора создайте новую запись.');
        if (previous?.id) previous = data[type]?.find(r=>r.id===previous.id) || previous;
        if (type === 'accounts' && !isDelete) {
            const saved = data.accounts.find(a => a.id === (item || previous)?.id);
            if (hash(item?.reinvestPlan ?? null) !== hash(saved?.reinvestPlan ?? null))
                fail(409, 'Настройки реинвестирования изменились. Обновите данные.');
            if (hash(item?.cashEntries ?? null) !== hash(saved?.cashEntries ?? null))
                fail(409, 'История счёта изменилась. Обновите данные.');
            if (saved?.ownerId && (saved.cashEntries?.length || saved.reinvestPlan)) {
                if (!P.isInvestorCash(item) || item.ownerId !== saved.ownerId)
                    fail(409, 'Счёт связан с капиталом инвестора.');
            } else if (saved?.cashEntries?.length && (item.ownerId || item.poolMemberIds?.length || item.partners?.length || !['MAIN','CUSTOM'].includes(item.type)))
                fail(409, 'Для инвестора выберите счёт без личных переводов.');
        }
        if (type === 'accounts' && isDelete && previous?.cashEntries?.length)
            fail(409, 'Счёт с историей переводов или реинвестирования можно скрыть.');
        if (type === 'expenses' && item && !previous) {
            const a = data.accounts.find(a=>a.id===item.accountId);
            if (P.isInvestorCash(a) && (a.cashEntries?.length || a.reinvestPlan)) {
                const i = data.investors.find(i=>i.id===a.ownerId);
                const own = item.category === 'Моя выплата';
                if (own && item.managerPayoutSource==='CAPITAL') {
                    const {accountInvestment} = await import('../../shared/accountInvestment.js');
                    if (item.amount > accountInvestment(a,[],data.expenses).left + 0.005)
                        fail(409, 'Сумма больше капитала управляющего.');
                } else if (i && (own || item.payoutType==='PROFIT')) {
                    const F = await fundingPromise;
                    const balance = P.investorCashProfit(a,i,F.expandFundedSales(data.sales),data.expenses,!!data.settings[0]?.profitFromPaymentsOnly,now());
                    if (item.amount > (own ? balance.manager : balance.investor))
                        fail(409, 'Сумма больше доступной прибыли. Обновите данные.');
                }
            }
        }
        if (type === 'investors' && previous) {
            const journal = (record,id) => (record?.investmentPeriods || []).flatMap(p=>p.capitalChanges || []).find(c=>c.sourceId===id);
            for (const a of data.accounts.filter(a=>a.ownerId===previous.id)) {
                for (const r of a.cashEntries || []) if (r.investorId===previous.id &&
                    hash(journal(item,r.id) ?? null) !== hash(journal(previous,r.id) ?? null))
                    fail(409, 'Капитал инвестора изменился. Обновите данные.');
            }
        }
        if (type === 'settings' && !previous)
            previous = data.settings[0];
        if (type === 'accounts' && (hash(item?.poolAccounting ?? null) !== hash(previous?.poolAccounting ?? null) || hash(item?.poolRequests ?? null) !== hash(previous?.poolRequests ?? null)))
            fail(409, 'Месячный учёт изменяется в настройках общего пула.');
        const touches = (item, a) => item && (item.accountId === a.id || item.funding?.some(f => f.accountId === a.id));
        const tracked = !isDelete && item && ['sales', 'expenses'].includes(type) && active.some(a => touches(item, a) || touches(previous, a));
        const originalHash = tracked ? hash(Object.fromEntries(Object.entries(item).filter(([key]) => !['poolRevision', '_poolWriteHash'].includes(key)))) : null;
        let replay = false;
        const historicalPlans = [];
        if (tracked && Number(item.poolRevision || 0) !== Number(previous?.poolRevision || 0)) {
            if (previous?._poolWriteHash !== originalHash)
                fail(409, 'Запись изменилась на другом устройстве. Обновите данные перед сохранением.');
            for (const key of Object.keys(item))
                delete item[key];
            Object.assign(item, structuredClone(previous));
            replay = true;
        }
        for (const a of active) {
            const belongs = s => s && a.poolMemberIds.some(id => s.customerId === id || s.customerId === `system_deposit_${id}`);
            if (type === 'sales' && item?.type === 'CASH' && belongs(item) && item.accountId !== a.id)
                fail(409, 'Вложения этого инвестора учитываются в общем пуле.');
            if (type === 'expenses' && ['INVESTMENT', 'PROFIT'].includes(item?.payoutType) && a.poolMemberIds.includes(item.investorId) && item.accountId !== a.id)
                fail(409, 'Выберите общий пул этого инвестора.');
            const c = a.poolAccounting, closed = [...(c.closed || [])].sort((x, y) => x.month.localeCompare(y.month)).at(-1), cutoff = closed ? P.poolMonthStart(P.nextPoolMonth(closed.month)) : Math.min(P.poolMonthStart(c.startMonth), P.poolMonthStart(P.poolMonth(now())));
            if (type === 'accounts' && a.id === (item || previous)?.id) {
                if (isDelete)
                    fail(409, 'Пул с месячным учётом можно архивировать, но нельзя удалить.');
                for (const key of ['type', 'poolMemberIds', 'managerShareSplit', 'lossEvents', 'initialBalance', 'ownerId'])
                    if (hash(item?.[key] ?? null) !== hash(previous?.[key] ?? null))
                        fail(409, 'Состав и условия изменяются в настройках общего пула.');
            }
            if (type === 'investors' && a.poolMemberIds?.includes((item || previous)?.id)) {
                if (isDelete)
                    fail(409, 'Оформите выход инвестора через общий пул. История должна сохраниться.');
                if (!!item?.isOwner !== !!previous?.isOwner)
                    fail(409, 'Измените отметку владельца в карточке участника пула.');
                for (const key of ['id', 'initialAmount', 'profitPercentage', 'joinedDate', 'leftPoolDate', 'investmentPeriods'])
                    if (hash(item?.[key] ?? null) !== hash(previous?.[key] ?? null))
                        fail(409, 'Капитал, даты и условия изменяются в окне общего пула.');
            }
            const touched = s => s && (s.accountId === a.id || s.funding?.some(f => f.accountId === a.id));
            if (type === 'sales' && (touched(item) || touched(previous))) {
                const capital = s => s && (s.type === 'CASH') && (a.poolMemberIds || []).some(id => s.customerId === id || s.customerId === `system_deposit_${id}`);
                if (capital(item) || capital(previous))
                    fail(409, 'Пополнение и возврат капитала оформляются через общий пул.');
                if (cutoff) {
                    const receipts = sale => sale ? P.poolMoneyIn(sale).filter(p => Number(p.amount) > 0 || Number(p.discountAmount) > 0) : [];
                    const oldReceipts = new Map(receipts(previous).map(p => [p.id, p]));
                    const newHistorical = receipts(item).filter(p => P.poolTime(p.date) < cutoff && !oldReceipts.has(p.id));
                    let appendHistory = false;
                    if (!isDelete && !replay && item?.type === 'INSTALLMENT' && closed && newHistorical.length) {
                        // Начальный ввод истории: можно дополнять поступления, пока
                        // прибыль ещё не выплачивалась и не превращалась в капитал.
                        const head = sale => { const { payments, ...rest } = projection(sale, cutoff, P); return rest; };
                        const incoming = new Map(receipts(item).map(p => [p.id, p]));
                        const paymentFields = p => ({ id: p.id, date: p.date, amount: p.amount,
                            discountAmount: p.discountAmount, discountFromProfit: p.discountFromProfit });
                        const unchanged = !previous || hash(head(item)) === hash(head(previous));
                        const preservesReceipts = [...oldReceipts].every(([id, p]) =>
                            hash(paymentFields(p)) === hash(paymentFields(incoming.get(id) || {})));
                        const usedProfit = c.reinvestments?.length || c.profitTransfers?.length || c.adjustments?.length || c.entryDateAdjustments?.length
                            || a.lossEvents?.length || data.expenses.some(e => touched(e) && (e.fromProfit
                                || ['PROFIT', 'INVESTMENT'].includes(e.payoutType) || e.category === 'Моя выплата'));
                        if (unchanged && preservesReceipts && !usedProfit
                            && newHistorical.every(p => P.poolTime(p.date) >= P.poolMonthStart(c.startMonth))) {
                            const candidate = structuredClone(data);
                            const target = candidate.accounts.find(account => account.id === a.id);
                            target.poolAccounting.closed = [];
                            candidate.sales = candidate.sales.filter(s => s.id !== item.id).concat([structuredClone(item)]);
                            const plan = await completedPlan(candidate, a.id, closed.month);
                            if (plan.changedInvestors.length)
                                fail(409, 'Для ввода прошлых платежей сначала отключите автоматическое реинвестирование прибыли.');
                            plan.account.poolAccounting.revision = Number(c.revision || 0) + 1;
                            historicalPlans.push(plan.account);
                            appendHistory = true;
                        }
                    }
                    // Дата оформления сама по себе не начисляет прибыль. Защищаем
                    // поступления закрытого периода, а не неоплаченный договор.
                    const hasClosedMoney = sale => sale && (sale.type === 'CASH'
                        ? P.poolTime(sale.startDate) < cutoff
                        : Number(sale.downPayment || 0) !== 0 && P.poolTime(sale.startDate) < cutoff
                            || (sale.paymentPlan || []).some(p => p.isPaid && p.isRealPayment !== false && P.poolTime(p.date) < cutoff));
                    if (!appendHistory && previous && (hasClosedMoney(previous) || hasClosedMoney(item)) && hash(projection(item, cutoff, P)) !== hash(projection(previous, cutoff, P)))
                        fail(409, 'Данные входят в закрытый месяц. Нужна отдельная корректировка.');
                    if (!previous && item.type === 'CASH' && P.poolTime(item.startDate) < cutoff)
                        fail(409, 'Поступление относится к закрытому месяцу.');
                    if (!appendHistory && !previous && Number(item.downPayment || 0) !== 0 && P.poolTime(item.startDate) < cutoff)
                        fail(409, 'Первый взнос относится к закрытому месяцу. Договор без первого взноса можно оформить этой датой.');
                    const old = new Set((previous?.paymentPlan || []).filter(p => p.isPaid && p.isRealPayment !== false).map(p => p.id));
                    if (!appendHistory && (item?.paymentPlan || []).some(p => p.isPaid && p.isRealPayment !== false && !old.has(p.id) && P.poolTime(p.date) < cutoff))
                        fail(409, 'Платёж относится к закрытому месяцу.');
                }
            }
            if (type === 'expenses' && touched(item) && !isDelete && (item.payoutType === 'PROFIT' || item.category === 'Моя выплата' && item.managerPayoutSource !== 'CAPITAL')) {
                if ((await reports(data,a)).some(r=>r.issues?.length||r.unallocated>0)) fail(409,'Проверьте расчёт пула: есть ошибки в данных.');
                const amount = money(item.amount);
                if (amount <= 0 || P.poolTime(item.date) > now() + 1000)
                    fail(400, 'Проверьте сумму и дату выплаты.');
                const copy = { ...data, expenses: data.expenses.filter(e => e.id !== item.id) }, b = await balances(copy, a);
                if (item.payoutType === 'PROFIT' && !a.poolMemberIds.includes(item.investorId))
                    fail(400, 'Выберите инвестора общего пула.');
                const available = item.payoutType === 'PROFIT' ? b.investors[item.investorId]?.available : b.manager.available;
                if ((await cashAvailable(copy, a)) < amount)
                    fail(409, 'На счёте недостаточно денег для выплаты.');
                if (!Number.isFinite(available) || amount > available)
                    fail(409, 'Недостаточно доступной прибыли.');
            }
            if (type === 'expenses' && (touched(item) || touched(previous))) {
                if (item?.payoutType === 'INVESTMENT' || previous?.payoutType === 'INVESTMENT' || item?.category === 'Моя выплата' && item?.managerPayoutSource === 'CAPITAL')
                    fail(409, 'Возврат капитала оформляется через общий пул.');
                if (cutoff && ((previous && P.poolTime(previous.date) < cutoff) || (!previous && P.poolTime(item.date) < cutoff)))
                    if (hash(item) !== hash(previous)) {
                        // Форма договора отдельным запросом сохраняет закуп.
                        // Он уменьшает деньги счёта, но не прибыль месяца.
                        const purchaseShape = e => e && !e.fromProfit && !e.payoutType && !e.isRefund
                            && e.category === 'Себестоимость' && typeof e.id === 'string' && e.id.startsWith('exp_sale_');
                        const expense = item || previous;
                        const sale = data.sales.find(s => s.type === 'INSTALLMENT' && !s.supplierId
                            && expense.id === `exp_sale_${s.id}${s.accountId === expense.accountId ? '' : `__${expense.accountId}`}`);
                        const part = sale && (await fundingPromise).fundingPieces(sale).find(s => s.accountId === expense.accountId);
                        const linkedPurchase = purchaseShape(expense) && (!previous || purchaseShape(previous))
                            && (isDelete || part && money(expense.amount) > 0 && money(expense.amount) === money(part.buyPrice));
                        if (!linkedPurchase) fail(409, 'Расход относится к закрытому месяцу.');
                    }
            }
        }
        if (tracked && !replay) {
            item.poolRevision = Number(previous?.poolRevision || 0) + 1;
            item._poolWriteHash = originalHash;
        }
        // В HTTP-записи это та же транзакция, что и сохранение договора:
        // отказ последующей валидации откатывает и пересчёт снимков.
        for (const account of historicalPlans) await save(pool, owner, 'accounts', account);
    };
    const mutate = async (owner, accountId, action, input = {}) => {
        if (typeof input.requestId !== 'string' || !/^[\w-]{12,120}$/.test(input.requestId))
            fail(400, 'Обновите идентификатор операции.');
        if (accountId === 'new' && action === 'addInvestor' && input.newPoolName)
            accountId = `pool_${crypto.createHash('sha256').update(JSON.stringify([owner, input.requestId])).digest('hex').slice(0, 20)}`;
        const isRemoval = action === 'undoPayment' || action === 'deleteContract';
        const automatic = isRemoval ? await settlePaymentPools(owner, accountId, input.saleId) : await settleOwner(owner,accountId);
        if (automatic.issues.length) fail(409,automatic.issues[0].message);
        const P = await modulePromise, F = await fundingPromise, db = await pool.connect();
        let done = false, released = false;
        try {
            await db.query('BEGIN');
            await db.query("SET LOCAL lock_timeout='10s'");
            await db.query("SET LOCAL statement_timeout='30s'");
            const user = (await db.query('SELECT id,role,blocked FROM users WHERE id=$1 FOR UPDATE', [owner])).rows[0];
            if (!user || user.blocked || !['manager', 'admin'].includes(user.role))
                fail(403, 'Операция доступна владельцу аккаунта.');
            if (getSubscriptionState && (await getSubscriptionState(owner)).expired)
                fail(403, 'Продлите подписку для изменения учёта.');
            if (checkFeatureAccess && !(await checkFeatureAccess(owner, 'investorPools')).allowed)
                fail(403, 'Общий пул недоступен на текущем тарифе.');
            await db.query('SELECT id FROM data_items WHERE user_id=$1 ORDER BY id FOR UPDATE', [owner]);
            const data = await load(db, owner);
            let account = data.accounts.find(a => a.id === accountId && a.type === 'POOL');
            if (!account && action === 'addInvestor' && input.newPoolName) {
                account = { id: accountId, userId: owner, name: String(input.newPoolName).trim().slice(0, 120), type: 'POOL', poolMemberIds: [], currency: 'RUB' };
                data.accounts.push(account);
            }
            if (!account)
                fail(404, 'Пул не найден.');
            if (account.isArchived)
                fail(409, 'Сначала верните пул из архива.');
            if (getInvestorLimitState) {
                const limits = await getInvestorLimitState(owner);
                if (limits.lockedAccountIds.includes(account.id) || input.investorId && limits.lockedIds.includes(input.investorId))
                    fail(403, 'Инвестор заблокирован по лимиту тарифа.');
            }
            const requestHash = hash([action, input]);
            const previousRequest = [...(account.poolAccounting?.requests || []), ...(account.poolRequests || [])].find(r => r.id === input.requestId);
            if (previousRequest) {
                if (previousRequest.hash !== requestHash)
                    fail(409, 'Этот запрос уже использован с другими данными.');
                await db.query('COMMIT');
                done = true;
                db.release();
                released = true;
                return { ...await previewData(data, accountId), replayed: true, changed: { accounts: isRemoval ? data.accounts : [account], investors: isRemoval ? data.investors : data.investors.filter(i => account.poolMemberIds.includes(i.id)), sales: data.sales.filter(s => s.accountId === account.id || s.funding?.some(f => f.accountId === account.id)), expenses: data.expenses.filter(e => e.accountId === account.id),
                    ...(action === 'deleteContract' ? { products: data.products.filter(p => previousRequest.refs?.products?.includes(p.id)), deleted: previousRequest.refs.deleted } : {}) } };
            }
            const changedInvestors = data.investors.filter(i=>automatic.changed.investors.some(c=>c.id===i.id)), changedSales = [], changedExpenses = [];
            let changedAccounts = [account];
            let changedProducts = [], deleted = { sales: [], expenses: [], stockMovements: [] };
            const stamp = new Date(now()).toISOString();
            const initialize = month => { if (!validMonth(month))
                fail(400, 'Выберите месяц перехода.'); if (data.expenses.some(e => e.accountId === account.id && e.payoutType === 'PROFIT' && !e.investorId))
                fail(409, 'В истории есть выплата без инвестора. Укажите получателя перед переходом.'); if (new Set(account.poolMemberIds || []).size !== (account.poolMemberIds || []).length)
                fail(409, 'Проверьте повторяющихся участников.'); if ((account.managerShareSplit || []).some(s => !Number.isFinite(Number(s.percent)) || Number(s.percent) < 0 || Number(s.percent) > 100) || (account.managerShareSplit || []).reduce((n, s) => n + Number(s.percent), 0) > 100)
                fail(409, 'Проверьте доли за управление перед переходом.'); const members = Object.fromEntries((account.poolMemberIds || []).map(id => { const i = data.investors.find(i => i.id === id); if (!i)
                fail(409, 'В пуле есть отсутствующий участник. Сначала проверьте состав.'); return [id, { rate: rate(Number(i.profitPercentage)), disposition: 'PAYABLE' }]; })); const openingTerms = { date: new Date(P.poolMonthStart(month)).toISOString(), members, managerShareSplit: account.managerShareSplit || [] }; account.poolAccounting = { version: 1, startMonth: month, profitFromPaymentsOnly: !!data.settings[0]?.profitFromPaymentsOnly, openingTerms, terms: [openingTerms], closed: [], excludedSaleIds: [], reinvestments: [], requests: [] }; };
            if (isRemoval) {
                if (input.confirmed !== true || typeof input.fingerprint !== 'string')
                    fail(400, 'Сначала проверьте расчёт и подтвердите удаление.');
                const plan = await poolRemovalPlan(data, accountId, input, action === 'deleteContract');
                if (plan.review.fingerprint !== input.fingerprint)
                    fail(409, 'Данные изменились. Подтвердите удаление по новому расчёту.');
                if (getInvestorLimitState) {
                    const limits = await getInvestorLimitState(owner);
                    if (plan.accounts.some(a => limits.lockedAccountIds.includes(a.id)))
                        fail(403, 'Затронутый пул заблокирован по лимиту тарифа.');
                }
                Object.assign(data, plan.data);
                account = data.accounts.find(a => a.id === accountId);
                changedAccounts = plan.accounts;
                for (const other of changedAccounts) {
                    if (other.id !== accountId) other.poolAccounting.revision = Number(other.poolAccounting.revision || 0) + 1;
                    if (action === 'deleteContract') {
                        other.poolAccounting.excludedSaleIds = other.poolAccounting.excludedSaleIds.filter(id => id !== input.saleId);
                        other.poolAccounting.contractDeletions = [...(other.poolAccounting.contractDeletions || []), {
                            id: input.requestId, date: stamp, saleId: input.saleId, productName: plan.review.productName,
                            amount: plan.review.amount, purchaseAmount: plan.review.purchaseAmount, expenseIds: plan.deleted.expenses,
                        }];
                    } else other.poolAccounting.paymentUndos = [...(other.poolAccounting.paymentUndos || []), {
                            id: input.requestId, date: stamp, saleId: input.saleId,
                            paymentId: input.paymentId, paymentDate: plan.review.paymentDate,
                            amount: plan.review.amount, discountAmount: plan.review.discountAmount,
                        }];
                }
                for (const investor of plan.investors) {
                    const index = changedInvestors.findIndex(i => i.id === investor.id);
                    if (index < 0) changedInvestors.push(investor);
                    else changedInvestors[index] = investor;
                }
                if (plan.sale) changedSales.push(plan.sale);
                changedProducts = plan.products;
                deleted = plan.deleted;
            }
            else if (action === 'cancelReinvestment') {
                if (!P.isMonthlyPool(account) || input.confirmed !== true || typeof input.entryId !== 'string')
                    fail(400, 'Подтвердите отмену реинвестиции.');
                if (input.revision !== (account.poolAccounting.revision || 0))
                    fail(409, 'Данные пула изменились. Обновите данные.');
                const entry=account.poolAccounting.reinvestments.find(r=>r.id===input.entryId);
                const investor=data.investors.find(i=>i.id===entry?.investorId);
                if (getInvestorLimitState && (await getInvestorLimitState(owner)).lockedIds?.includes(entry?.investorId))
                    fail(403, 'Инвестор заблокирован по лимиту тарифа.');
                require('../reinvestmentUndo').reverseReinvestment(P,account,investor,input.entryId,`reinvest_undo_${input.requestId}`,now());
                if (investor && !changedInvestors.some(i=>i.id===investor.id)) changedInvestors.push(investor);
            }
            else if (action === 'enableHistory') {
                if (account.poolAccounting) fail(409, 'Месячный учёт уже включён.');
                if (input.confirmed !== true || typeof input.fingerprint !== 'string') fail(400, 'Сначала сравните историю и подтвердите условия.');
                let historyConfig;
                const { comparison } = await previewData(data, accountId, { excludedSaleIds: input.excludedSaleIds, history: true }, config => { historyConfig = config; });
                if (comparison.issues.length) fail(409, comparison.issues[0]);
                if (input.fingerprint !== comparison.fingerprint) fail(409, 'История изменилась. Обновите сравнение.');
                account.poolAccounting = historyConfig;
            }
            else if (action === 'enable') {
                if (account.poolAccounting)
                    fail(409, 'Месячный учёт уже включён.');
                if (!validMonth(input.startMonth) || input.startMonth < P.nextPoolMonth(P.poolMonth(now())))
                    fail(400, 'Для существующего пула выберите начало следующего месяца или позднее.');
                if (input.confirmed !== true)
                    fail(400, 'Подтвердите переход.');
                initialize(input.startMonth);
                if (!Array.isArray(input.excludedSaleIds) || input.excludedSaleIds.some(id => !data.sales.some(s => s.id === id && (s.accountId === account.id || s.funding?.some(f => f.accountId === account.id)))))
                    fail(400, 'Проверьте договоры пула.');
                account.poolAccounting.excludedSaleIds = [...new Set(input.excludedSaleIds)];
            }
            else if (action === 'addInvestor') {
                const name = String(input.name || '').trim();
                if (!name || name.length > 160)
                    fail(400, 'Укажите имя инвестора.');
                const amount = money(input.amount);
                if (amount < 0)
                    fail(400, 'Вложение не может быть отрицательным.');
                rate(input.rate);
                disposition(input.disposition || 'PAYABLE');
                if (getInvestorLimitState) {
                    const limit = (await getInvestorLimitState(owner)).limit;
                    if (limit >= 0 && data.investors.length >= limit)
                        fail(403, 'Достигнут лимит инвесторов.');
                }
                const normalized = P.poolEntryDate(input.date, now());
                if (!Number.isFinite(P.poolTime(normalized)) || P.poolTime(normalized) > now() + 1000)
                    fail(400, 'Укажите корректную дату вложения, не позднее сегодняшней.');
                const entryMonth = P.poolMonth(normalized), currentMonth = P.poolMonth(stamp);
                const opening = isPoolOpening(data, account);
                if (!account.poolAccounting && !account.poolMemberIds?.length && !data.sales.some(s => s.accountId === account.id))
                    initialize(opening ? entryMonth : currentMonth);
                const config = account.poolAccounting;
                const last = config?.closed?.at(-1);
                const cutoff = config && (last ? P.poolMonthStart(P.nextPoolMonth(last.month))
                    : Math.min(P.poolMonthStart(config.startMonth), P.poolMonthStart(currentMonth)));
                const crossesCutoff = cutoff && P.poolTime(normalized) < cutoff;
                const canExtend = crossesCutoff && config.startMonth <= currentMonth && canExtendPoolOpening(data, account, P);
                if (canExtend && entryMonth < config.startMonth) {
                    if (!validMonth(entryMonth)) fail(400, 'Проверьте дату вложения.');
                    const previous = config.openingTerms.date;
                    const date = new Date(P.poolMonthStart(entryMonth)).toISOString();
                    config.startMonth = entryMonth;
                    config.openingTerms = { ...config.openingTerms, date };
                    config.terms = config.terms.map((term, index) => index === 0 && term.date === previous
                        ? { ...term, date } : term);
                }
                // Пустые снимки будут рассчитаны заново с учётом даты входа.
                if (canExtend) config.closed = [];
                const date = !account.poolAccounting && /^\d{4}-\d{2}-\d{2}$/.test(input.date || '') && input.date !== P.poolDay(now())
                    ? new Date(`${input.date}T00:00:00Z`).toISOString() : normalized;
                const time = P.poolTime(date);
                if (crossesCutoff && !canExtend)
                    fail(409, last && entryMonth >= account.poolAccounting.startMonth
                        ? 'Прибыль за этот месяц уже рассчитана. Если инвестор уже добавлен, откройте его условия и проверьте перерасчёт через «Исправить дату входа».'
                        : 'Дата раньше начала месячного учёта. Проверьте дату и историю общего пула.');
                const id = `inv_pool_${crypto.createHash('sha256').update(JSON.stringify([owner, input.requestId])).digest('hex').slice(0, 20)}`;
                let investorId = id;
                if (input.email) {
                    if (typeof input.password !== 'string' || input.password.length < 6)
                        fail(400, 'Пароль должен содержать минимум 6 символов.');
                    const email = String(input.email).trim().toLowerCase();
                    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
                        fail(400, 'Проверьте email.');
                    if ((await db.query('SELECT id FROM users WHERE lower(email)=$1', [email])).rows.length)
                        fail(409, 'Email уже занят.');
                    investorId = `u_${id}`;
                    await db.query("INSERT INTO users(id,name,email,password,role,manager_id,phone,permissions) VALUES($1,$2,$3,$4,'investor',$5,$6,$7)", [investorId, name, email, await require('bcryptjs').hash(input.password, 10), owner, input.phone || '', JSON.stringify(input.permissions || {})]);
                }
                const i = { id: investorId, userId: owner, name, phone: input.phone || '', email: input.email || '', initialAmount: amount, profitPercentage: input.rate, joinedDate: date, permissions: input.permissions || {}, investmentPeriods: [{ id: `period_${input.requestId}`, joinedDate: date, initialAmount: amount, capitalChanges: [] }] };
                changedInvestors.push(i);
                data.investors.push(i);
                account.poolMemberIds = [...(account.poolMemberIds || []), i.id];
                if (account.poolAccounting) {
                    account.poolAccounting.terms.push({ date: new Date(Math.max(time, P.poolMonthStart(account.poolAccounting.startMonth))).toISOString(), members: { [i.id]: { rate: input.rate, disposition: input.disposition || 'PAYABLE' } } });
                }
                if (amount > 0) {
                    const s = { id: `dep_${id}`, userId: owner, type: 'CASH', accountId: account.id, customerId: `system_deposit_${i.id}`, productName: 'Вложение в общий пул', totalAmount: amount, downPayment: amount, buyPrice: 0, remainingAmount: 0, startDate: date, paymentPlan: [], status: 'COMPLETED' };
                    changedSales.push(s);
                    data.sales.push(s);
                }
            }
            else {
                if (!P.isMonthlyPool(account))
                    fail(409, 'Сначала включите месячный учёт.');
                const config = account.poolAccounting, last = [...config.closed].sort((a, b) => a.month.localeCompare(b.month)).at(-1), floor = last ? P.poolMonthStart(P.nextPoolMonth(last.month)) : Math.min(P.poolMonthStart(config.startMonth), P.poolMonthStart(P.poolMonth(now())));
                const i = data.investors.find(i => i.id === input.investorId && account.poolMemberIds.includes(i.id));
                const applyCapital = (investor, delta, date, sourceId) => {
                    applyCapitalChange(P, investor, delta, date, sourceId, floor, now());
                    if (!changedInvestors.includes(investor))
                        changedInvestors.push(investor);
                };
                if (action === 'correctEntryDate') {
                    if (input.confirmed !== true || typeof input.fingerprint !== 'string')
                        fail(400, 'Сначала проверьте расчёт и подтвердите исправление.');
                    const plan = await entryDatePlan(data, account, input, P.poolTime(stamp));
                    if (plan.entryDateCorrection.fingerprint !== input.fingerprint)
                        fail(409, 'Данные изменились. Проверьте расчёт заново.');
                    data.investors = data.investors.map(member => member.id === i.id ? plan.updated : member);
                    const savedIndex = changedInvestors.findIndex(member => member.id === i.id);
                    if (savedIndex === -1) changedInvestors.push(plan.updated);
                    else changedInvestors[savedIndex] = plan.updated;
                    config.entryDateAdjustments = [...(config.entryDateAdjustments || []), {
                        id: `entry_date_${crypto.randomUUID()}`, date: stamp, ...plan.journal,
                    }];
                }
                else if (action === 'adjustment') {
                    const amount = money(input.amount), reason = String(input.reason || '').trim(), date = P.poolEntryDate(input.date, now());
                    if (!amount || reason.length < 3 || reason.length > 500 || P.poolTime(date) < floor || P.poolTime(date) > now() + 1000 || input.confirmed !== true)
                        fail(400, 'Укажите сумму, причину и дату открытого периода.');
                    if (input.saleId && !data.sales.some(s => s.id === input.saleId && (s.accountId === account.id || s.funding?.some(f => f.accountId === account.id))))
                        fail(400, 'Договор не принадлежит этому пулу.');
                    config.adjustments = [...(config.adjustments || []), { id: `adjustment_${input.requestId}`, date, amount, reason, ...(input.saleId ? { saleId: input.saleId } : {}) }];
                }
                else if (action === 'profile') {
                    if (!i)
                        fail(404, 'Инвестор не найден.');
                    const name = String(input.name || '').trim();
                    if (!name || name.length > 160)
                        fail(400, 'Укажите имя.');
                    const existingUser = (await db.query('SELECT id,manager_id FROM users WHERE id=$1', [i.id])).rows[0];
                    const email = String(input.email || '').trim().toLowerCase();
                    if (email) {
                        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
                            fail(400, 'Проверьте email.');
                        if ((await db.query('SELECT id FROM users WHERE lower(email)=$1 AND id<>$2', [email, i.id])).rows.length)
                            fail(409, 'Email уже занят.');
                        if (!existingUser && (!input.password || input.password.length < 6))
                            fail(400, 'Укажите пароль от 6 символов.');
                    }
                    if (existingUser && existingUser.manager_id !== owner)
                        fail(403, 'Нет доступа к этому аккаунту.');
                    if (existingUser) {
                        if (!email)
                            fail(400, 'У аккаунта с доступом нельзя убрать email.');
                        await db.query('UPDATE users SET name=$1,email=$2,phone=$3,permissions=$4 WHERE id=$5', [name, email, input.phone || '', JSON.stringify(input.permissions || {}), i.id]);
                        if (input.password) {
                            if (input.password.length < 6)
                                fail(400, 'Пароль должен содержать минимум 6 символов.');
                            await db.query('UPDATE users SET password=$1 WHERE id=$2', [await require('bcryptjs').hash(input.password, 10), i.id]);
                        }
                    }
                    else if (email)
                        await db.query("INSERT INTO users(id,name,email,password,role,manager_id,phone,permissions) VALUES($1,$2,$3,$4,'investor',$5,$6,$7)", [i.id, name, email, await require('bcryptjs').hash(input.password, 10), owner, input.phone || '', JSON.stringify(input.permissions || {})]);
                    const ownerFlag = input.isOwner === undefined ? !!i.isOwner : input.isOwner === true;
                    if (ownerFlag && !i.isOwner && data.investors.some(other => other.isOwner && account.poolMemberIds.includes(other.id)))
                        fail(409, 'В этом пуле уже отмечен владелец. Сначала снимите отметку у него.');
                    if (i.isOwner && !ownerFlag) {
                        // Удаление отметки не меняет условия уже завершённых месяцев.
                        const start = P.poolMonthStart(P.poolMonth(now()));
                        const current = P.poolTermsAt(account, start)?.members?.[i.id];
                        for (const patch of config.terms) {
                            const member = patch.members?.[i.id];
                            if (P.poolTime(patch.date) >= start && member?.disposition === 'REINVEST_ALL')
                                member.disposition = 'REINVEST';
                        }
                        if (current?.disposition === 'REINVEST_ALL')
                            config.terms.push({ date: new Date(start).toISOString(), members: { [i.id]: { ...current, disposition: 'REINVEST' } } });
                    }
                    Object.assign(i, { name, phone: input.phone || '', email, permissions: input.permissions || {}, isOwner: ownerFlag });
                    changedInvestors.push(i);
                }
                else if (action === 'reentry') {
                    if (!i)
                        fail(404, 'Инвестор не найден.');
                    const date = P.poolEntryDate(input.date, now()), time = P.poolTime(date), amount = money(input.amount);
                    if (amount < 0 || time < floor || time > now() + 1000)
                        fail(400, 'Проверьте сумму и дату входа.');
                    const periods = i.investmentPeriods || [{ id: 'legacy', joinedDate: i.joinedDate, leftPoolDate: i.leftPoolDate, initialAmount: i.initialAmount }];
                    if (periods.some(p => !p.leftPoolDate || P.poolTime(p.leftPoolDate) > time))
                        fail(409, 'Периоды участия пересекаются.');
                    periods.push({ id: `period_${input.requestId}`, joinedDate: date, initialAmount: amount, capitalChanges: [] });
                    i.investmentPeriods = periods;
                    i.initialAmount = amount;
                    delete i.leftPoolDate;
                    changedInvestors.push(i);
                    if (amount > 0) {
                        const sale = { id: `dep_${input.requestId}`, type: 'CASH', accountId: account.id, customerId: i.id, productName: 'Повторное вложение в пул', totalAmount: amount, downPayment: amount, buyPrice: 0, remainingAmount: 0, startDate: date, status: 'COMPLETED', paymentPlan: [] };
                        changedSales.push(sale);
                        data.sales.push(sale);
                    }
                }
                else if (action === 'terms') {
                    if (!i)
                        fail(404, 'Инвестор не найден.');
                    rate(input.rate);
                    if (input.disposition === 'REINVEST_ALL') {
                        if (!i.isOwner || account.poolMemberIds.some(id => id !== i.id && data.investors.find(m => m.id === id)?.isOwner))
                            fail(409, 'Для этого режима отметьте одного участника пула как «Это я — владелец».');
                        if (!P.isPoolMemberActiveAt(i, now())) fail(409, 'Сначала оформите повторный вход в пул.');
                    } else disposition(input.disposition);
                    const month = input.month || P.nextPoolMonth(P.poolMonth(now()));
                    if (!validMonth(month) || P.poolMonthStart(month) < Math.max(floor, P.poolMonthStart(P.nextPoolMonth(P.poolMonth(now())))))
                        fail(409, 'Новые условия применяются со следующего открытого месяца.');
                    config.terms.push({ date: new Date(P.poolMonthStart(month)).toISOString(), members: { [i.id]: { rate: input.rate, disposition: input.disposition } } });
                }
                else if (action === 'management') {
                    const month = input.month;
                    if (!validMonth(month) || month < P.nextPoolMonth(P.poolMonth(now())))
                        fail(400, 'Выберите следующий месяц или позднее.');
                    if (!Array.isArray(input.split) || input.split.some(s => !account.poolMemberIds.includes(s.investorId) || typeof s.percent !== 'number' || s.percent < 0 || s.percent > 100) || input.split.reduce((n, s) => n + s.percent, 0) > 100 || new Set(input.split.map(s => s.investorId)).size !== input.split.length)
                        fail(400, 'Проверьте доли за управление.');
                    config.terms.push({ date: new Date(P.poolMonthStart(month)).toISOString(), managerShareSplit: input.split });
                }
                else if (action === 'profitBasis') {
                    const { month, basis } = input;
                    if (basis !== 'MONTH' && basis !== 'SCHEDULE_PERIOD')
                        fail(400, 'Выберите способ распределения прибыли.');
                    if (!validMonth(month) || month < config.startMonth || month < P.nextPoolMonth(P.poolMonth(now())) || P.poolMonthStart(month) < floor)
                        fail(400, 'Выберите следующий открытый месяц учёта.');
                    config.terms.push({ date: new Date(P.poolMonthStart(month)).toISOString(), profitBasis: basis });
                }
                else if (action === 'capital') {
                    if (!i)
                        fail(404, 'Инвестор не найден.');
                    const amount = money(input.amount);
                    if (input.kind === 'WITHDRAW' && (await reports(data, account)).at(-1)?.carryOut > 0)
                        fail(409, 'Есть непокрытый убыток. Сначала проверьте результат пула перед возвратом капитала.');
                    if (amount <= 0 || !['DEPOSIT', 'WITHDRAW'].includes(input.kind))
                        fail(400, 'Укажите положительную сумму и вид операции.');
                    const date = P.poolEntryDate(input.date, now()), sourceId = `pool_capital_${input.requestId}`;
                    applyCapital(i, input.kind === 'DEPOSIT' ? amount : -amount, date, sourceId);
                    if (input.kind === 'DEPOSIT') {
                        const s = { id: sourceId, type: 'CASH', accountId: account.id, customerId: i.id, productName: 'Пополнение капитала', buyPrice: 0, totalAmount: amount, downPayment: amount, remainingAmount: 0, startDate: date, status: 'COMPLETED', paymentPlan: [] };
                        changedSales.push(s);
                        data.sales.push(s);
                    }
                    else {
                        if ((await cashAvailable(data, account)) < amount)
                            fail(409, 'На счёте недостаточно денег для возврата вложения.');
                        const e = { id: sourceId, accountId: account.id, investorId: i.id, date, amount, payoutType: 'INVESTMENT', category: 'Возврат вложения', fromProfit: false };
                        changedExpenses.push(e);
                        data.expenses.push(e);
                    }
                }
                else if (action === 'exit') {
                    if (!i)
                        fail(404, 'Инвестор не найден.');
                    const date = P.poolEntryDate(input.date, now());
                    if (P.poolTime(date) < floor || P.poolTime(date) > now() + 1000)
                        fail(409, 'Выберите дату открытого периода.');
                    if (P.getInvestorAmountAt(i, P.poolTime(date)) > 0)
                        fail(409, 'Сначала оформите возврат вложенного капитала.');
                    const periods = i.investmentPeriods || [{ id: 'legacy', joinedDate: i.joinedDate, initialAmount: i.initialAmount }];
                    const p = periods.find(p => P.periodActiveAt(p, P.poolTime(date)));
                    if (!p)
                        fail(409, 'Инвестор уже вышел.');
                    p.leftPoolDate = date;
                    i.investmentPeriods = periods;
                    i.leftPoolDate = date;
                    changedInvestors.push(i);
                }
                else if (action === 'closeCompleted') {
                    if (input.confirmed !== true) fail(400, 'Подтвердите начисления по сводке.');
                    if (!validMonth(input.throughMonth)) fail(400, 'Обновите сводку начислений.');
                    const plan = await completedPlan(data, account.id, input.throughMonth);
                    if (!plan.confirmation.count) fail(409, 'Все завершённые месяцы уже подтверждены.');
                    if (input.fingerprint !== plan.confirmation.fingerprint) fail(409, 'Данные изменились. Обновите сводку перед подтверждением.');
                    account.poolAccounting = plan.account.poolAccounting;
                    for (const investor of plan.changedInvestors) {
                        data.investors[data.investors.findIndex(i => i.id === investor.id)] = investor;
                        changedInvestors.push(investor);
                    }
                }
                else if (action === 'close') {
                    const month = input.month;
                    if(config.closed.some(r=>r.month===month)) {
                        await db.query('COMMIT');done=true;db.release();released=true;
                        return { ...await previewData(data,accountId), alreadyCalculated:true,changed:{accounts:[account],investors:changedInvestors,sales:[],expenses:[]} };
                    }
                    if (!validMonth(month) || month !== (last ? P.nextPoolMonth(last.month) : config.startMonth) || P.poolMonthStart(P.nextPoolMonth(month)) > now())
                        fail(409, 'Закрывайте завершённые месяцы по порядку.');
                    if (input.confirmed !== true)
                        fail(400, 'Подтвердите проверку расходов, убытков и возвратности долгов.');
                    const report = (await reports(data, account)).find(r => r.month === month);
                    if (input.fingerprint !== hash(report))
                        fail(409, 'Данные изменились. Обновите расчёт перед закрытием.');
                    await closeReport(data, account, report, changedInvestors, P, now());
                }
                else if (action === 'transferProfit') {
                    if (!P.canReceiveProfit(account, i, now()))
                        fail(409, 'Выберите действующего инвестора этого пула.');
                    const amount = money(input.amount);
                    if (amount <= 0 || amount !== input.amount || input.confirmed !== true || !['PROFIT','CAPITAL'].includes(input.destination))
                        fail(400, 'Укажите сумму и подтвердите перевод.');
                    if (input.revision !== (config.revision || 0))
                        fail(409, 'Данные пула изменились. Откройте перевод заново.');
                    const at = P.poolTime(stamp);
                    if (at < floor || (await reports(data, account, at)).some(r => r.issues?.length || r.unallocated > 0))
                        fail(409, 'Сначала проверьте расчёт пула.');
                    const totals = await balances(data, account, at);
                    const limit = P.poolProfitTransfer(null, totals.manager, true).available;
                    if (!Number.isFinite(limit) || amount > limit)
                        fail(409, 'Недостаточно подтверждённой прибыли.');
                    if (input.managerBefore !== totals.manager.available || input.investorBefore !== totals.investors[i.id].available)
                        fail(409, 'Остатки изменились. Откройте перевод заново.');
                    const entry = { id: `profit_${input.requestId}`, investorId: i.id, date: stamp, amount };
                    if (input.destination === 'CAPITAL') {
                        if (P.capitalLinkedElsewhere(data.accounts, account.id, i.id))
                            fail(409, 'Вклад связан с другим счётом. Выберите перевод в прибыль.');
                        if (input.capitalBefore !== i.initialAmount) fail(409, 'Вклад изменился. Откройте перевод заново.');
                        applyCapital(i, amount, stamp, entry.id);
                        config.reinvestments.push({ ...entry, fromManager:true, managerAmount:amount });
                    } else {
                        (config.profitTransfers ??= []).push(entry);
                    }
                }
                else if (action === 'reinvest' || action === 'ownerPayout') {
                    if (!i) fail(404, 'Инвестор не найден.');
                    const payout = action === 'ownerPayout', combined = payout || input.includeManagement === true;
                    if (combined && (!i.isOwner || data.investors.some(other => other.id !== i.id && other.isOwner && account.poolMemberIds.includes(other.id))))
                        fail(403, 'Выберите единственного владельца пула.');
                    const amount = money(input.amount);
                    if (amount <= 0) fail(400, 'Укажите положительную сумму.');
                    const date = payout ? stamp : P.poolEntryDate(input.date, now());
                    if (P.poolTime(date) < Math.max(floor, now() - 60000))
                        fail(409, 'Операция доступна только текущей датой.');
                    if ((await reports(data, account)).some(r => r.issues?.length || r.unallocated > 0))
                        fail(409, 'Сначала проверьте расчёт пула.');
                    const totals = await balances(data, account);
                    const split = P.poolProfitTransfer(totals.investors[i.id], combined ? totals.manager : null, input.historical === true, amount);
                    if (!Number.isFinite(split.available) || amount > split.available)
                        fail(409, 'Недостаточно доступной прибыли.');
                    if ((combined || input.historical) && (input.confirmed !== true || input.managerAmount !== split.managerAmount))
                        fail(409, 'Проверьте суммы и подтвердите операцию заново.');
                    if (payout) {
                        if (amount > await cashAvailable(data, account)) fail(409, 'В кассе недостаточно денег.');
                        for (const [kind, value] of [['investor', split.investorAmount], ['manager', split.managerAmount]]) {
                            if (!value) continue;
                            const expense = { id: `owner_${kind}_${input.requestId}`, accountId, date, amount: value, fromProfit: true,
                                ...(kind === 'manager' ? { category: 'Моя выплата', title: 'Выплата за управление', managerPayoutSource: 'PROFIT' }
                                    : { category: 'Выплата инвестора', title: 'Выплата прибыли владельцу', investorId: i.id, payoutType: 'PROFIT' }) };
                            changedExpenses.push(expense);
                            data.expenses.push(expense);
                        }
                    } else {
                        const id = `reinvest_${input.requestId}`;
                        applyCapital(i, amount, date, id);
                        config.reinvestments.push({ id, investorId: i.id, date, amount,
                            ...(split.managerAmount ? { managerAmount: split.managerAmount } : {}) });
                    }
                }
                else
                    fail(400, 'Неизвестная операция.');
            }
            const refs = { investors: changedInvestors.map(i => i.id), sales: changedSales.map(s => s.id), expenses: changedExpenses.map(e => e.id) };
            if (action === 'deleteContract') Object.assign(refs, { products: changedProducts.map(p => p.id), deleted });
            if (account.poolAccounting) {
                account.poolAccounting.revision = (account.poolAccounting.revision || 0) + 1;
                account.poolAccounting.requests.push({ id: input.requestId, hash: requestHash, action, refs });
            }
            // Старый пул также получает идемпотентность, без включения новой формулы.
            else {
                account.poolRequests = [...(account.poolRequests || []), { id: input.requestId, hash: requestHash, action, refs }];
            }
            for (const item of changedInvestors)
                await save(db, owner, 'investors', item);
            for (const item of changedSales)
                await save(db, owner, 'sales', item);
            for (const item of changedExpenses)
                await save(db, owner, 'expenses', item);
            for (const item of changedProducts)
                await save(db, owner, 'products', item);
            for (const type of ['sales', 'expenses', 'stockMovements'])
                if (deleted[type].length) await db.query('DELETE FROM data_items WHERE user_id=$1 AND type=$2 AND id=ANY($3::text[])', [owner, type, deleted[type]]);
            for (const changedAccount of changedAccounts)
                await save(db, owner, 'accounts', changedAccount);
            await db.query('COMMIT');
            done = true;
            db.release();
            released = true;
            return { ...await previewData(data, accountId), changed: { accounts: changedAccounts, investors: changedInvestors, sales: changedSales, expenses: changedExpenses,
                ...(action === 'deleteContract' ? { products: changedProducts, deleted } : {}) } };
        }
        catch (e) {
            if (!done)
                await db.query('ROLLBACK').catch(() => { });
            throw e;
        }
        finally {
            if (!released)
                db.release();
        }
    };
    return { preview, mutate, guardWrite, guardMemberDeletion, load, reports, balances, settleOwner, fingerprint: hash };
}
module.exports = { createPoolService, validMonth };
