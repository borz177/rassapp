import React,{useRef} from 'react';
import {ArrowRight,MessageSquarePlus,History} from 'lucide-react';
import GlassSheet from './GlassSheet';

export const RELEASE_NOTES_ID='customer-records-20261210-v1';

export default function ReleaseNotesSheet({onClose,onOpenCustomers}:{onClose:()=>void;onOpenCustomers:()=>void}){
  const openAfterClose=useRef(false);
  return <GlassSheet title="Что нового" subtitle="10 декабря 2026" fit="content" cancelLabel={null} zIndex={99999} onClose={()=>{onClose();if(openAfterClose.current)onOpenCustomers();}}
    footer={close=><div className="space-y-1 px-5 pb-4 pt-2">
      <button type="button" onClick={()=>{openAfterClose.current=true;close();}} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-4 py-3 text-[15px] font-semibold text-white active:bg-indigo-700">Открыть клиентов<ArrowRight size={17} aria-hidden="true"/></button>
      <button type="button" onClick={close} className="min-h-11 w-full rounded-xl px-4 text-sm font-medium text-slate-500 dark:text-slate-400">Понятно</button>
    </div>}>
    <div className="space-y-4 p-5">
      <div><h3 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">История общения с клиентом</h3><p className="mt-2 text-sm leading-relaxed text-slate-500 dark:text-slate-400">Сохраняйте, что сказал клиент и о чём договорились.</p></div>
      <div className="flex gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-slate-700 dark:text-indigo-300"><MessageSquarePlus size={19} aria-hidden="true"/></span>
        <div><p className="text-sm font-semibold text-slate-900 dark:text-white">Добавить запись</p><p className="mt-1 text-sm leading-relaxed text-slate-500 dark:text-slate-400">Звонок, сообщение или заметка — из договора или карточки клиента.</p></div>
      </div>
      <div className="flex gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-300"><History size={19} aria-hidden="true"/></span>
        <div><p className="text-sm font-semibold text-slate-900 dark:text-white">Посмотреть записи</p><p className="mt-1 text-sm leading-relaxed text-slate-500 dark:text-slate-400">Клиент → Информация → История общения. Все записи с датой и автором.</p></div>
      </div>
    </div>
  </GlassSheet>;
}
