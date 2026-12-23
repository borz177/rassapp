import { isMonthlyPool, poolMonthlyReports } from '../shared/profit.js';
import { cashProfitLedgers, transfersInPeriod } from './cashProfitLedger';
import { isMonthlyPoolReportIncome } from './monthlyPoolReport';
import { buildReportData, scopeReportItems, type ReportInput } from './reportData';
import { dateFromInput } from './saleMath';
import {
  expectedManagerPercent, expectedProfitShares, getAccountShares, getManagerSharePercent,
  isAccountForInvestor, moneyInProfit, paymentManagerPercent, paymentProfitShares, saleMoneyIn, saleProfitMargin,
} from './utils';

type MonthlyIncome = ReturnType<typeof cashProfitLedgers> | null;

/** Проходим платежи один раз. Доли всех участников уже возвращаются вместе.
 * Для совместной закупки складываем суммы частей, а сам договор считаем один раз. */
function investorBreakdown({ filters, investors, accounts, sales, appSettings }: ReportInput, monthly: MonthlyIncome) {
  if (filters.accountId !== 'ALL' || investors.length < 2) return [];
  const start = dateFromInput(filters.period.start);
  const end = dateFromInput(filters.period.end);
  end.setHours(23, 59, 59, 999);
  const paymentsOnly = !!appSettings.profitFromPaymentsOnly;
  const total = investors.reduce((sum, i) => sum + i.initialAmount, 0);
  const rows = investors.map(inv => ({
    inv, ids: new Set<string>(), expectedProfit: 0, realizedProfit: 0,
    share: total > 0 ? Math.round(inv.initialAmount / total * 100) : 0,
  }));
  const pools = new Map(accounts.map(account => {
    const members = new Map(rows.filter(({ inv }) =>
      isAccountForInvestor(account, inv.id) || account.partners?.includes(inv.id)
    ).map(row => [row.inv.id, row]));
    return [account.id, { account, members }];
  }));
  for (const sale of sales) {
    if (sale.status !== 'ACTIVE' && sale.status !== 'COMPLETED') continue;
    const pool = pools.get(sale.accountId);
    if (!pool?.members.size) continue;
    const { account, members } = pool;
    for (const row of members.values()) row.ids.add(sale.id);
    if (sale.buyPrice <= 0 || sale.totalAmount <= sale.buyPrice) continue;
    for (const p of saleMoneyIn(sale)) {
      const date = dateFromInput(p.date);
      const realized = date >= start && date <= end && !isMonthlyPoolReportIncome(account, sale, p.date);
      if (!realized && !(p.amount > 0)) continue;
      const profit = moneyInProfit(sale, p, paymentsOnly);
      for (const { investor, percentage } of paymentProfitShares(account, investors, sale, p)) {
        const row = members.get(investor.id);
        if (!row) continue;
        if (p.amount > 0) row.expectedProfit += profit * percentage / 100;
        if (realized) row.realizedProfit += profit * (percentage / 100);
      }
    }
    const future = (sale.remainingAmount || 0) * saleProfitMargin(sale, paymentsOnly);
    if (future) for (const { investor, percentage } of expectedProfitShares(account, investors, sale)) {
      const row = members.get(investor.id);
      if (row) row.expectedProfit += future * percentage / 100;
    }
  }
  for (const {account, members} of pools.values()) for (const r of transfersInPeriod(account, filters.period)) {
    const recipient = members.get(r.investorId);
    if (recipient) recipient.realizedProfit += r.amount;
  }
  return rows.map(({ inv, ids, share, expectedProfit, realizedProfit }) => {
    // Только месячные начисления. Старые и исключённые договоры уже учтены выше.
    realizedProfit += monthly?.investors.get(inv.id)?.accruals
      .filter(row => !!row.month).reduce((sum, row) => sum + row.amount, 0) || 0;
    const { id, name, initialAmount, profitPercentage } = inv;
    return { inv: { id, name, initialAmount, profitPercentage }, share, expectedProfit, realizedProfit, salesCount: ids.size };
  });
}

/** Один снимок данных для итогов, разбивки и выгрузки. Срок жизни — один запрос. */
export function buildReportSnapshot(input: ReportInput) {
  const { accounts, investors, filters, appSettings } = input;
  const sales = scopeReportItems(input.sales, filters.accountId);
  const expenses = scopeReportItems(input.expenses, filters.accountId);
  const scoped = { ...input, sales, expenses };
  const profitFromPaymentsOnly = !!appSettings.profitFromPaymentsOnly;
  const now = Date.now();
  const reportMonths = new Map<string, ReturnType<typeof poolMonthlyReports>>();
  for (const account of accounts) {
    if (!isMonthlyPool(account) || (filters.accountId !== 'ALL' && filters.accountId !== account.id)) continue;
    reportMonths.set(account.id, poolMonthlyReports(account, investors, sales, expenses, now, profitFromPaymentsOnly));
  }
  const monthly = reportMonths.size && (filters.accountId !== 'ALL' || investors.length > 1)
    ? cashProfitLedgers({
        accounts, investors, customers: [], period: filters.period, accountId: filters.accountId,
        sales: sales.filter(s => reportMonths.has(s.accountId)),
        expenses: expenses.filter(e => reportMonths.has(e.accountId)), profitFromPaymentsOnly, reportMonths,
      })
    : null;
  return {
    data: buildReportData(scoped, reportMonths),
    investors: investorBreakdown(scoped, monthly),
    pool: poolDistribution(scoped, monthly),
  };
}
export type ReportSnapshot = ReturnType<typeof buildReportSnapshot>;

function poolDistribution({ filters, accounts, sales, investors, appSettings }: ReportInput, monthlyIncome: MonthlyIncome) {
  const profitFromPaymentsOnly = !!appSettings.profitFromPaymentsOnly;
  if (filters.accountId === 'ALL') return null;
  const account = accounts.find(a => a.id === filters.accountId);
  if (!account || account.type !== 'POOL') return null;

  const startDate = dateFromInput(filters.period.start);
  const endDate = dateFromInput(filters.period.end);
  endDate.setHours(23, 59, 59, 999);

  type Row = { label: string; isManager: boolean; sharePercent: number; received: number; expected: number };
  const rows = new Map<string, Row>();
  const MGR = '__mgr__';

  const ensure = (key: string, init: () => Row) => {
    if (!rows.has(key)) rows.set(key, init());
    return rows.get(key)!;
  };

  const accountSales = sales.filter(s =>
    s.accountId === account.id && s.buyPrice > 0 && s.totalAmount > s.buyPrice
  );

  accountSales.forEach(sale => {
    const profitMargin = saleProfitMargin(sale, profitFromPaymentsOnly);
    const allPayments = saleMoneyIn(sale);
    allPayments.forEach(p => {
      if (p.amount <= 0) return;
      const pDate = dateFromInput(p.date);
      if (pDate < startDate || pDate > endDate) return;
      const profitFromPayment = moneyInProfit(sale, p, profitFromPaymentsOnly);
      const mgrPct = paymentManagerPercent(account, investors, sale, p) / 100;
      ensure(MGR, () => ({ label: 'Управляющий', isManager: true, sharePercent: getManagerSharePercent(account, investors), received: 0, expected: 0 })).received += profitFromPayment * mgrPct;
      paymentProfitShares(account, investors, sale, p).forEach(({ investor, percentage }) => {
        ensure(investor.id, () => ({ label: investor.name, isManager: false, sharePercent: percentage, received: 0, expected: 0 })).received += profitFromPayment * (percentage / 100);
      });
    });
    if ((sale.status === 'ACTIVE' || sale.status === 'DRAFT') && sale.remainingAmount > 0) {
      const gross = sale.remainingAmount * profitMargin;
      const mgrPct = expectedManagerPercent(account, investors, sale) / 100;
      ensure(MGR, () => ({ label: 'Управляющий', isManager: true, sharePercent: getManagerSharePercent(account, investors), received: 0, expected: 0 })).expected += gross * mgrPct;
      expectedProfitShares(account, investors, sale).forEach(({ investor, percentage }) => {
        ensure(investor.id, () => ({ label: investor.name, isManager: false, sharePercent: percentage, received: 0, expected: 0 })).expected += gross * (percentage / 100);
      });
    }
  });

  if(isMonthlyPool(account)&&monthlyIncome){
    ensure(MGR,()=>({label:'Управляющий',isManager:true,sharePercent:getManagerSharePercent(account,investors),received:0,expected:0}));
    for(const id of account.poolMemberIds||[]){const investor=investors.find(i=>i.id===id);if(investor)
      ensure(id,()=>({label:investor.name,isManager:false,sharePercent:0,received:0,expected:0}));}
    for(const [id,row]of rows)row.received=id===MGR?monthlyIncome.manager.received:monthlyIncome.investors.get(id)?.received||0;
  }
  if (rows.size === 0) return null;

  // Обновляем sharePercent до актуальных (текущих) долей — ensure() мог записать
  // историческое значение из первого попавшегося платежа, а не нынешнее.
  const MGR_ROW = rows.get(MGR);
  if (MGR_ROW) MGR_ROW.sharePercent = getManagerSharePercent(account, investors);
  getAccountShares(account, investors).forEach(({ investor, percentage }) => {
    const row = rows.get(investor.id);
    if (row) row.sharePercent = percentage;
  });

  const list = Array.from(rows, ([id, row]) => ({ ...row, id })).sort((a, b) => Number(b.isManager) - Number(a.isManager));
  const totalReceived = list.reduce((s, r) => s + r.received, 0);
  const totalExpected = list.reduce((s, r) => s + r.expected, 0);
  return { account: { name: account.name }, rows: list, totalReceived, totalExpected };
}
