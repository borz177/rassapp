import React, {useRef, useState} from 'react';
import {Banknote, CreditCard, Landmark, LoaderCircle, Plus, Wallet} from 'lucide-react';
import type {Account} from '../types';
import GlassSheet, {sheetInputClass} from './GlassSheet';

export type CreatedAccount = Account & {_isOffline?:boolean};
const suggestions = [
  {name:'Наличные',icon:Banknote},
  {name:'Карта',icon:CreditCard},
  {name:'Банк',icon:Landmark},
];

export default function CreateAccountSheet({onClose,onCreate,onCreated}:{
  onClose:()=>void;
  onCreate:(name:string,id:string)=>Promise<CreatedAccount>;
  onCreated:(account:CreatedAccount)=>void;
}) {
  const [name,setName] = useState('');
  const [id] = useState(()=>'acc_'+crypto.randomUUID());
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const sending = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const create = async () => {
    if (sending.current || !name.trim()) return;
    sending.current=true;
    setBusy(true);
    setError('');
    try {
      const account=await onCreate(name.trim(),id);
      onCreated(account);
    } catch(e) {
      setError(e instanceof Error?e.message:'Не удалось создать счёт. Повторите попытку.');
    } finally {sending.current=false;setBusy(false);}
  };
  return <GlassSheet title="Новый счёт" fit="content" zIndex={10000} onClose={onClose}
    confirmClose={()=>!sending.current} onSubmit={create}>
    <fieldset disabled={busy} className="min-w-0 space-y-5 pb-3 text-slate-900 dark:text-slate-100">
      <div className="cash-icon mx-auto flex size-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600" aria-hidden="true">
        <Wallet size={28} strokeWidth={1.7}/>
      </div>
      <label className="block space-y-2">
        <span className="text-sm font-medium">Название</span>
        <input ref={input} autoFocus autoComplete="off" value={name} placeholder="Касса магазина"
          className={sheetInputClass} onChange={e=>{setName(e.target.value);setError('');}}/>
      </label>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Варианты названия">
        {suggestions.map(({name:label,icon:Icon})=><button type="button" key={label}
          aria-pressed={name.trim()===label} onClick={()=>{setName(label);setError('');input.current?.focus({preventScroll:true});}}
          className={'flex min-h-10 items-center gap-2 rounded-xl border px-3 text-sm font-medium transition-colors '+
            (name.trim()===label?'border-indigo-400 bg-indigo-50 text-indigo-700 dark:border-slate-500 dark:bg-slate-700 dark:text-white':
              'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300')}>
          <Icon aria-hidden size={16} strokeWidth={1.8}/>{label}
        </button>)}
      </div>
      {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
      <button type="submit" disabled={busy || !name.trim()}
        className="cash-confirm flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 p-3.5 text-sm font-semibold text-white disabled:opacity-40">
        {busy?<LoaderCircle aria-hidden size={18} className="animate-spin"/>:<Plus aria-hidden size={18}/>}
        {busy?'Создаём…':'Создать счёт'}
      </button>
    </fieldset>
  </GlassSheet>;
}
