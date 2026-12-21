import type { Account, Expense, Sale } from '../types';

export function isInvestorDeposit(sale: Sale, account: Account, investorId: string): boolean {
  if (sale.accountId !== account.id) return false;
  if (account.type === 'POOL') {
    // В пуле название и счёт общие. Пополнение из «Прихода» хранит прямой ID,
    // начальный взнос, повторный вход и импорт — system_deposit_<ID>.
    return sale.type === 'CASH'
      && (sale.customerId === investorId || sale.customerId === `system_deposit_${investorId}`);
  }
  // На отдельных счетах встречаются старые депозиты без привязки к участнику.
  return String(sale.customerId || '').startsWith('system_deposit')
    || sale.productName === 'Начальный депозит' || sale.productName === 'Депозит инвестора';
}

const payoutCategories = ['Выплата инвестора', 'Выплата инвестору', 'Investment Return'];

export function isInvestorPayout(expense: Expense, account: Account, investorId: string): boolean {
  if (expense.accountId !== account.id) return false;
  if (account.type === 'POOL' && !expense.investorId) return false;
  if (expense.investorId && expense.investorId !== investorId) return false;
  return payoutCategories.includes(expense.category) || !!(expense.investorId && expense.payoutType);
}
