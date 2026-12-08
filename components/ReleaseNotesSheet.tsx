import React,{useRef} from 'react';
import { ArrowRight,PenLine,UserRoundCheck } from 'lucide-react';
import GlassSheet from './GlassSheet';

export const RELEASE_NOTES_ID='contract-signatures-20261208-v1';

export default function ReleaseNotesSheet({onClose,onOpenSettings}:{onClose:()=>void;onOpenSettings:()=>void}){
  const openAfterClose=useRef(false);
  return <GlassSheet title="Что нового" subtitle="8 декабря 2026" fit="content" cancelLabel={null} zIndex={99999} onClose={()=>{onClose();if(openAfterClose.current)onOpenSettings();}}
    footer={close=><div className="space-y-1 px-5 pb-4 pt-2">
      <button type="button" onClick={()=>{openAfterClose.current=true;close();}} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 py-3 text-[15px] font-semibold text-white active:bg-blue-700">Перейти к настройкам<ArrowRight size={17} aria-hidden="true"/></button>
      <button type="button" onClick={close} className="min-h-11 w-full rounded-xl px-4 text-sm font-medium text-slate-500 dark:text-slate-400">Понятно</button>
    </div>}>
    <div className="space-y-4 p-5">
      <h3 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">Подписи в договоре</h3>
      <div className="flex gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-600 dark:bg-slate-700 dark:text-violet-300"><PenLine size={19} aria-hidden="true"/></span>
        <div><p className="text-sm font-semibold text-slate-900 dark:text-white">Ваша подпись в договоре</p><p className="mt-1 text-sm leading-relaxed text-slate-500 dark:text-slate-400">Добавьте подпись продавца один раз — она появится при печати и в PDF договоров.</p></div>
      </div>
      <div className="flex gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-slate-700 dark:text-emerald-300"><UserRoundCheck size={19} aria-hidden="true"/></span>
        <div><p className="text-sm font-semibold text-slate-900 dark:text-white">Подпись поручителя</p><p className="mt-1 text-sm leading-relaxed text-slate-500 dark:text-slate-400">Включите автоотправку поручителю — он получит свою ссылку в WhatsApp и подпишет своё поле.</p></div>
      </div>
      <p className="text-center text-xs text-slate-500 dark:text-slate-400">Настройки → Договоры</p>
    </div>
  </GlassSheet>;
}
