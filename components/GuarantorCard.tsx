import React,{useId,useState} from 'react';
import {ChevronDown,Edit3,ShieldCheck} from 'lucide-react';
import CopyablePhone from './CopyablePhone';
import SmoothDisclosureBody from './SmoothDisclosureBody';
import type {Sale} from '../types';
import {guarantorValues,hasGuarantorData} from '../shared/saleGuarantor.js';
const GuarantorCard:React.FC<{sale:Sale;second?:boolean;onEdit?:()=>void}>=({sale,second=false,onEdit})=>{
  const [open,setOpen]=useState(false),id=useId(),data=guarantorValues(sale,second);
  if(!hasGuarantorData(sale,second))return null;
  return <section aria-label={second?'Второй поручитель договора':'Поручитель договора'} className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-800">
    <button type="button" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(value=>!value)} className="flex w-full items-center gap-3 p-4 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-indigo-500">
      <ShieldCheck size={20} className="shrink-0 text-slate-400" aria-hidden="true"/>
      <span className="min-w-0 flex-1"><span className="block text-xs text-slate-500 dark:text-slate-400">{second?'Второй поручитель':'Поручитель'}</span><span className="block break-words text-sm font-semibold text-slate-800 dark:text-white">{data.guarantorName||'Данные поручителя'}</span></span>
      <ChevronDown size={18} aria-hidden="true" className={`shrink-0 text-slate-400 transition-transform duration-300 motion-reduce:transition-none ${open?'rotate-180':''}`}/>
    </button>
    <SmoothDisclosureBody open={open} id={id} lazy={false}>
      <dl className="space-y-2.5 px-4 pb-4 text-sm">
        {[[data.guarantorPhone,'Телефон'],[data.guarantorPhone2,'Доп. телефон']].map(([phone,label])=>phone&&<div key={label} className="flex flex-col gap-1 sm:flex-row sm:justify-between sm:gap-4"><dt className="text-slate-500 dark:text-slate-400">{label}</dt><dd className="min-w-0"><CopyablePhone phone={phone} className="font-medium text-slate-800 dark:text-white"/></dd></div>)}
        {data.guarantorAddress&&<div className="space-y-1"><dt className="text-slate-500 dark:text-slate-400">Адрес</dt><dd className="break-words text-slate-800 dark:text-white">{data.guarantorAddress}</dd></div>}
        {(data.guarantorPassportSeries||data.guarantorPassportNumber||data.guarantorPassportIssuedBy)&&<div className="space-y-1"><dt className="text-slate-500 dark:text-slate-400">Паспорт</dt><dd className="break-words text-slate-800 dark:text-white">{[data.guarantorPassportSeries,data.guarantorPassportNumber].filter(Boolean).join(' ')}{data.guarantorPassportIssuedBy&&<span className="block text-xs text-slate-500 dark:text-slate-400">{data.guarantorPassportIssuedBy}</span>}</dd></div>}
      </dl>
      {onEdit&&<div className="px-4 pb-4"><button type="button" onClick={onEdit} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-slate-700"><Edit3 size={16} aria-hidden="true"/>{second?'Редактировать второго поручителя':'Редактировать поручителя'}</button></div>}
    </SmoothDisclosureBody>
  </section>;
}
export default GuarantorCard;
