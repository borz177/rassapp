// Расчёты, которые API отдаёт наружу: остаток счёта, просрочка, прибыль.
//
// Это перенос формул из src/utils.ts на сервер — в приложении они живут на
// TypeScript, и подключить их сюда нельзя. Расхождение между API и экраном было
// бы хуже отсутствия цифры вовсе, поэтому перенос дословный, а тест
// api_domain_parity сверяет обе реализации на боевых данных.

// Совместное финансирование (shared/funding.js — ESM, общий с приложением):
// договор раскладывается на доли счетов. Модуль подгружается при старте; до
// загрузки (доли секунды) и при сбое — договоры как есть, без долей.
let expandFundedSalesImpl = (sales) => sales;
const ready = import(require('url').pathToFileURL(require('path').join(__dirname, '..', '..', 'shared', 'funding.js')).href)
  .then(m => { expandFundedSalesImpl = m.expandFundedSales; })
  .catch(e => console.error('❌ shared/funding.js:', e.message));
const expandFundedSales = (sales) => expandFundedSalesImpl(sales);
const saleTouchesAccount = (sale, accountId) =>
  sale.accountId === accountId || (sale.funding || []).some(f => f && f.accountId === accountId);

// Все поступления денег по договору: первый взнос + оплаченные строки графика.
// isRealPayment === false — плановая строка, денег по ней ещё нет.
const moneyIn = sale => [
  { id: `${sale.id}_dp`, date: sale.startDate, amount: Number(sale.downPayment) || 0 },
  ...(sale.paymentPlan || [])
    .filter(p => p.isPaid && p.isRealPayment !== false)
    // Скидка и её пометка — для прибыли (moneyInProfit: скидка из прибыли)
    .map(p => ({ id: p.id, date: p.date, amount: Number(p.amount) || 0, discountAmount: p.discountAmount, discountFromProfit: p.discountFromProfit })),
];

const collected = sale => moneyIn(sale).reduce((sum, p) => sum + p.amount, 0);

// Доля прибыли в каждом полученном рубле. Убыточный договор даёт отрицательную
// наценку — так же, как в приложении (см. saleProfitMargin в src/utils.ts).
const profitMargin = (sale, paymentsOnly = false) => {
  const total = Number(sale.totalAmount) || 0;
  const profit = total - (Number(sale.buyPrice) || 0);
  if (profit === 0) return 0;
  const base = paymentsOnly ? total - (Number(sale.downPayment) || 0) : total;
  return base > 0 ? profit / base : 0;
};

// Скидка из прибыли — дословно как moneyInProfit в shared/profit.js: только у платежей
// с discountFromProfit (новые с 28.10.2026), не ниже нуля по договору, убыточный — по-старому
const moneyInProfit = (sale, money, paymentsOnly = false) => {
  if (paymentsOnly && money.id === `${sale.id}_dp`) return 0;
  const margin = profitMargin(sale, paymentsOnly);
  const base = (Number(money.amount) || 0) * margin;
  const discount = money && money.discountFromProfit ? Math.max(0, Number(money.discountAmount) || 0) : 0;
  if (!discount || margin <= 0) return base;
  const withDiscount = base + discount * margin - discount;
  const others = (paymentsOnly ? 0 : Number(sale.downPayment) || 0) + (sale.paymentPlan || [])
    .filter(p => p.isPaid && p.isRealPayment !== false && p.id !== money.id)
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  return Math.max(withDiscount, -others * margin);
};

const receivedProfit = (sale, paymentsOnly = false) =>
  moneyIn(sale).reduce((sum, p) => sum + moneyInProfit(sale, p, paymentsOnly), 0);

// Просрочка по договору на дату. Порог в 1 ₽ — против копеечных хвостов
// округления, из-за которых договор иначе висит «просроченным» на 0,03 ₽.
const overdueAmount = (sale, today) => {
  const cutoff = today || (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; })();
  let expected = Number(sale.downPayment) || 0;
  (sale.paymentPlan || []).forEach(p => {
    if (!p.isRealPayment && new Date(p.date) < cutoff) expected += Number(p.amount) || 0;
  });
  const paid = (Number(sale.totalAmount) || 0) - (Number(sale.remainingAmount) || 0);
  const overdue = Math.round((expected - paid) * 100) / 100;
  return overdue >= 1 ? overdue : 0;
};

// Остаток счёта. Порядок слагаемых тот же, что в computeAccountBalances:
// начальный остаток + взносы и платежи по договорам − расходы (кроме возвратов)
// + розница (долговой чек денег не приносит, приносят платежи по нему).
const accountBalances = (accounts, sales, expenses, retailSales = []) => {
  const balances = {};
  accounts.forEach(acc => {
    let total = Number(acc.initialBalance) || 0;
    for (const entry of acc.cashEntries || []) {
      if (entry.kind === 'IN') total += entry.amount;
      if (entry.kind === 'OUT') total -= entry.amount;
    }

    expandFundedSales(sales).filter(s => s.accountId === acc.id).forEach(s => {
      total += Number(s.downPayment) || 0;
      (s.paymentPlan || [])
        .filter(p => p.isPaid && p.isRealPayment !== false)
        .forEach(p => { total += Number(p.amount) || 0; });
    });

    total -= expenses
      .filter(e => e.accountId === acc.id && e.isRefund !== true)
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    (retailSales || []).filter(r => !r.isCancelled).forEach(r => {
      // Возврат (returnOf) уменьшает счёт на отданные покупателю деньги (refund)
      if (r.accountId === acc.id) {
        if (r.returnOf) total -= Math.max(0, Number(r.refund ?? -r.total) || 0);
        else if (!r.isCredit) total += Number(r.total) || 0;
      }
      (r.payments || []).forEach(pm => { if (pm.accountId === acc.id) total += Number(pm.amount) || 0; });
    });

    balances[acc.id] = Math.round(total * 100) / 100;
  });
  return balances;
};

module.exports = { ready, expandFundedSales, saleTouchesAccount, moneyIn, collected, profitMargin, moneyInProfit, receivedProfit, overdueAmount, accountBalances };
