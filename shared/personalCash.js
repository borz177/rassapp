import { realAccountType } from './accountInvestment.js';
import { moneyInProfit, poolTime } from './profit.js';

export const isPersonalCashAccount = a => !!a && ['MAIN', 'CUSTOM'].includes(a.type)
  && ['MAIN', 'CUSTOM'].includes(realAccountType(a)) && !a.poolAccounting && !a.isArchived;

const cents = n => Math.round(n * 100);

// Перевод меняет только размещение денег. Капитализация меняет только
// назначение уже полученной прибыли. Источники начислений остаются прежними.
export function personalProfitLimit(account, sales, expenses, paymentsOnly, now = Date.now()) {
  let earned = 0;
  for (const sale of sales) {
    if (sale.accountId !== account.id || !(sale.buyPrice > 0) || sale.totalAmount <= sale.buyPrice) continue;
    const payments = [{ id: sale.id + '_dp', date: sale.startDate, amount: sale.downPayment },
      ...(sale.paymentPlan || []).filter(p => p.isPaid && p.isRealPayment !== false)];
    for (const payment of payments) {
      if (poolTime(payment.date) <= now && (payment.amount > 0 || payment.discountAmount > 0))
        earned += moneyInProfit(sale, payment, paymentsOnly);
    }
  }
  let deducted = 0;
  for (const e of expenses) {
    if (e.accountId !== account.id || e.payoutType === 'INVESTMENT' || (e.payoutType === 'PROFIT' && e.investorId)) continue;
    if (e.category === 'Моя выплата' ? e.managerPayoutSource !== 'CAPITAL' : e.fromProfit)
      deducted += cents(e.amount);
  }
  return Math.max(0, cents(earned) - deducted - (account.cashEntries || [])
    .reduce((n, r) => n + (r.kind === 'REINVEST' ? cents(r.amount) : 0), 0)) / 100;
}
