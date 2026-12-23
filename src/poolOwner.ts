import type { Account, Customer, Expense, Investor, PoolMonthReport, Sale } from '../types';
import { getCapitalShares, getInvestorAmountAt, isPoolMemberActiveAt, poolTime } from '../shared/profit.js';
import { cashProfitLedgers } from './cashProfitLedger';
import { payoutAvailability, type PoolPayoutSnapshot } from './payoutAvailability';

export const roundMoney = (n: number) => Math.round(n * 100) / 100;

// Архив хранится отдельно от операций кассы. В книге указан месяц без даты выплаты.
export function ownerPayoutArchive(account: Account, investor: Investor) {
  const archive = investor.ownerPayoutArchive;
  if (!investor.isOwner || !archive || archive.accountId !== account.id ||
      investor.userId !== account.userId || !account.poolMemberIds?.includes(investor.id) ||
      !Array.isArray(archive.months) || !archive.months.length) return null;
  const seen = new Set<string>();
  let cents = 0;
  for (const row of archive.months) {
    if (!row || typeof row.month !== 'string' || !/^20\d\d-(0[1-9]|1[0-2])$/.test(row.month) ||
        seen.has(row.month) || !Number.isFinite(row.amount) || row.amount <= 0 ||
        roundMoney(row.amount) !== row.amount) return null;
    seen.add(row.month);
    cents += Math.round(row.amount * 100);
    if (!Number.isSafeInteger(cents)) return null;
  }
  return { total: cents / 100, months: [...archive.months].sort((a, b) => b.month.localeCompare(a.month)) };
}

export function ownerSummary(pool: PoolPayoutSnapshot, investor: Investor, now = Date.now()) {
  const personal = pool.balances.investors[investor.id],
    manager = pool.balances.manager;
  const { account, investors } = pool;
  const payout = payoutAvailability({
    account,
    investor,
    accounts: [account],
    investors,
    sales: [],
    expenses: [],
    pool,
    includeManagement: true,
    date: now,
  });
  return {
    capital: isPoolMemberActiveAt(investor, now) ? getInvestorAmountAt(investor, now) : 0,
    share:
      getCapitalShares(account, investors, now).find((row) => row.investor.id === investor.id)?.percentage ?? 0,
    earned: roundMoney(personal.earned + manager.earned),
    paid: roundMoney(personal.paid + manager.paid),
    reinvested: roundMoney(personal.reinvested + manager.reinvested),
    available: roundMoney(personal.available + manager.available),
    withdrawable: payout.profitAvailable,
  };
}

export function ownerMonth(report: PoolMonthReport, id: string) {
  const personal = report.allocations.find((row) => row.id === id)?.amount ?? 0;
  const management = report.allocations.find((row) => row.id === '__manager__')?.amount ?? 0;
  return { personal, management, total: roundMoney(personal + management), report };
}

export const filters = {
  all: 'Все',
  profit: 'Прибыль',
  payout: 'Выплаты',
  capital: 'Вложения',
  reinvest: 'Реинвестирование',
};
export type OwnerFilter = keyof typeof filters;
export type OwnerEvent = {
  id: string;
  date: string;
  title: string;
  amount: number;
  kind: Exclude<OwnerFilter, 'all'>;
  report?: PoolMonthReport;
  note?: string;
};

export function ownerHistory(
  pool: PoolPayoutSnapshot,
  investor: Investor,
  sales: Sale[],
  expenses: Expense[],
  customers: Customer[]
) {
  const { account, investors } = pool;
  const rows: OwnerEvent[] = [];
  const transfers = new Map(
    account.poolAccounting!.reinvestments.filter((r) => r.investorId === investor.id).map((r) => [r.id, r])
  );
  const capitalSources = new Set<string>();
  for (const period of investor.investmentPeriods?.length ? investor.investmentPeriods : [investor]) {
    const changes = 'capitalChanges' in period ? period.capitalChanges || [] : [];
    const opening = roundMoney(period.initialAmount - changes.reduce((sum, c) => sum + c.delta, 0));
    if (opening)
      rows.push({
        id: 'start:' + period.joinedDate,
        date: period.joinedDate,
        title: 'Вклад при входе',
        amount: opening,
        kind: 'capital',
      });
    for (const change of changes) {
      if (change.sourceId) {
        if (transfers.has(change.sourceId)) continue;
        capitalSources.add(change.sourceId);
      }
      const returned =
        change.delta < 0 &&
        expenses.some(
          (e) => e.accountId === account.id && e.id === change.sourceId && e.payoutType === 'INVESTMENT'
        );
      rows.push({
        id: change.id,
        date: change.date,
        amount: change.delta,
        kind: returned ? 'payout' : 'capital',
        title: returned ? 'Возврат вложений' : change.delta > 0 ? 'Пополнение' : 'Уменьшение капитала',
      });
    }
  }
  for (const r of transfers.values())
    rows.push({
      id: r.id,
      date: r.date,
      title: 'Прибыль в капитал',
      amount: r.amount,
      kind: 'reinvest',
      note: r.month ? 'Автоматически' : 'Вручную',
    });
  for (const report of pool.reports) {
    const { total, personal, management } = ownerMonth(report, investor.id);
    if (personal || management)
      rows.push({
        id: 'month:' + report.month,
        date: report.date,
        title: 'Прибыль за месяц',
        amount: total,
        kind: 'profit',
        report,
        note: report.status === 'CLOSED' ? undefined : 'Предварительно',
      });
  }
  // Берём из кассы старые начисления и личные договоры вне месячного распределения.
  const ledger = cashProfitLedgers({
    accountId: account.id,
    accounts: [account],
    investors,
    sales,
    expenses,
    customers,
    period: { start: '', end: '' },
  });
  for (const source of [ledger.investors.get(investor.id), ledger.manager]) {
    for (const row of source?.accruals || [])
      if (!row.month && row.amount) {
        rows.push({
          id: row.id,
          date: row.date,
          title: row.kind === 'transfer' ? row.title : source === ledger.manager ? 'За управление' : 'Доход с вложений',
          amount: row.amount,
          kind: 'profit',
          note: row.kind === 'transfer' ? row.investorName : row.productName,
        });
      }
    for (const row of source?.expenses || [])
      if (row.kind === 'reinvestment' && source === ledger.manager && row.investorId !== investor.id) {
        rows.push({id:row.id, date:row.date, title:row.title, note:row.investorName, kind:'reinvest', amount:-row.amount});
      } else if (row.kind === 'other' && !row.includedInAccruals) {
        rows.push({ id: row.id, date: row.date, title: row.title, kind: 'profit', amount: -row.amount });
      }
  }
  // Две записи одной выплаты владельцу показываем вместе, остальные расходы не объединяем.
  const combined = new Map<string, OwnerEvent>();
  for (const e of expenses) {
    if (e.accountId !== account.id || poolTime(e.date) > Date.now()) continue;
    const mine = e.investorId === investor.id;
    if (mine && e.payoutType === 'INVESTMENT' && !capitalSources.has(e.id)) {
      rows.push({ id: e.id, date: e.date, title: 'Возврат вложений', kind: 'payout', amount: -e.amount });
    }
    const manager = e.category === 'Моя выплата' && e.managerPayoutSource !== 'CAPITAL';
    if (!manager && !(mine && e.payoutType === 'PROFIT')) continue;
    const request = /^owner_(?:manager|investor)_(.+)$/.exec(e.id)?.[1];
    const previous = request && combined.get(request);
    if (previous) {
      previous.amount = roundMoney(previous.amount - e.amount);
      previous.note = 'Вложения и управление';
    } else {
      const item: OwnerEvent = {
        id: e.id,
        date: e.date,
        title: 'Выплата прибыли',
        amount: -e.amount,
        kind: 'payout',
        note: manager ? 'За управление' : 'С вложений',
      };
      if (request) combined.set(request, item);
      rows.push(item);
    }
  }
  return rows.sort((a, b) => poolTime(b.date) - poolTime(a.date));
}
