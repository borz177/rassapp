import {useAgentScreen} from '../src/agentScreen';
import {poolInvestorRate,expectedManagerOriginShares} from '../shared/profit.js';
import { investorPalette, POOL_PARTICIPANT_PALETTE, POOL_PANEL_CLASS, POOL_COUNT_CLASS } from '../src/investorPalette';
import PoolAccountingSheet from './PoolAccountingSheet';
import type {MoneyActionContext} from '../src/poolMoneyForms';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import Sheet from './Sheet';
import GlassSheet from './GlassSheet';
import CreateAccountSheet, {type CreatedAccount} from './CreateAccountSheet';
import {investorOwnsAccount} from '../src/moneyAccountPolicy';
import CashProfitSheet, { type CashProfitView } from './CashProfitSheet';
import { cashProfitLedgers, combineCashProfitLedgers } from '../src/cashProfitLedger';
import { toInputDate } from '../src/saleMath';
import ManagementShareSheet from './ManagementShareSheet';
import PagePush, { useBackInterceptor } from './transitions/PagePush';
import { History, RotateCcw, RefreshCw, ArrowDownLeft, ArrowUpRight, ArrowLeftRight, Plus, Wallet, Users, UserRound, Landmark, CreditCard, Ellipsis, Eye, EyeOff, LockKeyhole } from 'lucide-react';
import { isPersonalCashAccount, personalProfitLimit } from '../shared/personalCash.js';
import { buildMoneyOperations } from '../src/moneyOperations';
import { cashAction, cashCard, cashBalanceCard, CapitalPanel, ProfitTiles, RecentCash } from './CashPanels';
import CashEntrySheet from './CashEntrySheet';
import ProfitTransferSheet from './ProfitTransferSheet';
import ReinvestmentHistorySheet from './ReinvestmentHistorySheet';
import { InvestorCapitalPanel } from './CashPanels';
import { AutoSetting, InvestorReinvestment } from './InvestorReinvestment';
import { canReceiveProfit, investorCashProfit, isInvestorCash } from '../shared/profit.js';
import { profitTransferHistory } from '../src/profitTransferHistory';
import SelectSheet from './SelectSheet';
import ModeSwitch from './ModeSwitch';
import AccountCashTab from './AccountCashTab';
import { accountCashSummary, accountWarehouses, cashPeriodFor } from '../src/accountCash';
import { Sale, Account, Expense, Investor, AppSettings, Customer, RetailSale, Product, StockLocation, StockMovement, Supplier } from '../types';
import { ICONS } from '../constants';
import { saleProfitMargin, formatCurrency, formatDate, getManagerSharePercent, getAccountShares, getActivePeriodAt, accountInvestment, SYSTEM_INCOME_CUSTOMER, realAccountType, expectedProfitShares, expectedManagerPercent, computeAccountBalances } from '../src/utils';
import { appConfirm } from '../src/dialogs';

const accountIcons = { MAIN:Landmark, CUSTOM:Wallet, INVESTOR:UserRound, POOL:Users, SHARED:CreditCard };
const accountIconStyle = 'cash-icon flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-slate-700 dark:text-slate-100';

// Пресеты периода — те же, что в карточке инвестора.
// 'ALL' сохранён отдельно: до этого касса по умолчанию показывала данные за всё время,
// и молча переключить всех на «месяц» значило бы изменить цифры без спроса.
type PeriodMode = 'ALL' | 'TODAY' | 'WEEK' | 'MONTH' | 'CUSTOM';

// «Всё время» = дата заведомо раньше любых операций. Именно так период инициализируется
// в App, и расчёт realizedPeriodProfit делает new Date(start) без проверки на пустоту —
// поэтому очищать поле нельзя, иначе получится Invalid Date и прибыль обнулится.
const ALL_TIME_START = '2023-01-01';

const todayStr = () => toInputDate(new Date());
const weekAgoStr = () => { const d = new Date(); d.setDate(d.getDate() - 7); return toInputDate(d); };
const monthStartStr = () => { const d = new Date(); d.setDate(1); return toInputDate(d); };

const PERIOD_CONFIG: { key: PeriodMode; label: string }[] = [
  { key: 'ALL', label: 'Всё время' },
  { key: 'TODAY', label: 'Сегодня' },
  { key: 'WEEK', label: 'Неделя' },
  { key: 'MONTH', label: 'Месяц' },
  { key: 'CUSTOM', label: 'Свой' },
];

interface CashRegisterProps {
  partnershipAccountIds?: string[];
  /** Сколько операций привязано к каждому счёту — для запрета удаления непустого */
  accountUsage?: Record<string, number>;
  onDeleteAccount?: (id: string) => void;
  accounts: Account[];
  sales: Sale[];
  expenses: Expense[];
  investors: Investor[];
  customers: Customer[];
  /** Розничные чеки: их выручка и платежи по долгу тоже лежат на счетах */
  retailSales?: RetailSale[];
  onAddAccount: (name: string, type: Account['type'], partners?: string[], id?:string) => Promise<CreatedAccount>;
  onInvestorProfile?: (id: string, poolId: string) => void;
  lockedInvestorIds?: string[];
  onAction: (action: string,context?:MoneyActionContext) => void;
  onSelectAccount: (accountId: string) => void;
  onSetMainAccount: (accountId: string) => void;
  onUpdateAccount?: (account: Account) => void;
  onPoolChanged?: (data: any) => void;
  onSelectCustomer?: (customerId: string) => void;
  onOpenContract?: (saleId: string) => void;
  /** Счета инвесторов сверх лимита тарифа — операции по ним закрыты до его повышения */
  lockedAccountIds?: string[];
  isManager: boolean;
  totalExpectedProfit: number;
  realizedPeriodProfit: number;
  myProfitPeriod: { start: string; end: string; };
  setMyProfitPeriod: React.Dispatch<React.SetStateAction<{ start: string; end: string; }>>;
  appSettings: AppSettings;
  isInvestor?: boolean;
  currentInvestorId?: string;
  /** Склады магазина: у счёта, к которому привязан склад, появляется вкладка «Наличные» */
  warehouses?: StockLocation[];
  stockMovements?: StockMovement[];
  products?: Product[];
  suppliers?: Supplier[];
  /** Открыть чек в журнале */
  onOpenJournalDoc?: (docId: string) => void;
}

const EditAccountModal = ({ account, onClose, onUpdate }: { account: Account, onClose: () => void, onUpdate: (acc: Account) => void }) => {
    const [name, setName] = useState(account.name);

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if(!name.trim()) return;
        onUpdate({ ...account, name });
        onClose();
    };

    return (
        <Sheet onClose={onClose} className="sm:max-w-sm p-6">
                <div className="flex items-center gap-3 mb-6">
                    <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-amber-500 to-amber-600 flex items-center justify-center text-white shadow-lg">
                        {ICONS.Edit}
                    </div>
                    <h3 className="text-xl font-bold bg-gradient-to-r from-slate-800 to-amber-800 dark:from-white dark:to-amber-400 bg-clip-text text-transparent">Редактировать счет</h3>
                </div>

                <form onSubmit={handleSubmit} className="space-y-5">
                    <div className="space-y-2">
                        <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">Название счета</label>
                        <input
                            autoFocus
                            value={name}
                            onChange={e => setName(e.target.value)}
                            className="w-full p-3.5 bg-slate-50 dark:bg-slate-900 dark:text-white border border-slate-200 dark:border-slate-600 rounded-xl outline-none focus:border-amber-300 focus:ring-2 focus:ring-amber-100 transition-all"
                        />
                    </div>

                    <div className="flex gap-3 mt-6">
                        <button
                            type="button"
                            onClick={onClose}
                            className="flex-1 py-3.5 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-bold hover:bg-slate-200 dark:hover:bg-slate-600 transition-all"
                        >
                            Отмена
                        </button>
                        <button
                            type="submit"
                            className="flex-1 py-3.5 bg-gradient-to-r from-amber-600 to-amber-700 text-white rounded-xl font-bold hover:from-amber-700 hover:to-amber-800 transition-all shadow-lg shadow-amber-200"
                        >
                            Сохранить
                        </button>
                    </div>
                </form>
            </Sheet>
    )
}

const SharedAccountDetails = ({ account, sales, expenses, investors, onClose, appSettings }: { account: Account, sales: Sale[], expenses: Expense[], investors: Investor[], onClose: () => void, appSettings: AppSettings }) => {
    const accountSales = sales.filter(s => s.accountId === account.id);
    const accountExpenses = expenses.filter(e => e.accountId === account.id);

    let cashBalance = 0;
    accountSales.forEach(s => {
        cashBalance += Number(s.downPayment);
        s.paymentPlan.filter(p => p.isPaid).forEach(p => cashBalance += Number(p.amount));
    });
    cashBalance -= accountExpenses.reduce((sum, e) => sum + Number(e.amount), 0);

    const receivables = accountSales
        .filter(s => s.status === 'ACTIVE')
        .reduce((sum, s) => sum + Number(s.remainingAmount), 0);

    const totalAccountEquity = cashBalance + receivables;

    const partnerStats = (account.partners || []).map(partnerId => {
        const investor = investors.find(i => i.id === partnerId);

        const deposits = accountSales
            .filter(s => s.type === 'CASH' && s.customerId === partnerId)
            .reduce((sum, s) => sum + Number(s.totalAmount), 0);

        const withdrawals = accountExpenses
            .filter(e => e.investorId === partnerId && e.payoutType === 'INVESTMENT')
            .reduce((sum, e) => sum + Number(e.amount), 0);

        const profitWithdrawals = accountExpenses
            .filter(e => e.investorId === partnerId && e.payoutType === 'PROFIT')
            .reduce((sum, e) => sum + Number(e.amount), 0);

        const netCapital = Math.max(0, deposits - withdrawals);

        return {
            id: partnerId,
            name: investor?.name || 'Unknown',
            netCapital,
            profitWithdrawals
        };
    });

    const totalNetCapital = partnerStats.reduce((sum, p) => sum + p.netCapital, 0);
    const totalProfitGenerated = Math.max(0, totalAccountEquity - totalNetCapital);

    return (
        <Sheet onClose={onClose} className="sm:max-w-md overflow-hidden flex flex-col max-h-[90vh]">
                <div className="p-6 bg-gradient-to-r from-indigo-600 to-purple-600 text-white">
                    <div className="flex items-center gap-3 mb-2">
                        <div className="w-10 h-10 rounded-2xl bg-white/20 backdrop-blur-sm flex items-center justify-center">
                            {ICONS.Users}
                        </div>
                        <div>
                            <h3 className="text-xl font-bold">{account.name}</h3>
                            <p className="text-indigo-100 text-sm">Совместный счет</p>
                        </div>
                    </div>
                </div>

                <div className="p-6 space-y-6 overflow-y-auto">
                    <div className="grid grid-cols-2 gap-4">
                        <div className="bg-gradient-to-br from-emerald-50 to-emerald-100 dark:from-emerald-900/30 dark:to-emerald-900/20 p-4 rounded-2xl">
                            <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium mb-1">Кэш в кассе</p>
                            <p className="text-xl font-bold text-emerald-800 dark:text-emerald-300">{formatCurrency(cashBalance, appSettings.showCents)} ₽</p>
                        </div>
                        <div className="bg-gradient-to-br from-amber-50 to-amber-100 dark:from-amber-900/30 dark:to-amber-900/20 p-4 rounded-2xl">
                            <p className="text-xs text-amber-700 dark:text-amber-400 font-medium mb-1">В товаре (Долги)</p>
                            <p className="text-xl font-bold text-amber-800 dark:text-amber-300">{formatCurrency(receivables, appSettings.showCents)} ₽</p>
                        </div>
                    </div>

                    <div className="bg-gradient-to-br from-slate-800 to-slate-900 text-white p-5 rounded-2xl">
                        <p className="text-slate-400 text-sm mb-2">Общая стоимость активов</p>
                        <p className="text-3xl font-bold mb-3">{formatCurrency(totalAccountEquity, appSettings.showCents)} ₽</p>
                        <div className="flex justify-between text-xs border-t border-slate-700 pt-3">
                            <span className="text-slate-400">Вложено: <span className="text-white font-medium">{formatCurrency(totalNetCapital, appSettings.showCents)} ₽</span></span>
                            <span className="text-emerald-400">Прибыль: +{formatCurrency(totalProfitGenerated, appSettings.showCents)} ₽</span>
                        </div>
                    </div>

                    <div className="space-y-3">
                        <h4 className="font-bold text-slate-800 dark:text-white flex items-center gap-2">
                            <span className="w-1.5 h-1.5 bg-indigo-500 rounded-full"></span>
                            Распределение долей
                        </h4>
                        <div className="space-y-3">
                            {partnerStats.length === 0 ? (
                                <p className="text-center text-slate-400 text-sm py-4">Нет активных партнеров</p>
                            ) : partnerStats.map(p => {
                                const sharePercent = totalNetCapital > 0 ? (p.netCapital / totalNetCapital) * 100 : 0;
                                const equityValue = totalAccountEquity * (sharePercent / 100);
                                const profitShare = Math.max(0, equityValue - p.netCapital);

                                return (
                                    <div key={p.id} className="bg-white dark:bg-slate-700 border border-slate-100 dark:border-slate-600 p-4 rounded-2xl shadow-sm hover:shadow-md transition-all">
                                        <div className="flex justify-between items-center mb-3">
                                            <span className="font-bold text-slate-800 dark:text-white">{p.name}</span>
                                            <span className="bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-400 text-xs px-3 py-1 rounded-full font-bold">
                                                {sharePercent.toFixed(1)}%
                                            </span>
                                        </div>
                                        <div className="w-full bg-slate-100 dark:bg-slate-600 h-2 rounded-full mb-4 overflow-hidden">
                                            <div className="bg-gradient-to-r from-indigo-500 to-purple-500 h-full rounded-full transition-all" style={{width: `${sharePercent}%`}}></div>
                                        </div>
                                        <div className="grid grid-cols-2 text-sm gap-3">
                                            <div>
                                                <span className="text-slate-400 dark:text-slate-400 text-xs block">Вложено</span>
                                                <span className="font-medium text-slate-800 dark:text-white">{formatCurrency(p.netCapital, appSettings.showCents)} ₽</span>
                                            </div>
                                            <div className="text-right">
                                                <span className="text-slate-400 dark:text-slate-400 text-xs block">Доля в активах</span>
                                                <span className="font-bold text-slate-800 dark:text-white">{formatCurrency(Math.round(equityValue), appSettings.showCents)} ₽</span>
                                            </div>
                                        </div>
                                        {profitShare > 0 && (
                                            <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-600 flex justify-between text-sm">
                                                <span className="text-emerald-600 font-medium">Доступная прибыль</span>
                                                <span className="font-bold text-emerald-600">+{formatCurrency(Math.round(profitShare), appSettings.showCents)} ₽</span>
                                            </div>
                                        )}
                                    </div>
                                )
                            })}
                        </div>
                    </div>
                </div>

                <div className="p-4 border-t border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
                    <button
                        onClick={onClose}
                        className="w-full py-3.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-300 font-bold rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700 transition-all"
                    >
                        Закрыть
                    </button>
                </div>
            </Sheet>
    );
};

const AccountActionModal = ({
    account,
    balance,
    onClose,
    onSelectAccount,
    onEdit,
    onSetMain,
    isManager,
    onUpdateAccount,
    onToggleHidden,
    onManagementShare,
    onPoolAccounting,
    onDelete,
    usage,
    appSettings,
    isBalanceMasked
}: {
    account: Account;
    balance: number;
    onClose: () => void;
    onSelectAccount: (id: string) => void;
    onEdit: (acc: Account) => void;
    onSetMain: (id: string) => void;
    isManager: boolean;
    onUpdateAccount?: (acc: Account) => void;
    onToggleHidden: (acc: Account) => void;
    /** Доля за управление — только у общего пула */
    onManagementShare?: (acc: Account) => void;
    onPoolAccounting?: (acc: Account) => void;
    onDelete?: (id: string) => void;
    /** Сколько операций привязано к счёту — от этого зависит, можно ли удалять */
    usage: number;
    appSettings: AppSettings;
    isBalanceMasked: boolean;
}) => {
    const Icon = accountIcons[realAccountType(account)] || Wallet;
    return (
        <Sheet onClose={onClose} className="sm:max-w-xs overflow-hidden">
                <div className="p-5">
                    <div className="flex items-center gap-3 mb-4 pb-4 border-b border-slate-100 dark:border-slate-700">
                        <div className={accountIconStyle}><Icon size={22}/></div>
                        <div className="flex-1">
                            <h3 className="font-bold text-lg text-slate-800 dark:text-white">{account.name}</h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                {(() => {
                                  const kind = realAccountType(account);
                                  return kind === 'MAIN' ? 'Основной счет'
                                    : kind === 'INVESTOR' ? 'Счет инвестора'
                                    : kind === 'SHARED' ? 'Общий счет'
                                    : kind === 'POOL' ? 'Инвестиционный пул' : 'Дополнительный счет';
                                })()}
                            </p>
                            <p className="text-sm font-bold text-indigo-600 dark:text-indigo-400 mt-1">
                                {isBalanceMasked ? '•••••• ₽' : `${formatCurrency(balance, appSettings.showCents)} ₽`}
                            </p>
                        </div>
                    </div>

                    <div className="space-y-1">
                        <button
                            onClick={() => { onSelectAccount(account.id); onClose(); }}
                            className="w-full text-left px-4 py-3 text-sm text-slate-700 dark:text-slate-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-xl flex items-center gap-3 transition-all group"
                        >
                            <span className="w-8 h-8 bg-indigo-50 dark:bg-indigo-900/30 rounded-lg flex items-center justify-center text-indigo-600 dark:text-indigo-400 dark: transition-all">
                                {ICONS.List}
                            </span>
                            <div>
                                <span className="font-medium">История операций</span>
                                <p className="text-xs text-slate-400 dark:text-slate-500">Просмотр всех движений по счету</p>
                            </div>
                        </button>

                        {isManager && onUpdateAccount && (
                            <button
                                onClick={() => { onEdit(account); onClose(); }}
                                className="w-full text-left px-4 py-3 text-sm text-slate-700 dark:text-slate-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded-xl flex items-center gap-3 transition-all group"
                            >
                                <span className="w-8 h-8 bg-amber-50 dark:bg-amber-900/30 rounded-lg flex items-center justify-center text-amber-600 dark:text-amber-400 dark: transition-all">
                                    {ICONS.Edit}
                                </span>
                                <div>
                                    <span className="font-medium">Редактировать</span>
                                    <p className="text-xs text-slate-400 dark:text-slate-500">Изменить название счета</p>
                                </div>
                            </button>
                        )}

                        {isManager && onPoolAccounting && account.type === 'POOL' && (
                            <button
                                type="button"
                                onClick={() => { onPoolAccounting(account); onClose(); }}
                                className="w-full text-left px-4 py-3 text-sm text-slate-700 dark:text-slate-300 hover:bg-sky-50 dark:hover:bg-sky-950/40 rounded-xl flex items-center gap-3 transition-all"
                            >
                                <span aria-hidden="true" className="w-8 h-8 shrink-0 bg-sky-50 dark:bg-sky-900/30 rounded-lg flex items-center justify-center text-sky-600 dark:text-sky-400">
                                    {ICONS.DateTime}
                                </span>
                                <div>
                                    <span className="font-medium">Учёт общего пула</span>
                                    <p className="text-xs text-slate-400 dark:text-slate-500">Прибыль по месяцам и участники</p>
                                </div>
                            </button>
                        )}
                        {isManager && onManagementShare && account.type === 'POOL' && !account.poolAccounting && (
                            <button
                                onClick={() => { onManagementShare(account); onClose(); }}
                                className="w-full text-left px-4 py-3 text-sm text-slate-700 dark:text-slate-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-xl flex items-center gap-3 transition-all group"
                            >
                                <span className="w-8 h-8 bg-indigo-50 dark:bg-indigo-900/30 rounded-lg flex items-center justify-center text-indigo-600 dark:text-indigo-400 transition-all">
                                    {ICONS.Users}
                                </span>
                                <div>
                                    <span className="font-medium">Доля за управление</span>
                                    <p className="text-xs text-slate-400 dark:text-slate-500">Кому идёт остаток прибыли после инвесторов</p>
                                </div>
                            </button>
                        )}

                        {isManager && account.type !== 'MAIN' && !account.isMain && (
                            <button
                                onClick={() => { onSetMain(account.id); onClose(); }}
                                className="w-full text-left px-4 py-3 text-sm text-slate-700 dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-xl flex items-center gap-3 transition-all group"
                            >
                                <span className="w-8 h-8 bg-emerald-50 dark:bg-emerald-900/30 rounded-lg flex items-center justify-center text-emerald-600 dark:text-emerald-400 dark: transition-all">
                                    {ICONS.Check}
                                </span>
                                <div>
                                    <span className="font-medium">Сделать основным</span>
                                    <p className="text-xs text-slate-400 dark:text-slate-500">Установить как основной счет</p>
                                </div>
                            </button>
                        )}

                        {/* Основной счёт прятать нельзя — иначе касса останется без счёта по умолчанию */}
                        {isManager && onUpdateAccount && account.type !== 'MAIN' && !account.isMain && (
                            <button
                                onClick={() => { onToggleHidden(account); onClose(); }}
                                className="w-full text-left px-4 py-3 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/60 rounded-xl flex items-center gap-3 transition-all group"
                            >
                                <span className="w-8 h-8 bg-slate-100 dark:bg-slate-700 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 dark: transition-all">
                                    {account.isArchived ? ICONS.Unarchive : ICONS.Archive}
                                </span>
                                <div>
                                    <span className="font-medium">{account.isArchived ? 'Вернуть счет' : 'Скрыть счет'}</span>
                                    <p className="text-xs text-slate-400 dark:text-slate-500">
                                        {account.isArchived
                                            ? 'Показать карточку в общем списке'
                                            : 'Убрать карточку из списка, данные сохранятся'}
                                    </p>
                                </div>
                            </button>
                        )}
                        {/* Удаление — только у пустого счёта и только у своих:
                            счёт инвестора уходит вместе с инвестором, основной
                            нельзя оставить кассу без счёта по умолчанию.
                            Непустой счёт скрывают, а не удаляют, поэтому кнопки
                            там просто нет — вместо неё подсказка. */}
                        {isManager && onDelete && account.type !== 'MAIN' && !account.isMain
                          && account.type !== 'INVESTOR' && account.type !== 'POOL' && (
                            usage > 0 ? (
                              <p className="px-4 py-3 text-xs text-slate-400 dark:text-slate-500">
                                Счёт нельзя удалить: на нём {usage} операц. Скройте его — данные останутся.
                              </p>
                            ) : (
                              <button
                                  onClick={async () => { if (await appConfirm(`Удалить счёт «${account.name}»? Операций на нём нет, отменить будет нельзя.`)) { onDelete(account.id); onClose(); } }}
                                  className="w-full text-left px-4 py-3 text-sm text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl flex items-center gap-3 transition-all group"
                              >
                                  <span className="w-8 h-8 bg-rose-50 dark:bg-rose-900/30 rounded-lg flex items-center justify-center text-rose-600 dark:text-rose-400 transition-all">
                                      {ICONS.Delete}
                                  </span>
                                  <div>
                                      <span className="font-medium">Удалить счёт</span>
                                      <p className="text-xs text-slate-400 dark:text-slate-500">Пустой счёт, операций нет</p>
                                  </div>
                              </button>
                            )
                        )}
                    </div>

                    <button
                        onClick={onClose}
                        className="w-full mt-4 py-3 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-medium rounded-xl hover:bg-slate-200 dark:hover:bg-slate-600 transition-all flex items-center justify-center gap-2"
                    >
                        <span>✕</span>
                        <span>Закрыть</span>
                    </button>
                </div>
            </Sheet>
    );
};

const CashRegister: React.FC<CashRegisterProps> = ({
    accounts, sales, expenses, investors, customers, retailSales = [], onAddAccount, onAction, onSelectAccount, onSetMainAccount, onUpdateAccount, onPoolChanged, onInvestorProfile, lockedInvestorIds = [],
    onSelectCustomer, onOpenContract, isManager, myProfitPeriod, setMyProfitPeriod, appSettings,
    partnershipAccountIds = [], lockedAccountIds = [], accountUsage = {}, onDeleteAccount,
    isInvestor: viewerIsInvestor = false,
    warehouses = [], stockMovements = [], products = [], suppliers = [], onOpenJournalDoc,
}) => {
  // Прибыль только с платежей графика: первый взнос её не несёт (см. saleProfitMargin)
  const profitFromPaymentsOnly = !!appSettings?.profitFromPaymentsOnly;
  const [isAdding, setIsAdding] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [poolParticipantId, setPoolParticipantId] = useState<string>();
  const [poolAccount, setPoolAccount] = useState<Account | null>(null);
  const [managementAccount, setManagementAccount] = useState<Account | null>(null);
  const [selectedSharedAccount, setSelectedSharedAccount] = useState<Account | null>(null);
  const [activeMenuAccount, setActiveMenuAccount] = useState<Account | null>(null);

  // Маскировка суммы — у каждого счёта своя. Это локальная приватность «от посторонних
  // глаз», поэтому список живёт в localStorage устройства, а не в данных счёта: скрыв
  // сумму на телефоне, пользователь не ждёт, что она пропадёт и на компьютере.
  const [maskedAccountIds, setMaskedAccountIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('finuchet_masked_accounts');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const toggleAccountMask = (accountId: string) => {
    setMaskedAccountIds(prev => {
      const next = prev.includes(accountId)
        ? prev.filter(id => id !== accountId)
        : [...prev, accountId];
      localStorage.setItem('finuchet_masked_accounts', JSON.stringify(next));
      return next;
    });
  };

  const isMasked = (accountId: string) => maskedAccountIds.includes(accountId);

  const [showHiddenAccounts, setShowHiddenAccounts] = useState(false);
  // Прибыль больше не отдельная вкладка: она принадлежит конкретному счёту и
  // открывается его страницей — как выписка по карте в банке. Общий экран
  // остаётся списком счетов, а цифры показываются там, где к ним есть вопрос.
  const [detailsAccountId, setDetailsAccountId] = useState<string | null>(null);
  const detailsAccount = accounts.find(a => a.id === detailsAccountId) ?? null;
  const screenAccount=poolAccount || selectedSharedAccount || detailsAccount;
  useAgentScreen('CASH_REGISTER',screenAccount ? {kind:'accounts',id:screenAccount.id,label:screenAccount.name} : null);
  // Тот же ключ, что у баланса на Главной: «скрыть суммы» — одно намерение, и
  // прятать их по отдельности в двух местах пришлось бы дважды.
  const [hideTotal, setHideTotal] = useState(() => {
    try { return localStorage.getItem('finuchet_hide_balance') === '1'; } catch { return false; }
  });
  const toggleHideTotal = () => {
    setHideTotal(v => {
      try { localStorage.setItem('finuchet_hide_balance', v ? '0' : '1'); } catch { /* приватный режим */ }
      return !v;
    });
  };
  const [showProfitFilters, setShowProfitFilters] = useState(false);
  const [showInvestment, setShowInvestment] = useState(false);
  const [showReinvestments,setShowReinvestments]=useState(false);
  const [cashMode, setCashMode] = useState<'TRANSFER'|'REINVEST'|'MANUAL'|'PLAN'|'PROFIT_TRANSFER'>();
  const [receipt,setReceipt] = useState('');
  const [showPayoutChoice,setShowPayoutChoice] = useState(false);

  const openAccountDetails = (acc: Account) => {
    // Готовые расчёты прибыли уже фильтруются этим состоянием — переиспользуем
    // его вместо второго механизма «текущий счёт».
    setProfitFilterAccountId(acc.id);
    setProfitFilterInvestorId('ALL');
    // Каждый счёт открывается с «Рассрочки»: вкладка, оставшаяся от прошлого
    // счёта, путала бы — у другого счёта «Наличных» может не быть вовсе.
    setAccountTab('installments');
    setReceipt('');
    setShowReinvestments(false);
    setDetailsAccountId(acc.id);
  };
  const canOpenMember = isManager && detailsAccount?.type === 'POOL'
    && detailsAccount.poolAccounting?.version === 1 && !lockedAccountIds.includes(detailsAccount.id);
  const openMember = (id: string) => {
    if (!canOpenMember) return;
    setPoolParticipantId(id);
    setPoolAccount(detailsAccount);
  };
  const closeAccountDetails = () => {
    setShowPayoutChoice(false);
    setShowReinvestments(false);
    setCashMode(undefined);
    setReceipt('');
    setDetailsAccountId(null);
    setProfitFilterAccountId('ALL');
    setProfitFilterInvestorId('ALL');
  };

  // Период хранится в App (myProfitPeriod) — здесь только режим выбора.
  // При возврате на страницу восстанавливаем его по уже выставленным датам.
  const [periodMode, setPeriodMode] = useState<PeriodMode>(() => {
    const { start, end } = myProfitPeriod;
    if (!start || start <= ALL_TIME_START) return 'ALL';
    if (end === todayStr()) {
      if (start === todayStr()) return 'TODAY';
      if (start === weekAgoStr()) return 'WEEK';
      if (start === monthStartStr()) return 'MONTH';
    }
    return 'CUSTOM';
  });

  const applyPeriodMode = (mode: PeriodMode) => {
    setPeriodMode(mode);
    if (mode === 'ALL') setMyProfitPeriod({ start: ALL_TIME_START, end: todayStr() });
    else if (mode === 'TODAY') setMyProfitPeriod({ start: todayStr(), end: todayStr() });
    else if (mode === 'WEEK') setMyProfitPeriod({ start: weekAgoStr(), end: todayStr() });
    else if (mode === 'MONTH') setMyProfitPeriod({ start: monthStartStr(), end: todayStr() });
    else if (!myProfitPeriod.start || myProfitPeriod.start <= ALL_TIME_START) {
      // «Свой» поверх «всего времени» — подставляем осмысленную заготовку
      setMyProfitPeriod({ start: monthStartStr(), end: todayStr() });
    }
  };

  // Вкладки страницы счёта. «Наличные» есть только у счёта, к которому привязан
  // склад: у остальных показывать там нечего. Инвестору магазин не показываем.
  const [accountTab, setAccountTab] = useState<'installments' | 'cash'>('installments');
  const cashWarehouses = useMemo(
    () => (detailsAccount && !viewerIsInvestor ? accountWarehouses(detailsAccount.id, warehouses) : []),
    [detailsAccount, warehouses, viewerIsInvestor]
  );
  const showCashTab = cashWarehouses.length > 0;
  // Период магазина — по местному календарю (см. cashPeriodFor): даты кнопок периода
  // записаны по UTC, и ночью «Сегодня» показывало бы вчерашний день. Считаем на
  // каждой отрисовке, а не в useMemo: страница может простоять открытой за полночь.
  const cashPeriod = cashPeriodFor(periodMode, myProfitPeriod);
  // Считаем, только пока вкладка открыта: на странице рассрочки эти цифры не нужны.
  const cashSummary = useMemo(() => {
    if (!detailsAccount || !showCashTab || accountTab !== 'cash') return null;
    return accountCashSummary({
      accountId: detailsAccount.id, warehouses, retailSales, movements: stockMovements, products,
      expenses, customers, suppliers, period: { start: cashPeriod.start, end: cashPeriod.end },
    });
  }, [detailsAccount, showCashTab, accountTab, cashPeriod.start, cashPeriod.end, warehouses, retailSales,
      stockMovements, products, expenses, customers, suppliers]);

  const visibleAccounts = useMemo(() => accounts.filter(a => !a.isArchived), [accounts]);
  const hiddenAccounts = useMemo(() => accounts.filter(a => a.isArchived), [accounts]);

  const handleToggleHidden = (acc: Account) => {
    if (!onUpdateAccount) return;
    onUpdateAccount({ ...acc, isArchived: !acc.isArchived });
  };

  // Скрытую сумму заменяем строкой похожей ширины, чтобы карточка не «прыгала»
  const renderAmount = (accountId: string, value: number) =>
    isMasked(accountId) ? '•••••• ₽' : `${formatCurrency(value, appSettings.showCents)} ₽`;

 // 🔹 Добавьте новые состояния в начало компонента (после других useState)
const [profitDialog, setProfitDialog] = useState<{who:'manager'|'investors';view:CashProfitView}|null>(null);
const [profitFilterAccountId, setProfitFilterAccountId] = useState<string>('ALL');
const [profitFilterInvestorId, setProfitFilterInvestorId] = useState<string>('ALL');
  const investorProfitRef = useRef<HTMLDivElement>(null);
  const [investorScrollRequest, setInvestorScrollRequest] = useState(0);
  const selectProfitInvestor = (id:string) => {
    setProfitFilterInvestorId(id);
    setInvestorScrollRequest(request => request + 1);
  };
  useEffect(() => {
    if (!investorScrollRequest || profitFilterInvestorId === 'ALL') return;
    // После обновления цифр и закрытия списка прокручиваем саму страницу счёта.
    const frame = requestAnimationFrame(() => investorProfitRef.current?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      block: 'start',
    }));
    return () => cancelAnimationFrame(frame);
  }, [investorScrollRequest, profitFilterInvestorId]);

  // Шаг «назад» принадлежит самому верхнему окну, а не странице под ним.
  // Без этого свайп от края закрывал карточку счёта ПОД открытым окном,
  // и окно оставалось висеть над списком счетов. Порядок проверок — от самого
  // верхнего слоя к нижнему.
  useBackInterceptor(
    !!(selectedSharedAccount || editingAccount || managementAccount || activeMenuAccount),
    () => {
      if (selectedSharedAccount) { setSelectedSharedAccount(null); return; }
      if (editingAccount) { setEditingAccount(null); return; }
      if (managementAccount) { setManagementAccount(null); return; }
      setActiveMenuAccount(null);
    }
  );

// ... (остальной код без изменений до блока "Моя прибыль") ...
  // 🔒 Та же формула, что на Главной и везде, где показывают деньги счёта.
  // Здесь была своя копия, и она не знала ни о розничных чеках, ни о стартовом
  // балансе: продажа за наличные проходила, деньги на Главной появлялись, а в
  // кассе счёт оставался прежним — два экрана называли разные суммы остатком
  // одного и того же счёта.
  const accountBalances = useMemo(
    () => computeAccountBalances(accounts, sales, expenses, retailSales),
    [accounts, sales, expenses, retailSales]
  );

  // 🔹 Прибыль менеджера (ожидаемая)
  const calculatedExpectedProfit = useMemo(() => {
    let totalProfit = 0;

    const salesWithProfit = sales.filter(s =>
        (s.status === 'ACTIVE' || s.status === 'COMPLETED' || s.status === 'DRAFT')
        && s.buyPrice > 0
    );

    salesWithProfit.forEach(sale => {
        if (profitFilterAccountId !== 'ALL' && sale.accountId !== profitFilterAccountId) return;

        // 🔧 ИЗМЕНЕНИЕ: считаем только ожидаемую прибыль от остатка
        if (sale.status === 'ACTIVE' || sale.status === 'DRAFT') {
            const profitMargin = saleProfitMargin(sale, profitFromPaymentsOnly);

            const account = accounts.find(a => a.id === sale.accountId);
            // Будущие платежи — прогноз по текущему составу кассы
            const managerProfitShare = expectedManagerPercent(account, investors, sale) / 100;

            // 🔧 Только от остатка долга, как у инвестора!
            totalProfit += sale.remainingAmount * profitMargin * managerProfitShare;
        }
    });

    return totalProfit;
}, [sales, accounts, investors, profitFilterAccountId, profitFromPaymentsOnly]);

  // Один отчёт для карточек, окон и состава пула. Предустановленные периоды
  // следуют местному календарю, включая переход через полночь.
  const profitPeriod = periodMode === 'CUSTOM' ? myProfitPeriod
    : periodMode === 'ALL' ? {start:ALL_TIME_START,end:todayStr()} : cashPeriod;
  const profitLedgers = useMemo(() => cashProfitLedgers({sales,expenses,accounts,investors,customers,
    accountId:profitFilterAccountId,period:profitPeriod,profitFromPaymentsOnly}),
    [sales,expenses,accounts,investors,customers,profitFilterAccountId,profitPeriod.start,profitPeriod.end,profitFromPaymentsOnly]);
  const managerLedger=profitLedgers.manager;
  const selectedManagerInvestor=detailsAccount?.type==='POOL'&&detailsAccount.poolMemberIds?.includes(profitFilterInvestorId)
    ? investors.find(i=>i.id===profitFilterInvestorId) : undefined;
  const hideManagerProfit=!!selectedManagerInvestor&&Number(poolInvestorRate(detailsAccount,selectedManagerInvestor))===100;
  const managerAccrualLedger=selectedManagerInvestor
    ? profitLedgers.managerAccrualsByInvestor.get(selectedManagerInvestor.id)||combineCashProfitLedgers([]) : managerLedger;
  const managerExpectedInFilter=useMemo(()=>{
    if(!selectedManagerInvestor)return calculatedExpectedProfit;
    let total=0;
    for(const sale of sales){
      if(sale.accountId!==detailsAccount?.id||sale.buyPrice<=0||!['ACTIVE','DRAFT'].includes(sale.status))continue;
      const account=accounts.find(a=>a.id===sale.accountId);
      const percentage=expectedManagerOriginShares(account,investors,sale).find(s=>s.investor.id===selectedManagerInvestor.id)?.percentage||0;
      total+=sale.remainingAmount*saleProfitMargin(sale,profitFromPaymentsOnly)*percentage/100;
    }
    return total;
  },[sales,accounts,investors,detailsAccount?.id,selectedManagerInvestor?.id,calculatedExpectedProfit,profitFromPaymentsOnly]);
  const investorLedger=useMemo(()=>combineCashProfitLedgers(
    profitFilterInvestorId === 'ALL' ? [...profitLedgers.investors.values()]
      : [profitLedgers.investors.get(profitFilterInvestorId)].filter((l):l is NonNullable<typeof l>=>!!l)
  ),[profitLedgers,profitFilterInvestorId]);
  const totalManagerProfitEarned=managerLedger.received;
  const totalManagerProfitWithdrawn=managerLedger.paid;
  const managerProfitBalance=managerLedger.available;


  // Ожидаемая прибыль сохраняет прежнее правило. Полученная и списанная
  // берутся из тех же строк, которые открываются по нажатию на карточки.
  const investorProfitBreakdown=useMemo(()=>{
    const map=new Map<string,{investor:Investor;expectedProfit:number}>();
    const ensure=(investor:Investor)=>{let r=map.get(investor.id);if(!r){r={investor,expectedProfit:0};map.set(investor.id,r);}return r;};
    const selected=accounts.find(a=>a.id===profitFilterAccountId);
    if(selected)(selected.type==='POOL'?(selected.poolMemberIds||[]):selected.ownerId?[selected.ownerId]:[])
      .forEach(id=>{const i=investors.find(i=>i.id===id);if(i)ensure(i);});
    for(const id of profitLedgers.investors.keys()){const i=investors.find(i=>i.id===id);if(i)ensure(i);}
    for(const sale of sales){
      if(profitFilterAccountId!=='ALL'&&sale.accountId!==profitFilterAccountId)continue;
      if(sale.buyPrice<=0||sale.totalAmount<=sale.buyPrice||!['ACTIVE','DRAFT'].includes(sale.status))continue;
      const account=accounts.find(a=>a.id===sale.accountId);if(!account||account.type==='SHARED')continue;
      const profit=sale.remainingAmount*saleProfitMargin(sale,profitFromPaymentsOnly);
      for(const {investor,percentage} of expectedProfitShares(account,investors,sale))ensure(investor).expectedProfit+=profit*percentage/100;
    }
    return [...map.values()].map(r=>{const l=profitLedgers.investors.get(r.investor.id);
      return {...r,expectedProfit:Math.round(r.expectedProfit*100)/100,receivedProfit:l?.received||0,totalWithdrawn:l?.deducted||0,balance:l?.available||0};
    }).sort((a,b)=>b.receivedProfit-a.receivedProfit);
  },[sales,accounts,investors,profitFilterAccountId,profitFromPaymentsOnly,profitLedgers]);

  // 🔹 Состав пула — тот же разрез, что в отчётах: чей это капитал, какая у человека
  // доля и что с неё набежало за выбранный период. На странице общего счёта до сих пор
  // были только суммарные цифры, и понять, кому принадлежат деньги в общей кассе,
  // можно было лишь уйдя в карточку каждого инвестора.
  const poolComposition = useMemo(() => {
    const acc = detailsAccount;
    if (!acc || acc.type !== 'POOL') return null;

    const nowMs = Date.now();
    const members = (acc.poolMemberIds || [])
      .map(id => investors.find(i => i.id === id))
      .filter((i): i is Investor => !!i);
    if (members.length === 0) return null;

    // Вышедшие из пула капитал больше не держат — их доля равна нулю, но строку
    // оставляем: иначе история «кто здесь был» пропадает из виду совсем.
    const totalCapital = members.reduce((sum, m) => {
      const period = getActivePeriodAt(m, nowMs);
      return sum + (period ? period.initialAmount : 0);
    }, 0);
    const profitShares = getAccountShares(acc, investors);

    const rows = members.map(m => {
      const period = getActivePeriodAt(m, nowMs);
      const amount = period ? period.initialAmount : 0;
      const stats = investorProfitBreakdown.find(b => b.investor.id === m.id);
      return {
        investor: m,
        isActive: period !== null,
        amount,
        capitalShare: totalCapital > 0 ? amount / totalCapital * 100 : 0,
        profitShare: profitShares.find(sh => sh.investor.id === m.id)?.percentage ?? 0,
        expectedProfit: stats?.expectedProfit ?? 0,
        receivedProfit: stats?.receivedProfit ?? 0,
        palette: investorPalette(m.id),
      };
    });

    // Прибыль менеджера по этому же счёту и периоду — уже посчитана для карточек ниже.
    // Своего капитала в пуле у него нет, но доля прибыли есть, и без её суммы строка
    // «Менеджер» стояла с прочерками, а итог не сходился с реальной прибылью счёта.
    // «Это я» (Investor.isOwner): владелец вложил свои деньги — его строка инвестора
    // и строка «Менеджер» показываются одной. Расчёт тот же, меняется только показ.
    const ownerId = (rows.find(r => r.investor.isOwner && r.isActive) || rows.find(r => r.investor.isOwner))?.investor.id;

    return {
      rows,
      ownerId,
      totalCapital,
      managerShare: getManagerSharePercent(acc, investors),
      managerExpected: calculatedExpectedProfit,
      managerReceived: totalManagerProfitEarned,
      expectedTotal: rows.reduce((sum, r) => sum + r.expectedProfit, 0) + calculatedExpectedProfit,
      receivedTotal: rows.reduce((sum, r) => sum + r.receivedProfit, 0) + totalManagerProfitEarned,
    };
  }, [detailsAccount, investors, investorProfitBreakdown, calculatedExpectedProfit, totalManagerProfitEarned]);

  // 🔹 Свои деньги в этом счёте: сколько вложено и сколько уже вернули себе.
  // У инвестора вложенное видно в его карточке, у владельца до сих пор не было
  // видно нигде — стартовый баланс, внесения и выплаты себе лежали в трёх разных
  // местах и нигде не сходились.
  const investment = useMemo(
    () => accountInvestment(detailsAccount || undefined, sales, expenses),
    [detailsAccount, sales, expenses]
  );

  // Из чего сложилось — чтобы цифру можно было проверить, а не поверить ей.
  const investmentRows = useMemo(() => {
    if (!detailsAccount) return [] as { id: string; date: string; title: string; amount: number; kind: 'IN' | 'OUT' }[];
    const rows = [
      ...(detailsAccount.cashEntries || []).filter(r=>r.kind==='REINVEST').map(r=>({
        id:r.id,date:r.date,title:r.reversalOf?'Отмена реинвестиции':'Из прибыли в капитал',amount:Math.abs(r.amount),kind:(r.reversalOf?'OUT':'IN') as 'OUT'|'IN',
      })),
      ...sales
        .filter(x => x.accountId === detailsAccount.id && x.customerId === SYSTEM_INCOME_CUSTOMER)
        .map(x => ({
          id: x.id, date: x.startDate, title: x.productName || 'Внесение',
          amount: Number(x.downPayment) || 0, kind: 'IN' as const,
        })),
      ...expenses
        .filter(e => e.accountId === detailsAccount.id
          && e.category === 'Моя выплата'
          && e.managerPayoutSource === 'CAPITAL'
          && e.isRefund !== true)
        .map(e => ({
          id: e.id, date: e.date, title: e.title || 'Выплата себе',
          amount: Number(e.amount) || 0, kind: 'OUT' as const,
        })),
    ];
    return rows.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [detailsAccount, sales, expenses]);

  // Если выбран конкретный инвестор — показываем только его цифры, иначе сумму по всем.
  const investorProfitStats = useMemo(() => {
    const relevant = profitFilterInvestorId === 'ALL'
        ? investorProfitBreakdown
        : investorProfitBreakdown.filter(m => m.investor.id === profitFilterInvestorId);
    if (relevant.length === 0) return null;
    const sum = (key: 'expectedProfit' | 'receivedProfit' | 'totalWithdrawn' | 'balance') =>
        Math.round(relevant.reduce((s, m) => s + m[key], 0) * 100) / 100;
    return {
        expectedProfit: sum('expectedProfit'),
        receivedProfit: investorLedger.received,
        totalWithdrawn: investorLedger.deducted,
        balance: investorLedger.available
    };
}, [investorProfitBreakdown, profitFilterInvestorId, investorLedger]);

  const handleAccountCreated = (account:CreatedAccount) => {
    setIsAdding(false);
    openAccountDetails(account);
    setReceipt(account._isOffline?'Счёт сохранён на устройстве':'Счёт создан');
  };

  const singleInvestor = isManager && detailsAccount && isInvestorCash(detailsAccount) && !detailsAccount.isArchived
    && !lockedAccountIds.includes(detailsAccount.id) && !partnershipAccountIds.includes(detailsAccount.id)
    ? investors.find(i=>i.id===detailsAccount.ownerId) : undefined;
  const linked = !!singleInvestor && accounts.some(a=>a.id!==detailsAccount?.id &&
    (a.ownerId===singleInvestor.id || a.poolMemberIds?.includes(singleInvestor.id)));
  const recipients = detailsAccount && onPoolChanged && (canOpenMember || singleInvestor)
    ? investors.filter(i => !lockedInvestorIds.includes(i.id) && canReceiveProfit(detailsAccount,i)) : [];
  const personalAccounts = visibleAccounts.filter(a => isPersonalCashAccount(a)
    && !lockedAccountIds.includes(a.id) && !partnershipAccountIds.includes(a.id));
  const personal = !!detailsAccount && personalAccounts.includes(detailsAccount);
  const totalProfitLimit = useMemo(()=>personal && detailsAccount && isManager
    ? personalProfitLimit(detailsAccount, sales, expenses, profitFromPaymentsOnly) : 0,
    [personal,detailsAccount,isManager,sales,expenses,profitFromPaymentsOnly]);
  const reinvestLimit = periodMode === 'ALL' ? totalProfitLimit
    : Math.min(totalProfitLimit, Math.max(0, managerLedger.available));
  const openOperations = () => {
    if (!detailsAccount) return;
    onSelectAccount(detailsAccount.id);
  };
  const recent = useMemo(() => {
    if (!detailsAccount || !isManager) return [];
    const id = detailsAccount.id;
    const rows = buildMoneyOperations({accounts, customers, investors, retailSales,
      sales:sales.filter(s=>s.accountId===id),expenses:expenses.filter(e=>e.accountId===id)})
      .filter(r=>r.accountId===id).slice(0,5).map(r=>({
        id:r.id, date:r.date, title:r.manualIncome || r.title==='Системная операция' ? r.description : r.title || r.description,
        amount:r.type==='INCOME' ? r.amount : -r.amount, internal:false,
      }));
    for (const r of detailsAccount.cashEntries || []) if (r.kind === 'REINVEST' && !r.fromManager)
      rows.push({id:r.id,date:r.date,title:r.reversalOf?'Отмена реинвестиции':detailsAccount.ownerId ? (r.investorId?'В капитал инвестора':'В капитал управляющего') : 'Из прибыли в капитал',amount:r.amount,internal:true});
    for (const r of profitTransferHistory(detailsAccount).slice(0,5)) {
      const name = investors.find(i=>i.id===r.investorId)?.name || 'Инвестор';
      rows.push({id:r.id, date:r.date, title:r.label+' · '+name, amount:r.amount, internal:true});
    }
    return rows.sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)).slice(0,5);
  },[detailsAccount,isManager,accounts,customers,investors,retailSales,sales,expenses]);
  const total = visibleAccounts.reduce((sum,a)=>sum+(accountBalances[a.id] || 0),0);
  const balanceText = (value:number) => formatCurrency(value,appSettings.showCents)+' ₽';
  const receiptLine = receipt && <p role="status" className="text-center text-sm text-slate-600 dark:text-slate-300">{receipt}</p>;
  return (
    <div className="mx-auto w-full max-w-6xl animate-fade-in space-y-5 pb-20 pt-1 sm:px-4 sm:pt-5">
      <header className="flex items-center justify-between gap-3">
        <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Касса</h2>
        {isManager && <button type="button" onClick={()=>setIsAdding(true)}
          className="cash-accent flex items-center gap-1.5 rounded-xl px-2 py-2 text-sm font-semibold text-indigo-600">
          <Plus size={18}/> Новый счёт
        </button>}
      </header>
      {!!visibleAccounts.length && <>
        <section className={cashBalanceCard+' cash-balance @container flex flex-col gap-5'}>
          <div className="min-w-0 text-center">
            <p className="text-sm text-slate-500 dark:text-slate-400">Всего в кассе</p>
            <div className="mt-1 grid grid-cols-[2.5rem_minmax(0,1fr)_2.5rem] items-center gap-1">
              <strong className="col-start-2 min-w-0 break-words text-3xl font-bold tracking-tight tabular-nums @3xl:text-4xl">{hideTotal?'••••••':balanceText(total)}</strong>
              <button type="button" className="shrink-0 p-2 text-slate-400" aria-label={hideTotal?'Показать сумму':'Скрыть сумму'}
                onClick={toggleHideTotal}>{hideTotal?<EyeOff size={20}/>:<Eye size={20}/>}</button>
            </div>
          </div>
          {isManager && <div className="flex justify-center gap-2 max-sm:[&>button]:flex-1 max-sm:[&>button]:flex-col max-sm:[&>button]:px-1 max-sm:[&>button]:py-2.5 max-sm:[&>button]:text-xs">
            <button type="button" className={cashAction+' cash-income-action'} onClick={()=>onAction('INCOME')}><ArrowDownLeft size={18} className="cash-in"/>Приход</button>
            <button type="button" className={cashAction+' cash-expense-action'} onClick={()=>onAction('EXPENSE')}><ArrowUpRight size={18} className="cash-out"/>Расход</button>
            {personalAccounts.length>1 && onPoolChanged && <button type="button" className={cashAction} onClick={()=>setCashMode('TRANSFER')}><ArrowLeftRight size={18} className="cash-accent"/>Перевод</button>}
          </div>}
        </section>
        {!detailsAccount && receiptLine}
      </>}
      {showReinvestments&&detailsAccount&&onPoolChanged&&<ReinvestmentHistorySheet key={detailsAccount.id} account={detailsAccount} investors={investors} showCents={appSettings.showCents}
        onClose={()=>setShowReinvestments(false)} onSaved={changed=>{onPoolChanged(changed);setReceipt('Реинвестиция отменена');}}/>}
      {cashMode==='PROFIT_TRANSFER' && detailsAccount && onPoolChanged && <ProfitTransferSheet
        account={detailsAccount} accounts={accounts} recipients={recipients}
        standalone={singleInvestor ? investorCashProfit(detailsAccount,singleInvestor,sales,expenses,profitFromPaymentsOnly,Date.now()) : undefined}
        onChanged={onPoolChanged} onClose={()=>setCashMode(undefined)}/>}
      {(cashMode==='PLAN'||cashMode==='MANUAL') && singleInvestor && detailsAccount && onPoolChanged &&
        <InvestorReinvestment account={detailsAccount} investor={singleInvestor} linked={linked} auto={cashMode==='PLAN'}
          showCents={appSettings.showCents}
          limits={investorCashProfit(detailsAccount,singleInvestor,sales,expenses,profitFromPaymentsOnly)}
          onClose={()=>setCashMode(undefined)} onSaved={(changed,auto)=>{
            onPoolChanged(changed);
            setReceipt(auto?'Настройки сохранены':'Прибыль переведена в капитал');
          }}/>}
      {onPoolChanged && (cashMode==='TRANSFER' || (cashMode==='REINVEST' && personal && detailsAccount)) &&
        <CashEntrySheet accounts={personalAccounts} balances={accountBalances}
          showCents={appSettings.showCents}
          reinvest={cashMode==='REINVEST' && detailsAccount ? {account:detailsAccount,limit:reinvestLimit} : undefined}
          onClose={()=>setCashMode(undefined)} onSaved={changed=>{
            onPoolChanged(changed);
            setReceipt(cashMode==='REINVEST'?'Прибыль переведена в капитал':'Перевод выполнен');
          }}/>}
      {/* Modals */}
      {poolAccount && <PoolAccountingSheet
        account={poolAccount} participantsFirst={detailsAccount?.id === poolAccount.id}
        initialInvestorId={poolParticipantId}
        onInvestorProfile={onInvestorProfile && !lockedAccountIds.includes(poolAccount.id)
          ? id => {
              setPoolAccount(null);
              setPoolParticipantId(undefined);
              onInvestorProfile(id, poolAccount.id);
            } : undefined}
        lockedInvestorIds={lockedInvestorIds}
        onClose={() => { setPoolAccount(null); setPoolParticipantId(undefined); }}
        onChanged={onPoolChanged || (() => {})}
        onMoneyAction={(action, context) => {
          setPoolAccount(null);
          setPoolParticipantId(undefined);
          if (action === 'deposit') onAction('INCOME', context);
          else onAction('EXPENSE', { ...context, poolPayout: true });
        }}
      />}
      {isAdding && <CreateAccountSheet onClose={() => setIsAdding(false)}
        onCreate={(name,id)=>onAddAccount(name,'CUSTOM',undefined,id)} onCreated={handleAccountCreated} />}
      {editingAccount && onUpdateAccount && (
        <EditAccountModal account={editingAccount} onClose={() => setEditingAccount(null)} onUpdate={onUpdateAccount} />
      )}
      {managementAccount && onUpdateAccount && (
        <ManagementShareSheet account={managementAccount} investors={investors} onClose={() => setManagementAccount(null)} onSave={onUpdateAccount} />
      )}

      {/* Account Cards */}
      {accounts.length === 0 ? (
        <div className="bg-gradient-to-br from-slate-50 to-indigo-50 dark:from-slate-800 dark:to-indigo-950/30 rounded-3xl p-8 sm:p-12 text-center border-2 border-dashed border-indigo-200 dark:border-indigo-900/50">
          <div className="w-16 h-16 sm:w-20 sm:h-20 bg-white dark:bg-slate-800 rounded-2xl sm:rounded-3xl flex items-center justify-center mx-auto mb-4 ">
            <span className="text-2xl sm:text-3xl text-indigo-400">{ICONS.Wallet}</span>
          </div>
          <h3 className="text-lg sm:text-xl font-bold text-slate-800 dark:text-white mb-2">Нет созданных счетов</h3>
          <p className="text-sm sm:text-base text-slate-500 dark:text-slate-400 mb-6">Создайте первый счет для начала работы</p>
          {isManager && (
            <button onClick={() => setIsAdding(true)} className="inline-flex items-center gap-2 bg-gradient-to-r from-indigo-600 to-indigo-700 text-white px-5 py-2.5 sm:px-6 sm:py-3 rounded-xl font-bold hover:from-indigo-700 hover:to-indigo-800 transition-all text-sm sm:text-base">
              <span><Plus size={20} aria-hidden/></span><span>Создать счет</span>
            </button>
          )}
        </div>
      ) : visibleAccounts.length === 0 ? (
        // Счета есть, но все спрятаны — иначе на месте сетки была бы пустота без объяснений
        <div className="bg-slate-50 dark:bg-slate-800/60 rounded-3xl p-8 text-center border-2 border-dashed border-slate-200 dark:border-slate-700">
          <div className="flex justify-center mb-3 text-slate-400 dark:text-slate-500">{ICONS.Archive}</div>
          <h3 className="text-base sm:text-lg font-bold text-slate-700 dark:text-slate-200 mb-1">Все счета скрыты</h3>
          <p className="text-sm text-slate-500 dark:text-slate-400">Верните нужный счет в списке ниже</p>
        </div>
      ) : (
        <section className="space-y-3">
          <h3 className="text-lg font-bold text-slate-900 dark:text-white">Счета</h3>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3 sm:gap-4">
            {visibleAccounts.map(acc => {
              const isLocked=lockedAccountIds.includes(acc.id);
              const kind=realAccountType(acc);
              const Icon=accountIcons[kind] || Wallet;
              const MaskIcon=isMasked(acc.id)?EyeOff:Eye;
              return <article key={acc.id} className={cashCard+' relative transition-shadow hover:shadow-md sm:!p-5'}>
                <div className="flex items-center gap-3">
                  <span className={accountIconStyle}><Icon size={21} strokeWidth={1.8}/></span>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate font-semibold">{acc.name}</h3>
                    {(acc.isMain || acc.type==='MAIN') && <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">Основной</p>}
                  </div>
                  <button type="button" aria-label={'Действия со счётом '+acc.name} onClick={()=>setActiveMenuAccount(acc)}
                    className="relative z-10 -mr-2 rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-700"><Ellipsis size={20}/></button>
                </div>
                <div className="mt-4 flex items-center justify-between gap-2">
                  <strong className="min-w-0 break-words text-2xl font-bold tracking-tight tabular-nums">{renderAmount(acc.id,accountBalances[acc.id]||0)}</strong>
                  <button type="button" onClick={()=>toggleAccountMask(acc.id)} aria-label={isMasked(acc.id)?'Показать сумму':'Скрыть сумму'}
                    className="relative z-10 -mr-2 shrink-0 p-2 text-slate-400"><MaskIcon size={17}/></button>
                </div>
                {isLocked ? <span className="mt-2 flex items-center gap-1 text-xs text-amber-600"><LockKeyhole size={13}/>Сверх лимита</span>
                  : <button type="button" aria-label={'Открыть счёт '+acc.name} onClick={()=>openAccountDetails(acc)}
                    className="absolute inset-0 rounded-3xl focus-visible:ring-2 focus-visible:ring-indigo-500"/>}
              </article>;
            })}
          </div>
        </section>
      )}

      {/* Скрытые счета — свёрнуты, но всегда под рукой */}
      {hiddenAccounts.length > 0 && (
        <div>
          <button
            onClick={() => setShowHiddenAccounts(prev => !prev)}
            className="flex items-center gap-2 text-sm font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-all"
          >
            <span className="text-slate-400 dark:text-slate-500">{ICONS.Archive}</span>
            <span>Скрытые счета ({hiddenAccounts.length})</span>
            <span className={`transition-transform ${showHiddenAccounts ? 'rotate-180' : ''}`}>▾</span>
          </button>

          {showHiddenAccounts && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5 mt-4">
              {hiddenAccounts.map(acc => (
                <div
                  key={acc.id}
                  className="relative bg-slate-50 dark:bg-slate-800/60 rounded-2xl sm:rounded-3xl border border-dashed border-slate-200 dark:border-slate-700 p-4 sm:p-5"
                >
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div>
                      <h3 className="font-bold text-base sm:text-lg text-slate-600 dark:text-slate-300 truncate">{acc.name}</h3>
                      {(acc.isMain || acc.type==='MAIN') && <p className="text-[11px] text-slate-400 dark:text-slate-500">Основной</p>}
                    </div>
                    <span className="shrink-0 px-2 py-1 rounded-full text-[10px] font-bold bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-400">
                      Скрыт
                    </span>
                  </div>

                  <p className="text-xl sm:text-2xl font-bold text-slate-500 dark:text-slate-400 mb-4">
                    {renderAmount(acc.id, accountBalances[acc.id] || 0)}
                  </p>

                  <div className="flex gap-2">
                    <button
                      onClick={() => onSelectAccount(acc.id)}
                      className="flex-1 py-2 text-xs font-bold rounded-xl bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-600 transition-all"
                    >
                      История
                    </button>
                    {isManager && onUpdateAccount && (
                      <button
                        onClick={() => handleToggleHidden(acc)}
                        className="flex-1 py-2 text-xs font-bold rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 transition-all"
                      >
                        Вернуть
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Расшифровка вложенного: из чего сложилось и что уже вернули. Без неё
          цифре остаётся только верить — а речь о собственных деньгах. */}
      {showInvestment && detailsAccount && (
        <Sheet onClose={() => setShowInvestment(false)} className="sm:max-w-sm max-h-[75vh] flex flex-col">
              <div className="px-5 pt-4 pb-3 border-b border-slate-100 dark:border-slate-700">
                <h3 className="font-bold text-slate-800 dark:text-white">Инвестировано</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Свои средства в счёте «{detailsAccount.name}»
                </p>
              </div>

              <div className="px-5 py-3 space-y-1.5 border-b border-slate-100 dark:border-slate-700 text-sm">
                {/* Стартовый баланс заполняют не все — строку с нулём показывать
                    незачем, она только заставляет искать, где его задать. */}
                {investment.initial > 0 && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-500 dark:text-slate-400">Стартовый баланс</span>
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {formatCurrency(investment.initial, appSettings.showCents)} ₽
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 dark:text-slate-400">Внесено приходами</span>
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {formatCurrency(investment.deposits, appSettings.showCents)} ₽
                  </span>
                </div>
                {!!investment.reinvested && <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 dark:text-slate-400">Реинвестировано</span>
                  <strong>{formatCurrency(investment.reinvested, appSettings.showCents)} ₽</strong>
                </div>}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 dark:text-slate-400">Возвращено себе</span>
                  <span className="font-semibold text-rose-500">
                    −{formatCurrency(investment.returned, appSettings.showCents)} ₽
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-slate-100 dark:border-slate-700">
                  <span className="font-bold text-slate-700 dark:text-slate-200">Осталось вложено</span>
                  <span className="font-bold text-purple-600 dark:text-purple-400">
                    {formatCurrency(investment.left, appSettings.showCents)} ₽
                  </span>
                </div>
              </div>

              <div className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700">
                {investmentRows.length === 0 ? (
                  <p className="px-5 py-4 text-sm text-slate-500 dark:text-slate-400">
                    Движений не было — вложен только стартовый баланс счёта.
                  </p>
                ) : investmentRows.map(r => (
                  <div key={r.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800 dark:text-white truncate">{r.title}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{formatDate(r.date)}</p>
                    </div>
                    <p className={`font-bold shrink-0 ${r.kind === 'IN' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}>
                      {r.kind === 'IN' ? '+' : '−'}{formatCurrency(r.amount, appSettings.showCents)} ₽
                    </p>
                  </div>
                ))}
              </div>

            </Sheet>
      )}

      {activeMenuAccount && (
        <AccountActionModal account={activeMenuAccount} balance={accountBalances[activeMenuAccount.id] || 0} onClose={() => setActiveMenuAccount(null)} onSelectAccount={onSelectAccount} onEdit={setEditingAccount} onSetMain={onSetMainAccount} isManager={isManager} onUpdateAccount={onUpdateAccount} onToggleHidden={handleToggleHidden} onManagementShare={setManagementAccount} onPoolAccounting={setPoolAccount}
          onDelete={onDeleteAccount} usage={accountUsage[activeMenuAccount.id] || 0}
          appSettings={appSettings} isBalanceMasked={isMasked(activeMenuAccount.id)} />
      )}

      {/* Страница счёта: имя, баланс, действия и прибыль именно по нему.
          PagePush — тот же выезд справа со свайпом назад, что на остальных
          страницах, и стрелка «назад» уходит в верхнюю панель. */}
      {detailsAccount && (
      <PagePush onClose={closeAccountDetails} showBackButton backOnDesktop scrollKey={`ACCOUNT:${detailsAccount.id}`}>
        <div className="mx-auto max-w-5xl space-y-4 pb-12">
          <header className={cashBalanceCard+' cash-balance flex flex-wrap items-center justify-between gap-4'}>
            <div className="flex min-w-0 items-center gap-3">
              <span className={accountIconStyle} aria-hidden="true">{React.createElement(accountIcons[realAccountType(detailsAccount)] || Wallet,{size:23,strokeWidth:1.8})}</span>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-medium text-slate-500 dark:text-slate-400">{detailsAccount.name}</h2>
                <p className="mt-1 break-words text-3xl font-bold tracking-tight tabular-nums sm:text-4xl">{balanceText(accountBalances[detailsAccount.id]||0)}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {isManager && personal && <button type="button" className={cashAction}
                onClick={()=>onAction('INCOME',{accountId:detailsAccount.id})}>
                <ArrowDownLeft aria-hidden size={18}/>Пополнить
              </button>}
              {isManager&&onPoolChanged&&!detailsAccount.isArchived&&(detailsAccount.poolAccounting?.reinvestments||detailsAccount.cashEntries||[]).some(r=>r.amount>0&&(!('kind' in r)||r.kind==='REINVEST'))&&<button type="button" className={cashAction} onClick={()=>setShowReinvestments(true)}><RotateCcw aria-hidden size={17}/>Реинвестирования</button>}
              <button className={cashAction} onClick={openOperations}><History aria-hidden size={18}/>Операции</button>
              {isManager && !detailsAccount.isArchived && !lockedAccountIds.includes(detailsAccount.id) &&
                <button type="button" className={cashAction} onClick={()=>setShowPayoutChoice(true)}>
                  <ArrowUpRight aria-hidden size={16}/>Сделать выплату
                </button>}
              {singleInvestor && onPoolChanged && (
                <button type="button" className={cashAction} onClick={()=>setCashMode('MANUAL')}>
                  <RefreshCw aria-hidden size={16}/>Реинвестировать
                </button>
              )}
              {personal && onPoolChanged && reinvestLimit > 0 && (
                <button type="button" className={cashAction} onClick={() => setCashMode('REINVEST')}>
                  <RefreshCw aria-hidden size={16}/>Реинвестировать
                </button>
              )}
              {isManager && detailsAccount.type==='POOL' && !lockedAccountIds.includes(detailsAccount.id) &&
                <button className={cashAction} onClick={()=>setPoolAccount(detailsAccount)}><Users aria-hidden size={18}/>Участники</button>}
              {detailsAccount.type==='SHARED' && <button className={cashAction} onClick={()=>setSelectedSharedAccount(detailsAccount)}><Users aria-hidden size={18}/>Участники</button>}
            </div>
          </header>
          {showPayoutChoice && <GlassSheet title="Сделать выплату" subtitle={detailsAccount.name} fit="content" zIndex={10000}
            onClose={()=>setShowPayoutChoice(false)}>
            <div className="space-y-3 pb-5">
              <button type="button" disabled={!investors.some(i=>investorOwnsAccount(detailsAccount,i.id) && !lockedInvestorIds.includes(i.id))}
                className={cashAction+' w-full justify-start !p-4 disabled:opacity-40'} onClick={()=>{
                  const members=investors.filter(i=>investorOwnsAccount(detailsAccount,i.id) && !lockedInvestorIds.includes(i.id));
                  const selected=members.find(i=>i.id===profitFilterInvestorId) || (members.length===1?members[0]:undefined);
                  setShowPayoutChoice(false);
                  onAction('EXPENSE',{accountId:detailsAccount.id,sourceType:'INVESTOR',investorId:selected?.id});
                }}><Users aria-hidden size={20}/>Выплата инвестору</button>
              <button type="button" className={cashAction+' w-full justify-start !p-4'} onClick={()=>{
                setShowPayoutChoice(false);
                onAction('EXPENSE',{accountId:detailsAccount.id,sourceType:'OTHER',category:'Моя выплата'});
              }}><Wallet aria-hidden size={20}/>Выплатить себе</button>
            </div>
          </GlassSheet>}
          {receiptLine}
          {/* Рассрочка и магазин — разные деньги и разные вопросы, поэтому у счёта
              со складом они разведены по вкладкам, как на главном экране. */}
          {showCashTab && (
            <ModeSwitch
              className="w-fit mx-auto"
              ariaLabel="Раздел счёта"
              value={accountTab}
              onChange={setAccountTab}
              options={[
                { id: 'installments' as const, label: 'Рассрочка', icon: ICONS.File },
                { id: 'cash' as const, label: 'Наличные', icon: ICONS.Wallet },
              ]}
            />
          )}

          {showCashTab && accountTab === 'cash' && cashSummary && (
            <AccountCashTab
              summary={cashSummary}
              showCents={appSettings.showCents}
              periodOptions={PERIOD_CONFIG}
              periodMode={periodMode}
              onPeriodMode={applyPeriodMode}
              customKey="CUSTOM"
              allKey="ALL"
              period={periodMode === 'CUSTOM' ? myProfitPeriod : cashPeriod}
              onPeriodChange={setMyProfitPeriod}
              onOpenDoc={onOpenJournalDoc}
              onSelectCustomer={onSelectCustomer}
            />
          )}

          {(!showCashTab || accountTab === 'installments') && (<>
          {/* Состав пула. Показываем сразу под балансом: в общей кассе лежат чужие
              деньги, и первый вопрос к такому счёту — чьи именно и сколько. */}
          {isManager && poolComposition && (
            <div className={`cash-page-card ${POOL_PANEL_CLASS.replace('bg-white','bg-slate-50')} p-4 sm:p-5`}>
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 dark:bg-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">{ICONS.Users}</span>
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">Состав пула</h4>
                    <p className="text-xs text-slate-400 dark:text-slate-500 mt-0.5">
                      Общий капитал: {formatCurrency(poolComposition.totalCapital, appSettings.showCents)} ₽
                    </p>
                  </div>
                </div>
                <span className={POOL_COUNT_CLASS}>
                  {poolComposition.rows.length} участн.
                </span>
              </div>

              <div className="overflow-x-auto -mx-1">
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th className="pb-3 text-left text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider pl-1">Инвестор</th>
                      {/* На телефоне колонок помещается меньше — прячем те, что можно
                          восстановить в уме: вложенное видно долей, ожидаемое — полученным. */}
                      <th className="hidden sm:table-cell pb-3 text-right text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Вложено</th>
                      <th className="pb-3 text-right text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Доля</th>
                      <th className="hidden sm:table-cell pb-3 text-right text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Ожидается</th>
                      <th className="pb-3 text-right text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider pr-1">Получено</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50 dark:divide-slate-700">
                    {poolComposition.rows.map(row => (
                      <tr key={row.investor.id} onClick={() => openMember(row.investor.id)}
                          className={canOpenMember ? 'cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-700/50 transition-colors' : ''}>
                        <td className="py-3 pl-1">
                          <div className="flex items-center gap-2.5">
                            <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${row.isActive ? `${row.palette.bg} ${row.palette.text}` : 'bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-400'}`}>
                              {row.investor.name.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <p className="font-medium text-slate-700 dark:text-slate-200 truncate">
                                {canOpenMember ? <button type="button" aria-label={`Открыть профиль: ${row.investor.name}`}
                                  className="font-semibold text-indigo-600 dark:text-slate-100"
                                  onClick={e => { e.stopPropagation();
                                    if (onInvestorProfile && !lockedInvestorIds.includes(row.investor.id)) onInvestorProfile(row.investor.id, detailsAccount.id);
                                    else openMember(row.investor.id); }}>
                                  {row.investor.name} <span aria-hidden="true">›</span>
                                </button> : row.investor.name}
                                {row.investor.id === poolComposition.ownerId && (
                                  <span className="ml-1.5 align-middle px-1.5 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold">вы</span>
                                )}
                              </p>
                              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                                {row.investor.id === poolComposition.ownerId
                                  ? `Инвестор и управляющий`
                                  : row.isActive ? `${poolInvestorRate(detailsAccount,row.investor)}% ставка · ${Math.round(row.profitShare * 10) / 10}% приб.` : 'вышел из пула'}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="hidden sm:table-cell py-3 text-right font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {formatCurrency(row.amount, appSettings.showCents)} ₽
                        </td>
                        <td className="py-3 text-right">
                          <span className={`px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${row.palette.bg} ${row.palette.text}`}>
                            {Math.round(row.capitalShare * 10) / 10}%
                          </span>
                        </td>
                        <td className="hidden sm:table-cell py-3 text-right text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatCurrency(row.expectedProfit + (row.investor.id === poolComposition.ownerId ? poolComposition.managerExpected : 0), appSettings.showCents)} ₽
                        </td>
                        <td className={`py-3 pr-1 text-right font-semibold whitespace-nowrap ${row.palette.text}`}>
                          {formatCurrency(row.receivedProfit + (row.investor.id === poolComposition.ownerId ? poolComposition.managerReceived : 0), appSettings.showCents)} ₽
                        </td>
                      </tr>
                    ))}
                    {/* Остаток процентов после долей инвесторов — доля менеджера.
                        Без неё таблица не сходится до 100% и выглядит недосчитанной.
                        Если владелец отмечен «Это я», она уже в его строке. */}
                    {!poolComposition.ownerId && (
                    <tr>
                      <td className="py-3 pl-1">
                        <div className="flex items-center gap-2.5">
                          <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${POOL_PARTICIPANT_PALETTE.bg} ${POOL_PARTICIPANT_PALETTE.text}`}>М</div>
                          <div className="min-w-0">
                            <p className="font-medium text-slate-700 dark:text-slate-200">Менеджер</p>
                            <p className="text-[11px] text-slate-400 dark:text-slate-500">{Math.round(poolComposition.managerShare * 10) / 10}% приб. · без вложений</p>
                          </div>
                        </div>
                      </td>
                      {/* Капитала в пуле у менеджера нет — прочерк здесь по делу,
                          а прибыль его доли такая же настоящая, как у остальных. */}
                      <td className="hidden sm:table-cell py-3 text-right text-slate-400 dark:text-slate-500">—</td>
                      <td className="py-3 text-right text-slate-400 dark:text-slate-500">—</td>
                      <td className="hidden sm:table-cell py-3 text-right text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatCurrency(poolComposition.managerExpected, appSettings.showCents)} ₽
                      </td>
                      <td className={`py-3 pr-1 text-right font-semibold whitespace-nowrap ${POOL_PARTICIPANT_PALETTE.text}`}>
                        {formatCurrency(poolComposition.managerReceived, appSettings.showCents)} ₽
                      </td>
                    </tr>
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 dark:border-slate-600">
                      <td className="pt-3 pl-1 font-semibold text-slate-700 dark:text-slate-200">Итого</td>
                      <td className="hidden sm:table-cell pt-3 text-right font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {formatCurrency(poolComposition.totalCapital, appSettings.showCents)} ₽
                      </td>
                      <td className="pt-3 text-right text-slate-500 dark:text-slate-400">100%</td>
                      <td className="hidden sm:table-cell pt-3 text-right font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatCurrency(poolComposition.expectedTotal, appSettings.showCents)} ₽
                      </td>
                      <td className={`pt-3 pr-1 text-right font-bold whitespace-nowrap ${POOL_PARTICIPANT_PALETTE.text}`}>
                        {formatCurrency(poolComposition.receivedTotal, appSettings.showCents)} ₽
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Доли на сегодня · прибыль за период</p>
            </div>
          )}

     {isManager && (
    <div className="space-y-6">
        {singleInvestor && <InvestorCapitalPanel investor={singleInvestor.initialAmount} manager={investment.left} showCents={appSettings.showCents}>
          {onPoolChanged && <AutoSetting account={detailsAccount} open={()=>setCashMode('PLAN')}/>}
        </InvestorCapitalPanel>}
        {personal && <CapitalPanel investment={investment} showCents={appSettings.showCents} onOpen={()=>setShowInvestment(true)}/>}
        {/* Фильтры. Свёрнуты по умолчанию: их меняют редко, а места они занимали
            полэкрана всегда. В строке видно текущий выбор — разворачивать, чтобы
            просто посмотреть, не нужно. */}
        <div className="cash-page-card bg-slate-50 dark:bg-slate-800 rounded-2xl p-3 sm:p-4 shadow-sm border border-slate-100 dark:border-slate-700">
            <button
                type="button"
                onClick={() => setShowProfitFilters(v => !v)}
                className="w-full flex items-center justify-between gap-3 text-left"
            >
                <span className="min-w-0 text-sm font-semibold text-slate-600 dark:text-slate-300 truncate">
                    {[
                        ...(investorProfitBreakdown.length > 1
                            ? [profitFilterInvestorId === 'ALL'
                                ? 'Все инвесторы'
                                : (investorProfitBreakdown.find(m => m.investor.id === profitFilterInvestorId)?.investor.name || 'Инвестор')]
                            : []),
                        PERIOD_CONFIG.find(pc => pc.key === periodMode)?.label ?? '',
                    ].filter(Boolean).join(' · ')}
                </span>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
                     strokeLinecap="round" strokeLinejoin="round"
                     className={`shrink-0 text-slate-400 transition-transform ${showProfitFilters ? 'rotate-180' : ''}`}>
                    <polyline points="6 9 12 15 18 9" />
                </svg>
            </button>
            <div className={`space-y-3 ${showProfitFilters ? 'mt-3' : 'hidden'}`}>
                {investorProfitBreakdown.length > 1 && (
                    <SelectSheet
                        label="Фильтр по инвестору"
                        title="Инвестор"
                        value={profitFilterInvestorId}
                        onChange={selectProfitInvestor}
                        options={[
                            { id: 'ALL', name: 'Все инвесторы' },
                            ...investorProfitBreakdown.map(m => ({ id: m.investor.id, name: m.investor.name })),
                        ]}
                    />
                )}
                <div>
                    <label className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-1.5 block">Период</label>
                    <div className="flex flex-wrap gap-2">
                        {PERIOD_CONFIG.map(({ key, label }) => (
                            <button
                                key={key}
                                onClick={() => applyPeriodMode(key)}
                                className={`flex-1 min-w-[68px] py-2 rounded-xl text-xs font-bold transition-colors ${
                                    periodMode === key
                                        ? 'glass-surface text-indigo-600 dark:text-indigo-700'
                                        : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                                }`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                </div>

                {periodMode === 'CUSTOM' && (
                    <div className="grid grid-cols-2 gap-3 animate-fade-in">
                        <div>
                            <label className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-1.5 block">Начало</label>
                            <input
                                type="date"
                                className="w-full p-2.5 sm:p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-600 rounded-xl text-sm text-slate-700 dark:text-slate-300 font-medium focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100 transition-all"
                                value={myProfitPeriod.start}
                                onChange={e => setMyProfitPeriod(p => ({...p, start: e.target.value}))}
                            />
                        </div>
                        <div>
                            <label className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-1.5 block">Конец</label>
                            <input
                                type="date"
                                className="w-full p-2.5 sm:p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-600 rounded-xl text-sm text-slate-700 dark:text-slate-300 font-medium focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100 transition-all"
                                value={myProfitPeriod.end}
                                onChange={e => setMyProfitPeriod(p => ({...p, end: e.target.value}))}
                            />
                        </div>
                    </div>
                )}
            </div>

            {periodMode==='CUSTOM' && !showProfitFilters && <p className="mt-1 text-xs text-slate-500">
              {[myProfitPeriod.start,myProfitPeriod.end].filter(Boolean).map(d=>formatDate(d)).join(' — ')}
            </p>}
        </div>
        {!hideManagerProfit && (
          <ProfitTiles who="manager" origin={selectedManagerInvestor?.name}
            onTransfer={recipients.length > 0 && !selectedManagerInvestor ? ()=>setCashMode('PROFIT_TRANSFER') : undefined}
            expected={managerExpectedInFilter} received={managerAccrualLedger.received}
            paid={totalManagerProfitWithdrawn} available={managerProfitBalance}
            showCents={appSettings.showCents} onOpen={view => setProfitDialog({who:'manager', view})}/>
        )}
        {selectedManagerInvestor&&<button type="button" onClick={()=>setProfitFilterInvestorId('ALL')}
          className="flex w-full items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3 text-left text-sm font-medium text-primary-600 dark:bg-slate-800 dark:text-primary-300">
          <span>Выплаты и остаток по пулу</span><span aria-hidden>›</span>
        </button>}
    </div>
     )}


        {isManager && investorProfitStats && (
          <div ref={investorProfitRef} className="scroll-mt-4">
          <ProfitTiles who="investors" expected={investorProfitStats.expectedProfit}
            received={investorProfitStats.receivedProfit} paid={investorLedger.paid}
            available={investorProfitStats.balance} showCents={appSettings.showCents}
            onOpen={view => setProfitDialog({who:'investors', view})}/>
          </div>
        )}
        {isManager && <RecentCash rows={recent} onOpen={openOperations} showCents={appSettings.showCents}/>}
          </>)}
        </div>
      </PagePush>
      )}

      {selectedSharedAccount && (
        <SharedAccountDetails account={selectedSharedAccount} sales={sales} expenses={expenses} investors={investors} onClose={() => setSelectedSharedAccount(null)} appSettings={appSettings} />
      )}


{profitDialog && (
  <CashProfitSheet key={`${profitDialog.who}:${profitDialog.view}:${profitFilterAccountId}:${profitFilterInvestorId}`}
    view={profitDialog.view} ledger={profitDialog.who==='manager'?(profitDialog.view==='received'?managerAccrualLedger:managerLedger):investorLedger}
    subtitle={[detailsAccount?.name || 'Все счета',profitDialog.who==='investors'?(profitFilterInvestorId==='ALL'?'Все инвесторы':investors.find(i=>i.id===profitFilterInvestorId)?.name):selectedManagerInvestor?(profitDialog.view==='received'?`От вложений: ${selectedManagerInvestor.name}`:'Моя прибыль · весь пул'):'Моя прибыль'].filter(Boolean).join(' · ')}
    periodLabel={periodMode==='ALL'?'За всё время':`${formatDate(profitPeriod.start)} — ${formatDate(profitPeriod.end)}`}
    showCents={appSettings.showCents} onClose={()=>setProfitDialog(null)} onOpenContract={onOpenContract} />
)}


    </div>
  );
};

export default CashRegister;
