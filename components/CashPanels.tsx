import React from 'react';
import './cashDark.css';
import { ChartNoAxesCombined, ChevronRight, Clock3, HandCoins, TrendingUp, Banknote, WalletMinimal, Landmark, Coins, RefreshCw, type LucideIcon } from 'lucide-react';
import type { CashProfitView } from './CashProfitSheet';
import type { AccountInvestment } from '../src/utils';
import { formatCurrency, formatDate } from '../src/utils';

export const cashCard = 'cash-card min-w-0 rounded-3xl border border-slate-200/75 bg-white p-4 text-slate-900 shadow-sm dark:text-slate-100 sm:p-6';
export const cashBalanceCard = cashCard;
export const cashAction = 'cash-action inline-flex min-h-11 items-center justify-center gap-1.5 rounded-2xl bg-indigo-50 px-3 text-sm font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 active:scale-[.98] dark:text-slate-100 sm:px-4';
const rowClass = 'flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 py-3.5 text-left text-sm';
function Row({ label, value, total, icon: Icon, color }: { label: string; value: string; total?: boolean; icon: LucideIcon; color: string }) {
  return <div className={rowClass}>
    <span className={'inline-flex items-center gap-2 ' + (total ? 'font-bold' : 'text-slate-600 dark:text-slate-300')}>
      <Icon aria-hidden size={17} strokeWidth={1.8} className={color}/>
      {label}
    </span>
    <span className={'ml-auto tabular-nums ' + (total ? 'cash-accent text-base font-bold' : 'font-semibold')}>{value}</span>
  </div>;
}
const lines = 'mt-1 divide-y divide-slate-100 dark:divide-slate-700/80';
const heading = 'text-lg font-bold tracking-tight';

export function CapitalPanel({ investment, onOpen, showCents }: {
  investment:AccountInvestment; onOpen:()=>void; showCents?:boolean;
}) {
  const money = (n:number)=>formatCurrency(n, showCents)+' ₽';
  const own = Math.max(0, investment.left - (investment.reinvested || 0));
  return <section className={cashCard}>
    <button type="button" className="flex w-full items-center justify-between" onClick={onOpen}>
      <h3 className={heading + ' flex items-center gap-3'}>
        <span className="cash-icon flex size-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
          <Landmark aria-hidden size={21} strokeWidth={1.8}/>
        </span>
        Капитал
      </h3><ChevronRight size={18} className="text-slate-400"/>
    </button>
    <div className={lines}>
      <Row icon={Coins} color="text-amber-600 dark:text-amber-300" label="Вложено" value={money(own)}/>
      <Row icon={RefreshCw} color="text-emerald-600 dark:text-emerald-400" label="Из прибыли" value={money(investment.left - own)}/>
      <Row icon={WalletMinimal} color="cash-accent text-indigo-600" label="Итого" value={money(investment.left)} total/>
    </div>
  </section>;
}

export function RecentCash({rows, onOpen, showCents}: {
  rows:{id:string;date:string;title:string;amount:number;internal?:boolean}[];onOpen:()=>void;showCents?:boolean;
}) {
  if (!rows.length) return null;
  return <section className={cashCard}>
    <div className="flex items-center justify-between gap-2"><h3 className={heading}>Последние операции</h3>
      <button type="button" onClick={onOpen} className="flex items-center text-sm font-semibold text-indigo-600 cash-accent">Все <ChevronRight size={16}/></button>
    </div>
    <div className={lines}>{rows.map(r=><div key={r.id} className="flex items-center justify-between gap-3 py-3 text-sm">
      <div className="min-w-0"><div className="truncate font-medium">{r.title}</div>
        <p className="text-xs text-slate-500 dark:text-slate-400">{formatDate(r.date)}</p></div>
      <strong className={'shrink-0 font-semibold tabular-nums ' + (r.internal ? 'cash-accent' : r.amount > 0 ? 'cash-in' : 'cash-out')}>{r.internal?'':r.amount>0?'+':'−'}{formatCurrency(Math.abs(r.amount),showCents)} ₽</strong>
    </div>)}</div>
  </section>;
}

const earnedColor = 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400';
const investorColor = 'bg-violet-100 text-violet-600 dark:bg-violet-900/30 dark:text-violet-400';
const metrics = [
  { key: 'expected', label: 'Ожидается', icon: Clock3, color: earnedColor },
  { key: 'received', label: 'Получено', icon: TrendingUp, color: earnedColor },
  { key: 'paid', label: 'Выплачено', icon: Banknote, color: 'bg-rose-100 text-rose-600 dark:bg-rose-900/30 dark:text-rose-400' },
  { key: 'available', label: 'К выводу', icon: WalletMinimal, color: 'bg-slate-600 text-white dark:bg-white/20' },
] as const;

export function ProfitTiles({ who, origin, showCents, onOpen, onTransfer, ...values }: {
  who: 'manager' | 'investors'; origin?: string; showCents?: boolean;
  expected: number; received: number; paid: number; available: number;
  onOpen: (view: CashProfitView) => void;
  onTransfer?: () => void;
}) {
  const manager = who === 'manager';
  const HeadingIcon = manager ? ChartNoAxesCombined : HandCoins;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <span className={'flex size-9 shrink-0 items-center justify-center rounded-xl text-white ' + (manager ? 'bg-emerald-600' : 'bg-purple-600')}>
          <HeadingIcon aria-hidden size={21} strokeWidth={1.8}/>
        </span>
        <div className="min-w-0">
          <h3 className="text-xl font-bold text-slate-800 dark:text-white">{manager ? 'Моя прибыль' : 'Прибыль инвестора'}</h3>
          {origin && <p className="break-words text-xs text-slate-500 dark:text-slate-400">От вложений · {origin}</p>}
        </div>
        {onTransfer && <button type="button" className={cashAction+' ml-auto'} onClick={onTransfer}>
          <HandCoins aria-hidden size={17}/>Перевести инвестору
        </button>}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        {metrics.map(({ key, label, icon: Icon, color }) => {
          // В срезе участника нет общих выплат управляющего.
          if (origin !== undefined && (key === 'paid' || key === 'available')) return null;
          return (
            <article key={key} className={cashCard + ' relative sm:!p-5'}>
              <div className="mb-4 flex items-center justify-between">
                <span className={'flex size-11 items-center justify-center rounded-2xl ' +
                  (!manager && key === 'received' ? investorColor : color)}>
                  <Icon aria-hidden size={21} strokeWidth={1.8}/>
                </span>
                {key !== 'expected' && <ChevronRight aria-hidden size={16} className="text-slate-400"/>}
              </div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 sm:text-xs">{label}</p>
              <p className="break-words text-lg font-bold tracking-tight tabular-nums sm:text-2xl">
                {formatCurrency(values[key], showCents)} ₽
              </p>
              {key !== 'expected' && (
                <button type="button" aria-label={label + (manager ? ' менеджеру' : ' инвесторам') + ': открыть операции'}
                  className="absolute inset-0 rounded-3xl focus-visible:ring-2 focus-visible:ring-indigo-500"
                  onClick={() => onOpen(key)}/>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function InvestorCapitalPanel({ investor, manager, showCents, children }: {
  investor:number; manager:number; showCents?:boolean; children:React.ReactNode;
}) {
  const money = (amount:number) => formatCurrency(amount,showCents)+' ₽';
  return <section className={cashCard}>
    <h3 className={heading+' flex items-center gap-3'}>
      <span className="cash-icon flex size-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
        <Landmark aria-hidden size={21} strokeWidth={1.8}/>
      </span>
      Капитал
    </h3>
    <div className={lines}>
      <Row icon={HandCoins} color="text-amber-600 dark:text-amber-300" label="Инвестор" value={money(investor)}/>
      <Row icon={ChartNoAxesCombined} color="text-emerald-600 dark:text-emerald-400" label="Управляющий" value={money(manager)}/>
      <Row icon={WalletMinimal} color="cash-accent text-indigo-600" label="Итого" value={money(investor+manager)} total/>
    </div>
    {children}
  </section>;
}
