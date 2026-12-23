import type { Account, AppSettings, Expense, Investor, Sale } from '../types';
import { collectionPayments, isCustomerSale } from '../shared/collections.js';
import { dateFromInput } from './saleMath';
import { transfersInPeriod } from './cashProfitLedger';
import { isMonthlyPoolReportIncome, monthlyPoolReportIncome, type ReportMonths } from './monthlyPoolReport';
import { expenseProfitSplit, getEmployeeProfitAccrued, moneyInProfit, saleProfitMargin,
    paymentManagerPercent, expectedManagerPercent, saleMoneyIn } from './utils';

export interface ReportFilters {
    accountId: string;
    period: { start: string; end: string };
}
export interface ReportData {
    customerPaymentsInPeriod: number;
    expectedManagerProfit: number;
    expectedInvestorProfit: number;
    realizedManagerProfit: number;
    realizedInvestorProfit: number;
}

/** Единая область счёта для показателей, детализации и экспорта отчётов.
 * Договоры приходят уже разбитыми по финансированию (moneySales из App).
 * Повторное разбиение здесь удвоило бы совместные договоры. */
export function scopeReportItems<T extends { accountId: string }>(items: T[], accountId: string): T[] {
    return accountId === 'ALL' ? items : items.filter(item => item.accountId === accountId);
}

export interface ReportInput {
    filters: ReportFilters; sales: Sale[]; accounts: Account[]; investors: Investor[];
    expenses: Expense[]; employees?: (Parameters<typeof getEmployeeProfitAccrued>[0] & { profitReducesManager?: boolean })[];
    appSettings: Pick<AppSettings, 'profitFromPaymentsOnly' | 'collectedWithoutDownPayment'>;
}

export function buildReportData({ filters, sales, accounts, investors, expenses, employees = [], appSettings }: ReportInput,
    months?: ReportMonths): ReportData {
    const { accountId, period } = filters;
    const profitFromPaymentsOnly = !!appSettings.profitFromPaymentsOnly;
    const startDate = dateFromInput(period.start);
    const endDate = dateFromInput(period.end);
    endDate.setHours(23, 59, 59, 999);

    const filteredSales = scopeReportItems(sales, accountId);
    const scopedExpenses = scopeReportItems(expenses, accountId);

    const accountById = new Map(accounts.map(a => [a.id, a]));
    let customerPaymentsInPeriod = 0;
    const investorIds = new Set(investors.map(i => i.id));
    filteredSales.forEach(sale => {
        if (!isCustomerSale(sale, investorIds)) return;
        const allPayments = collectionPayments(sale, appSettings.collectedWithoutDownPayment);
        allPayments.forEach(p => {
            const paymentDate = dateFromInput(p.date);
            if (paymentDate >= startDate && paymentDate <= endDate) {
                customerPaymentsInPeriod += p.amount;
            }
        });
    });

    let expectedManagerProfit = 0;
    let expectedInvestorProfit = 0;
    filteredSales
        .filter(s => (s.status === 'ACTIVE' || s.status === 'COMPLETED') && s.buyPrice > 0)
        .forEach(sale => {
            const saleProfit = sale.totalAmount - sale.buyPrice;
            if (saleProfit <= 0) return;
            const account = accountById.get(sale.accountId);
            // Полученное — по составу на момент платежа, остаток — по текущему составу
            const split = (profit: number, managerPct: number) => {
              expectedManagerProfit += profit * managerPct / 100;
              expectedInvestorProfit += profit * (100 - managerPct) / 100;
            };
            saleMoneyIn(sale).forEach(p => {
              if (p.amount > 0) split(moneyInProfit(sale, p, profitFromPaymentsOnly), paymentManagerPercent(account, investors, sale, p));
            });
            split((sale.remainingAmount || 0) * saleProfitMargin(sale, profitFromPaymentsOnly), expectedManagerPercent(account, investors, sale));
        });

    let realizedManagerProfit = 0;
    let realizedInvestorProfit = 0;
    filteredSales.forEach(sale => {
        if (sale.buyPrice <= 0 || sale.totalAmount <= sale.buyPrice) return;
        const account = accountById.get(sale.accountId);
        const paymentsInPeriod = saleMoneyIn(sale)
            .filter(p => { const d = dateFromInput(p.date); return d >= startDate && d <= endDate; });

        paymentsInPeriod.forEach(p => {
            if(isMonthlyPoolReportIncome(account,sale,p.date))return;
            const profitFromPayment = moneyInProfit(sale, p, profitFromPaymentsOnly);
            const managerPct = paymentManagerPercent(account, investors, sale, p) / 100;
            realizedManagerProfit += profitFromPayment * managerPct;
            realizedInvestorProfit += profitFromPayment * (1 - managerPct);
        });
    });

    const monthlyIncome=monthlyPoolReportIncome({accounts,investors,sales:filteredSales,expenses:scopedExpenses,period,accountId,profitFromPaymentsOnly,months});
    realizedManagerProfit+=monthlyIncome.manager;
    realizedInvestorProfit+=monthlyIncome.investor;
    for (const account of accounts) {
      if (accountId !== 'ALL' && accountId !== account.id) continue;
      for (const r of transfersInPeriod(account,period)) {
        realizedManagerProfit -= r.amount;
        realizedInvestorProfit += r.amount;
      }
    }

    // Расходы, списанные из прибыли, уменьшают её у обеих сторон.
    // Общий расход с флагом fromProfit делится по долям счёта, а «Моя выплата»
    // с пометкой «Из Прибыли» уменьшает только долю менеджера.
    scopedExpenses
      .filter(e => { const d = dateFromInput(e.date); return d >= startDate && d <= endDate; })
      .forEach(e => {
        const account = accountById.get(e.accountId);
        // Единый расчёт для всех экранов: «Из моей прибыли» инвесторов не касается
        const split = expenseProfitSplit(e, account, investors);
        realizedManagerProfit -= split.manager;
        realizedInvestorProfit -= split.investorsTotal;
      });

    // Премия сотрудников уменьшает прибыль. Кого именно — зависит от настройки:
    //  MANAGER — расход менеджера, целиком с его доли, инвесторы не затрагиваются;
    //  SHARED  — расход общего дела: считается от всей прибыли и ложится на всех
    //            по их долям, то есть инвесторы тоже несут свою часть.
    // Учитываем только тех, у кого включено «сразу уменьшать прибыль» — у остальных
    // она изменится лишь в момент фактической выплаты зарплаты (обычным расходом).
    employees
      .filter(emp => Number(emp.profitPercentage) > 0 && emp.profitReducesManager !== false)
      .forEach(emp => {
        const scopedSales = filteredSales;
        const range = { start: startDate, end: endDate };
        const total = getEmployeeProfitAccrued(emp, scopedSales, accounts, investors, range, profitFromPaymentsOnly);
        if (emp.profitSource === 'SHARED') {
          // Доля менеджера в этом расходе — это та же премия, посчитанная «из доли
          // менеджера»: Σ(прибыль × доля_менеджера × процент). Остальное несут инвесторы.
          const managerPart = getEmployeeProfitAccrued(
            { ...emp, profitSource: 'MANAGER' }, scopedSales, accounts, investors, range, profitFromPaymentsOnly
          );
          realizedManagerProfit -= managerPart;
          realizedInvestorProfit -= (total - managerPart);
        } else {
          realizedManagerProfit -= total;
        }
      });

    return { customerPaymentsInPeriod, expectedManagerProfit, expectedInvestorProfit, realizedManagerProfit, realizedInvestorProfit };
}
