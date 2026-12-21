import { asDate, guess, normalize } from '../shared/excelColumns.js';
import type { Sheet } from './excelImport';

export type MonthPair = { month: number; due: number; paid: number };
export const monthNames = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

// Два независимых блока в одной строке. «Январь (1)» содержит дату,
// «За январь (1)» — сумму. Обычные таблицы с названиями месяцев не меняем.
export function calendarLayout(headers: (string | number)[]) {
  const titles = headers.map(normalize);
  if (
    !titles.includes('куплен за') ||
    !titles.includes('продал за') ||
    !titles.includes('ежемесячная оплата') ||
    !titles.includes('количество месяцев')
  )
    return;
  const pairs: MonthPair[] = [];
  for (const [i, name] of monthNames.entries()) {
    const title = normalize(name) + ' ' + (i + 1);
    const due = titles.indexOf(title);
    const paid = titles.findIndex((t) => t === 'за ' + title || t === 'оплата за ' + title);
    if (
      due < 0 ||
      paid < 0 ||
      titles.lastIndexOf(title) !== due ||
      titles.some((t, j) => j !== paid && (t === 'за ' + title || t === 'оплата за ' + title))
    )
      return;
    pairs.push({ month: i + 1, due, paid });
  }
  const fields = guess(headers).fields;
  for (const pair of pairs) fields[pair.due] = fields[pair.paid] = 'skip';
  return { calendar: pairs, fields, role: 'sales' as const };
}

// Предлагаем только однозначную замену несуществующего конца месяца.
// Меняем копию ячейки в мастере исключительно по нажатию пользователя.
export function monthEndFixes(sheets: Sheet[]) {
  const fixes: { sheet: number; line: number; col: number; from: string; to: string }[] = [];
  sheets.forEach((s, sheet) => {
    if (s.role !== 'sales' || !s.calendar) return;
    for (const row of s.rows.slice(s.header + 1)) {
      for (const { due, month } of s.calendar) {
        const from = String(row.values[due]);
        const parts = from.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
        if (!parts || +parts[2] !== month || +parts[1] > 31) continue;
        const last = new Date(Date.UTC(+parts[3], month, 0)).getUTCDate();
        const to = asDate(last + '.' + month + '.' + parts[3]);
        if (to && +parts[1] > last) fixes.push({ sheet, line: row.line, col: due, from, to });
      }
    }
  });
  return fixes;
}

export function fixMonthEnds(sheets: Sheet[], fixes: ReturnType<typeof monthEndFixes>) {
  const updates = new Map(fixes.map((f) => [f.sheet + '/' + f.line + '/' + f.col, f]));
  return sheets.map((s, i) =>
    !s.calendar
      ? s
      : {
          ...s,
          rows: s.rows.map((r) => {
            let values = r.values;
            for (const { due } of s.calendar!) {
              const f = updates.get(i + '/' + r.line + '/' + due);
              if (!f || f.from !== values[due]) continue;
              if (values === r.values) values = values.slice();
              values[due] = f.to;
            }
            return values === r.values ? r : { ...r, values };
          }),
        }
  );
}
