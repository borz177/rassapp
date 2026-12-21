import React, { useMemo, useState } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, Plus, RefreshCw, SlidersHorizontal } from 'lucide-react';
import type { Account, Customer, Expense, Investor, PoolMonthReport, Sale } from '../types';
import type { MoneyActionContext } from '../src/poolMoneyForms';
import { usePoolPayoutSnapshot } from '../src/hooks/usePoolPayoutSnapshot';
import { filters, ownerHistory, ownerMonth, ownerPayoutArchive, ownerSummary, roundMoney, type OwnerFilter } from '../src/poolOwner';
import { formatCurrency } from '../src/utils';
import {
  poolAllocationDetails,
  poolDay,
  poolMonthStart,
} from '../shared/profit.js';
import PoolAccountingSheet from './PoolAccountingSheet';
import PoolCashContributed from './PoolCashContributed';
import TopBarBack from './TopBarBack';
import GlassSheet from './GlassSheet';
import GlassTabs from './GlassTabs';
import {poolDispositionSummary} from '../src/poolDispositionLabel';

export interface OwnerActions {
  onPoolChanged: (changed: any) => void;
  onMoneyAction: (action: string, context: MoneyActionContext) => void;
}
type Props = OwnerActions & {
  account: Account;
  investor: Investor;
  sales: Sale[];
  expenses: Expense[];
  customers: Customer[];
  onBack: () => void;
  showCents?: boolean;
  children: React.ReactNode;
};
const card =
  'min-w-0 rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70 dark:bg-slate-800 dark:ring-slate-700/70 sm:p-5';
const muted = 'text-xs text-slate-500 dark:text-slate-400';
const smallAction =
  'flex min-h-12 items-center justify-center gap-1 rounded-2xl bg-indigo-50 text-xs font-semibold text-indigo-700 dark:bg-slate-700 dark:text-slate-100 sm:text-sm';
const monthLabel = (month: string, short = false) =>
  new Date(poolMonthStart(month))
    .toLocaleDateString('ru-RU', {
      timeZone: 'Europe/Moscow',
      month: short ? 'short' : 'long',
      year: short ? undefined : 'numeric',
    })
    .replace(/ г\.$|\.$/, '');

function MoneyRow({ label, value, dot }: { label: string; value: string; dot?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-sm">
      <span className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
        {dot && <i className={'h-2 w-2 rounded-full ' + dot} />}
        {label}
      </span>
      <strong className="tabular-nums">{value}</strong>
    </div>
  );
}

function MonthlyChart({
  reports,
  id,
  open,
  money,
}: {
  reports: PoolMonthReport[];
  id: string;
  open: (r: PoolMonthReport) => void;
  money: (n: number) => string;
}) {
  const [offset, setOffset] = useState(0);
  const end = Math.max(1, reports.length - offset);
  const months = reports.slice(Math.max(0, end - 6), end).map((report) => ownerMonth(report, id));
  if (!months.length) return null;
  const positive = Math.max(0, ...months.map((m) => Math.max(m.personal, 0) + Math.max(m.management, 0)));
  const negative = Math.max(0, ...months.map((m) => Math.max(-m.personal, 0) + Math.max(-m.management, 0)));
  const range = Math.max(0.01, positive + negative);
  const height = (n: number) => (Math.max(0, n) * 100) / range + '%';
  const latest = months[months.length - 1];
  return (
    <section className={card}>
      <div className="flex items-center justify-between">
        <h3 className="font-bold">Прибыль по месяцам</h3>
        {reports.length > 6 && (
          <div className="flex">
            <button
              aria-label="Предыдущие месяцы"
              disabled={end <= 6}
              onClick={() => setOffset(offset + 6)}
              className="p-2 disabled:opacity-25"
            >
              <ChevronLeft size={18} />
            </button>
            <button
              aria-label="Следующие месяцы"
              disabled={!offset}
              onClick={() => setOffset(Math.max(0, offset - 6))}
              className="p-2 disabled:opacity-25"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        )}
      </div>
      <div className="mt-3 flex gap-2 border-b border-slate-100 pb-3 dark:border-slate-700">
        {months.map((m) => (
          <button
            key={m.report.month}
            type="button"
            aria-label={monthLabel(m.report.month) + ' · ' + money(m.total)}
            onClick={() => open(m.report)}
            className="flex min-w-0 flex-1 flex-col items-center gap-2 rounded-lg py-1 hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            <span className="flex h-24 w-6 flex-col overflow-hidden rounded-t-lg bg-slate-100 dark:bg-slate-900">
              <span style={{ height: height(positive - Math.max(0, m.personal) - Math.max(0, m.management)) }} />
              <span className="bg-emerald-500" style={{ height: height(m.management) }} />
              <span className="bg-blue-500" style={{ height: height(m.personal) }} />
              {negative > 0 && (
                <span className="relative h-0 border-slate-400">
                  <span className="absolute inset-x-0 border-t border-slate-400" />
                </span>
              )}
              <span className="bg-rose-500" style={{ height: height(-m.personal) }} />
              <span className="bg-rose-400" style={{ height: height(-m.management) }} />
            </span>
            <span className={muted}>{monthLabel(m.report.month, true)}</span>
          </button>
        ))}
      </div>
      {negative > 0 && (
        <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">Красным показаны отрицательные начисления</p>
      )}
      <button onClick={() => open(latest.report)} className="mt-3 w-full space-y-2 text-left">
        <div className="flex flex-wrap justify-between gap-1 text-sm font-semibold">
          <span className="capitalize">{monthLabel(latest.report.month)}</span>
          <span className="flex items-center gap-1">
            {money(latest.total)}
            <ChevronRight size={15} />
          </span>
        </div>
        <MoneyRow dot="bg-blue-500" label="С вложений" value={money(latest.personal)} />
        <MoneyRow dot="bg-emerald-500" label="За управление" value={money(latest.management)} />
        {latest.report.status !== 'CLOSED' && <p className={muted}>Предварительно</p>}
      </button>
    </section>
  );
}

export default function PoolOwnerPage({
  account,
  investor,
  onBack,
  onMoneyAction,
  onPoolChanged,
  expenses,
  sales,
  customers,
  showCents,
  children,
}: Props) {
  const [history, setHistory] = useState(false);
  const [filter, setFilter] = useState<OwnerFilter>('all');
  const [more, setMore] = useState(false);
  const [action, setAction] = useState<'terms' | 'reinvest'>();
  const [month, setMonth] = useState('');
  const [count, setCount] = useState(40);
  const { data, error, reload } = usePoolPayoutSnapshot(account, true, onPoolChanged);
  const member = data?.investors.find((i) => i.id === investor.id && i.isOwner);
  const rows = useMemo(
    () =>
      history && data?.account.poolAccounting && member
        ? ownerHistory(data, member, sales, expenses, customers)
        : [],
    [history, data, member, sales, expenses, customers]
  );
  const visible = filter === 'all' ? rows : rows.filter((r) => r.kind === filter);
  const archive = history && member && data && (filter === 'all' || filter === 'payout')
    ? ownerPayoutArchive(data.account, member) : null;
  const money = (amount: number) => formatCurrency(roundMoney(amount), !!showCents) + ' ₽';
  const context = { accountId: account.id, investorId: investor.id };
  const report = data?.reports.find((r) => r.month === month);
  const summary =
    data?.account.poolAccounting && member && data.balances.investors[member.id]
      ? ownerSummary(data, member)
      : null;
  const payout = () => onMoneyAction('EXPENSE', { ...context, poolPayout: true });
  const deposit = () => onMoneyAction('INCOME', context);
  return (
    <div className="mx-auto max-w-4xl space-y-4 pb-24 pt-2 text-slate-900 dark:text-slate-100">
      <header className="flex items-center gap-3">
        <TopBarBack onClick={onBack} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-xl font-bold">{investor.name}</h2>
          <p className={muted}>{account.name}</p>
        </div>
        <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 dark:bg-slate-800 dark:text-blue-300">
          Владелец
        </span>
      </header>
      <GlassTabs label="Раздел инвестора" labels={['Обзор','История']} second={history} onChange={setHistory} />
      {error || (data && !summary) ? (
        <div role="alert" className={card}>
          <p>{error || 'Не удалось проверить остатки владельца.'}</p>
          <button className="mt-3 font-semibold text-indigo-600" onClick={reload}>
            Обновить
          </button>
        </div>
      ) : !data || !summary || !member ? (
        <p role="status" className={muted}>
          Проверяем остатки…
        </p>
      ) : history ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {(Object.keys(filters) as OwnerFilter[]).map((key) => (
              <button
                key={key}
                onClick={() => {
                  setFilter(key);
                  setCount(40);
                }}
                aria-pressed={key === filter}
                className={'rounded-full px-3 py-2 text-xs font-semibold ' + (key === filter
                  ? 'bg-blue-700 text-white dark:bg-blue-600'
                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200')}
              >
                {filters[key]}
              </button>
            ))}
          </div>
          {archive && (
            <details className={card}>
              <summary className="cursor-pointer text-sm font-semibold">
                Выплаты из Excel <span className="ml-1 inline-block tabular-nums">{money(archive.total)}</span>
              </summary>
              <p className={muted + ' mt-2'}>Учтены в капитале при переносе. Касса не меняется.</p>
              <ul className="mt-3 space-y-2">
                {archive.months.map((row) => (
                  <li key={row.month}>
                    <MoneyRow label={monthLabel(row.month)} value={money(row.amount)} />
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div hidden={!!archive && !visible.length} className={card + ' divide-y divide-slate-100 dark:divide-slate-700'}>
            {!visible.length && !archive && <p className={muted}>Операций пока нет</p>}
            {visible.slice(0, count).map((row) => (
              <button
                key={row.id}
                disabled={!row.report}
                onClick={() => setMonth(row.report!.month)}
                className="flex w-full flex-wrap items-center justify-between gap-2 py-3 text-left text-sm"
              >
                <span className="min-w-0">
                  <span className="font-medium">
                    {row.report ? 'Прибыль · ' + monthLabel(row.report.month) : row.title}
                  </span>
                  <span className={'block ' + muted}>
                    {poolDay(row.date).split('-').reverse().join('.')}
                    {row.note && ' · ' + row.note}
                  </span>
                </span>
                <span
                  className={
                    'flex items-center gap-1 font-semibold tabular-nums ' +
                    (row.amount < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : row.kind === 'reinvest'
                      ? 'text-indigo-600'
                      : 'text-emerald-700 dark:text-emerald-400')
                  }
                >
                  {row.amount > 0 && '+'}
                  {money(row.amount)}
                  {row.report && <ChevronRight size={15} />}
                </span>
              </button>
            ))}
            {visible.length > count && (
              <button
                className="w-full pt-3 text-sm font-semibold text-indigo-600"
                onClick={() => setCount(count + 40)}
              >
                Показать ещё
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid items-start gap-4 md:grid-cols-2">
          <section className={card + ' space-y-4'}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className={muted}>Мой капитал</p>
                <strong className="text-2xl tracking-tight tabular-nums">{money(summary.capital)}</strong>
              </div>
              <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700 dark:bg-blue-950 dark:text-blue-200">
                {summary.share.toLocaleString('ru-RU', { maximumFractionDigits: 2 })}% пула
              </span>
            </div>
            <PoolCashContributed account={data.account} investor={member} showCents={!!showCents} />
            <div className="space-y-2 border-y border-slate-100 py-4 dark:border-slate-700">
              <MoneyRow label="Заработано" value={money(summary.earned)} />
              <MoneyRow
                dot="bg-blue-500"
                label="С вложений"
                value={money(data.balances.investors[member.id].earned)}
              />
              <MoneyRow dot="bg-emerald-500" label="За управление" value={money(data.balances.manager.earned)} />
            </div>
            <div className="space-y-2">
              <MoneyRow label="Выплачено" value={money(summary.paid)} />
              <MoneyRow label="Реинвестировано" value={money(summary.reinvested)} />
              {Math.abs(summary.earned - summary.paid - summary.reinvested - summary.available) > 0.005 && (
                <MoneyRow
                  label="Другие списания"
                  value={money(summary.earned - summary.paid - summary.reinvested - summary.available)}
                />
              )}
              <MoneyRow label="К получению" value={money(summary.available)} />
            </div>
            <div className="rounded-2xl bg-slate-50 p-3 dark:bg-slate-900">
              <p className={muted}>Можно вывести из прибыли сейчас</p>
              <p className="text-2xl font-bold tabular-nums">{money(summary.withdrawable)}</p>
              {summary.withdrawable < summary.available && (
                <p className={muted}>Выплата ограничена остатком кассы</p>
              )}
              {data.reports.some((r) => r.status !== 'CLOSED') && (
                <p className={muted}>Текущий месяц учтён предварительно</p>
              )}
            </div>
            <button
              onClick={payout}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 text-sm font-bold text-white dark:bg-blue-700"
            >
              <ArrowUpRight size={17} />
              Сделать выплату
            </button>
            <div className="grid gap-2 min-[360px]:grid-cols-2">
              <button onClick={deposit} className={smallAction}>
                <Plus size={16} />
                Пополнить
              </button>
              <button onClick={() => setAction('reinvest')} className={smallAction}>
                <RefreshCw size={13} />
                Реинвестировать
              </button>
            </div>
          </section>
          <div className="min-w-0 space-y-4">
            <section className={card + ' space-y-3 text-sm'}>
              <button
                aria-label="Условия"
                onClick={() => setAction('terms')}
                className="flex w-full items-center justify-between gap-2 text-left"
              >
                <span>
                  <span className={'block ' + muted}>В конце месяца</span>
                  <strong>{poolDispositionSummary(data.account, member.id, true).label}</strong>
                </span>
                <span className="flex items-center gap-1 text-xs font-medium text-indigo-600">
                  <SlidersHorizontal size={15} />
                  Условия
                </span>
              </button>
            </section>
            <MonthlyChart reports={data.reports} id={member.id} open={(r) => setMonth(r.month)} money={money} />
          </div>
        </div>
      )}
      {!history && (
        <details className={card} onToggle={(e) => setMore(e.currentTarget.open)}>
          <summary className="cursor-pointer text-sm font-semibold">Дополнительно</summary>
          {more && children}
        </details>
      )}
      {report && (
        <GlassSheet
          title={monthLabel(month)}
          subtitle={report.status === 'CLOSED' ? 'Месяц рассчитан' : 'Предварительно'}
          onClose={() => setMonth('')}
          fit="content"
          zIndex={10000}
        >
          <div className={card + ' mb-5 space-y-3'}>
            <MoneyRow label="Прибыль пула" value={money(report.gross)} />
            <MoneyRow label="Общие расходы" value={money(report.costs)} />
            {report.carryIn > 0 && <MoneyRow label="Убыток прошлых месяцев" value={money(report.carryIn)} />}
            {report.carryOut > 0 && <MoneyRow label="Остаток убытка" value={money(report.carryOut)} />}
            <MoneyRow label="К распределению" value={money(report.distributable)} />
            {[investor.id, '__manager__'].map((id) => (
              <details key={id} className="border-t border-slate-200 pt-3 dark:border-slate-700">
                <summary className="cursor-pointer text-sm">
                  {id === investor.id ? 'С вложений' : 'За управление'}{' '}
                  <strong className="float-right">
                    {money(report.allocations.find((r) => r.id === id)?.amount || 0)}
                  </strong>
                </summary>
                <div className="mt-3 space-y-2">
                  {poolAllocationDetails(report, id).map((row) => (
                    <div key={row.id}>
                      <MoneyRow label={row.title || row.productName || 'Поступление'} value={money(row.amount)} />
                    </div>
                  ))}
                </div>
              </details>
            ))}
            <MoneyRow label="Моя прибыль" value={money(ownerMonth(report, investor.id).total)} />
          </div>
        </GlassSheet>
      )}
      {action && (
        <PoolAccountingSheet
          account={account}
          initialInvestorId={investor.id}
          initialAction={action}
          onClose={() => setAction(undefined)}
          onChanged={changed => { onPoolChanged(changed); reload(); }}
          onMoneyAction={(kind) => (kind === 'deposit' ? deposit() : payout())}
        />
      )}
    </div>
  );
}
