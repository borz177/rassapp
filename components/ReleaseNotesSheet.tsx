import React,{useRef} from 'react';
import {ArrowRight,Link2,Wallet,FileText} from 'lucide-react';
import GlassSheet from './GlassSheet';

export const RELEASE_NOTES_ID='customer-portal-20261213-v1';

export default function ReleaseNotesSheet({onClose,onOpenCustomers}:{onClose:()=>void;onOpenCustomers:()=>void}){
  const openAfterClose=useRef(false);
  return <GlassSheet title="Что нового" subtitle="13 декабря 2026" fit="content" cancelLabel={null} zIndex={99999} onClose={()=>{onClose();if(openAfterClose.current)onOpenCustomers();}}
    footer={close=><div className="space-y-1 px-5 pb-4 pt-2">
      <button type="button" onClick={()=>{openAfterClose.current=true;close();}} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary-600 px-4 py-3 text-[15px] font-semibold text-white active:bg-primary-700">Открыть клиентов<ArrowRight size={17} aria-hidden="true"/></button>
      <button type="button" onClick={close} className="min-h-11 w-full rounded-xl px-4 text-sm font-medium text-slate-500 dark:text-slate-400">Понятно</button>
    </div>}>
    <div className="space-y-4 p-5">
      <div><h3 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">Кабинет клиента</h3><p className="mt-2 text-sm leading-relaxed text-slate-500 dark:text-slate-400">Отправьте персональную ссылку — клиент увидит свои рассрочки без регистрации.</p></div>
      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
        <div className="flex items-start gap-3"><Wallet size={19} className="mt-0.5 shrink-0 text-primary-600 dark:text-primary-300" aria-hidden="true"/><p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">Остаток долга, следующий платёж и график по всем рассрочкам.</p></div>
        <div className="flex items-start gap-3"><FileText size={19} className="mt-0.5 shrink-0 text-primary-600 dark:text-primary-300" aria-hidden="true"/><p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">Договоры, чеки и реквизиты для оплаты.</p></div>
        <div className="flex items-start gap-3"><Link2 size={19} className="mt-0.5 shrink-0 text-primary-600 dark:text-primary-300" aria-hidden="true"/><p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">Клиент → Информация → Кабинет клиента.</p></div>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">Доступно на тарифах «Стандарт», «Бизнес» и «Бизнес Pro».</p>
    </div>
  </GlassSheet>;
}
