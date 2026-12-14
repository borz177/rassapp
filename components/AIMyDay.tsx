import React,{useEffect,useRef,useState} from 'react';
import {MessageCircle,Phone,Plus,RefreshCw} from 'lucide-react';
import {api} from '../services/api';
import {normalizePhoneForWhatsApp} from '../src/utils';
import {RECORD_OUTCOMES} from '../shared/customerRecords.js';

const labels={due:'По графику сегодня',late:'Просрочено',promised:'Обещали сегодня',broken:'Срок обещания прошёл',callback:'Перезвонить'};
type Key=keyof typeof labels;
const keys=Object.keys(labels) as Key[];
type Item={
  id:string;name:string;phone:string;due:number;late:number;promised:number;broken:number;callback:boolean;
  last?:{day:string;outcome?:keyof typeof RECORD_OUTCOMES;text:string};
  contracts:{id:string;title:string}[];
};
type Report={today:string;items:Item[];totals:Record<Key,{count:number;amount:number}>};
export type DayActions={
  onAddRecord?:(customerId:string,saleId?:string)=>void;
  onShowContract:(id:string,customerId:string)=>void;
  recordsVersion:number;
};
const rub=(n:number)=>n.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';
const date=(s:string)=>s.split('-').reverse().join('.');
const action='inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-slate-100 px-3 text-xs font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-100';

export default function AIMyDay({onAddRecord,onShowContract,recordsVersion}:DayActions){
  const [data,setData]=useState<Report>();
  const [error,setError]=useState('');
  const [reload,setReload]=useState(0);
  const [limit,setLimit]=useState(6);
  const top=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    let active=true;
    setError('');
    api.aiAssistant.myDay().then(result=>{if(active)setData(result);})
      .catch(e=>{if(active)setError(e.message||'Сводка недоступна.');});
    return ()=>{active=false;};
  },[reload,recordsVersion]);
  useEffect(()=>{
    if(!data&&!error)return;
    const id=requestAnimationFrame(()=>top.current?.scrollIntoView({block:'start'}));
    return ()=>cancelAnimationFrame(id);
  },[!!data,!!error]);

  return <div ref={top} className="scroll-mt-28 space-y-3 text-sm text-slate-800 dark:text-slate-100">
    <div className="flex justify-end"><span className="rounded-3xl rounded-br-lg bg-gradient-to-br from-indigo-500 to-violet-600 px-4 py-2.5 text-white">Мой день</span></div>
    {error?<div role="alert">{error} <button className={action} onClick={()=>setReload(x=>x+1)}>Повторить</button></div>
    :!data?<div role="status">Собираю сводку…</div>:<>
      <section className="rounded-3xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
        <div className="flex items-center justify-between">
          <h3 className="font-bold">Мой день · {date(data.today)}</h3>
          <button aria-label="Обновить сводку" className="p-2" onClick={()=>{setData(undefined);setReload(x=>x+1);}}><RefreshCw size={16}/></button>
        </div>
        {!data.items.length?<p>На сегодня нет платежей, просрочек и запланированных звонков.</p>:
        <table className="w-full text-left text-xs tabular-nums sm:text-sm">
          <thead className="text-slate-500 dark:text-slate-400"><tr><th className="py-2">Задача</th><th className="text-center">Клиенты</th><th className="text-right">Сумма</th></tr></thead>
          <tbody>{keys.filter(k=>data.totals[k].count).map(k=><tr key={k} className="border-t border-slate-100 dark:border-slate-700">
            <td className="py-2">{labels[k]}</td><td className="text-center">{data.totals[k].count}</td>
            <td className="text-right font-semibold">{k==='callback'?'—':rub(data.totals[k].amount)}</td>
          </tr>)}</tbody>
        </table>}
      </section>
      {data.items.slice(0,limit).map(row=>{
        const phone=normalizePhoneForWhatsApp(row.phone);
        const last=row.last, result=last?.outcome&&last.outcome!=='OTHER'?RECORD_OUTCOMES[last.outcome]:'';
        return <article key={row.id} className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 [overflow-wrap:anywhere] dark:border-slate-700 dark:bg-slate-800">
          <h4 className="font-bold">{row.name}</h4>
          {keys.filter(k=>row[k]).map(k=><div key={k} className={`flex justify-between gap-2 text-xs ${k==='late'||k==='broken'?'text-rose-600 dark:text-rose-400':''}`}>
            {labels[k]}{k!=='callback'&&<b className="text-right tabular-nums">{rub(row[k])}</b>}
          </div>)}
          {last&&<p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">{[date(last.day),result,last.text!==result&&last.text].filter(Boolean).join(' · ')}</p>}
          {row.contracts.map(c=><button key={c.id} onClick={()=>onShowContract(c.id,row.id)} className="block max-w-full truncate text-left text-xs font-medium text-indigo-600 dark:text-indigo-300">{c.title} ›</button>)}
          <div className="flex flex-wrap gap-2 pt-1">
            {phone&&<><a className={action} aria-label="Позвонить" href={`tel:+${phone}`}><Phone size={16}/></a>
            <a className={action} href={`https://wa.me/${phone}`} target="_blank" rel="noreferrer"><MessageCircle size={16}/>WhatsApp</a></>}
            {onAddRecord&&<button className={action} onClick={()=>onAddRecord(row.id,row.contracts.length===1?row.contracts[0].id:undefined)}><Plus size={16}/>Запись</button>}
          </div>
        </article>;
      })}
      {limit<data.items.length&&<button className={action+' w-full'} onClick={()=>setLimit(x=>x+10)}>Показать ещё</button>}
    </>}
  </div>;
}
