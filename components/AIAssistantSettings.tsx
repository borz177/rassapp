import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import GlassSheet, { SheetSection, SheetChoice, SheetField, SheetToggle, sheetInputClass } from './GlassSheet';
import { api } from '../services/api';
import { appConfirm } from '../src/dialogs';
import { toast } from '../src/toast';

/**
 * Настройки FinUchetGPT — из меню «⋯» в чате. Хранятся на сервере
 * (users.ai_settings): порог действует на всех устройствах, и соблюдает его
 * сам сервер (server/ai/assistant.js). Новые настройки агента — сюда же,
 * отдельной секцией.
 */

export interface AgentRules {
  accountId?:string; term?:number; markup?:number; short?:boolean; tables?:boolean; receipt?:boolean;
  weekly?:boolean; promises?:boolean; minCash?:number; payoutDay?:number; reserve?:number;
}
export interface AISettings {
  rules?:AgentRules;
  agentWatches?:Array<{id:string;label:string;finished?:string;result?:string}>;
  preferences?: string;
  anomalyAlerts?: boolean;
  /** В «Авто» сумма от этой и больше ждёт «Подтвердить»; null — без порога */
  autoLimit: number | null;
  /** Утренняя сводка уведомлением */
  morningDigest: boolean;
  eveningDigest?:boolean;
  eveningHour?:number;
  /** В котором часу по Москве (6–22) */
  digestHour?: number;
  /** Только по будням */
  digestWeekdays?: boolean;
  /** Подсказки агента раз в день — в то же время, что сводка (server/ai/proactive.js) */
  proactiveTips?: boolean;
}

// Час сводки — с 6 до 22 по Москве; самые частые — кнопками, остальные в списке
const QUICK_HOURS = [7, 8, 9, 10];
const ALL_HOURS = Array.from({ length: 17 }, (_, i) => i + 6);
const settingsInputClass = `${sheetInputClass} placeholder:text-slate-500! dark:placeholder:text-slate-400!`;

const AIAssistantSettings: React.FC<{ accounts?:Array<{id:string;name:string;isArchived?:boolean}>; settings: AISettings; onClose: () => void; onSaved: (s: AISettings) => void }> = ({ accounts=[],settings, onClose, onSaved }) => {
  const [rules,setRules]=useState<AgentRules>(settings.rules||{});
  const [removeWatches,remove]=useState<string[]>([]);
  const numberField=(key:'term'|'markup'|'payoutDay'|'minCash'|'reserve',label:string,min:number,max:number,placeholder='Не задано')=>
    <SheetField label={label} className="min-w-0">
      <input className={settingsInputClass} inputMode="numeric" placeholder={placeholder} maxLength={13} value={rules[key]??''}
        aria-invalid={rules[key]!=null&&(rules[key]!<min||rules[key]!>max)}
        onChange={e=>{const v=e.target.value.replace(/\D/g,'');setRules({...rules,[key]:v?Number(v):undefined});}}/>
      {rules[key]!=null&&(rules[key]!<min||rules[key]!>max)&&<small className="text-rose-500">От {min} до {max}</small>}
    </SheetField>;
  const activeAccounts=accounts.filter(a=>!a.isArchived);
  const [limitChoice, setLimitChoice] = useState<'none' | 'custom'>(settings.autoLimit == null ? 'none' : 'custom');
  const [custom, setCustom] = useState(settings.autoLimit != null ? settings.autoLimit.toLocaleString('ru-RU') : '');
  const [evening,setEvening]=useState(!!settings.eveningDigest);
  const [eveningHour,setEveningHour]=useState(settings.eveningHour??20);
  const [digest, setDigest] = useState(settings.morningDigest);
  const [hour, setHour] = useState(settings.digestHour ?? 9);
  const [weekdays, setWeekdays] = useState(!!settings.digestWeekdays);
  const [tips, setTips] = useState(!!settings.proactiveTips);
  const [preferences, setPreferences] = useState(settings.preferences || '');
  const [alerts, setAlerts] = useState(!!settings.anomalyAlerts);
  const [saving, setSaving] = useState(false);

  const customValue = Math.round(Number(custom.replace(/\s/g, '').replace(',', '.')));
  const customValid = Number.isFinite(customValue) && customValue > 0;
  const nextLimit = limitChoice === 'none' ? null : customValid ? customValue : NaN;
  const valid = !(limitChoice === 'custom' && !customValid)
    && (rules.term==null||rules.term>=1&&rules.term<=120) && (rules.markup??0)<=1000
    && (rules.minCash==null||rules.minCash>0&&rules.minCash<=1e12) && (rules.reserve??0)<=1e12
    && (rules.payoutDay==null||rules.payoutDay>=1&&rules.payoutDay<=31)
    && (!rules.accountId||activeAccounts.some(a=>a.id===rules.accountId));
  const dirty = !!removeWatches.length || JSON.stringify(rules)!==JSON.stringify(settings.rules||{}) || preferences !== (settings.preferences || '') || alerts !== !!settings.anomalyAlerts || nextLimit !== settings.autoLimit || digest !== settings.morningDigest
    || evening!==!!settings.eveningDigest || eveningHour!==(settings.eveningHour??20)
    || hour !== (settings.digestHour ?? 9) || weekdays !== !!settings.digestWeekdays || tips !== !!settings.proactiveTips;

  const save = async (close: () => void) => {
    if (!valid || saving) return;
    setSaving(true);
    try {
      const r = await api.aiAssistant.saveSettings({ rules, removeWatches, preferences, anomalyAlerts: alerts, autoLimit: nextLimit as number | null, eveningDigest:evening, eveningHour, morningDigest: digest, digestHour: hour, digestWeekdays: weekdays, proactiveTips: tips });
      onSaved(r.settings);
      toast.success('Настройки сохранены');
      close();
    } catch (e: any) {
      toast.error('Не удалось сохранить', { message: e?.message && e.message !== 'Не удалось сохранить' ? e.message : 'Проверьте связь и попробуйте ещё раз.' });
      setSaving(false);
    }
  };

  return (
    <GlassSheet
      title="Настройки агента"
      onClose={onClose}
      cancelLabel="Отмена"
      action={{ label: saving ? 'Сохраняем…' : 'Готово', onClick: save, disabled: !valid || saving || !dirty }}
      confirmClose={() => !dirty || appConfirm({
        title: 'Закрыть без сохранения?', message: 'Изменения настроек пропадут.',
        confirmLabel: 'Закрыть', cancelLabel: 'Остаться', destructive: true,
      })}
    >
      <div className="space-y-5">
        <SheetSection title="Предпочтения">
          <div className="grid grid-cols-2 divide-x divide-slate-100 dark:divide-slate-700/70">
            {numberField('term','Срок, мес.',1,120)}
            {numberField('markup','Наценка, %',0,1000)}
          </div>
          <SheetField label="Счёт для рассрочки">
            <select className={sheetInputClass} value={rules.accountId||''} onChange={e=>setRules({...rules,accountId:e.target.value||undefined})}>
              <option value="">Не задан</option>
              {rules.accountId&&!activeAccounts.some(a=>a.id===rules.accountId)&&<option value={rules.accountId}>Недоступен · выберите другой</option>}
              {activeAccounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </SheetField>
          <SheetToggle label="Короткие ответы" checked={!!rules.short} onChange={short=>setRules({...rules,short})}/>
          <SheetToggle label="Суммы в таблице" checked={!!rules.tables} onChange={tables=>setRules({...rules,tables})}/>
          <SheetToggle label="Предлагать чек" description="Отправка в WhatsApp вручную" checked={!!rules.receipt} onChange={receipt=>setRules({...rules,receipt})}/>
          <SheetField label="Пожелания агенту">
            <textarea className={`${settingsInputClass} block resize-y`} value={preferences} maxLength={500} rows={2} onChange={e => setPreferences(e.target.value)} placeholder="Например, показывай общий остаток" />
          </SheetField>
          <button
            type="button"
            className="flex min-h-11 w-full items-center justify-center gap-2 px-4 py-3 text-center text-sm font-medium text-violet-600 transition-colors hover:bg-violet-50 active:bg-violet-100 focus-visible:-outline-offset-4 dark:text-violet-300 dark:hover:bg-violet-400/10 dark:active:bg-violet-400/20"
            onClick={() => {
              setPreferences('');
              setRules(({ term, markup, accountId, short, tables, receipt, ...rest }) => rest);
            }}
          >
            <RotateCcw size={16} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 whitespace-normal break-words">Очистить предпочтения</span>
          </button>
        </SheetSection>
        <SheetSection title="Мои правила" hint="Чтобы отключить правило, очистите поле.">
          <SheetToggle label="Просроченные обещания" checked={!!rules.promises} onChange={promises=>setRules({...rules,promises})}/>
          <SheetToggle label="Расхождения в учёте" description="Только уведомления, не чаще раза в день" checked={alerts} onChange={setAlerts} />
          {numberField('minCash','Сообщать, если в кассе меньше, ₽',1,1e12)}
          {numberField('payoutDay','Напоминание о выплатах инвесторам',1,31,'Число месяца, 1–31')}
          {numberField('reserve','Резерв для прогноза закупа, ₽',0,1e12)}
          {settings.agentWatches?.filter(w=>!removeWatches.includes(w.id)).map(w=>
            <div key={w.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
              <div className="min-w-0 break-words">{w.label}<p className="text-xs text-slate-500 dark:text-slate-400">{w.finished?w.result:'В работе'}</p></div>
              <button type="button" className="min-h-11 shrink-0 text-rose-600 dark:text-rose-300" onClick={()=>remove(ids=>[...ids,w.id])}>Убрать</button>
            </div>)}
        </SheetSection>
        <SheetSection title="Подтверждение в режиме «Авто»">
          <SheetChoice selected={limitChoice === 'none'} label="Без порога" onSelect={() => setLimitChoice('none')} />
          <SheetChoice selected={limitChoice === 'custom'} label="От заданной суммы" onSelect={() => setLimitChoice('custom')} />
          {limitChoice === 'custom' && (
            <SheetField label="Подтверждать от, ₽" hint={!custom || customValid ? 'Для платежей, приходов и расходов. Для договоров — по цене закупки.' : 'Введите сумму больше нуля'}>
              <input className={settingsInputClass} inputMode="numeric" autoFocus value={custom}
                     onChange={e => setCustom(e.target.value.replace(/[^\d\s]/g, ''))} placeholder="Например, 30 000" />
            </SheetField>
          )}
        </SheetSection>

        <SheetSection title="Уведомления">
          <SheetToggle label="Утренняя сводка" description="Платежи и просрочки" checked={digest} onChange={setDigest} />
          <SheetToggle label="Подсказки агента" checked={tips} onChange={setTips} />
          {(digest || tips) && (
            <>
              <div className="px-4 py-3 space-y-2">
                <div className="text-[13px] text-slate-500 dark:text-slate-400">Время сводки и подсказок, МСК</div>
                <div className="grid grid-cols-[repeat(3,minmax(0,1fr))_1.25fr_1.5fr] gap-1.5">
                  {QUICK_HOURS.map(h => (
                    <button key={h} type="button" aria-pressed={hour === h} onClick={() => setHour(h)}
                            className={`py-2 rounded-xl text-sm font-semibold tabular-nums ${hour === h ? 'bg-violet-600 text-white' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>
                      {h}:00
                    </button>
                  ))}
                  {/* Другое время — списком, чтобы не держать на экране 17 кнопок */}
                  <select value={QUICK_HOURS.includes(hour) ? '' : hour} onChange={e => e.target.value && setHour(Number(e.target.value))}
                          aria-label="Другое время"
                          className={`min-w-0 w-full py-2 rounded-xl text-sm font-semibold text-center appearance-none ${QUICK_HOURS.includes(hour) ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200' : 'bg-violet-600 text-white'}`}>
                    <option value="">Другое</option>
                    {ALL_HOURS.filter(h => !QUICK_HOURS.includes(h)).map(h => <option key={h} value={h}>{h}:00</option>)}
                  </select>
                </div>
              </div>
              <SheetToggle label="Только по будням" checked={weekdays} onChange={setWeekdays} />
            </>
          )}
          <SheetToggle label="Итоги дня" description="Оплаты, прибыль и обещания" checked={evening} onChange={setEvening}/>
          {evening&&<label className="flex items-center justify-between px-4 py-2 text-sm">Ежедневно, МСК
            <select value={eveningHour} onChange={e=>setEveningHour(Number(e.target.value))} className="rounded-xl bg-slate-100 px-3 py-2 dark:bg-slate-800">
              {[17,18,19,20,21,22,23].map(h=><option key={h} value={h}>{h}:00</option>)}
            </select>
          </label>}
          <SheetToggle label="Итоги недели" description="По понедельникам в час сводки" checked={!!rules.weekly} onChange={weekly=>setRules({...rules,weekly})}/>
        </SheetSection>
      </div>
    </GlassSheet>
  );
};

export default AIAssistantSettings;
