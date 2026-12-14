import React from 'react';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import './cashDark.css';

export const investorCard = 'cash-card min-w-0 rounded-3xl border border-slate-200/75 bg-white p-4 text-slate-900 shadow-sm dark:text-slate-100 sm:p-5';
export const investorLines = 'mt-1 divide-y divide-slate-100 dark:divide-slate-700/80';

export function CardHeading({ icon: Icon, children, investor }: {
  icon: LucideIcon; children: React.ReactNode; investor?: boolean;
}) {
  return (
    <h3 className="flex min-w-0 items-center gap-2.5 text-lg font-bold tracking-tight">
      <span className={'cash-icon flex size-9 shrink-0 items-center justify-center rounded-xl ' +
        (investor ? 'bg-amber-50 text-amber-700' : 'bg-indigo-50 text-indigo-600')}
        data-kind={investor ? 'INVESTOR' : undefined}>
        <Icon aria-hidden size={21} strokeWidth={1.8}/>
      </span>
      {children}
    </h3>
  );
}

export function ProfitRow({ label, value, icon: Icon, onClick, total, negative }: {
  label: string; value: string; icon: LucideIcon; onClick?: () => void; total?: boolean; negative?: boolean;
}) {
  const row = 'flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1 py-3.5 text-left text-sm';
  const amountStyle = total
    ? 'text-base font-bold ' + (negative ? 'text-rose-700 cash-out' : 'text-emerald-700 cash-in')
    : 'font-semibold';
  const content = <>
    <span className={'inline-flex items-center gap-2 ' + (total ? 'font-bold' : 'text-slate-600 dark:text-slate-300')}>
      <Icon aria-hidden size={16} strokeWidth={1.8} className="shrink-0 opacity-80"/>
      {label}
    </span>
    <span className={'ml-auto inline-flex items-center gap-1 tabular-nums ' + amountStyle}>
      {value}{onClick && <ChevronRight aria-hidden size={14} className="text-slate-400"/>}
    </span>
  </>;
  return onClick
    ? <button type="button" className={row} onClick={onClick}>{content}</button>
    : <div className={row}>{content}</div>;
}
