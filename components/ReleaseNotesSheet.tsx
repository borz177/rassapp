import React from 'react';
import { FileSignature, MessageCircle, Settings2 } from 'lucide-react';
import GlassSheet from './GlassSheet';

export default function ReleaseNotesSheet({ onClose }: { onClose: () => void }) {
  return <GlassSheet title="Что нового" subtitle="7 декабря 2026" fit="content" cancelLabel={null} zIndex={99999} onClose={onClose}
    footer={close => <div className="px-5 pb-5 pt-2"><button type="button" onClick={close}
      className="min-h-12 w-full rounded-2xl bg-blue-600 px-4 py-3 text-[15px] font-semibold text-white active:bg-blue-700">Понятно</button></div>}>
    <div className="space-y-5 p-5">
      <div>
        <div className="flex items-center gap-3"><div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950 dark:text-blue-300"><FileSignature size={22}/></div>
          <h3 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">Подпись клиента по ссылке</h3></div>
        <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">Клиент открывает договор по ссылке и подписывает его на телефоне. После этого доступны статус «Подписано» и PDF с подтверждением подписи.</p>
      </div>
      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
        <div className="flex gap-3"><Settings2 size={18} className="mt-0.5 shrink-0 text-slate-400"/><div>
          <p className="text-sm font-semibold text-slate-900 dark:text-white">Включите в интеграциях</p>
          <p className="mt-1 text-sm leading-relaxed text-slate-500 dark:text-slate-400">Настройки → Интеграции → Подписание договоров.</p>
        </div></div>
        <div className="flex gap-3"><MessageCircle size={18} className="mt-0.5 shrink-0 text-slate-400"/><div>
          <p className="text-sm font-semibold text-slate-900 dark:text-white">Два способа отправки</p>
          <p className="mt-1 text-sm leading-relaxed text-slate-500 dark:text-slate-400">Автоматически — после оформления договора, через подключённый WhatsApp («Бизнес» и «Бизнес Pro»).</p>
          <p className="mt-2 text-sm leading-relaxed text-slate-500 dark:text-slate-400">Вручную — «Отправить на подпись» в договоре. В чате будут текст и ссылка: нажмите «Отправить» в WhatsApp. Подключать номер к сервису не нужно.</p>
        </div></div>
      </div>
    </div>
  </GlassSheet>;
}
