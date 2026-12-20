import React, { useMemo, useState } from 'react';
import { ChevronDown, Download, History, ListChecks, Sparkles } from 'lucide-react';
import { api } from '../services/api';
import { labels } from '../shared/excelColumns.js';
import {
  answer,
  bulkChanges,
  issueTable,
  questions,
  type Sheet,
  type Preview,
  type Batch,
  type BulkRule,
} from '../src/excelImport';

export const box = 'rounded-2xl border border-slate-200 bg-white p-4 dark:bg-slate-800 dark:border-slate-700';
export const muted = 'text-xs leading-5 text-slate-500 dark:text-slate-400';
export const input =
  'w-full min-w-0 max-w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 p-2.5 text-sm text-slate-900 dark:text-slate-100';
export const button =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold disabled:opacity-50';
export const primary = button + ' bg-indigo-600 text-white flex-1';
export const secondary = button + ' bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-100';
export const check = 'h-4 w-4 shrink-0 accent-indigo-600';
export const money = (n: number | null) =>
  n == null ? '—' : n.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽';

type Apply = { sheets: Sheet[]; onChange: (next: Sheet[]) => void };
export function Clarify({ sheets, onChange }: Apply) {
  const list = sheets.flatMap((s, i) => questions(s).map((q) => ({ ...q, i })));
  if (!list.length) return null;
  const { i, col, options, proposed, heading } = list[0],
    sheet = sheets[i];
  const apply = (field: string) => onChange(sheets.map((s, k) => (k === i ? answer(s, col, field) : s)));
  return (
    <section className={box + ' space-y-2'}>
      <p className="flex items-center gap-2 font-semibold">
        <Sparkles size={16} />
        Уточните столбец · {list.length}
      </p>
      <p className="break-words">Что означает «{heading}»?</p>
      <p className={muted}>
        {sheet.name} · столбец {col + 1}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {options.map((f) => (
          <button key={f} className={secondary + ' text-xs'} onClick={() => apply(f)}>
            {f === proposed && <Sparkles size={13} />}
            {labels[f]}
          </button>
        ))}
        <button
          className={button + ' text-slate-500 dark:text-slate-400 text-xs'}
          onClick={() => apply('skip')}
        >
          Пропустить
        </button>
      </div>
    </section>
  );
}

export function BulkFix({ sheets, onChange }: Apply) {
  const [rule, setRule] = useState<BulkRule>({ kind: 'phones' });
  const [open, toggle] = useState(false);
  const [last, remember] = useState<{ original: Sheet[]; next: Sheet[]; count: number } | null>(null);
  const choices = useMemo(() => {
    const values = new Set<string>();
    if (open && ['accounts', 'statuses'].includes(rule.kind))
      for (const s of sheets) {
        if (s.role === 'skip' || s.hidden) continue;
        s.fields.forEach((f, i) => {
          if (rule.kind === 'accounts' ? f !== 'account' : !['status', 'payStatus'].includes(f)) return;
          for (const row of s.rows.slice(s.header + 1)) {
            const value = String(row.values[i] ?? '').trim();
            if (value) values.add(value);
          }
        });
      }
    return [...values];
  }, [sheets, rule.kind, open]);
  const result = useMemo(() => (open ? bulkChanges(sheets, rule) : null), [open, sheets, rule]);
  return (
    <details className={box + ' group'} onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary className="cursor-pointer flex items-center gap-2 font-semibold list-none">
        <ListChecks size={17} />
        Массовое исправление
        <ChevronDown className="ml-auto group-open:rotate-180" size={16} />
      </summary>
      {open && (
        <div className="space-y-2 pt-3">
          <select
            aria-label="Что исправить"
            className={input}
            value={rule.kind}
            onChange={(e) => setRule({ kind: e.target.value as BulkRule['kind'] })}
          >
            <option value="phones">Телефоны РФ · +7</option>
            <option value="dates">Формат дат</option>
            <option value="statuses">Заменить статус</option>
            <option value="accounts">Заменить название счёта</option>
          </select>
          {rule.kind === 'dates' ? (
            <label className={muted + ' block'}>
              Порядок чисел в исходном файле
              <select
                className={input}
                value={rule.target || 'dmy'}
                onChange={(e) => setRule({ ...rule, target: e.target.value })}
              >
                <option value="dmy">День / месяц / год</option>
                <option value="mdy">Месяц / день / год</option>
              </select>
            </label>
          ) : (
            ['statuses', 'accounts'].includes(rule.kind) && (
              <>
                <select
                  className={input}
                  aria-label="Исходное значение"
                  value={rule.source || ''}
                  onChange={(e) => setRule({ ...rule, source: e.target.value })}
                >
                  <option value="">Что заменить</option>
                  {choices.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
                {rule.kind === 'statuses' ? (
                  <select
                    className={input}
                    aria-label="Новый статус"
                    value={rule.target || ''}
                    onChange={(e) => setRule({ ...rule, target: e.target.value })}
                  >
                    <option value="">На какой статус</option>
                    {['Активный', 'Закрыт', 'Просрочен', 'Оплачено', 'План', 'Отменён'].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    className={input}
                    placeholder="Новое название"
                    maxLength={180}
                    value={rule.target || ''}
                    onChange={(e) => setRule({ ...rule, target: e.target.value })}
                  />
                )}
              </>
            )
          )}
          <p className={muted}>
            Изменений во всех выбранных таблицах · {result?.count || 0}. Исходный файл сохранится без
            изменений.
          </p>
          {result?.samples.map((ex, i) => (
            <div className="text-xs break-words" key={i}>
              <p className={muted}>
                {ex.name} · строка {ex.line}
              </p>
              {ex.from} → <b>{ex.to}</b>
            </div>
          ))}
          {!!result?.count && (
            <button
              className={primary + ' w-full'}
              onClick={() => {
                remember({ original: sheets, next: result.next, count: result.count });
                onChange(result.next);
              }}
            >
              Применить · {result.count}
            </button>
          )}
          {last?.next === sheets && (
            <button
              className={secondary}
              onClick={() => {
                onChange(last.original);
                remember(null);
              }}
            >
              Отменить исправления · {last.count}
            </button>
          )}
        </div>
      )}
    </details>
  );
}
export function DownloadIssues({ sheets, report }: { sheets: Sheet[]; report: Preview }) {
  const [error, setError] = useState(false);
  const [busy, working] = useState(false);
  const download = async () => {
    setError(false);
    working(true);
    try {
      const [XLSX, { saveFile }] = await Promise.all([import('xlsx'), import('../src/contractPdf')]);
      const rows = issueTable(sheets, report.reasons || report.issues, report.excluded);
      const book = XLSX.utils.book_new();
      const page = XLSX.utils.aoa_to_sheet(rows);
      page['!cols'] = [{ wch: 28 }, { wch: 12 }, { wch: 98 }];
      page['!autofilter'] = { ref: page['!ref']! };
      XLSX.utils.book_append_sheet(book, page, 'Проверка');
      const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      await saveFile(
        new Blob([XLSX.write(book, { type: 'array', bookType: 'xlsx' })], { type: mime }),
        'FinUchet-проверка.xlsx',
        mime
      );
    } catch {
      setError(true);
    } finally {
      working(false);
    }
  };
  return (
    <>
      <button disabled={busy} className={secondary + ' mt-2'} onClick={download}>
        <Download size={15} />
        Скачать замечания
      </button>
      {error && (
        <p role="alert" className="text-rose-600">
          Не удалось сохранить файл.
        </p>
      )}
    </>
  );
}
export function BatchDetails({ batch }: { batch: Batch }) {
  const s = batch.summary;
  return (
    <div className="space-y-1 py-2 text-sm tabular-nums">
      {s.file && <p className="font-medium break-all">{s.file}</p>}
      <p className={muted}>
        {s.mode === 'balance' ? 'Только долги' : s.mode === 'contracts' ? 'С историей' : 'Excel'} · Клиентов{' '}
        {s.customers} · Новых договоров {s.sales}
      </p>
      <p className={muted}>
        Оплат добавлено {s.payments} · Инвесторов {s.investors}
      </p>
      {!!s.changes?.updated && (
        <p>
          Обновлено договоров {s.changes.updated} · +{money(s.changes.added)}
        </p>
      )}
      {!!s.excluded && <p>Исключено строк · {s.excluded}</p>}
      {(
        [
          ['Сумма договоров', s.total],
          ['Остаток', s.remaining],
          ['Закуп', s.purchase],
          ['Изменение кассы', s.cash],
        ] as const
      ).map(([label, value]) => (
        <p key={label} className="flex justify-between gap-2">
          <span>{label}</span>
          <b>{money(value)}</b>
        </p>
      ))}
    </div>
  );
}
export function ImportHistory({ owner }: { owner: string }) {
  const [items, setItems] = useState<Batch[]>([]);
  const [more, setMore] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function load() {
    if (busy || !more) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.excelImport.history(owner, items.at(-1)?.id);
      setItems((prev) => [...prev, ...result.items]);
      setMore(result.more);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Повторите попытку.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className={box}
      onToggle={(e) => {
        if (e.currentTarget.open && !items.length) void load();
      }}
    >
      <summary className="flex items-center gap-2 cursor-pointer list-none font-semibold">
        <History size={17} />
        История импорта
        <ChevronDown size={16} className="ml-auto" />
      </summary>
      {items.map((b) => (
        <details key={b.id} className="mt-3 pt-2 border-t border-slate-200 dark:border-slate-700">
          <summary className="cursor-pointer break-words">
            {new Date(b.created).toLocaleString('ru-RU')} · {b.undone ? 'Отменён' : money(b.summary.cash)}
            {b.summary.file && <span className={muted + ' block truncate'}>{b.summary.file}</span>}
          </summary>
          <BatchDetails batch={b} />
        </details>
      ))}
      {!items.length && !more && <p className={muted + ' mt-2'}>Здесь появятся завершённые импорты.</p>}
      {error && <p role="alert">{error}</p>}
      {more && (
        <button className={secondary + ' mt-2'} disabled={busy} onClick={load}>
          {busy ? 'Загружаю…' : error ? 'Повторить' : 'Показать ещё'}
        </button>
      )}
    </details>
  );
}
