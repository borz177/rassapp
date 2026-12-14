import React, { useRef, useState } from 'react';
import { ArrowDownUp } from 'lucide-react';
import type { Account } from '../types';
import { api } from '../services/api';
import { formatCurrency } from '../src/utils';
import GlassSheet from './GlassSheet';
import CashAmountInput from './CashAmountInput';

type Props = {
  accounts: Account[];
  balances: Record<string, number>;
  reinvest?: { account: Account; limit: number };
  showCents?: boolean;
  onSaved: (change: { accounts: Account[] }) => void;
  onClose: () => void;
};
const field = 'w-full min-w-0 rounded-xl bg-slate-100 dark:bg-slate-800 p-3 text-sm font-medium text-slate-900 dark:text-white';

export default function CashEntrySheet({ accounts, balances, reinvest, showCents=false, onClose, onSaved }: Props) {
  const money = (n: number) => formatCurrency(n, showCents) + ' ₽';
  const [source, setSource] = useState(reinvest?.account.id || accounts[0]?.id);
  const [destination, setDestination] = useState(accounts[1]?.id);
  const [value, setValue] = useState(reinvest ? String(reinvest.limit) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const retry = useRef<{signature:string; id:string} | null>(null);
  const account = accounts.find(a => a.id === source);
  const max = reinvest ? reinvest.limit : Math.max(0, Math.round((balances[source] || 0) * 100) / 100);
  const amount = Number(value.replace(',', '.'));
  const valid = !!account && (reinvest || accounts.some(a => a.id === destination && a.id !== source))
    && /^\d+([.,]\d{1,2})?$/.test(value) && amount > 0 && amount <= max;
  const submit = async () => {
    if (!valid || !account || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    const input = {
      accountId: account.id, destinationId: reinvest ? undefined : destination, amount,
      kind: reinvest ? 'REINVEST' as const : 'TRANSFER' as const, revision: account.cashEntries?.length || 0,
    };
    try {
      const signature = JSON.stringify(input);
      if (retry.current?.signature !== signature) retry.current = { signature, id: crypto.randomUUID() };
      const result = await api.cashEntry({ ...input, requestId: retry.current.id });
      onSaved(result);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Проверьте соединение.');
    } finally { sending.current = false; setBusy(false); }
  };
  return <GlassSheet title={reinvest ? 'Реинвестировать' : 'Перевод между счетами'}
      subtitle={reinvest?.account.name} fit="content" onClose={onClose} confirmClose={() => !sending.current}
      onSubmit={submit} zIndex={10000}>
    <fieldset disabled={busy} className="min-w-0 space-y-4 pb-5 text-slate-900 dark:text-slate-100">
      {!reinvest && <div className="relative space-y-2">
        <label className="block text-xs text-slate-500 dark:text-slate-400">Откуда
          <select className={field+' mt-1'} value={source} onChange={e => {
            if (e.target.value === destination) setDestination(source);
            setSource(e.target.value);setError('');
          }}>{accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        </label>
        <button aria-label="Поменять счета местами" type="button" className="absolute right-9 top-12 rounded-full border border-slate-200 bg-white p-2 text-indigo-600 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100"
          onClick={() => {setSource(destination);setDestination(source);setError('');}}><ArrowDownUp size={16}/></button>
        <label className="block text-xs text-slate-500 dark:text-slate-400">Куда
          <select className={field+' mt-1'} value={destination} onChange={e => {setDestination(e.target.value);setError('');}}>
            {accounts.filter(a=>a.id!==source).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      </div>}
      <div>
        <div className="flex items-center rounded-2xl bg-slate-100 px-4 py-3 dark:bg-slate-800">
          <CashAmountInput label="Сумма в рублях" value={value} showCents={showCents}
            onChange={next=>{setValue(next);setError('');}}/>
          <span className="text-xl text-slate-400">₽</span>
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className={amount > max ? 'text-rose-500' : 'text-slate-500 dark:text-slate-400'}>Доступно {money(max)}</span>
          <button type="button" onClick={()=>{setValue(String(max));setError('');}} className="py-2 font-semibold text-indigo-600 cash-accent">Вся сумма</button>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
      <button type="submit" disabled={!valid || busy} className="cash-confirm w-full rounded-2xl bg-indigo-600 p-3.5 text-sm font-semibold text-white dark:text-slate-950 disabled:opacity-50">
        {busy ? 'Сохраняем…' : (reinvest ? 'В капитал' : 'Перевести') + (valid ? ' · ' + money(amount) : '')}
      </button>
    </fieldset>
  </GlassSheet>;
}
