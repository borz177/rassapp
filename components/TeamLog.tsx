import React, { useEffect, useState } from 'react';
import { History, Inbox } from 'lucide-react';
import { api } from '../services/api';
import type { User, Account } from '../types';
import { appConfirm } from '../src/dialogs';
import GlassSheet, { SheetSegmented } from './GlassSheet';

const actions: Record<string, string> = {
  suspend: 'Доступ закрыт',
  resume: 'Доступ восстановлен',
  create: 'Создание',
  delete: 'Удаление',
  edit: 'Изменение',
  reverse: 'Отмена платежа',
  deleteContract: 'Удаление договора',
  expense: 'Расход',
  collect: 'Приём платежа',
  request: 'На согласовании',
  reject: 'Отклонено',
  rights: 'Изменение прав',
};
const types: Record<string, string> = {
  customers: 'Клиент',
  sales: 'Договор',
  expenses: 'Расход',
  products: 'Товар',
  stockMovements: 'Движение',
  retailSales: 'Продажа',
  tasks: 'Поручение',
  customerRecords: 'Запись',
};
type Entry = {
  id: string;
  employee_id: string;
  created_at: string;
  kind: string;
  details: {
    type?: string;
    date?: string;
    fromProfit?: boolean;
    amount?: number;
    title?: string;
    changes?: [string, string, string][];
    accountId?: string;
    reason?: string;
    approved?: boolean;
    requested?: string;
  };
};
const money = (n: number) => n.toLocaleString('ru-RU') + ' ₽';
export default function TeamLog({
  employees,
  accounts,
  onRefresh,
}: {
  employees: User[];
  accounts: Account[];
  onRefresh: () => Promise<void>;
}) {
  const [tab, setTab] = useState(''),
    [staff, setStaff] = useState(''),
    [busy, setBusy] = useState(false);
  const [data, setData] = useState<{ requests: Entry[]; events: Entry[] }>({ requests: [], events: [] });
  const [error, setError] = useState('');
  const [refresh, reload] = useState(0);
  useEffect(() => {
    let current = true;
    const load = () =>
      api
        .teamActions(undefined, staff)
        .then((result) => {
          if (current) {
            setData(result);
            setError('');
          }
        })
        .catch(() => {
          if (current) setError('Журнал недоступен. Повторите позже.');
        });
    load();
    const update = () => {
      if (!document.hidden) load();
    };
    window.addEventListener('focus', update);
    const timer = setInterval(update, 60000);
    return () => {
      current = false;
      window.removeEventListener('focus', update);
      clearInterval(timer);
    };
  }, [staff, tab, refresh, employees.length]);
  const pending = tab === 'requests';
  const rows = pending ? data.requests : data.events;
  const decide = async (entry: Entry, approve: boolean) => {
    if (
      busy ||
      !(await appConfirm({
        title: approve ? 'Подтвердить операцию?' : 'Отклонить запрос?',
        message: [actions[entry.kind], entry.details.title, entry.details.amount && money(entry.details.amount)]
          .filter(Boolean)
          .join(' · '),
        confirmLabel: approve ? 'Подтвердить' : 'Отклонить',
        destructive: !approve || entry.kind === 'deleteContract',
      }))
    )
      return;
    setBusy(true);
    try {
      await api.teamActions({ kind: approve ? 'approve' : 'reject', id: entry.id });
      reload((n) => n + 1);
      if (approve) await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Повторите позже.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="flex items-center rounded-2xl bg-slate-100 dark:bg-slate-800 p-1 gap-1">
        {[
          ['requests', 'Запросы'],
          ['events', 'Журнал'],
        ].map(([key, title]) => (
          <button
            key={key}
            type="button"
            className="flex flex-1 items-center justify-center gap-2 rounded-xl py-2 text-sm font-medium hover:bg-white dark:hover:bg-slate-700"
            onClick={() => setTab(key)}
          >
            {key === 'events' ? <History size={16} /> : <Inbox size={16} />}
            {title}
            {key === 'requests' && !!data.requests.length && (
              <b className="text-xs px-2 py-0.5 rounded-full bg-indigo-600 text-white">{data.requests.length}</b>
            )}
          </button>
        ))}
      </div>
      {tab && (
        <GlassSheet
          title="Сотрудники"
          onClose={() => {
            setTab('');
            setStaff('');
          }}
        >
          <div className="space-y-3">
            <SheetSegmented
              options={[
                { id: 'requests', label: 'Запросы' },
                { id: 'events', label: 'Журнал' },
              ]}
              value={tab}
              onChange={setTab}
            />
            <select
              aria-label="Сотрудник"
              className="w-full p-3 rounded-xl text-sm bg-white dark:bg-slate-800"
              value={staff}
              onChange={(e) => setStaff(e.target.value)}
            >
              <option value="">Все сотрудники</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
            {error && (
              <p role="alert" className="text-sm text-rose-500">
                {error}
              </p>
            )}
            {!rows.length && !error && (
              <p className="text-center text-sm text-slate-500 py-6">{pending ? 'Нет запросов' : 'Пока нет записей'}</p>
            )}
            {rows.map((entry) => {
              const d = entry.details;
              return (
                <div
                  key={entry.id}
                  className="p-4 rounded-2xl bg-white dark:bg-slate-800 space-y-1.5 text-sm break-words"
                >
                  <div className="flex flex-wrap justify-between gap-1 text-slate-500 dark:text-slate-400 text-xs">
                    <span>{employees.find((e) => e.id === entry.employee_id)?.name || 'Бывший сотрудник'}</span>
                    <time>
                      {new Date(entry.created_at).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}
                    </time>
                  </div>
                  <div className="font-semibold">
                    {[
                      actions[entry.kind],
                      d.requested && actions[d.requested],
                      ['create', 'edit', 'delete'].includes(entry.kind) && types[d.type || ''],
                      d.approved && 'Одобрено',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                  <div>
                    {[d.title, accounts.find((a) => a.id === d.accountId)?.name, d.amount != null && money(d.amount)]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                  {d.date && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {new Date(d.date).toLocaleDateString('ru-RU')}
                      {d.fromProfit ? ' · Из прибыли' : ''}
                    </p>
                  )}
                  {d.reason && <p>{d.reason}</p>}
                  {d.changes?.map(([key, before, after]) => (
                    <div key={key} className="text-xs text-slate-500 dark:text-slate-400">
                      {key} · {String(before ?? '—')} → {String(after ?? '—')}
                    </div>
                  ))}
                  {pending && (
                    <div className="flex gap-2 pt-2">
                      <button
                        disabled={busy}
                        className="flex-1 rounded-xl p-2.5 bg-slate-100 dark:bg-slate-700"
                        onClick={() => decide(entry, false)}
                      >
                        Отклонить
                      </button>
                      <button
                        disabled={busy}
                        className="flex-1 rounded-xl p-2.5 bg-indigo-600 text-white"
                        onClick={() => decide(entry, true)}
                      >
                        Одобрить
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </GlassSheet>
      )}
    </>
  );
}
