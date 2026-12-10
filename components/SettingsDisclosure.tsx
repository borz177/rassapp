import SmoothDisclosureBody from './SmoothDisclosureBody';
import React,{useId,useState} from 'react';
import {ChevronDown} from 'lucide-react';

/** Свёрнутая карточка: текущая настройка видна даже без раскрытия. */
export default function SettingsDisclosure({title,summary,icon,tone,children}:{title:string;summary:string;icon:React.ReactNode;tone:string;children:React.ReactNode}){
  const [open,setOpen]=useState(false),id=useId();
  return <section className="overflow-hidden rounded-2xl border border-slate-100 bg-white dark:border-slate-700 dark:bg-slate-800">
    <h2><button type="button" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(value=>!value)} className="flex w-full items-center gap-3 p-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500">
      <span aria-hidden="true" className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tone}`}>{icon}</span>
      <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold text-slate-800 dark:text-white">{title}</span><span className="block truncate text-xs text-slate-500 dark:text-slate-400" title={summary}>{summary}</span></span>
      <ChevronDown aria-hidden="true" size={18} className={`shrink-0 text-slate-400 transition-transform duration-300 motion-reduce:transition-none dark:text-slate-500 ${open?'rotate-180':''}`}/>
    </button></h2>
    <SmoothDisclosureBody open={open} id={id} lazy={false}><div className="space-y-3 border-t border-slate-100 px-4 pb-4 pt-3 dark:border-slate-700">{children}</div></SmoothDisclosureBody>
  </section>;
}
