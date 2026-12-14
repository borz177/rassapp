import React, { useEffect, useId, useState } from 'react';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { formatCurrency } from '../src/utils';
import SmoothDisclosureBody from './SmoothDisclosureBody';

type Period = 'WEEK' | 'TODAY' | 'TOMORROW';
type Props = {
  todayKey: string;
  selectedDayKey: string | null;
  period: Period;
  paymentsByDate: Map<string, { amount: number; contracts: number }>;
  hideBalance: boolean;
  showCents?: boolean;
  onSelectPeriod: (period: Period) => void;
  onSelectDate: (date: Date) => void;
};

// Календарные ячейки строятся по ключам дней, без часового пояса устройства.
const dateForDay = (key: string) => new Date(`${key}T12:00:00+03:00`);
const monthForDay = (key: string) => `${key.slice(0, 7)}-01`;
const fullDate = (key: string) => dateForDay(key).toLocaleDateString('ru-RU', {
  timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', year: 'numeric',
});
const compactAmount = (amount: number) => {
  const divisor = amount >= 1_000_000 ? 1_000_000 : amount >= 1000 ? 1000 : 1;
  return (amount / divisor).toLocaleString('ru-RU', { maximumFractionDigits: divisor === 1 ? 0 : 1 })
    + (divisor === 1_000_000 ? 'м' : divisor === 1000 ? 'к' : '');
};

export default function DashboardPaymentCalendar({ todayKey, selectedDayKey, period, paymentsByDate,
  hideBalance, showCents, onSelectPeriod, onSelectDate }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [monthKey, setMonthKey] = useState(() => monthForDay(selectedDayKey || todayKey));
  const monthDate = dateForDay(monthKey);
  const year = monthDate.getUTCFullYear(), month = monthDate.getUTCMonth();
  const tomorrowKey = new Date(Date.parse(`${todayKey}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const activeKey = selectedDayKey || (period === 'TODAY' ? todayKey : period === 'TOMORROW' ? tomorrowKey : null);
  useEffect(() => { setMonthKey(monthForDay(activeKey || todayKey)); }, [activeKey, todayKey]);
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const startOffset = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const changeMonth = (offset: number) => setMonthKey(new Date(Date.UTC(year, month + offset, 1)).toISOString().slice(0, 10));
  const selectPeriod = (value: Period) => {
    onSelectPeriod(value);
    setMonthKey(monthForDay(value === 'TOMORROW' ? tomorrowKey : todayKey));
  };

  return <div data-calendar-picker>
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex gap-1 rounded-xl bg-white/70 p-1 shadow-sm backdrop-blur-sm dark:bg-slate-800/70" aria-label="Период платежей">
        {([['WEEK', 'Неделя'], ['TODAY', 'Сегодня'], ['TOMORROW', 'Завтра']] as const).map(([value, label]) => <button
          key={value} type="button" aria-pressed={!selectedDayKey && period === value} onClick={() => selectPeriod(value)}
          className={`rounded-lg px-4 py-2 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${!selectedDayKey && period === value
            ? 'bg-slate-800 text-white shadow-sm dark:bg-slate-600'
            : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700'}`}>{label}</button>)}
      </div>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => {
        if (!open) setMonthKey(monthForDay(activeKey || todayKey));
        setOpen(value => !value);
      }} className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${open || selectedDayKey
        ? 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-slate-600 dark:bg-slate-700 dark:text-white'
        : 'border-slate-200 bg-white/70 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:bg-slate-700'}`}>
        <Calendar size={16} aria-hidden="true"/>Календарь
        <ChevronDown size={14} className={`transition-transform duration-300 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} aria-hidden="true"/>
      </button>
    </div>

    <SmoothDisclosureBody open={open} id={id}>
      <section aria-label="Календарь платежей" className="dashboard-card mt-3 w-full max-w-md rounded-2xl border border-slate-200 bg-slate-50 p-3 shadow-sm sm:p-4 dark:border-slate-700 dark:bg-slate-800">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 aria-live="polite" className="min-w-0 text-xs font-semibold capitalize text-slate-800 min-[360px]:text-sm dark:text-white">
            {monthDate.toLocaleDateString('ru-RU', { month: 'long', timeZone: 'Europe/Moscow' })} {year}
          </h3>
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" onClick={() => selectPeriod('TODAY')} className="mr-1 rounded-lg px-2 py-2 text-xs font-semibold text-indigo-600 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 dark:text-indigo-300 dark:hover:bg-slate-700">Сегодня</button>
            <button type="button" aria-label="Предыдущий месяц" onClick={() => changeMonth(-1)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 dark:text-slate-300 dark:hover:bg-slate-700"><ChevronLeft size={18} aria-hidden="true"/></button>
            <button type="button" aria-label="Следующий месяц" onClick={() => changeMonth(1)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 dark:text-slate-300 dark:hover:bg-slate-700"><ChevronRight size={18} aria-hidden="true"/></button>
          </div>
        </div>
        <div aria-hidden="true" className="mb-1 grid grid-cols-7 gap-1 text-center text-[10px] font-medium text-slate-400 dark:text-slate-500">
          {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(day => <span key={day} className="py-1">{day}</span>)}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: startOffset }, (_, i) => <div key={`empty-${i}`} aria-hidden="true"/>)}
          {Array.from({ length: daysInMonth }, (_, i) => {
            const day = i + 1, key = `${monthKey.slice(0, 7)}-${String(day).padStart(2, '0')}`;
            const entry = paymentsByDate.get(key), hasPayments = !!entry && entry.amount > 0;
            const selected = key === activeKey, today = key === todayKey, past = key < todayKey;
            const label = fullDate(key) + (hasPayments && !hideBalance ? ` · ${entry.contracts} дог. · ${formatCurrency(entry.amount, showCents)} ₽` : '');
            return <button key={key} type="button" data-payment-day={key} aria-label={label} title={label}
              aria-current={today ? 'date' : undefined} aria-pressed={selected} onClick={() => onSelectDate(dateForDay(key))}
              className={`flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl border py-1 text-sm font-medium tabular-nums transition-colors min-h-12 sm:min-h-14 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${selected
                ? 'border-transparent bg-indigo-600 text-white dark:bg-indigo-500'
                : `${today ? 'border-indigo-400 dark:border-indigo-400' : 'border-transparent'} ${hasPayments ? 'bg-slate-50 dark:bg-slate-700/50' : ''} text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700`}`}>
              <span>{day}</span>
              <span aria-hidden="true" className={`h-3 text-[9px] leading-3 sm:text-[10px] ${selected ? 'text-white/85' : past ? 'text-slate-400 dark:text-slate-400' : 'text-slate-500 dark:text-slate-300'}`}>
                {hasPayments && !hideBalance ? compactAmount(entry.amount) : hasPayments ? '·' : ''}
              </span>
            </button>;
          })}
        </div>
      </section>
    </SmoothDisclosureBody>
  </div>;
}
