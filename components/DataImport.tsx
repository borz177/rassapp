import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  FileSpreadsheet,
  FileUp,
  History,
  LoaderCircle,
  RotateCcw,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import {
  BulkFix,
  Clarify,
  DownloadIssues,
  ImportHistory,
  BatchDetails,
  box,
  muted,
  input,
  button,
  primary,
  secondary,
  check,
  money,
} from './ExcelImportTools';
import GlassSheet from './GlassSheet';
import ExcelCalendarReview, { CalendarCells } from './ExcelCalendarReview';
import FinpayImport from './FinpayImport';
import { isFinpayExport, type FinpayExport } from '../src/finpayImport';
import { api } from '../services/api';
import { publicOrigin } from '../src/platform';
import { asDate, columnsFor, labels, roles } from '../shared/excelColumns.js';
import {
  accountKey,
  investorRates,
  answer,
  dateFields,
  questions,
  accountLabels,
  applyMapping,
  buildRequest,
  changeHeader,
  mappedValue,
  saveTemplate,
  structure,
  suggestedAccount,
  templateKey,
  type Batch,
  type ImportOptions,
  type Preview,
  type Role,
  type Sheet,
} from '../src/excelImport';

interface Props {
  onClose: () => void;
  onImportSuccess: () => void;
  currentUserId: string;
}
const initial = (): ImportOptions => ({
  accounts: {},
  shares: {},
  mode: 'contracts',
  purchase: false,
  paidIncludes: '',
  monthly: false,
  asOf: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' }),
  next: '',
  months: 0,
});
const parseFile = (file: File) =>
  new Promise<Sheet[]>((resolve, reject) => {
    const worker = new Worker(new URL('../src/excelImport.worker.ts', import.meta.url), { type: 'module' });
    const stop = () => {
      clearTimeout(timer);
      worker.terminate();
    };
    const timer = setTimeout(() => {
      stop();
      reject(Error('Книга слишком сложная. Разделите её на несколько файлов.'));
    }, 45000);
    worker.onmessage = ({ data }) => {
      stop();
      if (data.error) reject(Error(data.error));
      else resolve(data.sheets);
    };
    worker.onerror = () => {
      stop();
      reject(Error('Не удалось прочитать Excel. Проверьте файл.'));
    };
    file
      .arrayBuffer()
      .then((buffer) => worker.postMessage(buffer, [buffer]))
      .catch((e) => {
        stop();
        reject(e);
      });
  });
function ColumnMap({ sheet: s, onUpdate }: { sheet: Sheet; onUpdate: (s: Sheet) => void }) {
  if (s.auxiliary)
    return (
      <p className={muted + ' break-words'}>
        {s.name} · {s.auxiliary} · Пропускаем
      </p>
    );
  const headers = s.rows[s.header].values;
  const samples = s.rows.slice(s.header + 1, s.header + 6);
  const fields = s.fields;
  return (
    <details className={box + ' group'}>
      <summary className="flex cursor-pointer items-center justify-between gap-2 list-none">
        <div className="min-w-0">
          <p className="truncate font-semibold">{s.name}</p>
          <p className={muted}>
            {s.hidden ? 'Скрытый лист · ' : ''}
            {roles[s.role]} · {(s.rows.length - s.header - 1).toLocaleString('ru-RU')} стр.
            {!!s.omitted && !s.calendar && ' · Пропущено ' + s.omitted}
            {s.calendar && ' · График по месяцам'}
          </p>
        </div>
        <ChevronDown size={18} className="shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      {s.header > 0 && (
        <p className={muted + ' mt-2'}>Строки до заголовков пропускаются. Проверьте начало таблицы.</p>
      )}
      <div className="mt-4 grid grid-cols-2 gap-2">
        <label className={muted}>
          Содержимое
          <select
            value={s.role}
            className={input}
            onChange={(e) => {
              const role = e.target.value as Role;
              onUpdate({
                ...s,
                answered: [],
                proposals: {},
                fromTitle: undefined,
                role,
                fields: changeHeader(s, s.header).fields.map((f) =>
                  columnsFor[role].includes(f) ? f : 'skip'
                ),
              });
            }}
          >
            {Object.entries(roles)
              .filter(([v]) => !s.calendar || v === 'sales' || v === 'skip')
              .map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
          </select>
        </label>
        <label className={muted}>
          Заголовки
          <select
            value={s.header}
            disabled={!!s.calendar}
            className={input}
            onChange={(e) => onUpdate(changeHeader(s, +e.target.value))}
          >
            {s.rows.slice(0, 100).map((r, i) => (
              <option value={i} key={i}>
                Строка {r.line} · {String(r.values.find(Boolean) || '').slice(0, 32)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {['sales', 'customers'].includes(s.role) &&
        (!fields.includes('name') || (s.role === 'sales' && !fields.includes('account'))) && (
          <label className={muted + ' block mt-2'}>
            Использовать название листа «{s.sourceName || s.name}»
            <select
              className={input}
              value={s.fromTitle || ''}
              onChange={(e) =>
                onUpdate({ ...s, fromTitle: (e.target.value || undefined) as Sheet['fromTitle'] })
              }
            >
              <option value="">Не использовать</option>
              {!fields.includes('name') && <option value="name">Как имя клиента</option>}
              {s.role === 'sales' && !fields.includes('account') && (
                <option value="account">Как счёт или инвестора</option>
              )}
            </select>
          </label>
        )}
      {s.role !== 'skip' && (
        <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-700">
          {headers.map((title, i) => {
            if (s.calendar?.some((pair) => pair.due === i || pair.paid === i)) return null;
            const example = samples.find((r) => r.values[i] !== '')?.values[i];
            if (title === '' && example === undefined && !s.rows.some((r) => r.values[i] !== '')) return null;
            return (
              <div key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2 items-center py-2">
                <div className="min-w-0">
                  <p className="break-words font-medium">{title || 'Столбец ' + (i + 1)}</p>
                  <p className={muted + ' truncate'}>
                    {example === undefined
                      ? '—'
                      : fields[i].startsWith('passport')
                      ? '••••'
                      : mappedValue(s, fields[i], example)}
                  </p>
                </div>
                <div className="min-w-0">
                  <select
                    aria-label={'Столбец ' + (title || i + 1)}
                    value={fields[i]}
                    className={input}
                    onChange={(e) => onUpdate(answer(s, i, e.target.value))}
                  >
                    {['skip', ...columnsFor[s.role]].map((f) => (
                      <option key={f} value={f}>
                        {labels[f]}
                      </option>
                    ))}
                  </select>
                  {fields[i] === 'month' && (
                    <input
                      type="date"
                      aria-label="Дата фактической оплаты"
                      className={input + ' mt-1'}
                      value={s.dates?.[i] ?? asDate(title)}
                      onChange={(e) => onUpdate({ ...s, dates: { ...s.dates, [i]: e.target.value } })}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </details>
  );
}
function ImportReview({
  p,
  sheets,
  history,
  onChange,
  onPartial,
}: {
  p: Preview;
  history: boolean;
  sheets: Sheet[];
  onPartial: () => void;
  onChange: (s: Sheet[]) => void;
}) {
  const { summary: s, control, rows, issues } = p;
  const [limit, more] = useState(12);
  const [edit, setEdit] = useState<number | null>(null);
  const [form, setForm] = useState<(string | number)[]>([]);
  const [actual, setActual] = useState<Record<number, string>>({});
  return (
    <>
      {p.available && (
        <section className={box + ' space-y-2'}>
          <b>Можно перенести проверенные записи</b>
          <p>
            Договоров {p.available.sales} · Клиентов {p.available.customers} · Оплат {p.available.payments}
          </p>
          <p className={muted}>
            Исключим {p.available.excluded} стр. с ошибками и все связанные с ними операции.
          </p>
          <button className={primary + ' w-full'} onClick={onPartial}>
            Сверить только проверенные
          </button>
        </section>
      )}
      {p.partial && (
        <section className={box}>
          <b>Частичный импорт · исключено строк {p.partial.excluded}</b>
          <p className={muted}>Суммы ниже учитывают только проверенные записи.</p>
          <DownloadIssues sheets={sheets} report={p} />
        </section>
      )}
      <div className={box}>
        <p className="font-semibold">{issues.length ? 'Предварительный итог' : 'Готово к переносу'}</p>
        <div className="grid grid-cols-2 gap-3 mt-3">
          {[
            ['Новых клиентов', s.customers],
            ['Новых договоров', s.sales],
            ['Новых оплат', s.payments],
            ['Новых инвесторов', s.investors],
          ].map(([label, n]) => (
            <div key={label} className="bg-slate-50 dark:bg-slate-900 rounded-xl p-3">
              <p className={muted}>{label}</p>
              <b className="text-xl tabular-nums">{n}</b>
            </div>
          ))}
        </div>
        {p.delta && !!(p.delta.updated + p.delta.unchanged) && (
          <div className="space-y-1 mt-3 bg-indigo-50 dark:bg-indigo-950/50 rounded-xl p-3">
            <p>Без изменений · {p.delta.unchanged}</p>
            <p>Прежних оплат · {p.delta.existingPayments}</p>
            <p>Договоров с доплатами · {p.delta.updated}</p>
            <b>Новые оплаты по ним · {money(p.delta.added)}</b>
            <p className={muted}>Сверяем всю историю. В кассу войдут только новые операции.</p>
          </div>
        )}
        {rows.length > 0 && (
          <>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-xs tabular-nums text-right">
                <thead className={muted}>
                  <tr>
                    <th className="text-left">Сверка</th>
                    <th>Excel</th>
                    <th>FinUchet</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ['Договоры', control.total, s.total],
                      ['Оплаты без взноса', control.paid, s.received],
                      ['Остаток', control.debt, s.remaining],
                    ] as const
                  ).map(([label, x, y]) => (
                    <tr
                      key={label}
                      className={x !== null && x !== y ? 'text-rose-600 dark:text-rose-400' : ''}
                    >
                      <td className="text-left py-2">{label}</td>
                      <td className="px-1">{money(x)}</td>
                      <td className="font-semibold">{money(y)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className={muted}>Прочерк означает, что в файле нет суммы для полной сверки.</p>
            <div className="border-t border-slate-200 dark:border-slate-700 mt-3 pt-3 space-y-2">
              {[
                ['Первые взносы', s.down],
                ['Расходы на закуп', s.purchase],
                ['Изменение кассы', s.cash],
              ].map(([title, n]) => (
                <div key={title} className="flex justify-between gap-2">
                  <span>{title}</span>
                  <b>{money(Number(n))}</b>
                </div>
              ))}
            </div>
          </>
        )}
        {!!p.settled && <p className={muted + ' mt-2'}>Пропущено договоров без долга · {p.settled}</p>}
        {!!p.ignored && <p className={muted + ' mt-2'}>Пропущено строк · {p.ignored}</p>}
      </div>
      {issues.length > 0 && (
        <div className={box}>
          <div className="flex gap-2 items-center text-amber-700 dark:text-amber-300">
            <TriangleAlert size={18} />
            <b>Нужно проверить · {issues.length}</b>
          </div>
          <DownloadIssues sheets={sheets} report={p} />
          {issues.slice(0, limit).map(({ sheet, line, message }, i) => {
            const source = sheets[sheet],
              row = source?.rows.find((r) => r.line === line);
            return (
              <div key={i} className="mt-3 border-t border-slate-100 dark:border-slate-700 pt-3">
                <p className={muted}>
                  {source?.name} · строка {line}
                </p>
                <div>{message}</div>
                {row && edit !== i && (
                  <button
                    className="mt-2 text-indigo-600 dark:text-indigo-400 font-semibold"
                    onClick={() => {
                      setForm(
                        row.values.map((v, k) =>
                          mappedValue(
                            source,
                            source.calendar?.some((pair) => pair.due === k)
                              ? 'scheduleDate'
                              : source.fields[k],
                            v
                          )
                        )
                      );
                      setActual(row.actual || {});
                      setEdit(i);
                    }}
                  >
                    Исправить строку
                  </button>
                )}
                {row && edit === i && (
                  <div className="space-y-2 mt-2">
                    {source.fields.map(
                      (f, j) =>
                        f !== 'skip' && (
                          <label key={j} className="block text-xs">
                            {f === 'month' ? source.rows[source.header].values[j] : labels[f]}
                            <input
                              type={dateFields.includes(f) && (!form[j] || asDate(form[j])) ? 'date' : 'text'}
                              value={form[j] ?? ''}
                              className={input}
                              onChange={(e) => setForm(form.map((v, k) => (k === j ? e.target.value : v)))}
                            />
                          </label>
                        )
                    )}
                    {source.calendar && (
                      <CalendarCells
                        sheet={source}
                        form={form}
                        setForm={setForm}
                        actual={actual}
                        setActual={setActual}
                        history={history}
                      />
                    )}
                    <button
                      className={secondary}
                      onClick={() =>
                        onChange(
                          sheets.map((s, k) =>
                            k === sheet
                              ? {
                                  ...s,
                                  rows: s.rows.map((r) =>
                                    r.line === line ? { ...r, values: form, actual } : r
                                  ),
                                }
                              : s
                          )
                        )
                      }
                    >
                      Применить и сверить
                    </button>
                    <button className={button} onClick={() => setEdit(null)}>
                      Отмена
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          {issues.length > limit && (
            <button className={secondary} onClick={() => more(limit + 50)}>
              Ещё замечания
            </button>
          )}
        </div>
      )}
      {!!p.clients.length && (
        <details className={box}>
          <summary className="cursor-pointer font-semibold">Клиенты · {p.clients.length}</summary>
          {p.clients.slice(0, limit).map((client, i) => (
            <div key={i} className="mt-3 border-t border-slate-200 dark:border-slate-700 pt-2 break-words">
              <p className="font-medium">{client.name}</p>
              <p className={muted}>
                {client.phone || 'Без телефона'} · {client.existing ? 'Уже есть в базе' : 'Новый клиент'}
              </p>
            </div>
          ))}
          {p.clients.length > limit && (
            <button className={secondary + ' mt-3'} onClick={() => more(limit + 50)}>
              Ещё клиенты
            </button>
          )}
        </details>
      )}
      {rows.length > 0 && (
        <details className={box}>
          <summary className="cursor-pointer font-semibold">Договоры · {rows.length}</summary>
          {rows.slice(0, limit).map((row) => (
            <div
              key={row.sheet + '-' + row.line}
              className="mt-3 border-t pt-2 border-slate-200 dark:border-slate-700"
            >
              <p className={muted}>
                {sheets[row.sheet]?.name} · строка {row.line} · {row.account}
              </p>
              <p className="font-semibold break-words">
                {row.name} · {row.product}
              </p>
              <p className={muted}>
                {row.usedTransferDate ? 'Дата переноса' : 'Оформлен'}{' '}
                {row.start.split('-').reverse().join('.')}
                {' · '}Первый платёж {row.first.split('-').reverse().join('.')}
              </p>
              <p className={muted}>
                {row.custom ? 'График из файла' : 'По графику'} · {row.term} пл. · {money(row.firstAmount)}
                {row.lastAmount !== row.firstAmount && ' → ' + money(row.lastAmount)}
              </p>
              {row.overdue && (
                <p className="text-rose-600 dark:text-rose-400">Есть просрочка на дату переноса</p>
              )}
              {row.breakdown?.map((b, i) => (
                <p key={i} className={muted}>
                  {b.name} · {money(b.amount)}
                </p>
              ))}
              {row.existing && (
                <p className={muted}>{row.appended?.length ? 'Новые оплаты' : 'Уже в базе'}</p>
              )}
              {row.appended?.map((p) => (
                <p key={p.date + p.amount} className="font-medium">
                  {p.date.split('-').reverse().join('.')} · +{money(p.amount)}
                </p>
              ))}
              <p>
                Оплаты {money(row.received)} · Остаток {money(row.remaining)}
              </p>
            </div>
          ))}
          {rows.length > limit && (
            <button className={secondary + ' mt-3'} onClick={() => more(limit + 50)}>
              Ещё договоры
            </button>
          )}
        </details>
      )}
    </>
  );
}

type Info = Awaited<ReturnType<typeof api.excelImport.info>>;
function ImportSettings({
  sheets,
  info,
  value: o,
  change,
}: {
  sheets: Sheet[];
  info: Info;
  value: ImportOptions;
  change: (v: Partial<ImportOptions>) => void;
}) {
  const sales = sheets.filter((s) => s.role === 'sales');
  if (!sales.length) return null;
  const balance = o.mode === 'balance';
  const paired = sales.some((s) => s.calendar);
  const onlyPaired = sales.every((s) => s.calendar);
  const hasPlan = sheets.some((s) => s.role === 'schedule');
  const personal = sales.some((s) => s.fields.includes('next') || s.fields.includes('left'));
  const multi = sales.some(
    (s) =>
      s.fields.includes('funding') ||
      s.rows
        .slice(s.header + 1)
        .some((r) => /%| · /.test(String(r.values[s.fields.indexOf('account')] ?? '')))
  );
  const undated = sales.filter((s) => !s.fields.includes('start'));
  return (
    <>
      <section className={box + ' space-y-3'}>
        <h3 className="font-semibold">Что переносим</h3>
        <div className="flex rounded-xl bg-slate-100 dark:bg-slate-900 p-1">
          {(['contracts', 'balance'] as const).map((mode) => (
            <button
              key={mode}
              aria-pressed={mode === o.mode}
              className={
                button +
                ' flex-1 ' +
                (mode === o.mode
                  ? 'shadow-sm bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300'
                  : 'text-slate-500')
              }
              onClick={() =>
                change({ mode, useTransferDate: false, confirmFunding: false, confirmOverdue: false })
              }
            >
              {mode === 'contracts' ? 'С историей' : 'Только долги'}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2">
          <input
            className={check}
            type="checkbox"
            checked={!!o.repeat}
            onChange={(e) => change({ repeat: e.target.checked })}
          />
          Обновлённая таблица
        </label>
        {o.repeat && (
          <p className={muted}>
            Нужны номер договора, телефон и полная история. Добавим только новые оплаты к неизменённым
            договорам из Excel.
          </p>
        )}
        {hasPlan && (
          <p className={muted}>
            Лист «График» задаёт даты и суммы по номеру договора. Эти строки не считаются оплатами.
          </p>
        )}
        {balance ? (
          <>
            <p className={muted}>
              Новый график на остаток долга. Прошлые оплаты, закупы и прибыль не переносятся. Пропустим листы
              платежей и строки с нулевым долгом. Даты оформления возьмём из таблицы.
            </p>
            {!!undated.length && (
              <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
                <p className="break-words">
                  Не выбрана дата оформления на листах «{undated.map((s) => s.name).join('», «')}».
                </p>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className={check}
                    checked={!!o.useTransferDate}
                    onChange={(e) => change({ useTransferDate: e.target.checked })}
                  />
                  Для этих листов использовать дату переноса
                </label>
              </div>
            )}
            {(personal || hasPlan || paired) && (
              <>
                <p className={muted}>
                  {onlyPaired
                    ? 'Вычтем оплаты с начала графика и оставим непогашенные суммы на их датах.'
                    : 'Сначала используем график и оставшиеся сроки из строк. Для остальных укажите значения ниже.'}
                </p>
                <label className="flex gap-2 items-center">
                  <input
                    type="checkbox"
                    className={check}
                    checked={!!o.confirmOverdue}
                    onChange={(e) => change({ confirmOverdue: e.target.checked })}
                  />
                  Сохранить просрочки из файла
                </label>
              </>
            )}
            <div className="grid gap-2 sm:grid-cols-3">
              <label className={muted}>
                Дата переноса
                <input
                  type="date"
                  className={input}
                  value={o.asOf}
                  onChange={(e) => change({ asOf: e.target.value })}
                />
              </label>
              {!onlyPaired && (
                <label className={muted}>
                  Следующий платёж
                  <input
                    type="date"
                    className={input}
                    min={o.asOf}
                    value={o.next}
                    onChange={(e) => change({ next: e.target.value })}
                  />
                </label>
              )}
              {!onlyPaired && (
                <label className={muted}>
                  {personal || hasPlan ? 'Месяцев по умолчанию' : 'Месяцев для всех'}
                  <input
                    type="number"
                    min={1}
                    max={600}
                    className={input}
                    value={o.months || ''}
                    onChange={(e) => change({ months: +e.target.value })}
                  />
                </label>
              )}
            </div>
          </>
        ) : (
          <>
            <p className={muted}>
              Взносы и фактические оплаты попадут в кассу.{' '}
              {!onlyPaired &&
                'Если дата первого платежа не указана, график начнётся через месяц после оформления.'}
            </p>
            {sales.some((s) => !s.calendar && s.fields.includes('paid') && s.fields.includes('down')) && (
              <label className="block">
                В «Всего оплачено» входит взнос?
                <select
                  className={input + ' mt-2'}
                  value={o.paidIncludes}
                  onChange={(e) => change({ paidIncludes: e.target.value as ImportOptions['paidIncludes'] })}
                >
                  <option value="">Выберите</option>
                  <option value="yes">Да, входит</option>
                  <option value="no">Нет, он отдельно</option>
                </select>
              </label>
            )}
            {(paired || sales.some((s) => s.fields.includes('month'))) && (
              <>
                {!onlyPaired && (
                  <p className={muted}>
                    В настройках листа проверьте дату каждой колонки с оплатами. Если платили в разные дни,
                    укажите платежи на отдельном листе.
                  </p>
                )}
                <label className="flex items-center gap-2">
                  <input
                    className={check}
                    type="checkbox"
                    checked={o.monthly}
                    onChange={(e) => change({ monthly: e.target.checked })}
                  />
                  {paired
                    ? 'Подтверждаю оплаты. Если дата не указана вручную, использовать дату по графику'
                    : 'В столбцах по датам указаны реальные оплаты'}
                </label>
              </>
            )}
            <label className="flex items-center gap-2">
              <input
                className={check}
                type="checkbox"
                checked={o.purchase}
                onChange={(e) => change({ purchase: e.target.checked })}
              />
              Списать расходы на закуп из кассы
            </label>
          </>
        )}
      </section>
      <section className={box + ' space-y-3'}>
        <h3 className="font-semibold">Счета договоров</h3>
        {multi &&
          (info.cofund && !balance ? (
            <div className="space-y-1">
              <p className={muted}>
                Укажите суммы или проценты закупа. Пример «Касса: 60%; Иван: 40%». Первым укажите основной
                счёт.
              </p>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className={check}
                  checked={!!o.confirmFunding}
                  onChange={(e) => change({ confirmFunding: e.target.checked })}
                />
                Проверил счета и доли закупа
              </label>
            </div>
          ) : (
            <p className={muted}>Совместный закуп доступен с историей на тарифе Бизнес и выше.</p>
          ))}
        {accountLabels(sheets).map((label) => {
          const k = accountKey(label);
          return (
            <div key={k}>
              <label className={muted + ' block break-words'}>
                {label || 'Без инвестора'}
                <select
                  className={input}
                  value={o.accounts[k]}
                  onChange={(e) =>
                    change({ accounts: { ...o.accounts, [k]: e.target.value }, confirmFunding: false })
                  }
                >
                  <option value="">Выберите счёт</option>
                  {info.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                      {a.investor ? ' · ' + a.investor : ''}
                      {a.rate != null ? ' · ' + a.rate + '%' : ''}
                    </option>
                  ))}
                  {info.empty && <option value="new-main">Создать основной счёт</option>}
                  {label && <option value="new-investor">Добавить инвестора и счёт</option>}
                </select>
              </label>
              {o.accounts[k] === 'new-investor' && (
                <label className={muted}>
                  Доля прибыли инвестора, %
                  <input
                    className={input}
                    inputMode="decimal"
                    value={o.shares[k] || ''}
                    onChange={(e) =>
                      change({ shares: { ...o.shares, [k]: e.target.value }, confirmFunding: false })
                    }
                  />
                </label>
              )}
            </div>
          );
        })}
        <p className={muted}>Общий пул и счета с реинвестированием недоступны для импорта.</p>
      </section>
    </>
  );
}
export default function DataImport({ onClose, onImportSuccess, currentUserId: owner }: Props) {
  const [info, setInfo] = useState<Info | null>(null);
  const [agent, setAgent] = useState<{ allowedRole: boolean; consent: boolean; left: number } | null>(null);
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState('');
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const canMap = sheets.some((s) => !s.auxiliary && !s.calendar && !s.hidden);
  const [options, setOptions] = useState(initial);
  const [json, setJson] = useState<FinpayExport | null>(null);
  const [report, setReport] = useState<Preview | null>(null);
  const [done, setDone] = useState<Batch | null>(null);
  const [undo, setUndo] = useState(false);
  const [busy, working] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [confirmed, confirm] = useState(false);
  const [remember, rememberMapping] = useState(true);
  const lastRequest = useRef<{ shape: string; id: string } | null>(null);
  const reviewed = useRef<ReturnType<typeof buildRequest> | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const execute = async (message: string, task: () => Promise<void>) => {
    if (busy) return;
    working(message);
    setError('');
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Повторите попытку.');
    } finally {
      working('');
    }
  };
  const load = () => execute('Проверяю доступ…', async () => setInfo(await api.excelImport.info(owner)));
  useEffect(() => {
    void load();
    api.aiAssistant
      .status()
      .then(setAgent)
      .catch(() => {});
  }, [owner]);
  useEffect(() => {
    top.current?.parentElement?.scrollTo({ top: 0 });
  }, [file, report, done]);
  function reset() {
    setSheets([]);
    setFile('');
    setReport(null);
    setOptions(initial());
    setError('');
    setNote('');
    setUndo(false);
    confirm(false);
    lastRequest.current = null;
    reviewed.current = null;
  }
  function upload(f: File) {
    reset();
    void execute('Читаю файл…', async () => {
      if (f.size > 15 * 1024 * 1024) throw Error('Максимальный размер файла 15 МБ.');
      if (/\.json$/i.test(f.name)) {
        let data;
        try {
          data = JSON.parse(await f.text());
        } catch {}
        if (!data || !isFinpayExport(data)) throw Error('Выберите выгрузку FinPay в формате JSON.');
        setJson(data);
        return;
      }
      if (!/\.xlsx?$/i.test(f.name)) throw Error('Выберите книгу .xls или .xlsx.');
      let parsed = await parseFile(f);
      const key = await templateKey(owner, parsed);
      try {
        const saved = key && localStorage.getItem(key);
        if (saved) {
          parsed = applyMapping(parsed, JSON.parse(saved));
          setNote('Применены сохранённые настройки столбцов.');
        }
      } catch {}
      setFile(f.name);
      setSheets(parsed);
    });
  }
  function analyze() {
    if (!agent || (!agent.consent && !consent)) return;
    void execute('Агент сопоставляет столбцы…', async () => {
      if (!agent.consent) {
        await api.aiAssistant.consent();
        setAgent({ ...agent, consent: true });
      }
      const data = structure(sheets),
        shape = JSON.stringify(data);
      if (lastRequest.current?.shape !== shape)
        lastRequest.current = {
          shape,
          id: crypto.randomUUID?.() || Date.now() + '_' + Math.random().toString(36).slice(2),
        };
      const result = await api.excelImport.suggest(owner, data, lastRequest.current.id).catch((e) => {
        if (e.status === 422 || e.code === 'AI_REQUEST_UNCERTAIN' || e.status === 503)
          lastRequest.current = null;
        if (e.code === 'AI_LIMIT') setAgent({ ...agent, consent: true, left: 0 });
        throw e;
      });
      updateSheets(applyMapping(sheets, result.mapping, true));
      setAgent({ ...agent, consent: true, left: result.left });
      setNote('Агент закончил разбор. Проверьте столбцы на каждом листе.');
    });
  }
  function effective(source: Sheet[]): ImportOptions {
    const accounts: Record<string, string> = {},
      shares: Record<string, string> = {};
    const rates = investorRates(source);
    for (const label of accountLabels(source)) {
      const k = accountKey(label);
      accounts[k] =
        options.accounts[k] ??
        ((!label || /^основной( сч[её]т)?$/iu.test(label)) && info?.empty
          ? 'new-main'
          : suggestedAccount(label, info?.accounts || []));
      if (accounts[k] === 'new-investor') shares[k] = options.shares[k] ?? rates.get(label) ?? '';
    }
    return { ...options, accounts, shares };
  }
  function updateSheets(next: Sheet[]) {
    setOptions((prev) => ({ ...prev, useTransferDate: false, confirmOverdue: false, confirmFunding: false }));
    setSheets(next);
    setError('');
  }
  function preview(source: Sheet[], partial = false) {
    if (source.some((s) => questions(s).length)) {
      setError('Уточните столбцы или выберите «Пропустить».');
      return;
    }
    confirm(false);
    setSheets(source);
    setReport(null);
    reviewed.current = null;
    void execute('Сверяю суммы и договоры…', async () => {
      const input = { ...buildRequest(source, { ...effective(source), partial }), file };
      const result = await api.excelImport.preview(owner, input);
      reviewed.current = input;
      setReport(result);
    });
  }
  function commit() {
    const token = report?.token,
      request = reviewed.current;
    if (!token || !request || !confirmed) return;
    void execute('Сохраняю данные…', async () => {
      const key = remember && canMap ? await templateKey(owner, sheets) : '';
      const batch = await api.excelImport.commit(owner, request, token);
      if (key) saveTemplate(key, sheets);
      setDone(batch);
      setReport(null);
      setSheets([]);
      reviewed.current = null;
    });
  }
  const last = done || info?.last;
  const history = last && (
    <section className={box + ' space-y-2'}>
      <h3 className="flex items-center gap-2 font-semibold">
        {done ? <CheckCircle2 className="text-emerald-500" size={20} /> : <History size={18} />}
        {done ? 'Данные перенесены' : 'Последний импорт'}
      </h3>
      <p className={muted}>{new Date(last.created).toLocaleString('ru-RU')}</p>
      <BatchDetails batch={last} />
      {!undo ? (
        <button className={secondary} onClick={() => setUndo(true)}>
          <RotateCcw size={16} /> Отменить импорт
        </button>
      ) : (
        <>
          <p>
            Отменить этот перенос и все добавленные им оплаты? Если записи уже изменили или использовали,
            отмена будет заблокирована.
          </p>
          <div className="flex gap-2">
            <button className={secondary} onClick={() => setUndo(false)}>
              Оставить
            </button>
            <button
              className={button + ' text-white bg-rose-600'}
              onClick={() =>
                execute('Отменяю импорт…', async () => {
                  await api.excelImport.undo(owner, last.id);
                  onImportSuccess();
                })
              }
            >
              Подтвердить отмену
            </button>
          </div>
        </>
      )}
    </section>
  );
  const close = done ? onImportSuccess : onClose;
  const footer = (
    <div className="space-y-2 text-sm">
      {report?.token && !busy && (
        <label className="flex items-center gap-2 py-1 font-medium text-slate-800 dark:text-slate-100">
          <input
            type="checkbox"
            className={check}
            checked={confirmed}
            onChange={(e) => confirm(e.target.checked)}
          />
          Проверил данные и суммы
        </label>
      )}
      {error && (
        <p role="alert" className="text-rose-600 dark:text-rose-400 break-words">
          {error}
        </p>
      )}
      {busy ? (
        <div className="flex gap-2 justify-center items-center min-h-11">
          <LoaderCircle className="animate-spin" size={18} />
          {busy}
        </div>
      ) : done ? (
        <button className={primary + ' w-full'} onClick={close}>
          Готово
        </button>
      ) : report ? (
        <div className="flex gap-2">
          <button
            className={secondary}
            onClick={() => {
              setReport(null);
              setError('');
              confirm(false);
            }}
          >
            <ArrowLeft size={16} />
            Назад
          </button>
          {report.token ? (
            <button className={primary} disabled={!confirmed} onClick={commit}>
              {report.partial ? 'Перенести проверенные' : 'Импортировать'}
            </button>
          ) : (
            <button className={primary} onClick={() => preview(sheets)}>
              Сверить ещё раз
            </button>
          )}
        </div>
      ) : sheets.length ? (
        <button className={primary + ' w-full'} disabled={!info} onClick={() => preview(sheets)}>
          Проверить данные
        </button>
      ) : !info && !json ? (
        <button className={secondary} onClick={load}>
          Повторить подключение
        </button>
      ) : null}
    </div>
  );
  return (
    <GlassSheet
      title={json ? 'Импорт FinPay' : 'Импорт из Excel'}
      subtitle={
        json || done
          ? undefined
          : report
          ? '3 из 3 · Сверка'
          : file
          ? '2 из 3 · Настройка'
          : '1 из 3 · Выбор файла'
      }
      onClose={close}
      fit="full"
      confirmClose={() => !busy}
      footer={busy || error || report || sheets.length || done || !info ? footer : undefined}
    >
      <div ref={top} />
      <fieldset disabled={!!busy} className="min-w-0 space-y-3 text-sm text-slate-800 dark:text-slate-100">
        {json ? (
          <FinpayImport data={json} currentUserId={owner} onDone={onImportSuccess} />
        ) : done ? (
          history
        ) : report ? (
          <>
            <ImportReview
              p={report}
              sheets={sheets}
              history={options.mode === 'contracts'}
              onChange={preview}
              onPartial={() => preview(sheets, true)}
            />
            {report.token && (
              <section className={box + ' space-y-3'}>
                <p className={muted}>
                  Сохраним резервную копию. Существующие оплаты не изменятся. Для перенесённых договоров
                  автонапоминания отключены. При импорте сообщения не отправятся.
                </p>
              </section>
            )}
          </>
        ) : file ? (
          <>
            <div className="flex items-center gap-2">
              <FileSpreadsheet size={19} className="shrink-0" />
              <b className="truncate flex-1">{file}</b>
              <button className="text-indigo-600 dark:text-indigo-400 shrink-0" onClick={reset}>
                Сменить файл
              </button>
            </div>
            {canMap && agent?.allowedRole && agent.left > 0 && (
              <section className={box + ' space-y-2'}>
                <button
                  className={
                    button + ' w-full bg-indigo-50 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300'
                  }
                  disabled={!agent.consent && !consent}
                  onClick={analyze}
                >
                  <Sparkles size={17} />
                  Разобрать с ИИ · 1 запрос
                </button>
                <p className={muted}>
                  Агент получит только типы значений и обезличенные заголовки. Столбцы можно настроить
                  вручную.
                </p>
                {!agent.consent && (
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className={check}
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />
                    <span>
                      Согласен на обработку данных агентом, в том числе трансграничную, по{' '}
                      <a
                        className="underline"
                        target="_blank"
                        rel="noreferrer"
                        href={publicOrigin() + '/privacy'}
                      >
                        политике обработки данных
                      </a>
                    </span>
                  </label>
                )}
              </section>
            )}
            {canMap && agent?.allowedRole && agent.left <= 0 && !note && (
              <p className={muted}>Запросы к агенту закончились. Проверьте столбцы вручную.</p>
            )}
            {note && (
              <p role="status" className={muted}>
                {note}
              </p>
            )}
            <Clarify sheets={sheets} onChange={updateSheets} />
            <BulkFix sheets={sheets} onChange={updateSheets} />
            <p className="font-semibold">Листы и столбцы</p>
            {sheets.map((s, i) => (
              <React.Fragment key={i}>
                <ColumnMap
                  sheet={s}
                  onUpdate={(next) => {
                    updateSheets(sheets.map((x, j) => (i === j ? next : x)));
                  }}
                />
              </React.Fragment>
            ))}
            {sheets.some((s) => s.role === 'sales' && s.calendar) && (
              <ExcelCalendarReview
                sheets={sheets}
                history={options.mode === 'contracts'}
                onChange={updateSheets}
              />
            )}
            {info ? (
              <ImportSettings
                sheets={sheets}
                info={info}
                value={effective(sheets)}
                change={(patch) => setOptions({ ...options, ...patch })}
              />
            ) : (
              <button className={secondary} onClick={load}>
                Повторить подключение
              </button>
            )}
            {canMap && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className={check}
                  checked={remember}
                  onChange={(e) => rememberMapping(e.target.checked)}
                />
                Запомнить столбцы на этом устройстве
              </label>
            )}
            <p className={muted}>
              Для сверки выбранные данные передаются на сервер FinUchet. Запись только после подтверждения.
              Существующие карточки клиентов не изменятся.
            </p>
          </>
        ) : (
          <>
            <section className={box + ' text-center space-y-3'}>
              <div className="w-14 h-14 mx-auto rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-300 grid place-items-center">
                <FileSpreadsheet size={28} />
              </div>
              <h3 className="font-semibold text-base">Клиенты, договоры и платежи</h3>
              <p className={muted}>Загрузите таблицу, проверьте столбцы и сверьте суммы перед переносом.</p>
              <label className={primary + ' w-full cursor-pointer'}>
                <FileUp size={18} />
                Выбрать файл
                <input
                  aria-label="Выбрать файл"
                  type="file"
                  className="sr-only"
                  accept=".xlsx,.xls,.json"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) upload(f);
                  }}
                />
              </label>
              <p className={muted}>Excel .xlsx, .xls до 15 МБ · FinPay .json</p>
            </section>
            {history}
            {info && <ImportHistory owner={owner} />}
          </>
        )}
      </fieldset>
    </GlassSheet>
  );
}
