import React, { useState } from 'react';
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
  accountId?:string; term?:number; markup?:number; short?:boolean; receipt?:boolean;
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


const AIAssistantSettings: React.FC<{ accounts?:Array<{id:string;name:string;isArchived?:boolean}>; settings: AISettings; onClose: () => void; onSaved: (s: AISettings) => void }> = ({ accounts=[],settings, onClose, onSaved }) => {
  const [rules,setRules]=useState<AgentRules>(settings.rules||{});
  const [removeWatches,remove]=useState<string[]>([]);
  const numberField=(key:'term'|'markup'|'payoutDay'|'minCash'|'reserve',label:string,min:number,max:number)=>
    <SheetField label={label}>
      <input className={sheetInputClass} inputMode="numeric" placeholder="Не задано" maxLength={13} value={rules[key]??''}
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
      cancelLabel="Закрыть"
      action={{ label: saving ? 'Сохраняем…' : 'Готово', onClick: save, disabled: !valid || saving || !dirty }}
      confirmClose={() => !dirty || appConfirm({
        title: 'Закрыть без сохранения?', message: 'Изменения настроек пропадут.',
        confirmLabel: 'Закрыть', cancelLabel: 'Остаться', destructive: true,
      })}
    >
      <div className="space-y-6">
        <SheetSection title="Память предпочтений" hint="Хранится в вашем аккаунте и действует на всех устройствах. Можно изменить или очистить. Суммы и долги агент получает из учёта заново.">
          <div className="grid grid-cols-2 gap-3">
            {numberField('term','Срок, мес.',1,120)}
            {numberField('markup','Наценка, %',0,1000)}
          </div>
          <SheetField label="Счёт для оформления" hint="Сохранённые условия агент предложит в форме для проверки.">
            <select className={sheetInputClass} value={rules.accountId||''} onChange={e=>setRules({...rules,accountId:e.target.value||undefined})}>
              <option value="">Не задан</option>
              {rules.accountId&&!activeAccounts.some(a=>a.id===rules.accountId)&&<option value={rules.accountId}>Недоступен · выберите другой</option>}
              {activeAccounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </SheetField>
          <SheetToggle label="Короткие ответы" checked={!!rules.short} onChange={short=>setRules({...rules,short})}/>
          <SheetToggle label="Предлагать чек после платежа" description="В WhatsApp только после нажатия" checked={!!rules.receipt} onChange={receipt=>setRules({...rules,receipt})}/>
          <SheetField label="Как вам удобнее работать">
            <textarea className={sheetInputClass} value={preferences} maxLength={500} rows={3} onChange={e => setPreferences(e.target.value)} placeholder="Например: отвечай коротко, всегда показывай общий остаток по всем кассам" />
          </SheetField>
          <button type="button" className="text-sm font-medium text-violet-600 dark:text-violet-300" onClick={()=>{
            setPreferences('');setRules(({term,markup,accountId,short,receipt,...rest})=>rest);
          }}>Очистить предпочтения</button>
        </SheetSection>
        <SheetSection title="Мои правила" hint="Уведомления только вам. Для отключения числового правила очистите поле.">
          <SheetToggle label="Контроль обещаний" description="Напомнить о нарушенных обещаниях" checked={!!rules.promises} onChange={promises=>setRules({...rules,promises})}/>
          <SheetToggle label="Итоги недели" description="По понедельникам в час сводки" checked={!!rules.weekly} onChange={weekly=>setRules({...rules,weekly})}/>
          {numberField('minCash','Предупредить, если в кассе меньше, ₽',1,1e12)}
          {numberField('payoutDay','День напоминания о выплатах инвесторам',1,31)}
          {numberField('reserve','Резерв для прогноза закупа, ₽',0,1e12)}
          <p className="text-xs text-slate-500 dark:text-slate-400">В чате можно написать «Напомни проверить оплату Иванова завтра» или «Сообщи, когда на счёте Касса будет 500 тысяч».</p>
          {settings.agentWatches?.filter(w=>!removeWatches.includes(w.id)).map(w=>
            <div key={w.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <div className="min-w-0 break-words">{w.label}<p className="text-xs text-slate-500 dark:text-slate-400">{w.finished?w.result:'В работе'}</p></div>
              <button type="button" className="text-rose-600 dark:text-rose-300" onClick={()=>remove(ids=>[...ids,w.id])}>Убрать</button>
            </div>)}
        </SheetSection>
        <SheetSection title="Проверка учёта"  hint="Проверка каждые 30 минут. Не больше одного уведомления в день. Агент не исправляет записи автоматически.">
          <SheetToggle label="Сообщать о расхождениях" description="Отрицательная касса, договоры без действующего счёта, несовпадения закупов и возможные повторы платежей" checked={alerts} onChange={setAlerts} />
        </SheetSection>
        <SheetSection
          title="Порог для режима «Авто»"
          hint="В «Авто» платёж, расход или приход от этой суммы ждёт «Подтвердить»; договор — по закупу."
        >
          <SheetChoice selected={limitChoice === 'none'} label="Без порога" onSelect={() => setLimitChoice('none')} />
          <SheetChoice selected={limitChoice === 'custom'} label="Своя сумма" onSelect={() => setLimitChoice('custom')} />
          {limitChoice === 'custom' && (
            <SheetField label="Подтверждать от, ₽" hint={!custom || customValid ? undefined : 'Введите сумму больше нуля'}>
              <input className={sheetInputClass} inputMode="numeric" autoFocus value={custom}
                     onChange={e => setCustom(e.target.value.replace(/[^\d\s]/g, ''))} placeholder="Например, 30 000" />
            </SheetField>
          )}
        </SheetSection>

        <SheetSection title="Уведомления"
                      hint={digest || tips ? 'Время московское. Для утренней сводки и подсказок оно общее.' : undefined}>
          <SheetToggle
            label="Утренняя сводка"
            description={`${weekdays ? 'По будням' : 'Каждый день'} в ${hour}:00 — сообщением в чате агента и уведомлением: сколько платежей ждём сегодня, кто просрочил, сколько получено вчера`}
            checked={digest}
            onChange={setDigest}
          />
          <SheetToggle label="Итоги дня" description="План и оплаты, прибыль и обещания на контроле" checked={evening} onChange={setEvening}/>
          {evening&&<label className="flex items-center justify-between px-4 py-2 text-sm">Ежедневно, МСК
            <select value={eveningHour} onChange={e=>setEveningHour(Number(e.target.value))} className="rounded-xl bg-slate-100 px-3 py-2 dark:bg-slate-800">
              {[17,18,19,20,21,22,23].map(h=><option key={h} value={h}>{h}:00</option>)}
            </select>
          </label>}
          <SheetToggle
            label="Подсказки агента"
            description={`${weekdays ? 'По будням' : 'Каждый день'} в ${hour}:00 агент сам предложит, что сделать: кто не сдержал обещание, кому пора официальное письмо, сколько придёт на неделе, что заканчивается на складе — с кнопками. Запрос тратится, только если нажать кнопку`}
            checked={tips}
            onChange={setTips}
          />
          {(digest || tips) && (
            <>
              <div className="px-4 py-3 space-y-2">
                <div className="text-[13px] text-slate-500 dark:text-slate-400">Время утренней сводки и подсказок</div>
                <div className="grid grid-cols-5 gap-1.5">
                  {QUICK_HOURS.map(h => (
                    <button key={h} type="button" onClick={() => setHour(h)}
                            className={`py-2 rounded-xl text-sm font-semibold tabular-nums ${hour === h ? 'bg-violet-600 text-white' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>
                      {h}:00
                    </button>
                  ))}
                  {/* Другое время — списком, чтобы не держать на экране 17 кнопок */}
                  <select value={QUICK_HOURS.includes(hour) ? '' : hour} onChange={e => e.target.value && setHour(Number(e.target.value))}
                          aria-label="Другое время"
                          className={`py-2 rounded-xl text-sm font-semibold text-center appearance-none ${QUICK_HOURS.includes(hour) ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200' : 'bg-violet-600 text-white'}`}>
                    <option value="">Другое</option>
                    {ALL_HOURS.filter(h => !QUICK_HOURS.includes(h)).map(h => <option key={h} value={h}>{h}:00</option>)}
                  </select>
                </div>
              </div>
              <SheetToggle label="Только по будням" description="Утренняя сводка и подсказки с понедельника по пятницу" checked={weekdays} onChange={setWeekdays} />
            </>
          )}
        </SheetSection>
      </div>
    </GlassSheet>
  );
};

export default AIAssistantSettings;
