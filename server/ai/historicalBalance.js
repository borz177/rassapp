const domain = require('../api/domain');
const { isCustomerSale, collectionPayments } = require('../../shared/collections.js');
const { mskDay, isDay } = require('./collections');
const labels = { cash: 'Деньги на счетах', debt: 'Долг клиентов', collected: 'Получено от клиентов' };
const round = n => Math.round(n * 100) / 100;
const dayOf = value => { try { const key = value && mskDay(value); return isDay(key) ? key : null; } catch { return null; } };
function balanceThreshold({ accounts = [], sales = [], expenses = [], retailSales = [], investors = [], metric, threshold, accountId = null, from, to, today = mskDay(), withoutDownPayment = false }) {
  threshold = typeof threshold === 'number' ? threshold : Number(threshold);
  if (!Object.hasOwn(labels, metric) || !Number.isFinite(threshold) || threshold <= 0 || threshold > 1e15) return { error: 'Укажите показатель и положительную сумму порога.' };
  if ((from && !isDay(from)) || (to && !isDay(to)) || (from && from > (to || today)) || (to && to > today)) return { error: 'Нужен прошедший период: даты ГГГГ-ММ-ДД, начало не позже конца.' };
  const scope = accounts.filter(a => (!a.isArchived || a.id === accountId) && (!accountId || a.id === accountId));
  if (accountId && !scope.length) return { error: 'Счёт не найден.' };
  const ids = new Set(scope.map(a => a.id)), investorIds = new Set(investors.map(i => i.id));
  const contracts = domain.expandFundedSales(sales).filter(s => ids.has(s.accountId) && s.type === 'INSTALLMENT' && isCustomerSale(s, investorIds));
  const events = []; let initial = 0, incomplete = 0;
  const add = (day, amount) => { if (amount === 0) return; if (!day || !Number.isFinite(amount)) { incomplete++; return; } events.push({ day, amount }); };
  if (metric === 'cash') {
    const result = require('./analytics').movementEntries({ accounts, sales, expenses, retailSales, investors, accountId, today });
    if (result.error) return result;
    initial = scope.reduce((n, a) => n + (Number(a.initialBalance) || 0), 0);
    for (const entry of result.entries) add(dayOf(entry.date), entry.amount);
  } else if (metric === 'collected') {
    for (const sale of contracts) for (const p of collectionPayments(sale, withoutDownPayment)) add(dayOf(p.actualDate || p.date), Number(p.amount));
  } else {
    for (const sale of contracts) {
      const start = dayOf(sale.startDate), total = Number(sale.totalAmount), down = Number(sale.downPayment || 0);
      if (!start || !Number.isFinite(total) || !Number.isFinite(down) || total < down || down < 0) { incomplete++; continue; }
      let left = round(total - down); add(start, left);
      const paid = (sale.paymentPlan || []).filter(p => p.isPaid && p.isRealPayment !== false).sort((a,b)=>String(a.actualDate || a.date).localeCompare(String(b.actualDate || b.date)));
      for (const p of paid) {
        const day = dayOf(p.actualDate || p.date), amount = Number(p.amount) + Number(p.discountAmount || 0);
        if (!day || day < start || !Number.isFinite(amount) || amount < 0) { incomplete++; continue; }
        const paidAmount = Math.min(left, amount); left = round(left - paidAmount); add(day, -paidAmount);
      }
      // Ручной остаток/импорт без полной истории не даёт достоверной даты достижения.
      if (!Number.isFinite(Number(sale.remainingAmount)) || Math.abs(left - Number(sale.remainingAmount)) > 0.02) incomplete++;
    }
  }
  const byDay = new Map(); for (const e of events) byDay.set(e.day, (byDay.get(e.day) || 0) + e.amount);
  if (from && !byDay.has(from)) byDay.set(from,0);
  let value = round(initial), hit = null;
  const reachedBeforeHistory = !from && value >= threshold;
  for (const [day, delta] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    if (day > (to || today)) break;
    value = round(value + delta);
    if (!hit && !reachedBeforeHistory && (!from || day >= from) && value >= threshold) hit = { date: day, amount: value };
  }
  const complete = incomplete === 0;
  return { metric, label: labels[metric], threshold, scope: scope.map(a => a.name || 'Счёт').join(', ') || 'Нет счетов', period: { from: from || null, to: to || today }, complete,
    date: complete && !reachedBeforeHistory ? hit?.date || null : null, amount: complete && !reachedBeforeHistory ? hit?.amount ?? null : null,
    reachedBeforeHistory, incompleteRecords: incomplete,
    basis: 'Расчёт на конец дня по сохранившимся записям. Удалённые операции и прежние значения исправленных записей не восстанавливаются.' + (metric === 'cash' ? ' Начальный остаток счёта не имеет даты.' : '') + (!complete ? ' Есть неполные даты или остатки без полной истории; точную дату подтвердить нельзя.' : ''),
  };
}
module.exports = { balanceThreshold };
