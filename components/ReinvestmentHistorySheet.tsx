import React,{useRef,useState} from 'react';
import {ChevronRight,RotateCcw} from 'lucide-react';
import type {Account,Investor} from '../types';
import {api} from '../services/api';
import {formatCurrency,formatDate} from '../src/utils';
import GlassSheet from './GlassSheet';

type Props={
  account:Account;investors:Investor[];showCents?:boolean;onClose:()=>void;onSaved:(change:any)=>void;
};
const ReinvestmentHistorySheet:React.FC<Props>=({account,investors,showCents,onClose,onSaved})=>{
  const [current,setCurrent]=useState(account);
  const [selected,setSelected]=useState<string|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const sending=useRef(false),retry=useRef<{signature:string;id:string}|null>(null);
  const entries=current.poolAccounting?.reinvestments||current.cashEntries?.filter(r=>r.kind==='REINVEST')||[];
  const rows=entries.filter(r=>r.amount>0&&!r.reversalOf).slice().sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)||a.id.localeCompare(b.id));
  const cancelled=new Set(entries.filter(r=>r.reversalOf).map(r=>r.reversalOf));
  const chosen=rows.find(r=>r.id===selected);
  const money=(value:number)=>formatCurrency(value,showCents)+' ₽';
  const cancel=async()=>{
    if(!chosen||sending.current)return;
    sending.current=true;setBusy(true);setError('');
    try{
      const input={entryId:chosen.id,confirmed:true as const,revision:current.poolAccounting?.revision||current.cashEntries?.length||0};
      let changed;
      if(current.poolAccounting){
        const result=await api.poolRequest(current.id,'cancelReinvestment',input);changed=result.changed;
      }else{
        const signature=JSON.stringify(input);
        if(retry.current?.signature!==signature)retry.current={signature,id:crypto.randomUUID()};
        changed=await api.cashEntry({...input,accountId:current.id,kind:'CANCEL_REINVEST',requestId:retry.current.id});
      }
      const updated=changed.accounts?.find((a:Account)=>a.id===current.id);
      if(!updated)throw new Error('Обновите данные счёта.');
      setCurrent(updated);setSelected(null);onSaved(changed);
    }catch(e){setError(e instanceof Error?e.message:'Не удалось отменить реинвестицию.');}
    finally{sending.current=false;setBusy(false);}
  };
  return <GlassSheet title="Реинвестирования" subtitle={account.name} fit={chosen?'content':'full'} onClose={onClose} zIndex={10000} confirmClose={()=>!sending.current}>
    <div className="space-y-3 pb-5 text-slate-900 dark:text-slate-100">
      {chosen?<>
        <button type="button" disabled={busy} onClick={()=>{setSelected(null);setError('');}} className="min-h-11 text-sm font-semibold text-indigo-600 dark:text-indigo-300">‹ Все реинвестирования</button>
        <div className="rounded-2xl bg-slate-100 p-4 dark:bg-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">Отменить реинвестицию от {formatDate(chosen.date)}</p>
          <p className="mt-2 text-2xl font-bold tabular-nums">{money(chosen.amount)}</p>
          <p className="mt-3 text-sm">{chosen.fromManager ? 'Вложение инвестора уменьшится, сумма вернётся в вашу прибыль.' : 'Прибыль вернётся из капитала в доступную к выплате.'} Баланс кассы не изменится.</p>
          {chosen.month&&<p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Настройки автоматического реинвестирования сохранятся.</p>}
        </div>
        {error&&<p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
        <button type="button" disabled={busy} onClick={()=>void cancel()} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-rose-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"><RotateCcw size={17}/>{busy?'Отменяем…':'Отменить реинвестицию'}</button>
      </>:rows.map(row=><button type="button" key={row.id} disabled={cancelled.has(row.id)} onClick={()=>{setSelected(row.id);setError('');}}
        className="flex min-h-16 w-full items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left dark:border-slate-700 dark:bg-slate-800 disabled:cursor-default disabled:opacity-60">
        <span className="min-w-0 flex-1"><strong className="block text-sm">{row.investorId?investors.find(i=>i.id===row.investorId)?.name||'Инвестор':'Моя прибыль'}</strong><span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{formatDate(row.date)}{row.fromManager?' · Из моей прибыли':''}{row.month?' · Автоматически':''}{cancelled.has(row.id)?' · Отменено':''}</span></span>
        <strong className="shrink-0 text-sm tabular-nums">{money(row.amount)}</strong>{!cancelled.has(row.id)&&<ChevronRight size={16} className="shrink-0 text-slate-400"/>}
      </button>)}
      {!rows.length&&<p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">Реинвестирований пока нет</p>}
    </div>
  </GlassSheet>;
};
export default ReinvestmentHistorySheet;
