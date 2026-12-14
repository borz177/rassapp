import React, {useRef, useState} from 'react';
import {Phone,MessageCircle,StickyNote} from 'lucide-react';
import GlassSheet,{sheetInputClass} from './GlassSheet';
import {appConfirm} from '../src/dialogs';
import {CUSTOMER_RECORD_KINDS,CUSTOMER_RECORD_TEXT_LIMIT,customerRecordContent,RECORD_OUTCOMES,recordDay} from '../shared/customerRecords.js';
import type {Customer,CustomerRecordContent,Sale} from '../types';

const icons={CALL:Phone,MESSAGE:MessageCircle,NOTE:StickyNote};
const chip=(active:boolean)=>`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${active
  ? 'border-indigo-500 bg-indigo-50 text-indigo-600 dark:border-indigo-400 dark:bg-slate-700 dark:text-indigo-300'
  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'}`;
type Props={
  customer:Customer;
  sale?:Sale;
  contracts:Sale[];
  onClose:()=>void;
  onSave:(content:CustomerRecordContent,saleId?:string)=>Promise<void>;
};

export default function CustomerRecordSheet({customer,sale,contracts,onClose,onSave}:Props){
  const [kind,setKind]=useState<CustomerRecordContent['kind']>('CALL');
  const [outcome,setOutcome]=useState<CustomerRecordContent['outcome']>();
  const [text,setText]=useState(''), [amount,setAmount]=useState('');
  const [date,setDate]=useState(()=>recordDay()), [calendar,setCalendar]=useState(false);
  const [contract,setContract]=useState(sale?.id || (contracts.length===1?contracts[0].id:''));
  const [saving,setSaving]=useState(false), [error,setError]=useState('');
  const lock=useRef(false);
  const promise=outcome==='PROMISE', dated=promise||outcome==='CALLBACK';
  const selected=contracts.find(s=>s.id===contract);
  const dirty=!!(text.trim()||outcome||amount);
  const canPromise=sale?!!selected:contracts.length>0;

  return <GlassSheet title="Добавить запись" subtitle={customer.name} onClose={onClose} zIndex={10000}
    action={{label:saving?'Сохраняем…':'Сохранить',submit:true,disabled:saving||((!outcome||outcome==='OTHER')&&!text.trim())}}
    confirmClose={()=>!saving&&(!dirty||appConfirm({title:'Закрыть без сохранения?',message:'Запись не сохранится.',confirmLabel:'Закрыть',cancelLabel:'Остаться'}))}
    onSubmit={async close=>{
      if(lock.current)return;
      setError('');
      try{
        if(dated&&date<recordDay())throw new Error('Выберите сегодня или будущую дату.');
        const value=Number(amount.replace(/\s/g,'').replace(',','.'));
        if(promise&&!selected)throw new Error('Выберите договор.');
        if(promise&&selected&&value>selected.remainingAmount)throw new Error('Сумма больше остатка долга.');
        const content=customerRecordContent({kind,text,outcome,dueDate:date,amount:value});
        lock.current=true;
        setSaving(true);
        await onSave(content,promise?contract:undefined);
        close();
      }catch(e){setError(e instanceof Error?e.message:'Не удалось сохранить запись.');}
      finally{lock.current=false;setSaving(false);}
    }}>
    <fieldset disabled={saving} className="min-w-0 space-y-4 text-sm font-medium text-slate-600 dark:text-slate-300" onChange={()=>setError('')}>
      <div role="group" aria-label="Тип записи" className="grid grid-cols-3 gap-2">
        {Object.entries(CUSTOMER_RECORD_KINDS).map(([value,label])=>{
          const Icon=icons[value];
          return <button key={value} type="button" aria-pressed={kind===value} onClick={()=>setKind(value as CustomerRecordContent['kind'])}
            className={chip(kind===value)+' flex flex-col items-center justify-center gap-1.5 px-1'}><Icon size={18}/>{label}</button>;
        })}
      </div>
      {sale&&<p className="truncate rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-700/50">{sale.productName}</p>}
      <div role="group" aria-label="Результат" className="flex flex-wrap gap-2">
        {(Object.keys(RECORD_OUTCOMES) as (keyof typeof RECORD_OUTCOMES)[]).map(key=>{
          if(key==='PROMISE'&&!canPromise)return null;
          return <button key={key} type="button" aria-pressed={outcome===key} className={chip(outcome===key)}
            onClick={()=>{
              setError('');
              setOutcome(outcome===key?undefined:key);
              if(key==='SENT')setKind('MESSAGE');
              if(key==='CALLBACK'||key==='MISSED')setKind('CALL');
            }}>{RECORD_OUTCOMES[key]}</button>;
        })}
      </div>
      {promise&&!sale&&<label className="block">Договор
        <select className={sheetInputClass+' mt-2'} value={contract} onChange={e=>setContract(e.target.value)}>
          <option value="">Выберите договор</option>
          {contracts.map(s=><option key={s.id} value={s.id}>{s.productName} · {new Date(s.startDate).toLocaleDateString('ru-RU')} · {s.remainingAmount.toLocaleString('ru-RU')} ₽</option>)}
        </select>
      </label>}
      {dated&&<div>
        {promise?'Дата обещания':'Когда перезвонить'}
        <div className="mt-2 flex flex-wrap gap-1.5">
          {[[0,'Сегодня'],[1,'Завтра'],[3,'Через 3 дня']].map(([offset,label])=>{
            const day=recordDay(Number(offset));
            return <button key={day} type="button" className={chip(!calendar&&date===day)} onClick={()=>{setDate(day);setCalendar(false);setError('');}}>{label}</button>;
          })}
          <button type="button" className={chip(calendar)} onClick={()=>setCalendar(true)}>Календарь</button>
        </div>
        {calendar&&<input aria-label="Дата" type="date" min={recordDay()} className={sheetInputClass+' mt-2 min-w-0'} value={date} onChange={e=>setDate(e.target.value)}/>}
      </div>}
      {promise&&<label className="block">Сумма, ₽
        <input inputMode="decimal" className={sheetInputClass+' mt-2'} value={amount} onChange={e=>setAmount(e.target.value)} placeholder="0,00" maxLength={20}/>
      </label>}
      <label className="block">{outcome&&outcome!=='OTHER'?'Комментарий':kind==='NOTE'?'Заметка':'Что обсудили?'}
        <textarea aria-label="Текст записи" className={sheetInputClass+' mt-2 resize-y'} maxLength={CUSTOMER_RECORD_TEXT_LIMIT} rows={dated?2:4} value={text} onChange={e=>setText(e.target.value)} placeholder={outcome&&outcome!=='OTHER'?'Необязательно':'Напишите текст записи'}/>
      </label>
      {error&&<p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
    </fieldset>
  </GlassSheet>;
}
