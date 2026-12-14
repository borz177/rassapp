import React, { useMemo, useState } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { Sale, RetailSale, Investor } from '../types';
import { collectionPayments, isCustomerSale } from '../shared/collections.js';
import { formatCurrency } from '../src/utils';
import { useTheme } from '../src/theme/ThemeContext';

/**
 * Шапка Главной в приложении для Mac: приветствие и график поступлений.
 *
 * Только для Mac (isMacShell): там у содержимого своя карточка и много места по
 * ширине, и Главная может выглядеть как сводка, а не как столбик плиток. На
 * телефоне и на сайте Главная прежняя.
 *
 * График — деньги, реально полученные от клиентов: первые взносы и оплаты по
 * графику, по месяцам. Тот же смысл, что у «Собрано», только во времени.
 */

interface Props {
  /** greeting — приветствие (над вкладками), chart — график (под вкладками и счетами) */
  part: 'greeting' | 'chart';
  userName?: string;
  sales: Sale[];
  /**
   * Наличные (розница): график продаж по чекам, а не поступлений по договорам.
   * Передан — график строится по ним.
   */
  retailSales?: RetailSale[];
  showCents?: boolean;
  hideBalance?: boolean;
  collectedWithoutDownPayment?: boolean;
  investors?: Investor[];
}

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const RANGES = [
  { id: 6, label: '6 мес' },
  { id: 12, label: 'Год' },
] as const;

const greeting = (h: number) =>
  h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер';

const compact = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace('.', ',')} млн`
  : n >= 1000 ? `${Math.round(n / 1000)} тыс` : String(Math.round(n));

/**
 * Светлая / тёмная тема — одной круглой кнопкой на Главной, без похода в
 * Настройки. Показывает, КУДА переключит: в светлой теме луна, в тёмной солнце.
 * Выбор сохраняется так же, как в Настройках (режим «Системная» там остаётся).
 */
const ThemeSwitch: React.FC = () => {
  const { resolvedTheme, setMode } = useTheme();
  const dark = resolvedTheme === 'dark';
  const label = dark ? 'Светлая тема' : 'Тёмная тема';
  return (
    <button type="button" onClick={() => setMode(dark ? 'light' : 'dark')} title={label} aria-label={label}
            className="glass-surface shrink-0 w-11 h-11 rounded-full flex items-center justify-center text-slate-500 dark:text-amber-300 hover:text-indigo-600 dark:hover:text-amber-200 active:scale-95 transition">
      <svg key={resolvedTheme} viewBox="0 0 24 24" className="w-5 h-5 theme-switch-icon" fill="none" stroke="currentColor"
           strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {dark ? (<>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
        </>) : (
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
        )}
      </svg>
    </button>
  );
};

const MacDashboardHero: React.FC<Props> = ({ part, userName, sales, retailSales, showCents, hideBalance = false, collectedWithoutDownPayment = false, investors }) => {
  const retail = !!retailSales;
  const [range, setRange] = useState<6 | 12>(12);
  const now = new Date();
  const firstName = (userName || '').trim().split(/\s+/)[0];

  const data = useMemo(() => {
    const buckets = new Map<string, number>();
    const key = (d: Date) => `${d.getFullYear()}-${d.getMonth()}`;
    const months: Date[] = [];
    for (let i = range - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push(d);
      buckets.set(key(d), 0);
    }
    const add = (date: string | undefined, amount: number) => {
      if (!date || !(amount > 0)) return;
      const d = new Date(date);
      const k = key(d);
      if (buckets.has(k)) buckets.set(k, (buckets.get(k) || 0) + amount);
    };
    const investorIds = new Set((investors || []).map(i => i.id));
    if (retailSales) {
      // Продажа считается в день чека на всю сумму — и за наличные, и в долг:
      // это выручка магазина, а не деньги в кассе
      for (const r of retailSales) if (!r.isCancelled) add(r.date, Number(r.total) || 0);
    } else for (const s of sales) {
      if (!isCustomerSale(s, investorIds)) continue;
      for (const p of collectionPayments(s, collectedWithoutDownPayment)) {
        add(p.date, p.amount);
      }
    }
    return months.map(d => ({ label: MONTHS[d.getMonth()], value: buckets.get(key(d)) || 0, full: d }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sales, retailSales, range, collectedWithoutDownPayment, investors]);

  const thisMonth = data[data.length - 1]?.value || 0;
  const prevMonth = data[data.length - 2]?.value || 0;
  const delta = prevMonth > 0 ? Math.round((thisMonth - prevMonth) / prevMonth * 100) : null;
  const total = data.reduce((s, d) => s + d.value, 0);

  if (part === 'greeting') return (
    <section className="mac-hero">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[30px] leading-tight font-semibold tracking-tight text-slate-900 dark:text-white truncate">
            {greeting(now.getHours())}{firstName ? `, ${firstName}` : ''}
          </h1>
          <p className="mt-1 text-[15px] text-slate-500 dark:text-slate-400">
            {now.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
        </div>
        <ThemeSwitch />
      </div>
    </section>
  );

  return (
    <section className="mac-hero">
      <div className="dashboard-card mac-card p-6">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <p className="text-[15px] font-semibold text-slate-900 dark:text-white">{retail ? 'Продажи за наличные' : 'Поступления от клиентов'}</p>
            <div className="mt-2 flex items-baseline gap-3">
              <span className="text-[28px] font-semibold tracking-tight text-slate-900 dark:text-white tabular-nums">
                {hideBalance ? '••••' : <>{formatCurrency(thisMonth, showCents)} <span className="text-[18px] text-slate-400">₽</span></>}
              </span>
              <span className="text-[13px] text-slate-500 dark:text-slate-400">в этом месяце</span>
              {!hideBalance && delta !== null && (
                <span className={`text-[12px] font-semibold px-2 py-0.5 rounded-full ${delta >= 0
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'}`}>
                  {delta >= 0 ? '↑' : '↓'} {Math.abs(delta)}% к прошлому
                </span>
              )}
            </div>
            <p className="mt-1 text-[13px] text-slate-400">За период: {hideBalance ? '••••' : `${formatCurrency(total, showCents)} ₽`}</p>
            {!retail && collectedWithoutDownPayment && <p className="mt-1 text-[12px] text-slate-400">без первых взносов</p>}
          </div>
          <div className="flex p-1 rounded-full bg-slate-100 dark:bg-white/5 shrink-0">
            {RANGES.map(r => (
              <button key={r.id} type="button" onClick={() => setRange(r.id)}
                      className={`px-3 py-1 rounded-full text-[13px] font-medium transition-colors ${range === r.id
                        ? 'bg-white dark:bg-white/15 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'}`}>
                {r.label}
              </button>
            ))}
          </div>
        </div>

        <div className="h-[220px] -mx-2">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="macHeroFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-primary-500, #6366f1)" stopOpacity={0.28} />
                  <stop offset="100%" stopColor="var(--color-primary-500, #6366f1)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="currentColor" className="text-slate-200 dark:text-white/5" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: '#94a3b8' }} />
              <YAxis hide={hideBalance} tickLine={false} axisLine={false} width={76} tick={{ fontSize: 12, fill: '#94a3b8' }} tickFormatter={compact} />
              <Tooltip
                cursor={{ stroke: 'var(--color-primary-400, #818cf8)', strokeDasharray: '4 4' }}
                content={({ active, payload }) => {
                  if (hideBalance || !active || !payload?.length) return null;
                  const p = payload[0].payload as { value: number; full: Date };
                  return (
                    <div className="rounded-xl px-3 py-2 bg-white/95 dark:bg-slate-800/95 shadow-lg border border-slate-200/60 dark:border-white/10">
                      <p className="text-[12px] text-slate-500 dark:text-slate-400">
                        {p.full.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' })}
                      </p>
                      <p className="text-[14px] font-semibold text-slate-900 dark:text-white tabular-nums">
                        {formatCurrency(p.value, showCents)} ₽
                      </p>
                    </div>
                  );
                }}
              />
              {!hideBalance && <Area type="monotone" dataKey="value" stroke="var(--color-primary-500, #6366f1)" strokeWidth={2.5}
                    fill="url(#macHeroFill)" dot={false}
                    activeDot={{ r: 5, strokeWidth: 3, stroke: '#fff', fill: 'var(--color-primary-500, #6366f1)' }} />}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </section>
  );
};

export default MacDashboardHero;
