import React from 'react';
import type { PoolMonthReport } from '../types';
import { poolDay, poolMonthStart, poolTime } from '../shared/profit.js';
import { formatCurrency } from '../src/utils';
import GlassSheet, { SheetSection } from './GlassSheet';

const money = (value: number) => formatCurrency(value, true) + ' ₽';
const date = (value: string) => poolDay(poolTime(value)).split('-').reverse().join('.');

function Entry({ title, amount, day }: { title: string; amount: number; day?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3 text-sm">
      <div className="min-w-0 flex-1 basis-28 break-words">
        <span>{title}</span>
        {day && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{date(day)}</p>}
      </div>
      <strong className={'tabular-nums ' + (amount < 0 ? 'text-rose-600 dark:text-rose-400' : '')}>
        {money(amount)}
      </strong>
    </div>
  );
}

export default function PoolProfitBreakdown({
  report,
  onClose,
}: {
  report: PoolMonthReport;
  onClose: () => void;
}) {
  const month = new Date(poolMonthStart(report.month)).toLocaleDateString('ru-RU', {
    timeZone: 'Europe/Moscow',
    month: 'long',
    year: 'numeric',
  });
  return (
    <GlassSheet
      title="Состав прибыли"
      subtitle={month}
      cancelLabel="Назад"
      onClose={onClose}
      zIndex={10010}
      fit="content"
    >
      <div className="space-y-5 pb-5 text-slate-900 dark:text-slate-100">
        <SheetSection>
          <div className="px-4 py-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              К распределению · {report.status === 'CLOSED' ? 'Месяц рассчитан' : 'Предварительно'}
            </p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{money(report.distributable)}</p>
          </div>
          <Entry title="Начислено" amount={report.gross} />
          <Entry title="Общие расходы" amount={-report.costs || 0} />
          {report.carryIn > 0 && <Entry title="Убыток прошлых месяцев" amount={-report.carryIn} />}
          {report.carryOut > 0 && <Entry title="Убыток на следующий месяц" amount={report.carryOut} />}
        </SheetSection>
        {!!report.sources.length && (
          <SheetSection title={`Начисления · ${report.sources.length}`}>
            {report.sources.map((s) => (
              <div key={s.saleId + ':' + s.paymentId}>
                <Entry title={s.productName || 'Договор'} amount={s.amount} day={s.date} />
              </div>
            ))}
          </SheetSection>
        )}
        {!!report.costRows.length && (
          <SheetSection title={`Расходы · ${report.costRows.length}`}>
            {report.costRows.map((e) => (
              <div key={e.id}>
                <Entry title={e.title} amount={-e.amount || 0} day={e.date} />
              </div>
            ))}
          </SheetSection>
        )}
        {!report.sources.length && !report.costRows.length && (
          <p className="text-center text-sm text-slate-500 dark:text-slate-400">
            За месяц нет начислений и расходов
          </p>
        )}
      </div>
    </GlassSheet>
  );
}
