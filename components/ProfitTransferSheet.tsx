import React, { useMemo, useRef, useState } from 'react';
import { ArrowRight, Landmark, WalletMinimal } from 'lucide-react';
import type { Account, Investor } from '../types';
import { api } from '../services/api';
import { canReceiveProfit, capitalLinkedElsewhere, poolProfitTransfer } from '../shared/profit.js';
import { profitTransferHistory } from '../src/profitTransferHistory';
import { usePoolPayoutSnapshot } from '../src/hooks/usePoolPayoutSnapshot';
import { appConfirm } from '../src/dialogs';
import { toast } from '../src/toast';
import { formatCurrency, formatDate } from '../src/utils';
import GlassSheet from './GlassSheet';
import CashAmountInput from './CashAmountInput';

type Destination = 'PROFIT' | 'CAPITAL';
type Props = {
  account: Account;
  accounts: Account[];
  recipients: Investor[];
  standalone?: {manager:number; investor:number};
  onChanged: (data:any) => void;
  onClose: () => void;
};

const money = (value:number) => formatCurrency(value, !Number.isInteger(value)) + ' ₽';
const plus = (a:number,b:number) => (Math.round(a*100) + Math.round(b*100))/100;

function ChangeRow({label,before,after}:{label:string;before:number;after:number}) {
  return <div className="flex flex-wrap items-center justify-between gap-1 py-2 text-sm">
    <span>{label}</span>
    <span className="ml-auto flex flex-wrap items-center justify-end gap-1.5 tabular-nums">
      <span className="text-slate-500 dark:text-slate-400">{money(before)}</span>
      <ArrowRight size={14} aria-label="станет" className="text-slate-400"/>
      <strong>{money(after)}</strong>
    </span>
  </div>;
}

export default function ProfitTransferSheet({ account, accounts, recipients, standalone, onChanged, onClose }:Props) {
  const {data, monthly, loading, error:loadError, reload} = usePoolPayoutSnapshot(account,true,onChanged);
  const current = data?.account || account;
  const members = data ? data.investors.filter(i => recipients.some(r=>r.id===i.id) && canReceiveProfit(current,i)) : recipients;
  const [selected,setSelected] = useState(recipients.length===1 ? recipients[0].id : '');
  const [destination,setDestination] = useState<Destination>('PROFIT');
  const [value,setValue] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [confirming,setConfirming] = useState(false);
  const sending = useRef(false);
  const retry = useRef<{key:string;id:string} | null>(null);
  const investor = members.find(i=>i.id===selected);
  const history = useMemo(() => selected ? profitTransferHistory(current,selected) : [],[current,selected]);
  const linked = !!investor && capitalLinkedElsewhere(accounts,account.id,investor.id);
  const capital = destination==='CAPITAL';
  const managerBefore = data?.balances.manager.available ?? standalone?.manager ?? 0;
  const investorBefore = data?.balances.investors[selected]?.available ?? standalone?.investor;
  const limit = data ? poolProfitTransfer(null,data.balances.manager,true).available : Math.max(0,managerBefore);
  const amount = Number(value.replace(',','.'));
  const recipientBefore = capital ? investor?.initialAmount : investorBefore;
  const valid = !loading && !loadError && !!investor && Number.isFinite(investorBefore)
    && Number.isFinite(recipientBefore) && !(linked && capital) && Number.isFinite(limit)
    && /^\d+([.,]\d{1,2})?$/.test(value) && amount>0 && amount<=limit;
  const submit = async () => {
    if (!valid || !investor || investorBefore===undefined || sending.current) return;
    sending.current=true;
    setError('');
    try {
      setConfirming(true);
      const accepted = await appConfirm({
        title:'Перевести ' + money(amount) + '?',
        message:[investor.name, capital?'Во вложение инвестора':'В доступную прибыль инвестора',
          'На счёте «' + current.name + '» сумма денег останется прежней.'].join('\n'),
        confirmLabel:'Перевести', cancelLabel:'Отмена',
      });
      setConfirming(false);
      if (!accepted) return;
      setBusy(true);
      const input = {
        investorId:investor.id, destination, amount, confirmed:true as const, managerBefore, investorBefore,
        ...(capital ? {capitalBefore:investor.initialAmount} : {}),
      };
      let changed;
      if (monthly) {
        const response = await api.poolRequest(account.id,'transferProfit',{
          ...input, revision:current.poolAccounting?.revision || 0,
        });
        changed=response.changed;
      } else {
        const body = {...input, accountId:account.id, kind:'PROFIT_TRANSFER' as const,
          revision:account.cashEntries?.length || 0, planId:account.reinvestPlan?.id || ''};
        const key=JSON.stringify(body);
        if (retry.current?.key!==key) retry.current={key,id:crypto.randomUUID()};
        changed=await api.cashEntry({...body,requestId:retry.current.id});
      }
      onChanged(changed);
      onClose();
      toast.success('Переведено ' + money(amount),{message:investor.name + (capital?' · Во вложение':' · В прибыль')});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось подтвердить перевод. Проверьте историю счёта.');
    } finally {
      sending.current=false;
      setConfirming(false);
      setBusy(false);
    }
  };

  return <GlassSheet title="Перевод прибыли" subtitle={current.name} fit="content" zIndex={10000}
    covered={confirming} onClose={onClose} confirmClose={()=>!sending.current} onSubmit={submit}>
    {loading ? <p role="status" className="py-8 text-center text-sm text-slate-500">Проверяем остатки…</p>
      : loadError || !members.length ? <div className="space-y-3 pb-5 text-center text-sm">
        <p role="alert">{loadError || 'Нет доступных инвесторов.'}</p>
        <button type="button" className="cash-accent min-h-11 font-semibold text-indigo-600" onClick={reload}>Обновить</button>
      </div> : <fieldset disabled={busy || confirming} className="min-w-0 space-y-4 pb-5 text-slate-900 dark:text-slate-100">
        <div className="rounded-2xl bg-slate-100 p-4 dark:bg-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
            <span className="text-slate-500 dark:text-slate-400">Доступно за всё время</span>
            <strong className="tabular-nums">{money(limit)}</strong>
          </div>
          {monthly && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Без предварительной прибыли этого месяца</p>}
          <div className="mt-3 flex items-center gap-2 border-t border-slate-200 pt-2 dark:border-slate-700">
            <CashAmountInput showCents value={value} label="Сумма перевода" onChange={v=>{setValue(v);setError('');}}/>
            <span>₽</span>
            <button type="button" disabled={!limit} className="cash-accent min-h-10 rounded-xl bg-white px-3 text-sm font-semibold text-indigo-600 dark:bg-slate-700 dark:text-indigo-300"
              onClick={()=>{setValue(String(limit));setError('');}}>Всё</button>
          </div>
        </div>
        {limit<=0 ? <p role="status" className="text-sm text-slate-500 dark:text-slate-300">Пока нет доступной прибыли для перевода.</p>
          : amount>limit && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">Сумма превышает доступную прибыль</p>}
        <label className="block text-sm font-medium">Инвестор
          <select value={selected} onChange={e=>{setSelected(e.target.value);setDestination('PROFIT');setError('');}}
            disabled={members.length===1 && !!investor}
            className="mt-1.5 block min-h-12 w-full truncate rounded-xl border border-slate-200 bg-white px-3 text-base disabled:opacity-100 dark:border-slate-700 dark:bg-slate-800">
            <option value="" disabled>Выберите инвестора</option>
            {members.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </label>
        <div role="group" aria-label="Куда зачислить" className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1 dark:bg-slate-800">
          {([['PROFIT','В прибыль',WalletMinimal],['CAPITAL','Во вложение',Landmark]] as const).map(([id,label,Icon])=>
            <button type="button" key={id} aria-pressed={destination===id} disabled={id==='CAPITAL' && linked}
              onClick={()=>{setDestination(id);setError('');}}
              className={'flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-1 text-sm font-semibold transition-colors disabled:opacity-50 '+
                (destination===id?'cash-accent bg-white text-indigo-600 shadow-sm dark:bg-slate-700 dark:text-indigo-300':'text-slate-500 dark:text-slate-400')}>
              <Icon size={16} aria-hidden/>{label}
            </button>)}
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {linked ? 'Вклад связан с другим счётом. Доступен только перевод в прибыль.'
            : !capital ? 'Инвестор сможет вывести эту сумму или реинвестировать её.'
            : monthly ? 'Вклад увеличится сегодня и будет участвовать в распределении прибыли пула.'
            : 'Вклад увеличится сегодня. Установленный процент прибыли сохранится.'}
        </p>
        {valid && recipientBefore!==undefined && <div aria-live="polite" className="divide-y divide-slate-200 rounded-2xl bg-slate-100 px-3 py-1 dark:divide-slate-700 dark:bg-slate-800">
          <ChangeRow label="Доступно мне" before={limit} after={plus(limit,-amount)}/>
          <ChangeRow label={capital?'Вложение':'Прибыль инвестора'} before={recipientBefore} after={plus(recipientBefore,amount)}/>
        </div>}
        {error && <div role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}
          {monthly && <button type="button" className="block min-h-10 font-semibold" onClick={()=>{setError('');reload();}}>Обновить остатки</button>}
        </div>}
        <button type="submit" disabled={!valid || busy} className="cash-confirm min-h-12 w-full rounded-2xl bg-indigo-600 p-3 text-sm font-semibold text-white disabled:opacity-50">
          {busy?'Переводим…':valid?'Перевести '+money(amount):'Перевести'}
        </button>
        <p className="text-center text-xs text-slate-500 dark:text-slate-400">Перевод внутри счёта. Деньги остаются в кассе.</p>
        {investor && history.length>0 && <details className="text-sm">
          <summary className="cursor-pointer py-2 font-medium">Переводы инвестору · {history.length}</summary>
          <div className="max-h-52 divide-y divide-slate-200 overflow-auto dark:divide-slate-700">
            {history.map(r=><div key={r.id} className="flex items-center justify-between gap-2 py-2">
              <span>{r.label}<span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">{formatDate(r.date)}</span></span>
              <strong className="tabular-nums">{money(r.amount)}</strong>
            </div>)}
          </div>
        </details>}
      </fieldset>}
  </GlassSheet>;
}
