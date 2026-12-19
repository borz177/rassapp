import React,{useEffect,useRef,useState} from 'react';
import {MessageCircle,Phone,Plus,RefreshCw,CalendarDays,Clock3,ChevronRight,ArrowLeft} from 'lucide-react';
import {api} from '../services/api';
import AIProgress from './AIProgress';
import {normalizePhoneForWhatsApp} from '../src/utils';
import {RECORD_OUTCOMES} from '../shared/customerRecords.js';

const labels={due:'По графику сегодня',late:'Просрочено',promised:'Обещали сегодня',broken:'Срок обещания прошёл',callback:'Перезвонить',newLate:'Просрочено со вчера',duplicate:'Похожие платежи за 2 дня',unsigned:'Ожидают подписи'};
type Key=keyof typeof labels;
const keys=Object.keys(labels) as Key[];
export type DayItem={
  id:string;name:string;phone:string;due:number;late:number;promised:number;broken:number;callback:boolean;
  daysLate?:number;commitment?:number;newLate?:number;unsigned?:boolean;duplicate?:boolean;balance?:number;
  last?:{day:string;outcome?:keyof typeof RECORD_OUTCOMES;text:string};
  contracts:{id:string;title:string;amount?:number;unsigned?:boolean;duplicate?:boolean}[];
};
export type DayReport={lowStock?:string[];today:string;items:DayItem[];totals:Record<Key,{count:number;amount:number}>};
export type DayActions={
  onPayment?:(id:string,customerId:string)=>void;
  onAddRecord?:(customerId:string,saleId?:string)=>void;
  onShowContract:(id:string,customerId:string)=>void;
  recordsVersion:number;
};
const rub=(n:number)=>n.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';
const date=(s:string)=>s.split('-').reverse().join('.');
const action='inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-slate-100 px-3 text-xs font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-100';

export default function AIMyDay({onPayment,onAddRecord,onShowContract,recordsVersion,detailIds,onLoaded,lateFilter,onResetFilter,requested,initialReport,onRefresh}:DayActions & {
  requested?: boolean;
  initialReport?:DayReport;
  onRefresh:()=>void;
  detailIds?:string[];
  lateFilter?:{days?:number;promises?:boolean};
  onResetFilter?:()=>void;
  onLoaded?:(items:DayItem[])=>void;
}){
  const [data,setData]=useState<DayReport|undefined>(initialReport);
  const [error,setError]=useState('');
  const [reload,setReload]=useState(0);
  const [limit,setLimit]=useState(6);
  const [selected,setSelected]=useState<Key|null>(detailIds ? 'late' : null);
  const [customerIds,setCustomerIds]=useState(detailIds);
  const loaded=useRef(onLoaded);loaded.current=onLoaded;
  const top=useRef<HTMLDivElement>(null);
  const initialVersion=useRef(recordsVersion);
  const loading = !data;
  useEffect(()=>{
    let active=true;
    setError('');
    if(initialReport && !reload && initialVersion.current===recordsVersion){
      loaded.current?.(initialReport.items);
      return;
    }
    api.aiAssistant.myDay().then(result=>{
      if (!active) return;
      setData(result);
      loaded.current?.(result.items);
    })
      .catch(e=>{if(active)setError(e.message||'Сводка недоступна.');});
    return ()=>{active=false;};
  },[reload,recordsVersion,initialReport]);
  useEffect(()=>{
    if(loading&&!error&&!requested)return;
    const id=requestAnimationFrame(()=>top.current?.scrollIntoView({block:'start'}));
    return ()=>cancelAnimationFrame(id);
  },[loading,!!error,requested]);

  const visibleItems=selected ? (data?.items||[]).filter(row=>row[selected]&&
    (selected!=='late'||((row.daysLate??0)>=(lateFilter?.days===undefined?0:lateFilter.days+1)&&(!lateFilter?.promises||!!row.commitment)))&&
    (!customerIds?.length||customerIds.includes(row.id))) : [];

  return <div ref={top} className="scroll-mt-28 space-y-3 text-sm text-slate-800 dark:text-slate-100">
    {error?<div role="alert" className="ai-answer-in">{error} <button className={action} onClick={()=>setReload(x=>x+1)}>Повторить</button></div>
    :loading && requested ? <AIProgress label={detailIds ? 'Смотрю просрочки…' : 'Собираю сводку…'} />
    :!data?<div role="status" className="ai-answer-in rounded-3xl bg-slate-100 p-4 dark:bg-slate-800">Собираю сводку…</div>:<>
      <section aria-label="Сводка на сегодня" className="ai-response-card overflow-hidden rounded-3xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div><h3 className="text-base font-bold">Сегодня</h3><p className="text-xs text-slate-500 dark:text-slate-400">{date(data.today)}</p></div>
          <button type="button" aria-label="Обновить сводку" className="flex size-10 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-700" onClick={onRefresh}><RefreshCw size={17}/></button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {(['due','late'] as const).map(key=>{
            const Icon=key==='due'?CalendarDays:Clock3;
            return <button type="button" key={key} disabled={!data.totals[key].count} aria-expanded={selected===key}
              onClick={()=>{setSelected(selected===key?null:key);setCustomerIds(undefined);onResetFilter?.();setLimit(6);}}
              className={`min-w-0 rounded-2xl p-3 text-left transition-colors disabled:cursor-default ${key==='late'?'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300':'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300'} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500`}>
              <span className="mb-3 flex items-center justify-between"><Icon size={18} aria-hidden="true"/>{!!data.totals[key].count&&<ChevronRight size={15} aria-hidden="true"/>}</span>
              <span className="block min-h-8 text-xs leading-4">{key==='due'?'По графику сегодня':'Просрочено на сегодня'}</span>
              <strong className="mt-1 block break-words text-lg font-bold tabular-nums">{rub(data.totals[key].amount)}</strong>
              <span className="mt-1 block text-xs opacity-75">Клиентов · {data.totals[key].count}</span>
            </button>;
          })}
        </div>
        {(['broken','callback','promised','newLate','duplicate','unsigned'] as const).filter(key=>data.totals[key]?.count>0).map(key=><button type="button" key={key} aria-expanded={selected===key} onClick={()=>{setSelected(selected===key?null:key);setCustomerIds(undefined);onResetFilter?.();setLimit(6);}}
          className="mt-3 flex min-h-11 w-full items-center justify-between gap-3 border-t border-slate-100 pt-3 text-left dark:border-slate-700">
          <span className="text-xs text-slate-600 dark:text-slate-300">{labels[key]} <span className="text-slate-400">· {data.totals[key].count}</span></span>
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold tabular-nums">{!['callback','duplicate','unsigned'].includes(key)&&rub(data.totals[key].amount)}<ChevronRight size={14} className="text-slate-400"/></span>
        </button>)}
        {!!data.lowStock?.length&&<details className="mt-3 border-t border-slate-100 pt-3 text-xs dark:border-slate-700"><summary className="cursor-pointer">Мало на складе · {data.lowStock.length}</summary><ul className="mt-2 max-h-40 space-y-1 overflow-auto">{data.lowStock.map((name,i)=><li key={i}>{name}</li>)}</ul></details>}
      </section>
      {selected&&<div className="flex items-center justify-between gap-2 px-1"><h4 className="font-semibold">{labels[selected]}{selected==='late'&&lateFilter?.days!==undefined?' · больше '+lateFilter.days+' дн.':''}{selected==='late'&&lateFilter?.promises?' · с обещанием':''} · {visibleItems.length}</h4><button type="button" onClick={()=>{setSelected(null);setCustomerIds(undefined);onResetFilter?.();}} className="inline-flex min-h-10 items-center gap-1 text-xs text-slate-500 dark:text-slate-400"><ArrowLeft size={14}/>К сводке</button></div>}
      {selected&&!visibleItems.length&&<p className="px-1 text-sm text-slate-500 dark:text-slate-400">{selected==='late'?'Нет просрочек по выбранным условиям.':'На сегодня нет клиентов в этой группе.'}</p>}
      {selected&&visibleItems.slice(0,limit).map((row,index)=>{
        const phone=normalizePhoneForWhatsApp(row.phone);
        const last=row.last, result=last?.outcome&&last.outcome!=='OTHER'?RECORD_OUTCOMES[last.outcome]:'';
        return <article key={`${selected}:${row.id}`} style={{animationDelay:`${Math.min(index%6*60,300)}ms`}} className="ai-response-card space-y-2 rounded-2xl border border-slate-200 bg-white p-4 [overflow-wrap:anywhere] dark:border-slate-700 dark:bg-slate-800">
          <h4 className="font-bold">{row.name}</h4>
          {row.balance!==undefined&&<div className="flex justify-between text-xs"><span>Общий остаток</span><strong>{rub(row.balance)}</strong></div>}
          {keys.filter(k=>row[k]).map(k=><div key={k} className={`flex justify-between gap-2 text-xs ${k==='late'||k==='broken'?'text-rose-600 dark:text-rose-400':''}`}>
            {labels[k]}{typeof row[k]==='number'&&<b className="text-right tabular-nums">{rub(Number(row[k]))}</b>}
          </div>)}
          {!!row.daysLate&&<p className="text-xs text-slate-500 dark:text-slate-400">Старейшая просрочка · {row.daysLate} дн.</p>}
          {!!row.commitment&&!row.promised&&!row.broken&&<p className="text-xs">Обещано · {rub(row.commitment)}</p>}
          {last&&<p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">{[date(last.day),result,last.text!==result&&last.text].filter(Boolean).join(' · ')}</p>}
          <p className="text-xs font-medium text-slate-600 dark:text-slate-300">{row.duplicate?'Сверьте дату и сумму. Оба платежа могут быть верными.':row.callback?'Перезвоните и запишите результат.':row.broken?'Уточните новую дату оплаты.':row.late?'Свяжитесь с клиентом по просрочке.':row.promised?'Проверьте поступление по обещанию.':row.unsigned?'Проверьте статус подписи.':'Проверьте оплату по графику.'}</p>
          {row.contracts.map(c=><div key={c.id} className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2 dark:border-slate-700">
            <button onClick={()=>onShowContract(c.id,row.id)} className="min-w-0 text-left text-xs font-medium text-indigo-600 dark:text-indigo-300">{c.title} ›
              {c.duplicate&&<span className="block text-amber-600 dark:text-amber-300">Проверить платежи</span>}
              {c.unsigned&&<span className="block text-slate-500 dark:text-slate-400">Ожидает подписи</span>}
            </button>
            {onPayment&&!!c.amount&&<button className={action+' shrink-0'} onClick={()=>onPayment(c.id,row.id)}>Принять платёж</button>}
          </div>)}
          <div className="flex flex-wrap gap-2 pt-1">
            {phone&&<><a className={action} aria-label="Позвонить" href={`tel:+${phone}`}><Phone size={16}/></a>
            <a className={action} href={`https://wa.me/${phone}`} target="_blank" rel="noreferrer"><MessageCircle size={16}/>WhatsApp</a></>}
            {onAddRecord&&<button className={action} onClick={()=>onAddRecord(row.id,row.contracts.length===1?row.contracts[0].id:undefined)}><Plus size={16}/>Запись</button>}
          </div>
        </article>;
      })}
      {selected&&limit<visibleItems.length&&<button className={action+' w-full'} onClick={()=>setLimit(x=>x+10)}>Показать ещё</button>}
    </>}
  </div>;
}
