import React, { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, History } from 'lucide-react';
import type { Account, User } from '../types';
import { canEmployee } from '../shared/employeeAccess';
import GlassSheet, { SheetField, sheetInputClass } from './GlassSheet';

export default function EmployeeCash({
  accounts,
  user,
  onAction,
  history,
}: {
  accounts: Account[];
  user: User;
  onAction: (key: string, ctx: { accountId: string }) => void;
  history: (id: string) => void;
}) {
  return (
    <section className="space-y-3 pb-24">
      <h2 className="font-bold text-2xl">Касса</h2>
      {!accounts.length && <p className="text-sm text-slate-500">Нет доступных счетов</p>}
      {accounts
        .filter((a) => !a.isArchived)
        .map((a) => (
          <div key={a.id} className="app-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-semibold break-words">{a.name}</h3>
              <button
                className="p-2 rounded-lg text-slate-500 dark:text-slate-300"
                aria-label={'История · ' + a.name}
                onClick={() => history(a.id)}
              >
                <History size={19} />
              </button>
            </div>
            {canEmployee(user, 'balance') && a.employeeBalance != null && (
              <div className="font-bold tabular-nums text-2xl">{a.employeeBalance.toLocaleString('ru-RU')} ₽</div>
            )}
            <div className="flex gap-2 text-sm font-medium">
              {canEmployee(user, 'collect') && (
                <button
                  className="flex-1 py-3 rounded-xl flex justify-center items-center gap-1 bg-indigo-600 text-white"
                  onClick={() => onAction('INCOME', { accountId: a.id })}
                >
                  <ArrowDownLeft size={16} />
                  Приход
                </button>
              )}
              {canEmployee(user, 'expense') && (
                <button
                  className="flex-1 py-3 rounded-xl flex justify-center items-center gap-1 bg-slate-100 dark:bg-slate-700"
                  onClick={() => onAction('EXPENSE', { accountId: a.id })}
                >
                  <ArrowUpRight size={16} />
                  Расход
                </button>
              )}
            </div>
          </div>
        ))}
    </section>
  );
}
export type ReasonRequest = { title: string; approval: boolean; resolve: (value: string) => void };
export function ReasonSheet({ request, onClose }: { request: ReasonRequest; onClose: () => void }) {
  const [reason, setReason] = useState('');
  return (
    <GlassSheet
      title={request.title}
      fit="content"
      zIndex={15000}
      cancelLabel="Отмена"
      action={{ label: request.approval ? 'Запросить' : 'Подтвердить', disabled: !reason.trim(), submit: true }}
      onSubmit={(close) => {
        request.resolve(reason.trim());
        close();
      }}
      onClose={() => {
        request.resolve('');
        onClose();
      }}
    >
      <SheetField label="Причина" hint={request.approval ? 'Операцию подтвердит владелец.' : undefined}>
        <input
          className={sheetInputClass}
          autoFocus
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
          maxLength={200}
          placeholder="Например, ошибка ввода"
        />
      </SheetField>
    </GlassSheet>
  );
}
