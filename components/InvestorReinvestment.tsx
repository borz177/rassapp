import React, {useRef, useState} from 'react';
import {CalendarClock, ChevronRight} from 'lucide-react';
import type {Account, Investor} from '../types';
import {api} from '../services/api';
import {formatCurrency} from '../src/utils';
import {poolMonth, nextPoolMonth, poolMonthStart} from '../shared/profit.js';
import GlassSheet, {SheetToggle} from './GlassSheet';
import CashAmountInput from './CashAmountInput';

type Source = 'investor' | 'manager';
const sources: Source[] = ['investor','manager'];
const names = {investor:'Инвестор',manager:'Управляющий'};

export function AutoSetting({account,open}:{account:Account;open:()=>void}) {
  const enabled = sources.filter(s=>account.reinvestPlan?.[s]);
  return <button type="button" onClick={open} className="flex w-full items-center gap-2 border-t border-slate-100 pt-3 text-left text-sm dark:border-slate-700">
    <CalendarClock size={17} className="cash-accent text-indigo-600" aria-hidden/>
    <span>В конце месяца</span>
    <span className="ml-auto font-semibold">{enabled.length===2?'Оба':enabled.length?names[enabled[0]]:'Выкл.'}</span>
    <ChevronRight aria-hidden size={16} className="text-slate-400"/>
  </button>;
}

export function InvestorReinvestment({account,investor,limits,linked,auto,showCents=false,onClose,onSaved}:{
  account:Account; investor:Investor; limits:Record<Source,number>; linked:boolean; auto:boolean;showCents?:boolean;
  onClose:()=>void; onSaved:(change:{accounts:Account[];investors:Investor[]},auto:boolean)=>void;
}) {
  const money = (amount:number) => formatCurrency(amount,showCents)+' ₽';
  const original = account.reinvestPlan;
  const [selection,setSelection] = useState({investor:!!original?.investor,manager:!!original?.manager});
  const [monthly,setMonthly] = useState(auto);
  const first = !linked && limits.investor>0 ? 'investor' : 'manager';
  const [source,setSource] = useState<Source>(first);
  const [value,setValue] = useState(limits[first]>0?String(limits[first]):'');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const sending = useRef(false);
  const retry = useRef<{signature:string;id:string}|null>(null);
  const amount = Number(value.replace(',','.'));
  const valid = monthly ? sources.some(s=>selection[s]!==!!original?.[s]) && !(linked && selection.investor)
    : /^\d+([.,]\d{1,2})?$/.test(value) && amount>0 && amount<=limits[source] && !(source==='investor' && linked);
  const end = new Date(poolMonthStart(nextPoolMonth(poolMonth(Date.now())))-1)
    .toLocaleDateString('ru-RU',{timeZone:'Europe/Moscow'});
  const submit = async () => {
    if (sending.current || !valid) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const input = {accountId:account.id,investorId:investor.id,revision:account.cashEntries?.length||0,planId:original?.id||'',
        ...(monthly ? {kind:'PLAN' as const,...selection} : {kind:'MANUAL' as const,source,amount})};
      const signature = JSON.stringify(input);
      if (retry.current?.signature!==signature) retry.current={signature,id:crypto.randomUUID()};
      const result = await api.cashEntry({...input,requestId:retry.current.id});
      onSaved(result,monthly);
      onClose();
    } catch(e) {setError(e instanceof Error?e.message:'Обновите данные.');}
    finally {sending.current=false;setBusy(false);}
  };
  return <GlassSheet title="Реинвестировать" subtitle={account.name} fit="content" zIndex={10000}
      onClose={onClose} confirmClose={()=>!sending.current} onSubmit={submit}>
    <fieldset disabled={busy} className="min-w-0 space-y-4 pb-5 text-slate-900 dark:text-slate-100">
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1 dark:bg-slate-900">
        {['Сейчас','В конце месяца'].map((label,index)=><button type="button" key={label}
          aria-pressed={monthly===!!index} onClick={()=>{setMonthly(!!index);setError('');}}
          className={'rounded-xl py-2.5 text-sm font-semibold '+(monthly===!!index?'bg-white shadow-sm dark:bg-slate-700':'text-slate-500 dark:text-slate-400')}>{label}</button>)}
      </div>
      {monthly ? <>
        <div className="divide-y divide-slate-200 rounded-2xl bg-slate-50 dark:divide-slate-700 dark:bg-slate-800">
          {sources.map(side=><SheetToggle key={side} label={names[side]}
            disabled={linked && side==='investor' && !selection.investor} checked={selection[side]}
            onChange={checked=>setSelection(prev=>({...prev,[side]:checked}))}/>)}
        </div>
        {(selection.investor || selection.manager) && <p className="text-xs text-slate-500 dark:text-slate-400">Остаток прибыли за месяц · ближайшая дата {end}</p>}
      </> : <>
        <div className="space-y-2">
          {sources.map(side=><button type="button" key={side} aria-pressed={source===side}
            disabled={linked && side==='investor'} onClick={()=>{setSource(side);setValue(limits[side]>0?String(limits[side]):'');setError('');}}
            className={'flex w-full flex-wrap justify-between gap-2 rounded-2xl border p-3 text-sm disabled:opacity-50 '+
              (source===side?'border-indigo-500 bg-indigo-50 dark:bg-slate-700':'border-slate-200 dark:border-slate-700')}>
            <span>{names[side]}</span><strong>{money(Math.max(0,limits[side]))}</strong>
          </button>)}
        </div>
        <label className="flex items-center rounded-2xl bg-slate-100 p-4 dark:bg-slate-800">
          <CashAmountInput label="Сумма в капитал" value={value} showCents={showCents}
            onChange={next=>{setValue(next);setError('');}}/>₽
        </label>
        {amount>limits[source] && amount>0 && <p className="text-sm text-rose-500">Сумма больше доступной прибыли</p>}
      </>}
      {linked && <p className="text-xs text-slate-500 dark:text-slate-400">Вклад инвестора связан с другим счётом или пулом.</p>}
      {error && <p role="alert" className="text-sm text-rose-500">{error}</p>}
      <button type="submit" disabled={!valid || busy} className="cash-confirm w-full rounded-2xl bg-indigo-600 p-3.5 text-sm font-semibold text-white disabled:opacity-50">
        {busy?'Сохраняем…':monthly?'Сохранить':'В капитал'+(valid?' · '+money(amount):'')}
      </button>
    </fieldset>
  </GlassSheet>;
}
