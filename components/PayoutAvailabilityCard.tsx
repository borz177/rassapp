import React from 'react';
import {Wallet} from 'lucide-react';
import {formatCurrency} from '../src/utils';
import type {PayoutAvailability} from '../src/payoutAvailability';

export default function PayoutAvailabilityCard({value,source,loading,error,onReload,onFill,showCents}:{value:PayoutAvailability|null;source:'CAPITAL'|'PROFIT'|null;loading:boolean;error:string;onReload:()=>void;onFill:(amount:number)=>void;showCents?:boolean}){
  const money=(n:number)=>`${formatCurrency(n,showCents)} ₽`;
  const amount=value&&source?(source==='CAPITAL'?value.investmentAvailable:value.profitAvailable):null;
  return <section aria-label="Доступная выплата" className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-600 dark:bg-slate-900">
    <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100"><Wallet size={16}/>Можно вывести сейчас</h3>
    {loading?<p role="status" className="text-sm text-slate-500 dark:text-slate-400">Проверяем остатки пула…</p>:error?<div className="space-y-2"><p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{error}</p><button type="button" onClick={onReload} className="text-sm font-semibold text-blue-600 dark:text-blue-300">Обновить</button></div>:value&&<>
      {amount!==null?<div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white">{money(amount)}</p><p className="text-xs text-slate-500 dark:text-slate-400">{source==='CAPITAL'?'Возврат вложений':'Выплата прибыли'}</p></div><button type="button" disabled={amount<=0} onClick={()=>onFill(amount)} className="min-h-11 rounded-xl bg-white px-3 text-xs font-semibold text-blue-600 ring-1 ring-slate-200 disabled:opacity-40 dark:bg-slate-800 dark:text-blue-300 dark:ring-slate-600">Всю доступную сумму</button></div>:<dl className={`grid gap-3 ${value.canReturnInvestment?'grid-cols-2':'grid-cols-1'}`}>{value.canReturnInvestment&&<div><dt className="text-xs text-slate-500 dark:text-slate-400">Из вложений</dt><dd className="font-bold tabular-nums text-slate-900 dark:text-white">{money(value.investmentAvailable)}</dd></div>}<div><dt className="text-xs text-slate-500 dark:text-slate-400">Из прибыли</dt><dd className="font-bold tabular-nums text-slate-900 dark:text-white">{money(value.profitAvailable)}</dd></div></dl>}
      <p className="text-xs text-slate-500 dark:text-slate-400">На счёте: {money(value.cash)}. {source?'':'Выберите источник выплаты.'}</p>
      {source&&!value.capitalBlocked&&(source==='CAPITAL'?value.investment:value.profit)>Math.max(0,value.cash)&&<p className="text-xs text-slate-500 dark:text-slate-400">Доступная сумма ограничена остатком счёта.</p>}
      {source==='CAPITAL'&&value.capitalBlocked&&<p className="text-xs text-amber-700 dark:text-amber-300">{value.capitalBlocked}</p>}
      {value.preliminary&&source!=='CAPITAL'&&<p className="text-xs text-slate-500 dark:text-slate-400">С учётом предварительной прибыли текущего месяца.</p>}
    </>}
  </section>;
}
