import {
  asDate,
  columnsFor,
  guess,
  labels,
  normalize,
  safeWords,
  isSummary,
  monthHeading,
  fundingParts,
} from '../shared/excelColumns.js';
import { calendarLayout, type MonthPair } from './excelCalendar';
export type Role = 'customers' | 'sales' | 'payments' | 'schedule' | 'skip';
export type Sheet = {
  name: string;
  hidden: boolean;
  sourceName?: string;
  sheetNumber?: number;
  part?: number;
  omitted?: number;
  calendar?: MonthPair[];
  auxiliary?: string;
  fromTitle?: 'name' | 'account';
  answered?: number[];
  proposals?: Record<number, string>;
  date1904?: boolean;
  rows: {
    line: number;
    group?: Record<number, number>;
    actual?: Record<number, string>;
    values: (string | number)[];
  }[];
  header: number;
  role: Role;
  fields: string[];
  dates?: Record<number, string>;
};
export interface Source {
  id: string;
  name: string;
  investor?: string;
  rate?: number;
  main?: boolean;
}
export interface ImportOptions {
  mode: 'contracts' | 'balance';
  paidIncludes: '' | 'yes' | 'no';
  purchase: boolean;
  monthly: boolean;
  confirmOverdue?: boolean;
  confirmFunding?: boolean;
  partial?: boolean;
  repeat?: boolean;
  asOf: string;
  useTransferDate?: boolean;
  next: string;
  months: number;
  accounts: Record<string, string>;
  shares: Record<string, string>;
}
export type Summary = {
  customers: number;
  sales: number;
  payments: number;
  investors: number;
  total: number;
  down: number;
  received: number;
  remaining: number;
  purchase: number;
  cash: number;
};
type Delta = { unchanged: number; updated: number; existingPayments: number; added: number };
export type Batch = {
  id: string;
  created: string;
  undone?: string;
  summary: Summary & { changes?: Delta; file?: string; mode?: string; excluded?: number };
};
export type RowIssue = { sheet: number; line: number; message: string };
type GroupCounts = { sales: number; customers: number; payments: number; excluded: number };
export type Preview = {
  token?: string;
  summary: Summary;
  issues: RowIssue[];
  delta?: Delta;
  available?: GroupCounts;
  partial?: GroupCounts;
  reasons?: RowIssue[];
  excluded?: { sheet: number; line: number; role: Role }[];
  clients: { name: string; phone: string; existing: boolean }[];
  rows: {
    name: string;
    product: string;
    remaining: number;
    fromFile: number | null;
    line: number;
    sheet: number;
    received: number;
    account: string;
    start: string;
    usedTransferDate: boolean;
    first: string;
    term: number;
    firstAmount: number;
    lastAmount: number;
    custom?: boolean;
    overdue?: boolean;
    existing?: boolean;
    appended?: { date: string; amount: number }[];
    breakdown?: { name: string; amount: number }[];
  }[];
  control: { debt: number | null; paid: number | null; total: number | null };
  ignored: number;
  settled: number;
};
const kind = (v: string | number) => {
  if (v === '') return 'empty';
  if (asDate(v)) return 'date';
  if (/^\+?[\d ()-]+$/.test(String(v)) && String(v).replace(/\D/g, '').length >= 10) return 'phone';
  if (/^[-\d\s.,]+(?:₽|руб\.?)$/i.test(String(v))) return 'money';
  return typeof v === 'number' || /^\d+(?:[.,]\d+)?$/.test(v) ? 'number' : 'text';
};
export function structure(sheets: Sheet[]) {
  return sheets.map((s) =>
    s.hidden || s.auxiliary || s.calendar
      ? []
      : s.rows[s.header].values.map((h, col) => {
          const seen = new Set(
            s.rows
              .slice(s.header + 1, s.header + 21)
              .map((row) => kind(row.values[col]))
              .filter((k) => k !== 'empty')
          );
          return [
            monthHeading(h) ? 'месяц' : safeWords(h),
            asDate(h) ? 'date' : seen.size > 1 ? 'mixed' : [...seen][0] || 'empty',
          ];
        })
  );
}
export function changeHeader(s: Sheet, header: number): Sheet {
  const layout = calendarLayout(s.rows[header].values);
  return {
    ...s,
    header,
    dates: {},
    answered: [],
    proposals: {},
    fromTitle: undefined,
    calendar: undefined,
    ...(layout || guess(s.rows[header].values)),
  } as Sheet;
}
export function applyMapping(sheets: Sheet[], mapping: any[], fromAI = false): Sheet[] {
  return sheets.map((s, i) => {
    const m = mapping[i];
    if (
      !m ||
      !Object.hasOwn(columnsFor, m.role) ||
      !Array.isArray(m.fields) ||
      m.fields.length !== s.fields.length ||
      s.hidden ||
      s.auxiliary ||
      s.calendar
    )
      return s;
    const current = s.rows[s.header].values.map(normalize);
    if (fromAI && s.role === 'skip' && isSummary(current)) return s;
    // Слабая догадка по одному ФИО не должна скрывать найденные агентом договоры.
    const promote =
      s.role === 'customers' &&
      ['sales', 'payments'].includes(m.role) &&
      m.fields.some((f) => ['total', 'debt', 'amount'].includes(f));
    const role: Role = fromAI && s.role !== 'skip' && !promote ? s.role : m.role;
    const fields = fromAI
      ? s.fields.map((f) => (columnsFor[role].includes(f) ? f : 'skip'))
      : s.fields.map(() => 'skip');
    const proposals: Record<number, string> = {};
    for (let j = 0; j < fields.length; j++) {
      const f = m.fields[j];
      if (fields[j] !== 'skip' || !columnsFor[role].includes(f) || (f !== 'month' && fields.includes(f)))
        continue;
      if (fromAI && (s.answered?.includes(j) || requiresReview(current[j], f))) {
        if (!s.answered?.includes(j)) proposals[j] = f;
        continue;
      }
      fields[j] = f;
    }
    return { ...s, role, fields, proposals };
  });
}
export async function templateKey(owner: string, sheets: Sheet[]) {
  if (!globalThis.crypto?.subtle) return '';
  const shape = sheets.map((s) => [s.hidden, s.rows[s.header].values.map(normalize)]);
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify([owner, shape]))
  );
  return 'excel_map_v2_' + Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
}
export function saveTemplate(key: string, sheets: Sheet[]) {
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(sheets.map(({ role, fields }) => ({ role, fields }))));
  } catch {}
}
export function accountLabels(sheets: Sheet[]) {
  const set = new Set<string>();
  for (const s of sheets)
    if (s.role === 'sales') {
      const c = s.fields.indexOf('account'),
        idx = s.fields.indexOf('funding');
      for (const row of s.rows.slice(s.header + 1)) {
        const label = String(s.fromTitle === 'account' ? s.sourceName || s.name : row.values[c] ?? '').trim();
        const raw = row.values[idx] || (/%| · /.test(label) ? label : '');
        const parts = fundingParts(raw);
        if (parts?.length) for (const part of parts) set.add(part.label);
        if (!parts?.length || (row.values[idx] && label)) set.add(/^[-–—]$|^нет$/i.test(label) ? '' : label);
      }
    }
  return [...set];
}
export function suggestedAccount(name: string, accounts: Source[]) {
  const matches = accounts.filter((a) =>
    name ? [a.name, a.investor].some((v) => v && normalize(v) === normalize(name)) : a.main
  );
  return matches.length === 1 ? matches[0].id : '';
}
// Процент из файла — подсказка для нового инвестора. Конфликты проверяет сервер.
export function investorRates(sheets: Sheet[]) {
  const rates = new Map<string, string>();
  for (const s of sheets) {
    const idx = s.fields.indexOf('rate'),
      account = s.fields.indexOf('account');
    if (s.role !== 'sales' || idx < 0) continue;
    for (const row of s.rows.slice(s.header + 1)) {
      const label = String(
        s.fromTitle === 'account' ? s.sourceName || s.name : row.values[account] || ''
      ).trim();
      const raw = String(row.values[idx]).trim().replace(/\s*%$/, '').replace(',', '.');
      if (!label || !/^\d{1,3}(?:\.\d{1,2})?$/.test(raw) || +raw > 100) continue;
      const rate = String(+raw);
      rates.set(label, rates.has(label) && rates.get(label) !== rate ? '' : rate);
    }
  }
  return rates;
}
export const accountKey = (s: string) => 'account:' + s;
// Excel с форматом «Общий» может хранить день числом. Преобразуем только
// числовые ячейки в явно назначенных колонках дат. Цены и номера не меняем.
export function mappedValue(s: Sheet, field: string, value: string | number) {
  if (!dateFields.includes(field)) return value;
  if (typeof value !== 'number') return asDate(value) || value;
  const serial = Math.floor(value) + (s.date1904 ? 1462 : 0);
  // Короткое число может быть днём месяца или годом, его нельзя угадывать.
  if (value < 10000 || serial >= 109575) return value;
  return new Date(Date.UTC(1899, 11, 30 + serial)).toISOString().slice(0, 10);
}
export function buildRequest(sheets: Sheet[], options: ImportOptions) {
  const rows: any[] = [];
  for (const [sheet, s] of sheets.entries()) {
    if (s.role === 'skip' || (options.mode === 'balance' && s.role === 'payments')) continue;
    const seen = new Set<string>();
    for (const f of s.fields) {
      if (f === 'skip' || f === 'month') continue;
      if (seen.has(f)) throw Error(`Лист «${s.name}». Поле «${labels[f]}» выбрано дважды.`);
      seen.add(f);
    }
    if (s.fromTitle && seen.has(s.fromTitle)) throw Error('Значение из названия листа уже есть в столбце.');
    if (!seen.size) throw Error(`Выберите столбцы на листе «${s.name}».`);
    const paired = s.role === 'sales' && s.calendar;
    if (paired && options.mode !== 'balance' && !options.monthly)
      throw Error('Подтвердите перенос оплат по датам графика или выберите «Только долги».');
    if (
      s.role === 'sales' &&
      !seen.has('start') &&
      (options.mode !== 'balance' || !options.useTransferDate)
    ) {
      throw Error(
        'Лист «' +
          s.name +
          '». Выберите столбец «Дата оформления».' +
          (options.mode === 'balance' ? ' Если столбца нет, подтвердите использование даты переноса.' : '')
      );
    }
    for (const row of s.rows.slice(s.header + 1)) {
      const values: Record<string, string | number> = {},
        months: { date: string; amount: string | number }[] = [];
      s.fields.forEach((f, i) => {
        if (f === 'skip') return;
        const v = row.values[i];
        if (f === 'month') {
          if (options.mode !== 'balance' && v !== '' && v !== 0) {
            const date = s.dates?.[i] ?? asDate(s.rows[s.header].values[i]);
            if (!date)
              throw Error(
                'Лист «' +
                  s.name +
                  '». Укажите дату оплаты для столбца «' +
                  s.rows[s.header].values[i] +
                  '» или пропустите его.'
              );
            months.push({ date, amount: v });
          }
        } else values[f] = mappedValue(s, f, v);
      });
      const calendar = paired
        ? paired.flatMap(({ month, due, paid }) => {
            const scheduled = row.values[due],
              amount = row.values[paid];
            if (scheduled === '' && (amount === '' || amount === 0)) return [];
            return [
              {
                month,
                due: String(mappedValue(s, 'scheduleDate', scheduled)),
                amount,
                actual: options.mode === 'balance' ? '' : row.actual?.[month] || '',
              },
            ];
          })
        : undefined;
      if (Object.values(values).every((v) => v === '') && !months.length && !calendar?.length) continue;
      if (s.fromTitle && (s.role === 'sales' || (s.role === 'customers' && s.fromTitle === 'name')))
        values[s.fromTitle] = s.sourceName || s.name;
      const group = s.fromTitle === 'name' ? 0 : row.group?.[s.fields.indexOf('name')];
      rows.push({
        sheet,
        line: row.line,
        role: s.role,
        values,
        months,
        ...(calendar && { calendar }),
        ...(group != null && { group }),
      });
    }
  }
  if (!rows.length) throw Error('Выберите лист с данными и строку заголовков.');
  return { rows, options };
}

export const dateFields = ['start', 'first', 'date', 'next', 'birthDate', 'scheduleDate'];
const ambiguous = [
  'цена',
  'сумма',
  'стоимость',
  'итого',
  'за месяц',
  'платеж',
  'дата',
  'процент',
  'доля',
  'срок оплаты',
  'примечание',
  'комментарий',
];
const requiresReview = (title: string, field: string) =>
  ambiguous.includes(title) || /passport|phone2|phone3|funding|birthDate|rate|notes/i.test(field);
export function questions(sheet: Sheet) {
  if (sheet.role === 'skip' || sheet.hidden) return [];
  return sheet.rows[sheet.header].values.flatMap((heading, col) => {
    const title = normalize(heading),
      proposed = sheet.proposals?.[col];
    if (
      sheet.answered?.includes(col) ||
      !heading ||
      (!proposed && (sheet.fields[col] !== 'skip' || !ambiguous.includes(title)))
    )
      return [];
    const choices = ['дата', 'срок оплаты'].includes(title)
      ? dateFields
      : ['комментарий', 'примечание'].includes(title)
      ? ['notes', 'saleNotes', 'note']
      : ['процент', 'доля'].includes(title)
      ? ['rate']
      : ['total', 'purchase', 'monthlyDue', 'amount', 'debt', 'down', 'paid', 'scheduleAmount'];
    const options = [
      ...new Set(
        [proposed, ...choices].filter(
          (f): f is string => !!f && columnsFor[sheet.role].includes(f) && !sheet.fields.includes(f)
        )
      ),
    ];
    return options.length ? [{ heading: String(heading), col, options, proposed }] : [];
  });
}
export function answer(sheet: Sheet, col: number, field: string): Sheet {
  return {
    ...sheet,
    fields: sheet.fields.map((f, j) => (col === j ? field : f)),
    answered: [...(sheet.answered || []), col],
  };
}
export type BulkRule = {
  kind: 'dates' | 'phones' | 'statuses' | 'accounts';
  source?: string;
  target?: string;
};
export function bulkChanges(sheets: Sheet[], rule: BulkRule) {
  let count = 0;
  const samples: { name: string; line: number; from: string; to: string }[] = [];
  const next = sheets.map((s) => {
    if (s.role === 'skip' || s.hidden) return s;
    const cols = s.fields.flatMap((field, i) =>
      (
        rule.kind === 'dates'
          ? dateFields.includes(field)
          : rule.kind === 'phones'
          ? /phone\d?$/i.test(field)
          : rule.kind === 'accounts'
          ? field === 'account'
          : field === 'status' || field === 'payStatus'
      )
        ? [i]
        : []
    );
    if (!cols.length) return s;
    const rows = s.rows.map((row, i) => {
      if (i <= s.header) return row;
      let values = row.values;
      for (const col of cols) {
        const raw = row.values[col],
          v = String(raw).trim();
        if (!v || v.includes('#ОШИБКА!')) continue;
        let result = '';
        if (rule.kind === 'phones') {
          if (!/^[+()\d \u00a0–-]+$/.test(v)) continue;
          const digits = v.replace(/\D/g, '');
          if (/^(?:[78])?9\d{9}$/.test(digits)) result = '+7' + digits.slice(-10);
        } else if (rule.kind === 'dates') {
          const match = v.match(/^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/);
          if (rule.target === 'mdy' && match) result = asDate(match[3] + '.' + match[1] + '.' + match[4]);
          else if (rule.target !== 'mdy') result = String(mappedValue(s, s.fields[col], raw));
          if (!asDate(result)) continue;
        } else if (v === rule.source && rule.target) result = rule.target.trim();
        if (!result || result === String(raw)) continue;
        if (values === row.values) values = row.values.slice();
        values[col] = result;
        count++;
        if (samples.length < 4) samples.push({ name: s.name, line: row.line, from: v, to: result });
      }
      return values === row.values ? row : { ...row, values };
    });
    return { ...s, rows };
  });
  return { next, count, samples };
}
export function issueTable(sheets: Sheet[], issues: RowIssue[], excluded: Preview['excluded'] = []) {
  // Только координаты и сообщения проверки. Не копируем персональные данные
  // или формулы ячеек в файл, которым могут поделиться с поддержкой.
  const safe = (s: string) => (/^[=+\-@\t\r\n]/u.test(s.trimStart()) ? "'" + s : s);
  const source = (i: number) => {
    const s = sheets[i];
    return String(s?.sheetNumber ?? i + 1) + (s?.part ? ' · таблица ' + s.part : '');
  };
  const seen = new Set(issues.map((r) => r.sheet + '_' + r.line));
  return [
    ['№ листа', 'Строка', 'Что проверить'],
    ...issues.map((i) => [source(i.sheet), i.line, safe(i.message)]),
    ...excluded
      .filter((i) => !seen.has(i.sheet + '_' + i.line))
      .map((i) => [source(i.sheet), i.line, 'Связана с исключённой записью']),
  ];
}
