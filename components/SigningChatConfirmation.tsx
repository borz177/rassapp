import React from 'react';
import { ExternalLink, MessageCircle } from 'lucide-react';
import GlassSheet from './GlassSheet';
import type { SigningChatShare } from '../src/contractSigning';
import { formatRuPhone } from '../src/utils';

export default function SigningChatConfirmation({share,onClose}:{share:SigningChatShare;onClose:()=>void}){
  // Переход выполняется настоящей ссылкой по нажатию, без асинхронного window.open.
  // До этого подтверждения ни чат, ни внешняя вкладка не открываются.
  const formatted=share.message.split(/(\*[^*]+\*)/g).map((part,i)=>part.startsWith('*')&&part.endsWith('*')?<strong key={i}>{part.slice(1,-1)}</strong>:part);
  return <GlassSheet title="Перейти в WhatsApp?" fit="content" zIndex={10000} cancelLabel="Отмена" onClose={onClose}>
    <div className="space-y-4 p-5">
      <div className="flex items-start gap-3"><MessageCircle className="mt-0.5 shrink-0 text-emerald-600" size={24}/><div><p className="font-semibold text-slate-900 dark:text-white">{share.customerName}</p><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Договор № {share.number} · {formatRuPhone('+'+share.phone)}</p></div></div>
      <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">Откроется чат клиента с готовым текстом и ссылкой на подписание. Чтобы передать сообщение, нажмите «Отправить» в WhatsApp.</p>
      {share.warning&&<p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">{share.warning}</p>}
      <details className="text-sm text-slate-600 dark:text-slate-300"><summary className="cursor-pointer py-2 font-medium">Посмотреть сообщение</summary><div className="mt-2 max-h-[35dvh] overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-4 leading-relaxed dark:bg-slate-900">{formatted}</div></details>
      <a href={share.chatUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={()=>setTimeout(onClose,0)} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white active:bg-emerald-700"><ExternalLink size={18}/>Перейти в чат</a>
      <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">Статус «Подписано» появится после подписи клиента.</p>
    </div>
  </GlassSheet>;
}
