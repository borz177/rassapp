import React,{useId,useState} from 'react';
import {ChevronDown,Plus} from 'lucide-react';
import SmoothDisclosureBody from './SmoothDisclosureBody';
import {appConfirm} from '../src/dialogs';
import {guarantorValues,guarantorFields,hasGuarantorData,secondGuarantorFields} from '../shared/saleGuarantor.js';
const input='mt-1 w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-slate-600 dark:bg-slate-900 dark:text-white';
const OptionalSection:React.FC<{title:string;summary?:string;children:React.ReactNode;defaultOpen?:boolean}>=({title,summary,children,defaultOpen=false})=>{
 const [open,setOpen]=useState(defaultOpen),id=useId();
 return <div><button type="button" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(value=>!value)} className="flex min-h-12 w-full items-center gap-3 py-3 text-left"><span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-slate-700 dark:text-slate-200">{title}</span>{summary&&<span className="block truncate text-xs text-slate-400 dark:text-slate-500">{summary}</span>}</span><ChevronDown size={18} aria-hidden="true" className={`shrink-0 text-slate-400 transition-transform duration-300 motion-reduce:transition-none ${open?'rotate-180':''}`}/></button><SmoothDisclosureBody open={open} id={id}><div className="space-y-3 pb-3">{children}</div></SmoothDisclosureBody></div>;
}
function TextField({label,value,onChange,passportDigits,tel=false,disabled=false}:{label:string;value?:string;onChange:(value:string)=>void;passportDigits?:number;tel?:boolean;disabled?:boolean}){
 return <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">{label}<input aria-label={label} type={tel?'tel':'text'} inputMode={passportDigits?'numeric':tel?'tel':undefined} autoComplete="off" maxLength={passportDigits||500} disabled={disabled} className={input} value={value||''} onChange={event=>onChange(passportDigits?event.target.value.replace(/\D/g,'').slice(0,passportDigits):event.target.value)}/></label>;
}
export default function SaleGuarantorsFields({data,onChange,canSeeDocuments=true}:{data:any;canSeeDocuments?:boolean;onChange:(patch:any)=>void}){
 const [secondVisible,setSecondVisible]=useState(()=>hasGuarantorData(data,true)),[added,setAdded]=useState(false);
 const person=(second=false)=>{
  const values=guarantorValues(data,second),suffix=second?'второго поручителя':'поручителя';
  const change=(key:string,value:string)=>onChange({[(second?secondGuarantorFields:guarantorFields)[guarantorFields.indexOf(key)]]:value});
  return <OptionalSection key={second?'second':'first'} title={second?'Второй поручитель':'Поручитель'} summary={values.guarantorName||'По желанию'} defaultOpen={second&&added}>
   <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><TextField label={second?'ФИО второго поручителя':'ФИО Поручителя'} value={values.guarantorName} onChange={value=>change('guarantorName',value)}/><TextField label={`Телефон ${suffix}`} value={values.guarantorPhone} tel onChange={value=>change('guarantorPhone',value)}/></div>
   {canSeeDocuments&&<OptionalSection title={second?'Паспорт и адрес второго поручителя':'Паспорт и адрес поручителя'} summary={values.guarantorPassportSeries||values.guarantorPassportNumber?'Данные заполнены':'Необязательно'}>
    <div className="grid grid-cols-2 gap-3"><TextField label={`Серия паспорта ${suffix}`} passportDigits={4} value={values.guarantorPassportSeries} onChange={value=>change('guarantorPassportSeries',value)}/><TextField label={`Номер паспорта ${suffix}`} passportDigits={6} value={values.guarantorPassportNumber} onChange={value=>change('guarantorPassportNumber',value)}/></div>
    <TextField label={`Кем выдан паспорт ${suffix}`} value={values.guarantorPassportIssuedBy} onChange={value=>change('guarantorPassportIssuedBy',value)}/><TextField label={`Адрес ${suffix}`} value={values.guarantorAddress} onChange={value=>change('guarantorAddress',value)}/><TextField label={`Доп. телефон ${suffix}`} value={values.guarantorPhone2} tel onChange={value=>change('guarantorPhone2',value)}/>
   </OptionalSection>}
   {second&&<button type="button" className="text-xs font-medium text-rose-600 dark:text-rose-400" onClick={async()=>{if(hasGuarantorData(data,true)&&!await appConfirm({title:'Убрать второго поручителя?',message:'Его данные будут удалены из этой формы договора.',confirmLabel:'Убрать',cancelLabel:'Отмена'}))return;onChange(Object.fromEntries(secondGuarantorFields.map(key=>[key,''])));setSecondVisible(false);setAdded(false);}}>Убрать второго поручителя</button>}
  </OptionalSection>;
 };
 return <section aria-label="Поручители договора" className="rounded-xl border border-slate-200 bg-white px-4 shadow-sm dark:border-slate-700 dark:bg-slate-800">
  {person()}
  {secondVisible?<div className="border-t border-slate-100 dark:border-slate-700">{person(true)}</div>:<button type="button" onClick={()=>{setAdded(true);setSecondVisible(true);}} className="mb-3 inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-slate-700"><Plus size={16} aria-hidden="true"/>Второй поручитель</button>}
 </section>;
}
