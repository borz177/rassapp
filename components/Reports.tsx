import React, { useMemo, useState } from 'react';
import { Download, Printer, Building2 } from 'lucide-react';
import { dateFromInput, toInputDate } from '../src/saleMath';
import { scopeReportItems, type ReportFilters, type ReportInput } from '../src/reportData';
import { useReportSnapshot } from '../src/hooks/useReportSnapshot';
import { useProgressiveList } from '../src/hooks/useProgressiveList';
import Sheet from './Sheet';
import GlassSheet from './GlassSheet';
import { useModeOrder } from '../src/modeOrder';
import SwapModesButton from './SwapModesButton';
import TabPill from './TabPill';
import ShopReportBody from './ShopReportBody';
import { collectionPayments, isCustomerSale } from '../shared/collections.js';
import { POOL_PANEL_CLASS } from '../src/investorPalette';
import { ICONS } from '../constants';
import { Investor, AppSettings, Sale, Expense, Account, Customer, RetailSale as RetailSaleType, Product, StockMovement} from '../types';
import { formatCurrency, getAccountShares, escapeHtml, calculateSaleOverdue, addMonthsClamped } from '../src/utils';
import { openPrintPreview } from './PrintPreview';
import {
    PieChart, Pie, Cell, ResponsiveContainer, Tooltip,
    BarChart, Bar, XAxis, YAxis, CartesianGrid, Legend,
    AreaChart, Area
} from 'recharts';

interface ReportsProps {
    canExport?:boolean;
    investors: Investor[];
    filters: ReportFilters;
    onFiltersChange: React.Dispatch<React.SetStateAction<ReportFilters>>;
    employees: ReportInput['employees'];
    appSettings: AppSettings;
    sales: Sale[];
    expenses: Expense[];
    accounts: Account[];
    customers: Customer[];
    /** Розничные чеки, товары и движения — для вкладки «Наличные». Пусто, когда магазин выключен. */
    retailSales?: RetailSaleType[];
    stockMovements?: StockMovement[];
    products?: Product[];
    showShop?: boolean;
}

type PeriodPreset = 'today' | 'week' | 'month' | 'lastMonth' | 'quarter' | 'year' | 'all';

const PRESET_LABELS: Record<PeriodPreset, string> = {
    today: 'Сегодня', week: '7 дней', month: 'Месяц',
    lastMonth: 'Пр. месяц', quarter: 'Квартал', year: 'Год', all: 'Всё время',
};

function getPeriodDates(preset: PeriodPreset): { start: string; end: string } {
    const today = new Date();
    const fmt = toInputDate;
    const todayStr = fmt(today);
    switch (preset) {
        case 'today': return { start: todayStr, end: todayStr };
        case 'week': { const d = new Date(today); d.setDate(today.getDate() - 7); return { start: fmt(d), end: todayStr }; }
        case 'month': return { start: fmt(new Date(today.getFullYear(), today.getMonth(), 1)), end: todayStr };
        case 'lastMonth': {
            const s = new Date(today.getFullYear(), today.getMonth() - 1, 1);
            const e = new Date(today.getFullYear(), today.getMonth(), 0);
            return { start: fmt(s), end: fmt(e) };
        }
        case 'quarter': { return { start: fmt(addMonthsClamped(today, -3)), end: todayStr }; }
        case 'year': { const d = new Date(today); d.setFullYear(today.getFullYear() - 1); return { start: fmt(d), end: todayStr }; }
        case 'all': return { start: '2020-01-01', end: todayStr };
    }
}

const MONTH_NAMES = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];

// Суммы — нейтральные, акцент один для действий и графиков.
const REPORT_PALETTE = {
    text: 'text-slate-800 dark:text-white',
    bg: 'bg-slate-100 dark:bg-slate-700',
};
const REPORT_PROGRESS_CLASS = 'bg-blue-500';

interface KpiCardProps {
    icon: React.ReactNode; label: string; value: string; badge: string;
    subtext?: string; onClick?: () => void;
}
const KpiCard: React.FC<KpiCardProps> = ({ icon, label, value, badge, subtext, onClick }) => {
    const Tag = onClick ? 'button' : 'div';
    // «12 049 971 ₽» — знак рубля отдельно, мелким серым, как на плитках Главной
    const cur = /^(.*\S)\s*₽$/.exec(value);
    return (
        <Tag type={onClick ? 'button' : undefined} onClick={onClick} aria-label={onClick ? `${label}: как считается` : undefined}
            style={{ '--dot': '#3b82f6' } as React.CSSProperties}
            className={`app-card rep-kpi group w-full text-left bg-white/90 dark:bg-slate-800/90 backdrop-blur-sm p-5 rounded-2xl shadow-sm hover:shadow-xl transition-all duration-300 border border-slate-100 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 hover:-translate-y-1 ${onClick ? 'cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500' : ''}`}>
            <div className="flex items-center justify-between mb-3">
                <div className="rep-kpi-icon p-2.5 bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-300 rounded-xl">{icon}</div>
                <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">{badge}</span>
            </div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1 leading-tight">{label}</p>
            <p className="rep-kpi-value text-xl font-bold text-slate-800 dark:text-white tabular-nums leading-tight">{cur ? <>{cur[1]}<span className="rep-kpi-cur text-sm text-slate-400 ml-1 font-bold">₽</span></> : value}</p>
            {subtext && <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">{subtext}</p>}
        </Tag>
    );
};

interface ProgressRowProps {
    label: string; realized: number; expected: number;
    showCents?: boolean;
}
const ProgressRow: React.FC<ProgressRowProps> = ({ label, realized, expected, showCents }) => {
    const pct = expected > 0 ? Math.min(Math.round((realized / expected) * 100), 100) : 0;
    const barColor = REPORT_PROGRESS_CLASS;
    const textColor = REPORT_PALETTE.text;
    return (
        <div>
            <div className="flex justify-between items-center mb-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">{label}</span>
                <div className="flex items-center gap-2 text-xs">
                    <span className="font-medium text-slate-800 dark:text-white tabular-nums">{formatCurrency(realized, showCents)} ₽</span>
                    <span className="text-slate-300 dark:text-slate-600">/</span>
                    <span className="text-slate-800 dark:text-white tabular-nums">{formatCurrency(expected, showCents)} ₽</span>
                    <span className={`font-bold ${textColor}`}>{pct}%</span>
                </div>
            </div>
            <div className="h-2 bg-slate-100 dark:bg-slate-700 rounded-full overflow-hidden">
                <div className={`h-full ${barColor} rounded-full transition-all duration-700`} style={{ width: `${pct}%` }}></div>
            </div>
        </div>
    );
};

const Reports: React.FC<ReportsProps> = ({
    canExport=true, investors, filters, onFiltersChange, employees, appSettings,
    sales: allSales = [], expenses: allExpenses = [], accounts = [], customers = [],
    retailSales = [], products = [], stockMovements = [], showShop = false
}) => {
    // Рассрочка и магазин считаются по разным данным: договоры с графиком против
    // розничных чеков. Смешивать их в одном отчёте нельзя — выручка сложилась бы,
    // а маржа и средний чек потеряли смысл. Поэтому вкладки, а не общий свод.
    const [modeOrder, swapModeOrder] = useModeOrder();
    // Отчёт открывается на той вкладке, что стоит первой
    const [reportTab, setReportTab] = useState<'installments' | 'shop'>(() => modeOrder[0] === 'cash' ? 'shop' : 'installments');
    const isShopTab = showShop && reportTab === 'shop';
    const sales = useMemo(() => isShopTab ? [] : scopeReportItems(allSales, filters.accountId), [allSales, filters.accountId, isShopTab]);
    const expenses = useMemo(() => isShopTab ? [] : scopeReportItems(allExpenses, filters.accountId), [allExpenses, filters.accountId, isShopTab]);
    const scopedRetailSales = useMemo(() => isShopTab ? scopeReportItems(retailSales, filters.accountId) : [], [retailSales, filters.accountId, isShopTab]);
    // Прибыль только с платежей графика: первый взнос её не несёт (см. saleProfitMargin)
    const profitFromPaymentsOnly = !!appSettings?.profitFromPaymentsOnly;
    const collectionNote = appSettings.collectedWithoutDownPayment ? 'Без первых взносов' : undefined;
    const customerSales = useMemo(() => {
      const investorIds = new Set(investors.map(i => i.id));
      return sales.filter(s => isCustomerSale(s, investorIds));
    }, [sales, investors]);
    const request = useMemo<ReportInput | null>(() => isShopTab ? null : ({
        sales, expenses, accounts, investors, filters,
        employees: employees?.map(({ id, profitPercentage, profitReducesManager, profitBase, profitSource, profitSince }) =>
            ({ id, profitPercentage, profitReducesManager, profitBase, profitSource, profitSince })),
        appSettings: { profitFromPaymentsOnly, collectedWithoutDownPayment: appSettings.collectedWithoutDownPayment },
    }), [isShopTab, sales, expenses, accounts, investors, filters, employees, profitFromPaymentsOnly, appSettings.collectedWithoutDownPayment]);
    const { snapshot, retry } = useReportSnapshot(request);
    const data = snapshot?.data ?? {
        customerPaymentsInPeriod: 0, expectedManagerProfit: 0, expectedInvestorProfit: 0,
        realizedManagerProfit: 0, realizedInvestorProfit: 0,
    };
    const accurateInvestorBreakdown = snapshot?.investors ?? [];
    const totalInvestment = useMemo(() => investors.reduce((sum, i) => sum + i.initialAmount, 0), [investors]);
    const poolDistribution = snapshot?.pool;
    const selectedAccount = accounts.find(a => a.id === filters.accountId);
    const hasInvestors = filters.accountId === 'ALL' ? investors.length > 0
        : getAccountShares(selectedAccount, investors).length > 0 || data.expectedInvestorProfit !== 0 || data.realizedInvestorProfit !== 0;
    const showInvestorBreakdown = filters.accountId === 'ALL' && investors.length > 1;

    const handlePeriodInput = (field: 'start' | 'end', value: string) => {
        onFiltersChange(prev => ({ ...prev, period: { ...prev.period, [field]: value } }));
    };
    const applyPreset = (preset: PeriodPreset) => {
        onFiltersChange(prev => ({ ...prev, period: getPeriodDates(preset) }));
    };

    // Core metrics
    const totalExpected = data.expectedManagerProfit + data.expectedInvestorProfit;
    const totalRealized = data.realizedManagerProfit + data.realizedInvestorProfit;
    const efficiency = totalExpected > 0 ? Math.round((totalRealized / totalExpected) * 100) : 0;
    const managerSharePct = totalRealized > 0 ? Math.round((data.realizedManagerProfit / totalRealized) * 100) : 0;
    const investorSharePct = totalRealized > 0 ? Math.round((data.realizedInvestorProfit / totalRealized) * 100) : 0;
    // Наличие одних расходов тоже даёт полноценный отчёт, даже без поступлений.

    // Payment timeline (line chart data)
    const { paymentTimeline, paymentCount } = useMemo(() => {
        const paymentIds = new Set<string>();
        const startDate = dateFromInput(filters.period.start);
        const endDate = dateFromInput(filters.period.end);
        endDate.setHours(23, 59, 59, 999);
        const diffDays = Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24));
        const useMonthly = diffDays > 90;

        const buckets: Record<string, number> = {};
        customerSales.forEach(sale => {
            const allPayments = collectionPayments(sale, appSettings.collectedWithoutDownPayment);
            allPayments.forEach(p => {
                const pDate = dateFromInput(p.date);
                if (pDate >= startDate && pDate <= endDate) {
                    if (p.amount > 0) paymentIds.add(`${sale.id}:${p.id}`);
                    const key = useMonthly
                        ? `${pDate.getFullYear()}-${String(pDate.getMonth() + 1).padStart(2, '0')}`
                        : toInputDate(pDate);
                    buckets[key] = (buckets[key] || 0) + p.amount;
                }
            });
        });

        const paymentTimeline = Object.entries(buckets)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, amount]) => {
                let label: string;
                if (useMonthly) {
                    const [year, month] = key.split('-');
                    label = `${MONTH_NAMES[parseInt(month) - 1]} ${year}`;
                } else {
                    label = key.substring(5).replace('-', '.');
                }
                return { label, amount, key };
            });
        return { paymentTimeline, paymentCount: paymentIds.size };
    }, [customerSales, filters, appSettings.collectedWithoutDownPayment]);

    // Expense stats
    const expenseStats = useMemo(() => {
        if (!expenses.length) return null;
        const startDate = dateFromInput(filters.period.start);
        const endDate = dateFromInput(filters.period.end);
        endDate.setHours(23, 59, 59, 999);

        const periodExpenses = (expenses as Expense[]).filter((e: Expense) => {
            const eDate = dateFromInput(e.date);
            if (!(eDate >= startDate && eDate <= endDate && !e.isRefund)) return false;
            if (filters.accountId !== 'ALL') return e.accountId === filters.accountId;
            return true;
        });
        if (!periodExpenses.length) return null;

        const payouts: Expense[] = [], other: Expense[] = [];
        for (const e of periodExpenses) {
            (e.payoutType === 'PROFIT' || e.payoutType === 'INVESTMENT' ? payouts : other).push(e);
        }
        const sum = (rows: Expense[]) => rows.reduce((total, e) => total + e.amount, 0);
        return { payouts, other, investorPayouts: sum(payouts), otherExpenses: sum(other),
            total: sum(periodExpenses), count: periodExpenses.length };
    }, [expenses, filters]);

    // Modal state
    const [activeModal, setActiveModal] = useState<'payments' | 'investor_payouts' | 'other_expenses' | null>(null);
    const [showEfficiencyInfo, setShowEfficiencyInfo] = useState(false);

    // Уход доигрывает сам лист (Sheet), стоит только снять окно
    const closeActiveModal = () => setActiveModal(null);
    const closeExportModal = () => setExportModal(null);

    // Export modal state
    const [exportModal, setExportModal] = useState<'pdf' | 'csv' | null>(null);
    const [exportOptions, setExportOptions] = useState({
        timeline: true,
        investorBreakdown: true,
        expenses: true,
        overduePayments: false,
        customerBreakdown: false,
    });
    const toggleExportOption = (key: keyof typeof exportOptions) =>
        setExportOptions((prev: typeof exportOptions) => ({ ...prev, [key]: !prev[key] }));

    // Payment detail items for modal
    const needPayments = activeModal === 'payments' || (!!exportModal && exportOptions.customerBreakdown);
    const paymentsDetail = useMemo(() => {
        if (!needPayments || !customerSales.length) return [] as { date: string; productName: string; customerId: string; amount: number; label: string }[];
        const startDate = dateFromInput(filters.period.start);
        const endDate = dateFromInput(filters.period.end);
        endDate.setHours(23, 59, 59, 999);
        const items = new Map<string, { date: string; productName: string; customerId: string; amount: number; label: string }>();
        customerSales.forEach((sale: Sale) => {
            collectionPayments(sale, appSettings.collectedWithoutDownPayment).forEach(p => {
                const pDate = dateFromInput(p.date);
                if (p.amount > 0 && pDate >= startDate && pDate <= endDate) {
                    const label = p.id === `${sale.id}_dp`
                        ? (sale.type === 'CASH' ? 'Продажа' : 'Первый взнос')
                        : 'Платёж' + (p.note ? ` · ${p.note}` : '');
                    const key = `${sale.id}:${p.id}`;
                    const existing = items.get(key);
                    if (existing) existing.amount += p.amount;
                    else items.set(key, { date: p.actualDate || p.date, productName: sale.productName, customerId: sale.customerId, amount: p.amount, label });
                }
            });
        });
        return Array.from(items.values()).sort((a, b) => b.date.localeCompare(a.date));
    }, [customerSales, filters, appSettings.collectedWithoutDownPayment, needPayments]);

    const investorPayoutsDetail = useMemo(() => {
        if (!expenseStats || activeModal !== 'investor_payouts') return [];
        const names = new Map(investors.map(i => [i.id, i.name]));
        return expenseStats.payouts.map(e => ({ ...e, investorName: names.get(e.investorId) }))
            .sort((a, b) => b.date.localeCompare(a.date));
    }, [expenseStats, investors, activeModal]);

    const otherExpensesDetail = useMemo(() => {
        if (!expenseStats || activeModal !== 'other_expenses') return [];
        return [...expenseStats.other].sort((a, b) => b.date.localeCompare(a.date));
    }, [expenseStats, activeModal]);

    const detailItems: unknown[] = !snapshot ? [] : activeModal === 'payments' ? paymentsDetail
        : activeModal === 'investor_payouts' ? investorPayoutsDetail
        : activeModal === 'other_expenses' ? otherExpensesDetail : [];
    const { visible: shownDetails, hasMore: moreDetails, sentinel: detailSentinel } = useProgressiveList(
        detailItems, 'REPORT_DETAILS', JSON.stringify([activeModal, filters]), 50,
    );

    // Overdue payments — same algorithm as calculateSaleOverdue in Contracts.tsx
    // Uses remainingAmount (not isPaid) to correctly account for partial/cash payments
    const customerById = useMemo(() => exportModal ? new Map(customers.map(c => [c.id, c])) : null, [customers, exportModal]);
    const overduePayments = useMemo(() => {
        if (!customerById) return [];
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const result: { saleId: string; productName: string; customerName: string; overdueAmount: number; missedCount: number; earliestMissedDate: string }[] = [];

        customerSales
            .filter((s: Sale) => {
                if (s.status === 'COMPLETED' || s.remainingAmount <= 0) return false;
                if (filters.accountId !== 'ALL') return s.accountId === filters.accountId;
                return true;
            })
            .forEach((sale: Sale) => {
                const overdueAmount = calculateSaleOverdue(sale, today);
                if (overdueAmount <= 0) return;

                // Считаем пропущенные месяцы (аналог overduePaymentsList в Contracts.tsx)
                const planPayments = (sale.paymentPlan || []).filter((p: any) => !p.isRealPayment);
                const sortedPlan = [...planPayments].sort((a: any, b: any) =>
                    new Date(a.date).getTime() - new Date(b.date).getTime()
                );
                const totalPaid = sale.totalAmount - sale.remainingAmount;
                let remaining = Math.max(0, totalPaid - sale.downPayment);
                let paidMonths = 0;
                for (const p of sortedPlan) {
                    if (remaining >= (p as any).amount * 0.99) { remaining -= (p as any).amount; paidMonths++; }
                    else break;
                }
                const missedList = sortedPlan.filter((p: any, idx: number) =>
                    dateFromInput(p.date) < today && idx >= paidMonths
                );

                const customer = customerById.get(sale.customerId);
                result.push({
                    saleId: sale.id,
                    productName: sale.productName,
                    customerName: customer?.name || 'Клиент',
                    overdueAmount,
                    missedCount: missedList.length,
                    earliestMissedDate: missedList[0] ? (missedList[0] as any).date.substring(0, 10) : '',
                });
            });

        // На «Все счета» части совместного договора — одна строка долга.
        const combined = new Map<string, typeof result[number]>();
        result.forEach(row => {
            const existing = combined.get(row.saleId);
            if (existing) existing.overdueAmount += row.overdueAmount;
            else combined.set(row.saleId, { ...row });
        });
        return Array.from(combined.values()).sort((a, b) => b.overdueAmount - a.overdueAmount);
    }, [customerSales, customerById, filters]);

    // Customer breakdown — group paymentsDetail by customer
    const customerBreakdown = useMemo(() => {
        if (!customerById || !exportOptions.customerBreakdown) return [];
        const map: Record<string, { customerName: string; total: number; count: number }> = {};
        paymentsDetail.forEach((item: { customerId: string; amount: number; productName: string; date: string; label: string }) => {
            if (!map[item.customerId]) {
                const customer = customerById.get(item.customerId);
                map[item.customerId] = { customerName: customer?.name || 'Клиент', total: 0, count: 0 };
            }
            map[item.customerId].total += item.amount;
            map[item.customerId].count += 1;
        });
        return Object.entries(map)
            .map(([customerId, v]) => ({ customerId, ...v }))
            .sort((a, b) => b.total - a.total);
    }, [paymentsDetail, customerById, exportOptions.customerBreakdown]);

    // Chart data
    const pieData = [
        { name: 'Моя прибыль', value: data.realizedManagerProfit, color: '#3b82f6' },
        { name: 'Прибыль инвесторов', value: data.realizedInvestorProfit, color: '#94a3b8' },
    ].filter(d => d.value > 0);

    const barData = [
        { name: 'Управляющий', Ожидается: data.expectedManagerProfit, Получено: data.realizedManagerProfit },
        { name: 'Инвесторы', Ожидается: data.expectedInvestorProfit, Получено: data.realizedInvestorProfit },
    ];

    const efficiencyLabel = efficiency >= 80 ? 'Отлично' : efficiency >= 50 ? 'Норма' : 'Низкая';

    // Закуп и продажи — договоры типа INSTALLMENT, открытые в периоде (как на дашборде)
    // Исключаем system_* и инвестор-клиентов (та же логика что totalBuyCost / installmentSalesTotal на дашборде)
    const salesStats = useMemo(() => {
        const startDate = dateFromInput(filters.period.start);
        const endDate = dateFromInput(filters.period.end);
        endDate.setHours(23, 59, 59, 999);
        const investorIds = new Set((investors as Investor[]).map((i: Investor) => i.id));
        const periodSales = (sales as Sale[]).filter((s: Sale) => {
            const sDate = dateFromInput(s.startDate);
            if (!(sDate >= startDate && sDate <= endDate)) return false;
            if (s.status === 'DEFAULTED') return false;
            if (s.customerId.startsWith('system_') || investorIds.has(s.customerId)) return false;
            if (s.type !== 'INSTALLMENT') return false;
            if (filters.accountId !== 'ALL') return s.accountId === filters.accountId;
            return true;
        });
        const totalBuyPrice = periodSales.reduce((sum: number, s: Sale) => sum + (s.buyPrice || 0), 0);
        const totalSaleAmount = periodSales.reduce((sum: number, s: Sale) => sum + s.totalAmount, 0);
        const grossProfit = totalSaleAmount - totalBuyPrice;
        return { totalBuyPrice, totalSaleAmount, grossProfit, count: new Set(periodSales.map(s => s.id)).size };
    }, [sales, investors, filters]);

    const hasData = !!snapshot && (data.customerPaymentsInPeriod !== 0 || totalExpected !== 0 || totalRealized !== 0 || salesStats.count > 0 || !!expenseStats);

    // CSV Export
    const exportCSV = (opts: typeof exportOptions) => {
        const sep = ';';
        const selectedAccountName = filters.accountId === 'ALL'
            ? 'Все счета'
            : (accounts as Account[]).find((a: Account) => a.id === filters.accountId)?.name || filters.accountId;

        const lines: string[] = [
            `Финансовый отчёт${sep}${sep}`,
            `Компания${sep}${appSettings.companyName || '—'}${sep}`,
            `Период${sep}${filters.period.start} — ${filters.period.end}${sep}`,
            `Счёт${sep}${selectedAccountName}${sep}`,
            `${sep}${sep}`,
            `ОСНОВНЫЕ ПОКАЗАТЕЛИ${sep}${sep}`,
            `Показатель${sep}Сумма (₽)${sep}`,
            `Поступления от клиентов${collectionNote ? ' (без первых взносов)' : ''}${sep}${data.customerPaymentsInPeriod.toFixed(2)}${sep}`,
            `Ожидаемая прибыль (управляющий)${sep}${data.expectedManagerProfit.toFixed(2)}${sep}`,
            `Ожидаемая прибыль (инвесторы)${sep}${data.expectedInvestorProfit.toFixed(2)}${sep}`,
            `Реализованная прибыль (управляющий)${sep}${data.realizedManagerProfit.toFixed(2)}${sep}`,
            `Реализованная прибыль (инвесторы)${sep}${data.realizedInvestorProfit.toFixed(2)}${sep}`,
            `Итого ожидается${sep}${totalExpected.toFixed(2)}${sep}`,
            `Итого реализовано${sep}${totalRealized.toFixed(2)}${sep}`,
            `Эффективность (%)${sep}${efficiency}${sep}`,
            `${sep}${sep}`,
        ];

        if (opts.timeline && paymentTimeline.length > 0) {
            lines.push(`ДИНАМИКА ПЛАТЕЖЕЙ${sep}${sep}`);
            lines.push(`Период${sep}Поступления (₽)${sep}`);
            paymentTimeline.forEach(p => lines.push(`${p.key}${sep}${p.amount.toFixed(2)}${sep}`));
            lines.push(`${sep}${sep}`);
        }

        if (opts.investorBreakdown && showInvestorBreakdown && accurateInvestorBreakdown.length > 0) {
            lines.push(`РАЗБИВКА ПО ИНВЕСТОРАМ${sep}${sep}${sep}${sep}${sep}`);
            lines.push(`Инвестор${sep}Капитал (₽)${sep}Доля капитала (%)${sep}% прибыли${sep}Ожидается (₽)${sep}Получено (₽)${sep}Контрактов${sep}`);
            accurateInvestorBreakdown.forEach(({ inv, share, expectedProfit, realizedProfit, salesCount }) => {
                lines.push(`${inv.name}${sep}${inv.initialAmount.toFixed(2)}${sep}${share}${sep}${inv.profitPercentage}${sep}${expectedProfit.toFixed(2)}${sep}${realizedProfit.toFixed(2)}${sep}${salesCount}${sep}`);
            });
            lines.push(`${sep}${sep}`);
        }

        if (opts.expenses && expenseStats) {
            lines.push(`РАСХОДЫ ЗА ПЕРИОД${sep}${sep}`);
            lines.push(`Статья${sep}Сумма (₽)${sep}`);
            lines.push(`Выплаты инвесторам${sep}${expenseStats.investorPayouts.toFixed(2)}${sep}`);
            lines.push(`Прочие расходы${sep}${expenseStats.otherExpenses.toFixed(2)}${sep}`);
            lines.push(`Итого расходов${sep}${expenseStats.total.toFixed(2)}${sep}`);
            lines.push(`${sep}${sep}`);
        }

        if (opts.overduePayments && overduePayments.length > 0) {
            lines.push(`ПРОСРОЧЕННЫЕ ПЛАТЕЖИ (на дату экспорта)${sep}${sep}${sep}${sep}`);
            lines.push(`Клиент${sep}Товар${sep}Пропущено платежей${sep}С даты${sep}Сумма долга (₽)${sep}`);
            overduePayments.forEach((p: { customerName: string; productName: string; missedCount: number; earliestMissedDate: string; overdueAmount: number }) => {
                lines.push(`${p.customerName}${sep}${p.productName}${sep}${p.missedCount}${sep}${p.earliestMissedDate}${sep}${p.overdueAmount.toFixed(2)}${sep}`);
            });
            const totalOverdue = overduePayments.reduce((s: number, p: { overdueAmount: number }) => s + p.overdueAmount, 0);
            lines.push(`Итого просрочено${sep}${sep}${sep}${sep}${totalOverdue.toFixed(2)}${sep}`);
            lines.push(`${sep}${sep}`);
        }

        if (opts.customerBreakdown && customerBreakdown.length > 0) {
            lines.push(`ДЕТАЛИЗАЦИЯ ПОСТУПЛЕНИЙ ПО КЛИЕНТАМ${sep}${sep}${sep}`);
            lines.push(`Клиент${sep}Платежей${sep}Сумма (₽)${sep}`);
            customerBreakdown.forEach((c: { customerName: string; count: number; total: number }) => {
                lines.push(`${c.customerName}${sep}${c.count}${sep}${c.total.toFixed(2)}${sep}`);
            });
            lines.push(`${sep}${sep}`);
        }

        const csv = '﻿' + lines.join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `отчёт_${filters.period.start}_${filters.period.end}.csv`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    // PDF Export (formatted print window)
    const exportPDF = (opts: typeof exportOptions) => {
        const selectedAccountName = filters.accountId === 'ALL'
            ? 'Все счета'
            : (accounts as Account[]).find((a: Account) => a.id === filters.accountId)?.name || filters.accountId;
        const fmt = (n: number) => formatCurrency(n, appSettings.showCents) + ' ₽';
        const companyName = appSettings.companyName || '';

        const investorTableHTML = opts.investorBreakdown && showInvestorBreakdown && accurateInvestorBreakdown.length > 0 ? `
            <h2>Разбивка по инвесторам</h2>
            <p class="note">Ожидаемая и полученная прибыль рассчитаны из реальных сделок каждого инвестора</p>
            <table>
                <tr><th>Инвестор</th><th>Капитал</th><th>Доля</th><th>% прибыли</th><th>Ожидается</th><th>Получено</th><th>Контрактов</th></tr>
                ${accurateInvestorBreakdown.map(({ inv, share, expectedProfit, realizedProfit, salesCount }) => `
                <tr>
                    <td><strong>${escapeHtml(inv.name)}</strong></td>
                    <td>${fmt(inv.initialAmount)}</td>
                    <td>${share}%</td>
                    <td>${inv.profitPercentage}%</td>
                    <td>${fmt(expectedProfit)}</td>
                    <td class="amount">${fmt(realizedProfit)}</td>
                    <td>${salesCount}</td>
                </tr>`).join('')}
            </table>` : '';

        const timelineHTML = opts.timeline && paymentTimeline.length > 0 ? `
            <h2>Динамика платежей</h2>
            <table>
                <tr><th>Период</th><th>Поступления</th></tr>
                ${paymentTimeline.map(p => `<tr><td>${p.label}</td><td class="amount">${fmt(p.amount)}</td></tr>`).join('')}
                <tr class="total"><td><strong>Итого</strong></td><td><strong>${fmt(data.customerPaymentsInPeriod)}</strong></td></tr>
            </table>` : '';

        const expenseHTML = opts.expenses && expenseStats ? `
            <h2>Расходы за период</h2>
            <table>
                <tr><th>Статья</th><th>Сумма</th></tr>
                <tr><td>Выплаты инвесторам</td><td>${fmt(expenseStats.investorPayouts)}</td></tr>
                <tr><td>Прочие расходы</td><td>${fmt(expenseStats.otherExpenses)}</td></tr>
                <tr class="total"><td><strong>Итого расходов</strong></td><td><strong>${fmt(expenseStats.total)}</strong></td></tr>
            </table>` : '';

        const overdueHTML = opts.overduePayments && overduePayments.length > 0 ? `
            <h2>Просроченные платежи (на дату отчёта)</h2>
            <table>
                <tr><th>Клиент</th><th>Товар</th><th>Пропущено</th><th>С даты</th><th>Сумма долга</th></tr>
                ${overduePayments.map((p: { customerName: string; productName: string; missedCount: number; earliestMissedDate: string; overdueAmount: number }) => `
                <tr>
                    <td><strong>${escapeHtml(p.customerName)}</strong></td>
                    <td>${escapeHtml(p.productName)}</td>
                    <td class="red">${p.missedCount} пл.</td>
                    <td>${p.earliestMissedDate}</td>
                    <td class="red">${fmt(p.overdueAmount)}</td>
                </tr>`).join('')}
                <tr class="total"><td colspan="4"><strong>Итого просрочено</strong></td><td class="red"><strong>${fmt(overduePayments.reduce((s: number, p: { overdueAmount: number }) => s + p.overdueAmount, 0))}</strong></td></tr>
            </table>` : '';

        const customerBreakdownHTML = opts.customerBreakdown && customerBreakdown.length > 0 ? `
            <h2>Детализация поступлений по клиентам</h2>
            <table>
                <tr><th>Клиент</th><th>Платежей</th><th>Сумма</th></tr>
                ${customerBreakdown.map((c: { customerName: string; count: number; total: number }) => `
                <tr>
                    <td><strong>${escapeHtml(c.customerName)}</strong></td>
                    <td>${c.count}</td>
                    <td class="amount">${fmt(c.total)}</td>
                </tr>`).join('')}
                <tr class="total"><td><strong>Итого</strong></td><td><strong>${customerBreakdown.reduce((s: number, c: { count: number }) => s + c.count, 0)}</strong></td><td class="amount"><strong>${fmt(data.customerPaymentsInPeriod)}</strong></td></tr>
            </table>` : '';

        const html = `<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8">
        <title>Финансовый отчёт ${filters.period.start} — ${filters.period.end}</title>
        <style>
            body { font-family: 'Arial', sans-serif; padding: 32px; color: #1e293b; font-size: 13px; }
            h1 { font-size: 22px; color: #4f46e5; margin: 0 0 2px; }
            .company { font-size: 13px; color: #6366f1; font-weight: 600; margin-bottom: 2px; }
            .subtitle { color: #64748b; font-size: 12px; margin-bottom: 20px; }
            h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; color: #4f46e5; margin: 28px 0 8px; border-bottom: 2px solid #e0e7ff; padding-bottom: 6px; }
            .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 8px; }
            .kpi { border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; background: #f8fafc; }
            .kpi-label { font-size: 10px; text-transform: uppercase; color: #94a3b8; margin-bottom: 4px; letter-spacing: 0.05em; }
            .kpi-value { font-size: 17px; font-weight: bold; color: #1e293b; }
            .kpi-sub { font-size: 10px; color: #64748b; margin-top: 2px; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
            th { background: #f1f5f9; padding: 7px 10px; text-align: left; font-size: 10px; text-transform: uppercase; color: #64748b; border-bottom: 2px solid #e2e8f0; }
            td { padding: 7px 10px; border-bottom: 1px solid #f1f5f9; }
            tr.total td { background: #f8fafc; font-weight: bold; border-top: 1px solid #e2e8f0; }
            .amount { color: #1e293b; }
            .red { color: #1e293b; }
            .note { font-size: 11px; color: #94a3b8; margin: -4px 0 8px; }
            .toolbar { display: flex; align-items: center; gap: 10px; margin-bottom: 20px; padding-bottom: 16px; border-bottom: 1px solid #e2e8f0; }
            .toolbar-title { font-size: 11px; color: #94a3b8; flex: 1; }
            .btn { padding: 7px 16px; border-radius: 8px; font-size: 12px; font-weight: 600; cursor: pointer; border: none; font-family: Arial, sans-serif; }
            .btn-print { background: #4f46e5; color: white; }
            .btn-close { background: #f1f5f9; color: #475569; }
            .btn-print:hover { background: #4338ca; }
            .btn-close:hover { background: #e2e8f0; }
            @media print { .toolbar { display: none !important; } @page { margin: 1.5cm; size: A4; } body { padding: 0; } }
        </style></head><body>
        ${companyName ? `<div class="company">${escapeHtml(companyName)}</div>` : ''}
        <h1>Финансовый отчёт</h1>
        <div class="subtitle">Период: <strong>${filters.period.start} — ${filters.period.end}</strong> · Счёт: <strong>${escapeHtml(selectedAccountName)}</strong></div>
        <h2>Ключевые показатели</h2>
        <div class="kpi-grid">
            <div class="kpi"><div class="kpi-label">Поступления</div><div class="kpi-value">${fmt(data.customerPaymentsInPeriod)}</div>${collectionNote ? `<div class="kpi-sub">${collectionNote}</div>` : ''}</div>
            <div class="kpi"><div class="kpi-label">Реализованная прибыль</div><div class="kpi-value amount">${fmt(totalRealized)}</div></div>
            <div class="kpi"><div class="kpi-label">Ожидаемая прибыль</div><div class="kpi-value">${fmt(totalExpected)}</div></div>
            <div class="kpi"><div class="kpi-label">Моя прибыль</div><div class="kpi-value amount">${fmt(data.realizedManagerProfit)}</div><div class="kpi-sub">${managerSharePct}% от общей</div></div>
            ${hasInvestors ? `<div class="kpi"><div class="kpi-label">Прибыль инвесторов</div><div class="kpi-value amount">${fmt(data.realizedInvestorProfit)}</div><div class="kpi-sub">${investorSharePct}% от общей</div></div>` : ''}
            <div class="kpi"><div class="kpi-label">Эффективность</div><div class="kpi-value amount">${efficiency}%</div><div class="kpi-sub">${efficiencyLabel}</div></div>
        </div>
        ${timelineHTML}
        ${investorTableHTML}
        ${expenseHTML}
        ${overdueHTML}
        ${customerBreakdownHTML}
        </body></html>`;

        // Просмотром поверх приложения, а не новым окном: в приложении с экрана «Домой»
        // и в APK у окна нет кнопки «назад», и выйти можно было только перезапуском.
        // Свои кнопки «Сохранить PDF» и «Закрыть» из отчёта убраны — у просмотра они есть,
        // а window.close() во фрейме не работает.
        openPrintPreview(html, { title: `Финансовый отчёт · ${filters.period.start} — ${filters.period.end}` });
    };

    return (
        <div className="reports-root min-h-screen bg-gradient-to-br from-slate-50 to-blue-50/30 dark:from-slate-900 dark:to-slate-900 pb-24 w-full">
            {/* На телефоне боковые поля уже заданы PagePush, как на странице клиентов. */}
            <div className="max-w-7xl mx-auto px-0 md:px-6 lg:px-8 py-6 space-y-6 animate-in fade-in slide-in-from-top-4 duration-500">

                {/* Header */}
                <header className="flex items-start justify-between flex-wrap gap-3">
                    <div>
                        <h2 className="text-3xl font-bold text-slate-900 dark:text-white">
                            Отчеты
                        </h2>
                        {/* Подпись про период и выгрузки относятся к рассрочке: и период,
                            и CSV/PDF собираются из договоров. На вкладке «Наличные» они
                            обещали бы не то, что выгрузится, — поэтому их там нет. */}
                        {!isShopTab && (
                        <p className="text-slate-500 dark:text-slate-400 text-sm mt-1 flex items-center gap-2">
                            <span className="w-1 h-1 bg-blue-400 rounded-full inline-block"></span>
                            {filters.accountId === 'ALL' ? 'Все счета' : selectedAccount?.name || 'Счёт недоступен'} · {filters.period.start} — {filters.period.end}
                        </p>
                        )}
                    </div>
                    <div className={`items-center gap-2 ${isShopTab ? 'hidden' : 'flex'}`}>
                        {hasData && (
                            <button type="button" onClick={()=>setShowEfficiencyInfo(true)} aria-label="Как считается эффективность"
                                className="hidden sm:block px-4 py-2 rounded-xl text-sm font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                Эффективность {efficiency}%
                            </button>
                        )}
                        {canExport&&<>                        <button
                            disabled={!snapshot}
                            onClick={() => setExportModal('csv')}
                            className="flex items-center gap-1.5 px-3.5 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 rounded-xl text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 hover:border-slate-300 dark:hover:border-slate-600 transition-all shadow-sm"
                        >
                            <Download size={15} aria-hidden="true" /> CSV
                        </button>
                        <button
                            disabled={!snapshot}
                            onClick={() => setExportModal('pdf')}
                            className="flex items-center gap-1.5 px-3.5 py-2 bg-gradient-to-r from-blue-600 to-blue-500 text-white rounded-xl text-xs font-semibold hover:shadow-lg hover:shadow-blue-200 hover:-translate-y-0.5 transition-all shadow-sm"
                        >
                            <Printer size={15} aria-hidden="true" /> PDF
                        </button></>}
                    </div>
                </header>

                {showShop && (
                  <div className="relative flex p-1 rounded-[26px] bg-white/60 dark:bg-slate-800/60 border border-white/70 dark:border-slate-700 shadow-sm">
                    <TabPill index={modeOrder.indexOf(reportTab === 'shop' ? 'cash' : 'installments')} count={2} pad={4} />
                    {modeOrder.map(m => m === 'installments' ? (
                    <button key={m} onClick={() => setReportTab('installments')}
                            className={`relative z-10 flex-1 py-3 text-sm font-bold rounded-xl transition-colors ${
                              reportTab === 'installments' ? 'text-blue-600 dark:text-blue-300' : 'text-slate-500'
                            }`}>Рассрочка</button>
                    ) : (
                    <button key={m} onClick={() => setReportTab('shop')}
                            className={`relative z-10 flex-1 py-3 text-sm font-bold rounded-xl transition-colors ${
                              reportTab === 'shop' ? 'text-blue-600 dark:text-blue-300' : 'text-slate-500'
                            }`}>Наличные</button>
                    ))}
                    {/* Между вкладками, на стыке — поверх, чтобы капля вкладок считала половины как прежде */}
                    <SwapModesButton onClick={swapModeOrder} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 !w-9 !h-9" />
                  </div>
                )}

                {/* Filters */}
                <div className="bg-white/80 dark:bg-slate-800/80 backdrop-blur-sm p-5 rounded-2xl shadow-lg border border-white/20 dark:border-slate-700/50 hover:shadow-xl transition-all duration-300 space-y-4">
                    <div className="flex items-center gap-2">
                        <span className="w-1 h-5 bg-blue-500 rounded-full"></span>
                        <h3 className="text-sm font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">Фильтры</h3>
                    </div>
                    {!isShopTab && <div className="flex flex-wrap gap-2">
                        {(Object.keys(PRESET_LABELS) as PeriodPreset[]).map(preset => {
                            const dates = getPeriodDates(preset);
                            const isActive = filters.period.start === dates.start && filters.period.end === dates.end;
                            return (
                                <button key={preset} onClick={() => applyPreset(preset)}
                                    className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all duration-200 ${isActive ? 'bg-gradient-to-r from-blue-600 to-blue-500 text-white shadow-md shadow-blue-200 dark:shadow-blue-900/30 scale-105' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600 hover:scale-105'}`}>
                                    {PRESET_LABELS[preset]}
                                </button>
                            );
                        })}
                    </div>}
                    <div className={`grid grid-cols-1 gap-4 ${isShopTab ? 'md:max-w-sm' : 'md:grid-cols-3'}`}>
                        <div className="space-y-1.5">
                            <label htmlFor="report-account" className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1">
                                Счёт
                            </label>
                            <div className="relative">
                                <select id="report-account" aria-label="Счёт отчёта"
                                    className="w-full p-3 bg-white dark:bg-slate-900 dark:text-white border border-slate-200 dark:border-slate-600 rounded-xl outline-none text-sm appearance-none cursor-pointer hover:border-blue-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 transition-all"
                                    value={filters.accountId}
                                    onChange={e => onFiltersChange(prev => ({ ...prev, accountId: e.target.value }))}
                                >
                                    <option value="ALL">Все счета</option>
                                    {(accounts as Account[]).filter((a: Account) => !a.isArchived || a.id === filters.accountId).map((a: Account) => (
                                        <option key={a.id} value={a.id}>
                                            {a.name}
                                        </option>
                                    ))}
                                </select>
                                <div className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 pointer-events-none text-xs">▼</div>
                            </div>
                        </div>
                        {!isShopTab && <>
                        <div className="space-y-1.5">
                            <label htmlFor="report-start" className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1">
                                Начало периода
                            </label>
                            <input id="report-start" type="date" className="w-full p-3 bg-white dark:bg-slate-900 dark:text-white border border-slate-200 dark:border-slate-600 rounded-xl outline-none text-sm hover:border-blue-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 transition-all"
                                value={filters.period.start} onChange={e => handlePeriodInput('start', e.target.value)} />
                        </div>
                        <div className="space-y-1.5">
                            <label htmlFor="report-end" className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1">
                                Конец периода
                            </label>
                            <input id="report-end" type="date" className="w-full p-3 bg-white dark:bg-slate-900 dark:text-white border border-slate-200 dark:border-slate-600 rounded-xl outline-none text-sm hover:border-blue-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-200 transition-all"
                                value={filters.period.end} onChange={e => handlePeriodInput('end', e.target.value)} />
                        </div>
                        </>}
                    </div>
                </div>

                {isShopTab && (
                  <ShopReportBody sales={scopedRetailSales} products={products} movements={stockMovements}
                    showCents={appSettings.showCents} showInventory={filters.accountId === 'ALL'} />
                )}

                {!isShopTab && !snapshot && (
                    <div className="rounded-2xl bg-white p-6 text-center text-sm text-slate-500 shadow-sm dark:bg-slate-800 dark:text-slate-300" role="status">
                        {snapshot === null ? (
                            <>Не удалось рассчитать отчёт. <button type="button" className="font-semibold text-blue-600 dark:text-blue-400" onClick={retry}>Повторить</button></>
                        ) : (
                            <span className="inline-flex items-center gap-2">
                                <span aria-hidden="true" className="h-4 w-4 rounded-full border-2 border-slate-200 border-t-blue-500 motion-safe:animate-spin" />
                                Считаем отчёт…
                            </span>
                        )}
                    </div>
                )}
                {!isShopTab && snapshot && (<>
                {!hasData ? (
                    <div className="bg-white/80 dark:bg-slate-800/80 backdrop-blur-sm rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 p-16 text-center">
                        <div className="mx-auto mb-4 w-16 h-16 flex items-center justify-center rounded-2xl bg-slate-100 dark:bg-slate-700 text-slate-400">{ICONS.Stats}</div>
                        <h3 className="text-xl font-bold text-slate-700 dark:text-slate-200 mb-2">Нет данных за выбранный период</h3>
                        <p className="text-slate-400 dark:text-slate-500 max-w-md mx-auto">Выберите другой период или счёт для просмотра аналитики</p>
                        <button onClick={() => applyPreset('month')}
                            className="mt-6 px-6 py-3 bg-gradient-to-r from-blue-600 to-blue-500 text-white rounded-xl font-semibold shadow-lg shadow-blue-200 hover:shadow-xl hover:-translate-y-0.5 transition-all">
                            Показать текущий месяц
                        </button>
                    </div>
                ) : (
                    <>
                        {/* KPI Cards */}
                        <div className={`grid gap-4 ${hasInvestors ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5' : 'grid-cols-2 sm:grid-cols-2 lg:grid-cols-4'}`}>
                            <KpiCard icon={ICONS.Wallet} label="Поступления" value={`${formatCurrency(data.customerPaymentsInPeriod, appSettings.showCents)} ₽`} badge="Получено" subtext={collectionNote} />
                            <KpiCard icon={ICONS.Check} label="Реализованная прибыль" value={`${formatCurrency(totalRealized, appSettings.showCents)} ₽`} badge="Факт" />
                            <KpiCard icon={ICONS.Customers} label="Моя прибыль" value={`${formatCurrency(data.realizedManagerProfit, appSettings.showCents)} ₽`} badge={`${managerSharePct}%`} subtext="от общей прибыли" />
                            {hasInvestors && (
                                <KpiCard icon={ICONS.Users} label="Прибыль инвесторов" value={`${formatCurrency(data.realizedInvestorProfit, appSettings.showCents)} ₽`} badge={`${investorSharePct}%`} subtext="от общей прибыли" />
                            )}
                            <KpiCard
                                icon={ICONS.Stats}
                                label="Эффективность" value={`${efficiency}%`}
                                badge={efficiencyLabel} subtext="Как считается ›" onClick={()=>setShowEfficiencyInfo(true)}
                            />
                        </div>

                        {/* Pool profit distribution card */}
                        {poolDistribution && (
                            <div className={`${POOL_PANEL_CLASS} overflow-hidden`}>
                                {/* Header */}
                                <div className="border-b border-slate-100 px-5 py-4 flex items-center gap-3 dark:border-slate-700">
                                    <div className="w-9 h-9 rounded-xl bg-primary-50 text-primary-600 dark:bg-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">{ICONS.Users}</div>
                                    <div className="min-w-0">
                                        <p className="text-slate-900 dark:text-white font-bold text-base leading-tight break-words">{poolDistribution.account.name}</p>
                                        <p className="text-slate-500 dark:text-slate-400 text-xs mt-0.5">Распределение прибыли по участникам</p>
                                    </div>
                                </div>

                                <div className="p-5 space-y-3">
                                    {poolDistribution.rows.map(row => {
                                        const palette = REPORT_PALETTE;
                                        const total = row.received + row.expected;
                                        const pct = total > 0 ? Math.round((row.received / total) * 100) : 0;
                                        return (
                                            <div key={row.id} className="bg-slate-50 dark:bg-slate-900/40 rounded-xl p-4">
                                                <div className="flex items-center justify-between mb-2">
                                                    <div className="flex items-center gap-2.5 min-w-0">
                                                        <div className={`w-8 h-8 rounded-full ${palette.bg} ${palette.text} flex items-center justify-center text-xs font-bold shrink-0`}>
                                                            {row.label.charAt(0).toUpperCase()}
                                                        </div>
                                                        <span className="font-semibold text-sm text-slate-800 dark:text-white truncate">{row.label}</span>
                                                    </div>
                                                    <span className={`text-xs font-bold px-2.5 py-1 rounded-full shrink-0 ml-2 ${palette.bg} ${palette.text}`}>
                                                        {Math.round(row.sharePercent)}%
                                                    </span>
                                                </div>
                                                {/* Progress bar: received vs total */}
                                                <div className="h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden mb-2">
                                                    <div className={`h-full ${REPORT_PROGRESS_CLASS} rounded-full transition-all duration-700 motion-reduce:transition-none`} style={{ width: `${pct}%` }} />
                                                </div>
                                                <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs">
                                                    <span className="text-slate-500 dark:text-slate-400">
                                                        Получено: <span className={`font-bold ${palette.text}`}>{formatCurrency(row.received, appSettings.showCents)} ₽</span>
                                                    </span>
                                                    <span className="text-slate-400 dark:text-slate-500">
                                                        Ожидается: <span className="font-semibold text-slate-800 dark:text-white tabular-nums">{formatCurrency(row.expected, appSettings.showCents)} ₽</span>
                                                    </span>
                                                </div>
                                            </div>
                                        );
                                    })}

                                    {/* Total row */}
                                    <div className="flex justify-between items-center pt-2 border-t border-slate-100 dark:border-slate-700 text-sm">
                                        <span className="font-semibold text-slate-600 dark:text-slate-300">Итого по пулу</span>
                                        <div className="flex gap-4 text-xs">
                                            <span className="text-slate-500 dark:text-slate-400">
                                                Получено: <span className={`font-bold ${REPORT_PALETTE.text}`}>{formatCurrency(poolDistribution.totalReceived, appSettings.showCents)} ₽</span>
                                            </span>
                                            <span className="text-slate-400 dark:text-slate-500">
                                                Ожидается: <span className="font-semibold text-slate-800 dark:text-white tabular-nums">{formatCurrency(poolDistribution.totalExpected, appSettings.showCents)} ₽</span>
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Закуп и Продажи — договоры, открытые в периоде */}
                        {salesStats.count > 0 && (
                            <div className="bg-white/90 dark:bg-slate-800/90 backdrop-blur-sm p-5 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700">
                                <div className="flex items-center gap-2 mb-4">
                                    <span className="w-1 h-5 bg-slate-500 rounded-full"></span>
                                    <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">Договоры за период</h4>
                                    <span className="ml-auto text-xs font-medium text-slate-500 bg-slate-100 dark:bg-slate-700 dark:text-slate-400 px-3 py-1 rounded-full">{salesStats.count} договоров</span>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                                    <div className="bg-slate-50 dark:bg-slate-900/40 p-4 rounded-xl border border-slate-100 dark:border-slate-700">
                                        <p className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Закуп (себестоимость)</p>
                                        <p className="text-xl font-bold text-slate-800 dark:text-white tabular-nums">{formatCurrency(salesStats.totalBuyPrice, appSettings.showCents)} ₽</p>

                                    </div>
                                    <div className="bg-slate-50 dark:bg-slate-900/40 p-4 rounded-xl border border-slate-100 dark:border-slate-700">
                                        <p className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Продажи (сумма контрактов)</p>
                                        <p className="text-xl font-bold text-slate-800 dark:text-white tabular-nums">{formatCurrency(salesStats.totalSaleAmount, appSettings.showCents)} ₽</p>

                                    </div>
                                    <div className="bg-slate-50 dark:bg-slate-900/40 p-4 rounded-xl border border-slate-100 dark:border-slate-700">
                                        <p className="text-xs font-medium mb-1 text-slate-600 dark:text-slate-400">Валовая прибыль</p>
                                        <p className="text-xl font-bold text-slate-800 dark:text-white tabular-nums">{formatCurrency(salesStats.grossProfit, appSettings.showCents)} ₽</p>
                                        <p className="text-xs mt-1 text-slate-400">
                                            {salesStats.totalSaleAmount > 0 ? Math.round((salesStats.grossProfit / salesStats.totalSaleAmount) * 100) : 0}% маржа
                                        </p>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Payment timeline — area chart */}
                        {paymentTimeline.length > 1 && (
                            <div className="bg-white/90 dark:bg-slate-800/90 backdrop-blur-sm p-6 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700">
                                <div className="flex items-center gap-2 mb-5">
                                    <span className="w-1 h-5 bg-slate-500 rounded-full"></span>
                                    <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">Динамика поступлений</h4>
                                    <span className="ml-auto text-xs text-slate-800 dark:text-white tabular-nums">{paymentTimeline.length} точек · всего {formatCurrency(data.customerPaymentsInPeriod, appSettings.showCents)} ₽</span>
                                </div>
                                <div className="h-56">
                                    <ResponsiveContainer width="100%" height="100%">
                                        <AreaChart data={paymentTimeline} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                                            <defs>
                                                <linearGradient id="areaGradient" x1="0" y1="0" x2="0" y2="1">
                                                    <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.2} />
                                                    <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                                                </linearGradient>
                                            </defs>
                                            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                                            <XAxis
                                                dataKey="label"
                                                tick={{ fontSize: 11, fill: '#94a3b8' }}
                                                axisLine={false} tickLine={false}
                                                interval="preserveStartEnd"
                                            />
                                            <YAxis hide />
                                            <Tooltip
                                                formatter={(value: any) => [`${formatCurrency(Number(value), appSettings.showCents)} ₽`, 'Поступления']}
                                                contentStyle={{ backgroundColor: '#fff', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                                                labelStyle={{ color: '#64748b', fontWeight: 600, marginBottom: 4 }}
                                            />
                                            <Area type="monotone" dataKey="amount" stroke="#3b82f6" strokeWidth={2.5}
                                                fill="url(#areaGradient)" dot={{ r: 3, fill: '#3b82f6', strokeWidth: 0 }}
                                                activeDot={{ r: 5, fill: '#3b82f6', strokeWidth: 2, stroke: '#fff' }}
                                            />
                                        </AreaChart>
                                    </ResponsiveContainer>
                                </div>
                            </div>
                        )}

                        {/* Main charts: bar + pie */}
                        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
                            <div className="lg:col-span-3 bg-white/90 dark:bg-slate-800/90 backdrop-blur-sm p-6 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700">
                                <div className="flex items-center gap-2 mb-5">
                                    <span className="w-1 h-5 bg-blue-500 rounded-full"></span>
                                    <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">Ожидаемое vs Полученное</h4>
                                </div>
                                <div className="h-52">
                                    <ResponsiveContainer width="100%" height="100%">
                                        <BarChart data={barData} barSize={28} barCategoryGap="40%">
                                            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                                            <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                                            <YAxis hide />
                                            <Tooltip
                                                formatter={(value: any) => [`${formatCurrency(Number(value), appSettings.showCents)} ₽`]}
                                                contentStyle={{ backgroundColor: '#fff', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                                            />
                                            <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                                            <Bar dataKey="Ожидается" fill="#CBD5E1" radius={[6, 6, 0, 0]} />
                                            <Bar dataKey="Получено" fill={'#3b82f6'} radius={[6, 6, 0, 0]}>

                                            </Bar>
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>
                                <div className="mt-5 pt-5 border-t border-slate-100 dark:border-slate-700 space-y-3">
                                    <ProgressRow label="Управляющий — план/факт" realized={data.realizedManagerProfit} expected={data.expectedManagerProfit} showCents={appSettings.showCents} />
                                    {hasInvestors && (
                                        <ProgressRow label="Инвесторы — план/факт" realized={data.realizedInvestorProfit} expected={data.expectedInvestorProfit} showCents={appSettings.showCents} />
                                    )}
                                </div>
                            </div>

                            <div className="lg:col-span-2 bg-white/90 dark:bg-slate-800/90 backdrop-blur-sm p-6 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700">
                                <div className="flex items-center gap-2 mb-4">
                                    <span className="w-1 h-5 bg-slate-500 rounded-full"></span>
                                    <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">Распределение прибыли</h4>
                                </div>
                                {pieData.length > 0 ? (
                                    <>
                                        <div className="h-48">
                                            <ResponsiveContainer width="100%" height="100%">
                                                <PieChart>
                                                    <Pie data={pieData} dataKey="value" nameKey="name" cx="50%" cy="50%"
                                                        innerRadius={52} outerRadius={86} paddingAngle={4}
                                                        animationDuration={800} animationEasing="ease-out">
                                                        {pieData.map((entry, index) => (
                                                            <Cell key={`cell-${index}`} fill={entry.color} stroke="none" />
                                                        ))}
                                                    </Pie>
                                                    <Tooltip
                                                        formatter={(value: any) => [`${formatCurrency(Number(value), appSettings.showCents)} ₽`, '']}
                                                        contentStyle={{ backgroundColor: '#fff', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }}
                                                    />
                                                </PieChart>
                                            </ResponsiveContainer>
                                        </div>
                                        <div className="space-y-2.5 mt-3">
                                            {pieData.map(entry => (
                                                <div key={entry.name} className="flex items-center justify-between text-sm">
                                                    <div className="flex items-center gap-2">
                                                        <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: entry.color }}></span>
                                                        <span className="text-slate-600 dark:text-slate-300">{entry.name}</span>
                                                    </div>
                                                    <span className="font-semibold text-slate-800 dark:text-white tabular-nums">{formatCurrency(entry.value, appSettings.showCents)} ₽</span>
                                                </div>
                                            ))}
                                            <div className="pt-2 border-t border-slate-100 dark:border-slate-700 flex justify-between text-sm">
                                                <span className="text-slate-500 dark:text-slate-400">Итого получено</span>
                                                <span className="font-bold text-slate-800 dark:text-white tabular-nums">{formatCurrency(totalRealized, appSettings.showCents)} ₽</span>
                                            </div>
                                        </div>
                                    </>
                                ) : (
                                    <div className="h-48 flex items-center justify-center text-slate-400 dark:text-slate-500 text-sm">Нет данных о прибыли</div>
                                )}
                            </div>
                        </div>

                        {/* Expected profit section */}
                        <div className="bg-white/90 dark:bg-slate-800/90 backdrop-blur-sm p-6 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700">
                            <div className="flex items-center gap-2 mb-5">
                                <span className="w-1 h-5 bg-slate-400 rounded-full"></span>
                                <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">Ожидаемая прибыль по контрактам</h4>
                                <span className="ml-auto text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-700 px-3 py-1 rounded-full">Прогноз</span>
                            </div>
                            <div className={`grid grid-cols-1 gap-4 ${hasInvestors ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                                <div className="bg-gradient-to-br from-slate-50 to-white dark:from-slate-700/50 dark:to-slate-800 p-4 rounded-xl border border-slate-100 dark:border-slate-700">
                                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Итого ожидается</p>
                                    <p className="text-2xl font-bold text-slate-800 dark:text-white tabular-nums">{formatCurrency(totalExpected, appSettings.showCents)} ₽</p>
                                    <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">из активных и завершённых контрактов</p>
                                </div>
                                <div className="bg-slate-50 dark:bg-slate-900/40 p-4 rounded-xl border border-slate-100 dark:border-slate-700">
                                    <p className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Прогноз управляющего</p>
                                    <p className="text-2xl font-bold text-slate-800 dark:text-white tabular-nums">{formatCurrency(data.expectedManagerProfit, appSettings.showCents)} ₽</p>
                                    <p className="text-xs text-slate-500 dark:text-slate-400/80 mt-1">{totalExpected > 0 ? Math.round((data.expectedManagerProfit / totalExpected) * 100) : 0}% от общей суммы</p>
                                </div>
                                {hasInvestors && (
                                    <div className="bg-slate-50 dark:bg-slate-900/40 p-4 rounded-xl border border-slate-100 dark:border-slate-700">
                                        <p className="text-xs font-medium text-blue-600 dark:text-blue-400 mb-1">Прогноз инвесторов</p>
                                        <p className="text-2xl font-bold text-slate-800 dark:text-white tabular-nums">{formatCurrency(data.expectedInvestorProfit, appSettings.showCents)} ₽</p>
                                        <p className="text-xs text-blue-500 dark:text-blue-400/80 mt-1">{totalExpected > 0 ? Math.round((data.expectedInvestorProfit / totalExpected) * 100) : 0}% от общей суммы</p>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Expenses section */}
                        {expenseStats && (
                            <div className="bg-white/90 dark:bg-slate-800/90 backdrop-blur-sm p-6 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700">
                                <div className="flex items-center gap-2 mb-5">
                                    <span className="w-1 h-5 bg-slate-400 rounded-full"></span>
                                    <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">Расходы за период</h4>
                                    <span className="ml-auto text-xs text-slate-400 dark:text-slate-500">{expenseStats.count} операций</span>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                                    <button
                                        onClick={() => setActiveModal('payments')}
                                        className="group text-left bg-slate-50 dark:bg-slate-900/40 p-4 rounded-xl border border-slate-100 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-md transition-all cursor-pointer"
                                    >
                                        <div className="flex items-center justify-between mb-1">
                                            <p className="text-xs font-medium text-slate-600 dark:text-slate-400">Поступления</p>
                                            <span className="text-slate-400 text-xs opacity-0 group-hover:opacity-100 transition-opacity">Детали →</span>
                                        </div>
                                        <p className="text-xl font-bold text-slate-800 dark:text-white tabular-nums">{formatCurrency(data.customerPaymentsInPeriod, appSettings.showCents)} ₽</p>
                                        <p className="text-xs text-slate-500 dark:text-slate-400/80 mt-1">{paymentCount} платежей от клиентов</p>
                                    </button>
                                    <button
                                        onClick={() => setActiveModal('investor_payouts')}
                                        className="group text-left bg-slate-50 dark:bg-slate-900/40 p-4 rounded-xl border border-slate-100 dark:border-slate-700 hover:border-blue-300 dark:hover:border-blue-700 hover:shadow-md transition-all cursor-pointer"
                                    >
                                        <div className="flex items-center justify-between mb-1">
                                            <p className="text-xs font-medium text-blue-600 dark:text-blue-400">Выплаты инвесторам</p>
                                            <span className="text-blue-400 text-xs opacity-0 group-hover:opacity-100 transition-opacity">Детали →</span>
                                        </div>
                                        <p className="text-xl font-bold text-slate-800 dark:text-white tabular-nums">{formatCurrency(expenseStats.investorPayouts, appSettings.showCents)} ₽</p>
                                        <p className="text-xs text-blue-500 dark:text-blue-400/80 mt-1">{expenseStats.payouts.length} выплат</p>
                                    </button>
                                    <button
                                        onClick={() => setActiveModal('other_expenses')}
                                        className="group text-left bg-slate-50 dark:bg-slate-900/40 p-4 rounded-xl border border-slate-100 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-md transition-all cursor-pointer"
                                    >
                                        <div className="flex items-center justify-between mb-1">
                                            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Прочие расходы</p>
                                            <span className="text-slate-400 text-xs opacity-0 group-hover:opacity-100 transition-opacity">Детали →</span>
                                        </div>
                                        <p className="text-xl font-bold text-slate-800 dark:text-white tabular-nums">{formatCurrency(expenseStats.otherExpenses, appSettings.showCents)} ₽</p>
                                        <p className="text-xs text-slate-400 dark:text-slate-400/80 mt-1">{expenseStats.other.length} операций</p>
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* Per-investor breakdown */}
                        {showInvestorBreakdown && accurateInvestorBreakdown.length > 0 && (
                            <div className="bg-white/90 dark:bg-slate-800/90 backdrop-blur-sm p-6 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700">
                                <div className="flex items-center gap-2 mb-1">
                                    <span className="w-1 h-5 bg-slate-500 rounded-full"></span>
                                    <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">Разбивка по инвесторам</h4>
                                </div>
                                <p className="text-xs text-slate-400 dark:text-slate-500 mb-5 ml-3">Прибыль рассчитана из реальных сделок каждого инвестора с учётом его процентной ставки</p>
                                <div className="overflow-x-auto -mx-1">
                                    <table className="w-full text-sm min-w-[600px]">
                                        <thead>
                                            <tr>
                                                <th className="pb-3 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider pl-1">Инвестор</th>
                                                <th className="pb-3 text-right text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Капитал</th>
                                                <th className="pb-3 text-right text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Доля капитала</th>
                                                <th className="pb-3 text-right text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Ожидается</th>
                                                <th className="pb-3 text-right text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Получено</th>
                                                <th className="pb-3 text-right text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider pr-1">% плана</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-50 dark:divide-slate-700">
                                            {accurateInvestorBreakdown.map(({ inv, share, expectedProfit, realizedProfit, salesCount }) => {
                                                const palette=REPORT_PALETTE;
                                                const pct = expectedProfit > 0 ? Math.round((realizedProfit / expectedProfit) * 100) : 0;
                                                const rowPctColor = REPORT_PALETTE.text;
                                                return (
                                                    <tr key={inv.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-700/50 transition-colors">
                                                        <td className="py-3 pl-1">
                                                            <div className="flex items-center gap-2.5">
                                                                <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 ${palette.bg} ${palette.text}`}>
                                                                    {inv.name.charAt(0).toUpperCase()}
                                                                </div>
                                                                <div>
                                                                    <p className="font-medium text-slate-700 dark:text-slate-200">{inv.name}</p>
                                                                    <p className="text-xs text-slate-400 dark:text-slate-500">{inv.profitPercentage}% ставка · {salesCount} контр.</p>
                                                                </div>
                                                            </div>
                                                        </td>
                                                        <td className="py-3 text-right font-medium text-slate-800 dark:text-white tabular-nums">{formatCurrency(inv.initialAmount, appSettings.showCents)} ₽</td>
                                                        <td className="py-3 text-right">
                                                            <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${palette.bg} ${palette.text}`}>
                                                                {share}%
                                                            </span>
                                                        </td>
                                                        <td className="py-3 text-right text-slate-800 dark:text-white tabular-nums">{formatCurrency(expectedProfit, appSettings.showCents)} ₽</td>
                                                        <td className={`py-3 text-right font-semibold ${palette.text}`}>{formatCurrency(realizedProfit, appSettings.showCents)} ₽</td>
                                                        <td className="py-3 pr-1">
                                                            <div className="flex flex-col items-end gap-1">
                                                                <span className={`text-xs font-bold ${rowPctColor}`}>{pct}%</span>
                                                                <div className="w-14 h-1.5 bg-slate-100 dark:bg-slate-700 rounded-full overflow-hidden">
                                                                    <div className={`h-full ${REPORT_PROGRESS_CLASS} rounded-full`} style={{ width: `${Math.min(pct, 100)}%` }}></div>
                                                                </div>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                        <tfoot>
                                            <tr className="border-t-2 border-slate-200 dark:border-slate-600">
                                                <td className="pt-3 pl-1 font-semibold text-slate-700 dark:text-slate-200">Итого</td>
                                                <td className="pt-3 text-right font-semibold text-slate-800 dark:text-white tabular-nums">{formatCurrency(totalInvestment, appSettings.showCents)} ₽</td>
                                                <td className="pt-3 text-right text-slate-500 dark:text-slate-400">100%</td>
                                                <td className="pt-3 text-right font-semibold text-slate-800 dark:text-white tabular-nums">{formatCurrency(data.expectedInvestorProfit, appSettings.showCents)} ₽</td>
                                                <td className="pt-3 text-right font-bold text-slate-800 dark:text-white tabular-nums">{formatCurrency(data.realizedInvestorProfit, appSettings.showCents)} ₽</td>
                                                <td className="pt-3 pr-1 text-right">
                                                    <span className={`text-xs font-bold ${REPORT_PALETTE.text}`}>{efficiency}%</span>
                                                </td>
                                            </tr>
                                        </tfoot>
                                    </table>
                                </div>
                            </div>
                        )}

                        {/* Summary gradient card */}
                        <div className="rep-summary bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-6 rounded-2xl shadow-sm text-slate-800 dark:text-white">
                            <div className="flex items-center gap-2 mb-5">
                                <span className="w-1 h-4 bg-white/50 rounded-full"></span>
                                <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">Итог периода</h4>
                            </div>
                            <div className={`grid gap-6 ${hasInvestors ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3'}`}>
                                <div>
                                    <p className="text-slate-500 dark:text-slate-400 text-xs mb-1">Поступления</p>
                                    <p className="text-2xl font-bold text-slate-800 dark:text-white tabular-nums">{formatCurrency(data.customerPaymentsInPeriod, appSettings.showCents)} ₽</p>
                                </div>
                                <div>
                                    <p className="text-slate-500 dark:text-slate-400 text-xs mb-1">Реализовано</p>
                                    <p className="text-2xl font-bold text-slate-800 dark:text-white tabular-nums">{formatCurrency(totalRealized, appSettings.showCents)} ₽</p>
                                </div>
                                <div>
                                    <p className="text-slate-500 dark:text-slate-400 text-xs mb-1">Ожидается</p>
                                    <p className="text-2xl font-bold text-slate-800 dark:text-white tabular-nums">{formatCurrency(totalExpected, appSettings.showCents)} ₽</p>
                                </div>
                                {hasInvestors && (
                                    <div>
                                        <p className="text-slate-500 dark:text-slate-400 text-xs mb-1">Инвесторам</p>
                                        <p className="text-2xl font-bold text-slate-800 dark:text-white tabular-nums">{formatCurrency(data.realizedInvestorProfit, appSettings.showCents)} ₽</p>
                                    </div>
                                )}
                            </div>
                        </div>

                    </>
                )}

                </>)}
            </div>

            {snapshot && showEfficiencyInfo&&<GlassSheet title="Эффективность" fit="content" onClose={()=>setShowEfficiencyInfo(false)} zIndex={240}>
                <div className="space-y-4 pb-6">
                    <p className="px-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300">Показывает, какая часть расчётной прибыли получена за выбранный период. Учитывается выбранный счёт.</p>
                    <div className="rounded-2xl bg-white p-4 dark:bg-slate-800">
                        <p className="text-3xl font-bold text-slate-900 dark:text-white">{efficiency}%</p>
                        <dl className="mt-4 space-y-3 text-sm">
                            <div className="flex flex-wrap justify-between gap-2"><dt className="text-slate-500 dark:text-slate-400">Прибыль за период</dt><dd className="font-semibold text-slate-800 dark:text-white tabular-nums">{formatCurrency(totalRealized,appSettings.showCents)} ₽</dd></div>
                            <div className="flex flex-wrap justify-between gap-2"><dt className="text-slate-500 dark:text-slate-400">Расчётная прибыль договоров</dt><dd className="font-semibold text-slate-800 dark:text-white tabular-nums">{formatCurrency(totalExpected,appSettings.showCents)} ₽</dd></div>
                        </dl>
                    </div>
                    <p className="px-4 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{totalExpected>0?'Прибыль за период ÷ расчётная прибыль × 100%. Расходы из прибыли уже учтены.':'Пока нет расчётной прибыли для сравнения.'}</p>
                </div>
            </GlassSheet>}
            {/* Export Options Modal */}
            {snapshot && exportModal && (
                <Sheet onClose={() => setExportModal(null)} zIndex={200} className="sm:max-w-sm overflow-hidden">
                        {/* Header */}
                        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-700">
                            <div className="flex items-center gap-2.5">
                                <span className="text-lg">{exportModal === 'pdf' ? <Printer size={20} /> : <Download size={20} />}</span>
                                <div>
                                    <h3 className="font-bold text-slate-800 dark:text-white text-sm">Настройка экспорта</h3>
                                    <p className="text-xs text-slate-400 dark:text-slate-500">{exportModal === 'pdf' ? 'PDF документ' : 'CSV таблица'}</p>
                                </div>
                            </div>
                            <button
                                onClick={closeExportModal}
                                className="w-7 h-7 rounded-full bg-slate-100 dark:bg-slate-700 flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors text-xs font-bold"
                            >✕</button>
                        </div>

                        {/* Company info line */}
                        {appSettings.companyName && (
                            <div className="mx-5 mt-4 px-3 py-2 bg-blue-50 dark:bg-blue-900/30 rounded-xl flex items-center gap-2">
                                <span className="text-blue-400 text-sm"><Building2 size={16} aria-hidden="true" /></span>
                                <span className="text-xs font-medium text-blue-700 dark:text-blue-400">{appSettings.companyName}</span>
                                <span className="ml-auto text-xs text-blue-400">в шапке отчёта</span>
                            </div>
                        )}

                        {/* Options */}
                        <div className="px-5 py-4 space-y-1">
                            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-3">Разделы отчёта</p>
                            {([
                                { key: 'timeline', label: 'Динамика поступлений', icon: ICONS.Stats, always: false },
                                { key: 'investorBreakdown', label: 'Разбивка по инвесторам', icon: ICONS.Users, always: false, hidden: !showInvestorBreakdown },
                                { key: 'expenses', label: 'Расходы за период', icon: ICONS.Expense, always: false, hidden: !expenseStats },
                                { key: 'overduePayments', label: 'Просроченные платежи', icon: ICONS.Alert, always: false, badge: overduePayments.length > 0 ? `${overduePayments.length}` : undefined },
                                { key: 'customerBreakdown', label: 'Детализация по клиентам', icon: ICONS.Customers, always: false },
                            ] as { key: keyof typeof exportOptions; label: string; icon: React.ReactNode; always?: boolean; hidden?: boolean; badge?: string }[])
                                .filter(o => !o.hidden)
                                .map(opt => (
                                <button
                                    key={opt.key}
                                    onClick={() => toggleExportOption(opt.key)}
                                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all text-left ${
                                        exportOptions[opt.key]
                                            ? 'bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-800'
                                            : 'bg-slate-50 dark:bg-slate-700/50 border border-transparent hover:bg-slate-100 dark:hover:bg-slate-700'
                                    }`}
                                >
                                    <span className="text-base leading-none">{opt.icon}</span>
                                    <span className={`text-sm flex-1 font-medium ${exportOptions[opt.key] ? 'text-blue-700 dark:text-blue-400' : 'text-slate-600 dark:text-slate-300'}`}>
                                        {opt.label}
                                    </span>
                                    {opt.badge && (
                                        <span className="text-xs font-bold px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-900/30 text-slate-600 dark:text-slate-400">{opt.badge}</span>
                                    )}
                                    <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center flex-shrink-0 transition-all ${
                                        exportOptions[opt.key]
                                            ? 'bg-blue-600 border-blue-600'
                                            : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                                    }`}>
                                        {exportOptions[opt.key] && <span className="text-white text-xs">✓</span>}
                                    </div>
                                </button>
                            ))}
                        </div>

                        {/* Footer */}
                        <div className="px-5 pb-5 flex gap-2">
                            <button
                                onClick={closeExportModal}
                                className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-300 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 transition-all"
                            >
                                Отмена
                            </button>
                            <button
                                onClick={() => {
                                    if (exportModal === 'csv') exportCSV(exportOptions);
                                    else exportPDF(exportOptions);
                                    closeExportModal();
                                }}
                                className="flex-2 flex-grow py-2.5 px-5 rounded-xl bg-gradient-to-r from-blue-600 to-blue-500 text-white text-sm font-semibold hover:shadow-lg hover:shadow-blue-200 hover:-translate-y-0.5 transition-all"
                            >
                                {exportModal === 'pdf' ? 'Скачать PDF' : 'Скачать CSV'}
                            </button>
                        </div>
                    </Sheet>
            )}

            {/* Expense Detail Modal — Telegram style bottom sheet */}
            {snapshot && activeModal && (
                <Sheet onClose={() => setActiveModal(null)} zIndex={200} className="sm:max-w-lg max-h-[85vh] flex flex-col overflow-hidden">
                        {/* Drag handle (mobile) */}
                        <div className="flex justify-center pt-3 pb-1 sm:hidden">
                            <div className="w-10 h-1 bg-slate-200 dark:bg-slate-600 rounded-full" />
                        </div>

                        {/* Header */}
                        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-700 flex-shrink-0">
                            <div>
                                <h3 className="font-bold text-slate-800 dark:text-white text-base">
                                    {activeModal === 'payments' ? 'Поступления от клиентов' :
                                     activeModal === 'investor_payouts' ? 'Выплаты инвесторам' :
                                     'Прочие расходы'}
                                </h3>
                                <p className="text-xs text-slate-400 dark:text-slate-500 mt-0.5">{filters.period.start} — {filters.period.end}</p>
                            </div>
                            <button
                                onClick={closeActiveModal}
                                className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-700 flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors text-sm font-bold flex-shrink-0"
                            >
                                ✕
                            </button>
                        </div>

                        {/* Scrollable content */}
                        <div className="flex-1 overflow-y-auto">
                            {activeModal === 'payments' && (
                                paymentsDetail.length > 0 ? (
                                    <div className="divide-y divide-slate-50 dark:divide-slate-700">
                                        {paymentsDetail.slice(0, shownDetails.length).map((item, i) => (
                                            <div key={i} className="flex items-center gap-3 px-5 py-3.5 hover:bg-slate-50/50 dark:hover:bg-slate-700/50 transition-colors">
                                                <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-900/30 flex items-center justify-center flex-shrink-0 text-base">{ICONS.Sales}</div>
                                                <div className="flex-1 min-w-0">
                                                    <p className="font-medium text-slate-700 dark:text-slate-200 text-sm truncate">{item.productName}</p>
                                                    <p className="text-xs text-slate-400 dark:text-slate-500">{item.label} · {new Date(item.date).toLocaleDateString('ru-RU')}</p>
                                                </div>
                                                <span className="font-semibold text-sm flex-shrink-0 text-slate-800 dark:text-white tabular-nums">+{formatCurrency(item.amount, appSettings.showCents)} ₽</span>
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="flex flex-col items-center justify-center h-36 text-slate-400 dark:text-slate-500">
                                        <span className="text-3xl mb-2 opacity-40">{ICONS.Sales}</span>
                                        <p className="text-sm">Нет поступлений за период</p>
                                    </div>
                                )
                            )}

                            {activeModal === 'investor_payouts' && (
                                investorPayoutsDetail.length > 0 ? (
                                    <div className="divide-y divide-slate-50 dark:divide-slate-700">
                                        {investorPayoutsDetail.slice(0, shownDetails.length).map((item, i) => (
                                            <div key={i} className="flex items-center gap-3 px-5 py-3.5 hover:bg-slate-50/50 dark:hover:bg-slate-700/50 transition-colors">
                                                <div className="w-9 h-9 rounded-xl bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center flex-shrink-0 text-base">{ICONS.Users}</div>
                                                <div className="flex-1 min-w-0">
                                                    <p className="font-medium text-slate-700 dark:text-slate-200 text-sm truncate">{item.title}</p>
                                                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                                        {item.investorName && (
                                                            <span className="text-xs font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/30 px-1.5 py-0.5 rounded-md">{item.investorName}</span>
                                                        )}
                                                        <span className="text-xs text-slate-400 dark:text-slate-500">
                                                            {item.payoutType === 'PROFIT' ? 'Прибыль' : 'Инвестиция'} · {new Date(item.date).toLocaleDateString('ru-RU')}
                                                        </span>
                                                    </div>
                                                </div>
                                                <span className="font-semibold text-sm flex-shrink-0 text-slate-800 dark:text-white tabular-nums">−{formatCurrency(item.amount, appSettings.showCents)} ₽</span>
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="flex flex-col items-center justify-center h-36 text-slate-400 dark:text-slate-500">
                                        <span className="text-3xl mb-2 opacity-40">{ICONS.Users}</span>
                                        <p className="text-sm">Нет выплат за период</p>
                                    </div>
                                )
                            )}

                            {activeModal === 'other_expenses' && (
                                otherExpensesDetail.length > 0 ? (
                                    <div className="divide-y divide-slate-50 dark:divide-slate-700">
                                        {otherExpensesDetail.slice(0, shownDetails.length).map((item, i) => (
                                            <div key={i} className="flex items-center gap-3 px-5 py-3.5 hover:bg-slate-50/50 dark:hover:bg-slate-700/50 transition-colors">
                                                <div className="w-9 h-9 rounded-xl bg-slate-50 dark:bg-slate-900/30 flex items-center justify-center flex-shrink-0 text-base">{ICONS.File}</div>
                                                <div className="flex-1 min-w-0">
                                                    <p className="font-medium text-slate-700 dark:text-slate-200 text-sm truncate">{item.title}</p>
                                                    <div className="flex items-center gap-1.5 mt-0.5">
                                                        {item.category && (
                                                            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-700 px-1.5 py-0.5 rounded-md">{item.category}</span>
                                                        )}
                                                        <span className="text-xs text-slate-400 dark:text-slate-500">{new Date(item.date).toLocaleDateString('ru-RU')}</span>
                                                    </div>
                                                </div>
                                                <span className="font-semibold text-sm flex-shrink-0 text-slate-800 dark:text-white tabular-nums">−{formatCurrency(item.amount, appSettings.showCents)} ₽</span>
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="flex flex-col items-center justify-center h-36 text-slate-400 dark:text-slate-500">
                                        <span className="text-3xl mb-2 opacity-40">{ICONS.File}</span>
                                        <p className="text-sm">Нет расходов за период</p>
                                    </div>
                                )
                            )}
                            {moreDetails && <div ref={detailSentinel} className="h-4" aria-hidden="true" />}
                        </div>

                        {/* Footer with total */}
                        <div className="px-5 py-4 border-t border-slate-100 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-700/50 flex-shrink-0">
                            <div className="flex justify-between items-center">
                                <span className="text-sm text-slate-500 dark:text-slate-400">
                                    {activeModal === 'payments'
                                        ? `${paymentsDetail.length} платежей`
                                        : activeModal === 'investor_payouts'
                                        ? `${investorPayoutsDetail.length} выплат`
                                        : `${otherExpensesDetail.length} расходов`}
                                </span>
                                <span className="font-bold text-slate-800 dark:text-white text-base">
                                    {activeModal === 'payments'
                                        ? formatCurrency(data.customerPaymentsInPeriod, appSettings.showCents)
                                        : activeModal === 'investor_payouts'
                                        ? formatCurrency(expenseStats?.investorPayouts || 0, appSettings.showCents)
                                        : formatCurrency(expenseStats?.otherExpenses || 0, appSettings.showCents)} ₽
                                </span>
                            </div>
                        </div>
                    </Sheet>
            )}
        </div>
    );
};

export default Reports;
