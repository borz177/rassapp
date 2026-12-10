import React,{useRef,useState} from 'react';
import {Phone,MessageCircle,StickyNote} from 'lucide-react';
import GlassSheet,{sheetInputClass} from './GlassSheet';
import {appConfirm} from '../src/dialogs';
import {CUSTOMER_RECORD_KINDS,CUSTOMER_RECORD_TEXT_LIMIT,customerRecordContent} from '../shared/customerRecords.js';
import type {Customer,CustomerRecord,Sale} from '../types';

const icons={CALL:Phone,MESSAGE:MessageCircle,NOTE:StickyNote};
export default function CustomerRecordSheet({customer,sale,onClose,onSave}:{customer:Customer;sale?:Sale;onClose:()=>void;onSave:(content:Pick<CustomerRecord,'kind'|'text'>)=>Promise<void>}){
  const [kind,setKind]=useState<CustomerRecord['kind']>('CALL'),[text,setText]=useState(''),[saving,setSaving]=useState(false),[error,setError]=useState('');
  const lock=useRef(false);
  return <GlassSheet title="Добавить запись" subtitle={customer.name} onClose={onClose} zIndex={10000}
    action={{label:saving?'Сохраняем…':'Сохранить',submit:true,disabled:saving||!text.trim()}}
    confirmClose={()=>!saving&&(!text.trim()||appConfirm({title:'Закрыть без сохранения?',message:'Текст записи не сохранится.',confirmLabel:'Закрыть',cancelLabel:'Остаться'}))}
    onSubmit={async close=>{if(lock.current)return;setError('');let content;try{content=customerRecordContent({kind,text});}catch(e){setError(e.message);return;}lock.current=true;setSaving(true);try{await onSave(content);close();}catch(e){setError(e instanceof Error?e.message:'Не удалось сохранить запись.');}finally{lock.current=false;setSaving(false);}}}>
    <div className="space-y-4">
      <div role="group" aria-label="Тип записи" className="grid grid-cols-3 gap-2">
        {Object.entries(CUSTOMER_RECORD_KINDS).map(([value,label])=>{const Icon=icons[value];return <button key={value} type="button" aria-pressed={kind===value} disabled={saving} onClick={()=>setKind(value as CustomerRecord['kind'])}
          className={`flex min-h-16 flex-col items-center justify-center gap-1.5 rounded-xl border px-1 py-3 text-xs font-semibold transition-colors ${kind===value?'border-indigo-500 bg-indigo-50 text-indigo-600 dark:border-indigo-400 dark:bg-slate-700 dark:text-indigo-300':'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700'}`}><Icon size={18} aria-hidden="true"/>{label}</button>;})}
      </div>
      {sale&&<p className="truncate rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500 dark:bg-slate-700/50 dark:text-slate-400" title={sale.productName}>{sale.productName}</p>}
      <label className="block text-sm font-medium text-slate-600 dark:text-slate-300">{kind==='NOTE'?'Заметка':'Что обсудили?'}
        <textarea aria-label="Текст записи" className={`${sheetInputClass} mt-2 min-h-36 resize-y`} maxLength={CUSTOMER_RECORD_TEXT_LIMIT} rows={5} value={text} disabled={saving} onChange={event=>setText(event.target.value)} placeholder={kind==='NOTE'?'Напишите заметку':kind==='CALL'?'Например: обещал внести платёж в пятницу':'Например: попросил прислать график платежей'}/>
      </label>
      {error&&<p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  </GlassSheet>;
}
