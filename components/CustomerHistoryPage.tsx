import {RECORD_OUTCOMES} from '../shared/customerRecords.js';
import React,{useMemo,useRef,useState} from 'react';
import {Phone,MessageCircle,StickyNote,Trash2,History} from 'lucide-react';
import TopBarBack from './TopBarBack';
import {useProgressiveList} from '../src/hooks/useProgressiveList';
import {appConfirm} from '../src/dialogs';
import {toast} from '../src/toast';
import {CUSTOMER_RECORD_KINDS} from '../shared/customerRecords.js';
import type {Customer,CustomerRecord,User} from '../types';
const icons={CALL:Phone,MESSAGE:MessageCircle,NOTE:StickyNote};
const dateLabel=(iso:string)=>{const date=new Date(iso),today=new Date(),yesterday=new Date();yesterday.setDate(today.getDate()-1);return date.toDateString()===today.toDateString()?'Сегодня':date.toDateString()===yesterday.toDateString()?'Вчера':date.toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});};
export default function CustomerHistoryPage({customer,records,user,onBack,onDelete}:{customer:Customer;records:CustomerRecord[];user?:User;onBack:()=>void;onDelete?:(id:string)=>Promise<void>}){
  const sorted=useMemo(()=>records.filter(r=>r.customerId===customer.id).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||b.id.localeCompare(a.id)),[records,customer.id]);
  const {visible,sentinel,hasMore}=useProgressiveList<CustomerRecord>(sorted,`customerRecords:${customer.id}`,customer.id);
  const [deleting,setDeleting]=useState<string|null>(null),lock=useRef(false);
  return <div className="space-y-5 pb-20" aria-label="История общения с клиентом">
    <header className="flex items-center gap-3 border-b border-slate-200 pb-4 dark:border-slate-700"><TopBarBack onClick={onBack}/><div className="min-w-0"><h2 className="text-xl font-bold text-slate-800 dark:text-white">История общения</h2><p className="truncate text-sm text-slate-500 dark:text-slate-400">{customer.name}</p></div></header>
    {!sorted.length?<div className="rounded-2xl border border-slate-100 bg-white px-5 py-10 text-center dark:border-slate-700 dark:bg-slate-800"><History size={28} className="mx-auto mb-3 text-slate-400" aria-hidden="true"/><p className="font-semibold text-slate-700 dark:text-slate-200">Пока нет записей</p><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Сохраняйте итоги звонков и переписки.</p></div>:<ol className="space-y-3">
      {visible.map((record,index)=>{const Icon=icons[record.kind]||StickyNote,label=dateLabel(record.createdAt),previous=index>0?dateLabel(visible[index-1].createdAt):null;const canDelete=onDelete&&(user?.role==='manager'||user?.role==='admin'||(user?.role==='employee'&&user.permissions?.canDelete&&record.createdByUserId===user.id));return <li key={record.id}>
        {label!==previous&&<h3 className="mb-2 mt-5 text-xs font-semibold text-slate-500 dark:text-slate-400">{label}</h3>}
        <article className="rounded-xl border border-slate-100 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-800">
          <div className="flex items-center gap-2"><Icon size={16} className="shrink-0 text-indigo-500 dark:text-indigo-300" aria-hidden="true"/><span className="text-sm font-semibold text-slate-700 dark:text-slate-200">{CUSTOMER_RECORD_KINDS[record.kind]||'Заметка'}</span><time dateTime={record.createdAt} className="ml-auto text-xs text-slate-400">{new Date(record.createdAt).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}</time>{canDelete&&<button type="button" aria-label="Удалить запись" disabled={!!deleting} onClick={async()=>{if(lock.current)return;lock.current=true;try{if(!await appConfirm({title:'Удалить запись?',message:'Она исчезнет из истории общения.',confirmLabel:'Удалить',cancelLabel:'Отмена',destructive:true}))return;setDeleting(record.id);await onDelete(record.id);toast.success('Запись удалена');}catch(e){toast.error(e instanceof Error?e.message:'Не удалось удалить запись');}finally{lock.current=false;setDeleting(null);}}} className="-mr-1 rounded-lg p-2 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-slate-700"><Trash2 size={15}/></button>}</div>
          {record.outcome&&record.outcome!=='OTHER'&&<p className="mt-3 text-sm font-semibold text-indigo-600 dark:text-indigo-300">{RECORD_OUTCOMES[record.outcome]}{record.amount!=null&&` · ${record.amount.toLocaleString('ru-RU')} ₽`}{record.dueDate&&` · ${record.dueDate.split('-').reverse().join('.')}`}</p>}
          {(!record.outcome||record.outcome==='OTHER'||record.text!==RECORD_OUTCOMES[record.outcome])&&<p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800 dark:text-slate-100 [overflow-wrap:anywhere]">{record.text}</p>}
          {record.saleId&&<p className="mt-3 truncate text-xs text-slate-500 dark:text-slate-400" title={record.saleTitle}>Договор: {record.saleTitle||'Рассрочка'}</p>}
          <p className="mt-2 text-xs text-slate-400 dark:text-slate-500">{record.createdByName}</p>
        </article>
      </li>;})}
    </ol>}
    {hasMore&&<div ref={sentinel} className="h-1"/>}
  </div>;
}
