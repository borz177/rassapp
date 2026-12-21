import React, { useState } from 'react';
import { CalendarDays, ChevronDown } from 'lucide-react';
import { asDate } from '../shared/excelColumns.js';
import { fixMonthEnds, monthEndFixes, monthNames } from '../src/excelCalendar';
import { mappedValue, type Sheet } from '../src/excelImport';
import { box, button, input, money, muted, secondary } from './ExcelImportTools';

const format = (iso: string) => iso.split('-').reverse().join('.');
const amountLabel = (v: string | number) => (typeof v === 'number' ? money(v) : v);

export default function ExcelCalendarReview({
  sheets,
  history,
  onChange,
}: {
  sheets: Sheet[];
  history: boolean;
  onChange: (s: Sheet[]) => void;
}) {
  const [all, showAll] = useState(false);
  const [filter, search] = useState('');
  const [limit, more] = useState(12);
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' });
  const fixes = monthEndFixes(sheets);
  const rows = sheets.flatMap((s, sheet) => {
    if (!s.calendar || s.role !== 'sales') return [];
    const nameCol = s.fields.indexOf('name');
    return s.rows.slice(s.header + 1).flatMap((row) => {
      const start = asDate(mappedValue(s, 'start', row.values[s.fields.indexOf('start')]));
      return s.calendar!.flatMap(({ month, paid, due }) => {
        const amount = row.values[paid];
        if (!amount || amount === '0') return [];
        const date = asDate(mappedValue(s, 'scheduleDate', row.values[due]));
        const actual = row.actual?.[month] || '';
        return [
          {
            sheet,
            line: row.line,
            name: String(row.values[nameCol] || ''),
            month,
            amount,
            start,
            date,
            actual,
            manual: !date || date > today || date < start,
          },
        ];
      });
    });
  });
  const pending = rows.filter((r) =>
    r.actual ? !asDate(r.actual) || r.actual < r.start || r.actual > today : r.manual
  ).length;
  const visible = rows.filter(
    (r) =>
      (all || r.manual || r.actual) &&
      (r.name + ' ' + r.line).toLowerCase().includes(filter.trim().toLowerCase())
  );
  return (
    <section className={box + ' space-y-3'}>
      <h3 className="flex items-center gap-2 font-semibold">
        <CalendarDays size={18} className="text-indigo-500" /> График и оплаты по месяцам
      </h3>
      <p className={muted}>Суммы берём из блока «Оплата». Первый взнос уже входит в «Итого оплачено».</p>
      {fixes.length > 0 && (
        <div className="rounded-xl bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          <b>Несуществующие даты · {fixes.length}</b>
          <details className="mt-1 text-xs">
            <summary className="cursor-pointer">
              {fixes[0].from} → {format(fixes[0].to)} · Проверить
            </summary>
            <div className="max-h-36 overflow-y-auto mt-2 space-y-1">
              {fixes.slice(0, 100).map((f) => (
                <p key={[f.sheet, f.line, f.col].join('/')}>
                  {sheets[f.sheet].name} · стр. {f.line} · {f.from} → {format(f.to)}
                </p>
              ))}
              {fixes.length > 100 && <p>Показаны первые 100 замен</p>}
            </div>
          </details>
          <button
            className={button + ' w-full mt-2 rounded-xl bg-amber-100 dark:bg-amber-900/60'}
            onClick={() => onChange(fixMonthEnds(sheets, fixes))}
          >
            {fixes.every((f) => f.to === fixes[0].to)
              ? 'Заменить на ' + format(fixes[0].to)
              : 'Заменить на конец месяца'}
          </button>
        </div>
      )}
      {history && rows.length > 0 && (
        <details className="group">
          <summary className="flex cursor-pointer items-center justify-between gap-2 list-none">
            <span className="font-medium">Даты поступлений · {rows.length}</span>
            {pending > 0 && (
              <span className="text-xs text-amber-700 dark:text-amber-300">Уточнить {pending}</span>
            )}
            <ChevronDown size={16} className="group-open:rotate-180" />
          </summary>
          <p className={muted + ' mt-2'}>
            Для досрочных оплат укажите день получения денег. Для остальных можно оставить дату графика.
          </p>
          <button
            className={secondary + ' my-2 w-full'}
            onClick={() => {
              showAll(!all);
              more(12);
            }}
          >
            {all ? 'Только ручные даты и пропуски' : 'Все оплаты'}
          </button>
          <input
            type="search"
            className={input}
            placeholder="Клиент или строка"
            value={filter}
            onChange={(e) => {
              search(e.target.value);
              more(12);
            }}
          />
          <div className="divide-y divide-slate-200 dark:divide-slate-700">
            {visible.slice(0, limit).map((r) => (
              <label className="block space-y-1 py-3" key={[r.sheet, r.line, r.month].join('/')}>
                <span className="block text-xs font-medium break-words">
                  {r.name} · стр. {r.line}
                </span>
                <span className="flex justify-between gap-2 text-xs">
                  <span>
                    {monthNames[r.month - 1]} · {format(r.date) || 'Нет даты'}
                  </span>
                  <b>{amountLabel(r.amount)}</b>
                </span>
                <span className={muted + ' block'}>
                  {r.manual ? 'Укажите дату поступления' : 'Дата поступления, если отличается'}
                </span>
                <input
                  type="date"
                  aria-label={'Дата поступления, строка ' + r.line + ', ' + monthNames[r.month - 1]}
                  min={r.start}
                  max={today}
                  value={r.actual}
                  className={input}
                  onChange={(e) => {
                    const value = e.target.value;
                    onChange(
                      sheets.map((s, i) =>
                        i !== r.sheet
                          ? s
                          : {
                              ...s,
                              rows: s.rows.map((row) =>
                                row.line !== r.line
                                  ? row
                                  : { ...row, actual: { ...row.actual, [r.month]: value } }
                              ),
                            }
                      )
                    );
                  }}
                />
              </label>
            ))}
          </div>
          {!visible.length && <p className={muted + ' mt-2'}>Нет оплат для уточнения</p>}
          {visible.length > limit && (
            <button className={secondary} onClick={() => more(limit + 24)}>
              Ещё оплаты
            </button>
          )}
        </details>
      )}
    </section>
  );
}

export function CalendarCells({
  sheet,
  form,
  setForm,
  actual,
  setActual,
  history,
}: {
  sheet: Sheet;
  form: (string | number)[];
  setForm: (v: (string | number)[]) => void;
  actual: Record<number, string>;
  setActual: (v: Record<number, string>) => void;
  history: boolean;
}) {
  return (
    <div className="space-y-2">
      {sheet.calendar?.map(({ month, due, paid }) => (
        <div key={month} className="rounded-xl bg-slate-100 dark:bg-slate-900 p-2 text-xs">
          <b>{monthNames[month - 1]}</b>
          <div className="grid grid-cols-2 gap-2 mt-1">
            {[due, paid].map((col) => (
              <label key={col} className="min-w-0">
                {col === due ? 'По графику' : 'Оплачено, ₽'}
                <input
                  className={input}
                  value={form[col]}
                  type={col === due && (form[col] === '' || asDate(form[col])) ? 'date' : 'text'}
                  onChange={(e) => setForm(form.map((v, k) => (k === col ? e.target.value : v)))}
                />
              </label>
            ))}
          </div>
          {history && (!!form[paid] || !!actual[month]) && (
            <label className="mt-1 block">
              Дата поступления, если отличается
              <input
                type="date"
                className={input}
                value={actual[month] || ''}
                onChange={(e) => setActual({ ...actual, [month]: e.target.value })}
              />
            </label>
          )}
        </div>
      ))}
    </div>
  );
}
