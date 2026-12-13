import React,{useState} from 'react';
import {Building2,ChevronDown,Plus,Trash2} from 'lucide-react';
import type {PortalPaymentMethod} from '../src/customerPortal';
import {PORTAL_PAYMENT_LIMIT,portalPaymentDigits,portalPaymentTypeLabel} from '../shared/portalPayments.js';
const field='mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white';
export default function PortalPaymentMethodsEditor({value,onChange,disabled}:{value:PortalPaymentMethod[];onChange:(value:PortalPaymentMethod[])=>void;disabled:boolean}){
 const [expanded,setExpanded]=useState<string|null>(null);
 const update=(id:string,patch:Partial<PortalPaymentMethod>)=>onChange(value.map(method=>method.id===id?{...method,...patch}:method));
 const add=()=>{const id=crypto.randomUUID();onChange([...value,{id,bank:'',recipient:'',type:'card',number:'',note:''}]);setExpanded(id);};
 return <div className="space-y-3">
  {value.map((method,index)=>{const open=expanded===method.id;return <section key={method.id} className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
   <button type="button" disabled={disabled} aria-expanded={open} onClick={()=>setExpanded(open?null:method.id)} className="flex min-h-16 w-full items-center gap-3 p-3 text-left disabled:opacity-50"><Building2 size={19} className="shrink-0 text-slate-500 dark:text-slate-400"/><span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold text-slate-800 dark:text-white">{method.bank||`Реквизиты ${index+1}`}</span><span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{portalPaymentTypeLabel(method.type)}{method.number?' · '+portalPaymentDigits(method.number).slice(-4):' · добавьте номер'}</span></span><ChevronDown size={17} className={'shrink-0 text-slate-400 transition-transform '+(open?'rotate-180':'')}/></button>
   {open&&<div className="space-y-3 border-t border-slate-100 p-3 dark:border-slate-700">
    <label className="block text-xs text-slate-500 dark:text-slate-400">Банк<input disabled={disabled} value={method.bank} onChange={e=>update(method.id,{bank:e.target.value})} maxLength={80} placeholder="Название банка" className={field}/></label>
    <label className="block text-xs text-slate-500 dark:text-slate-400">Способ перевода<select disabled={disabled} value={method.type} onChange={e=>update(method.id,{type:e.target.value as PortalPaymentMethod['type']})} className={field}><option value="card">На карту</option><option value="sbp">По СБП</option><option value="account">На счёт</option></select></label>
    <label className="block text-xs text-slate-500 dark:text-slate-400">{method.type==='card'?'Номер карты':method.type==='sbp'?'Телефон СБП':'Номер счёта'}<input disabled={disabled} value={method.number} onChange={e=>update(method.id,{number:e.target.value})} maxLength={60} type="tel" inputMode="tel" autoComplete="off" placeholder="Номер для перевода" className={field}/></label>
    <label className="block text-xs text-slate-500 dark:text-slate-400">Получатель <span className="text-slate-400">· необязательно</span><input disabled={disabled} value={method.recipient} onChange={e=>update(method.id,{recipient:e.target.value})} maxLength={120} placeholder="Имя получателя" className={field}/></label>
    <label className="block text-xs text-slate-500 dark:text-slate-400">Примечание <span className="text-slate-400">· необязательно</span><textarea disabled={disabled} value={method.note} onChange={e=>update(method.id,{note:e.target.value})} maxLength={1500} rows={2} placeholder="Дополнительные реквизиты или назначение платежа" className={field+' resize-y'}/></label>
    <button type="button" disabled={disabled} onClick={()=>{onChange(value.filter(row=>row.id!==method.id));setExpanded(null);}} className="inline-flex min-h-10 items-center gap-2 px-1 text-xs font-medium text-red-600 disabled:opacity-50 dark:text-red-400"><Trash2 size={15}/>Удалить реквизиты</button>
   </div>}
  </section>;})}
  <button type="button" disabled={disabled||value.length>=PORTAL_PAYMENT_LIMIT} onClick={add} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 px-3 py-3 text-sm font-medium text-slate-600 disabled:opacity-50 dark:border-slate-600 dark:text-slate-300"><Plus size={17}/>Добавить реквизиты<span className="text-xs text-slate-400">{value.length}/{PORTAL_PAYMENT_LIMIT}</span></button>
 </div>;
}
