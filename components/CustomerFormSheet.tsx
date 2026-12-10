import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronRight, FileText, Loader2, ShieldCheck } from 'lucide-react';
import GlassSheet, { SheetSection, SheetField, SheetToggle, SheetDateInput, sheetInputClass } from './GlassSheet';
import PassportScan, { type PassportFields } from './PassportScan';
import { Customer, CustomerDocument, CustomerPhone } from '../types';
import CustomerDocumentsSheet from './CustomerDocumentsSheet';
import { ModalParkContext } from './ModalPortal';
import { createCustomerDocumentDraft } from '../src/customerDocs';
import { cleanExtraPhones, MAX_EXTRA_PHONES, PHONE_LABELS } from '../src/customerPhones';
import { appAlert, appConfirm } from '../src/dialogs';
import { fileToJpeg } from '../src/jpeg';
import { useWatchlistSearch } from '../src/hooks/useWatchlistSearch';
import { CustomerWatchlistResult, watchlistBirthYear, type WatchlistCheckAccess } from './CustomerWatchlistHint';

/**
 * Клиент — добавление и редактирование одной формой, листом (GlassSheet).
 *
 * Раньше форм было три: новая — прямо в списке клиентов, ещё одна — в выборе
 * клиента при оформлении договора, и окно редактирования. Поля и проверки в
 * них расходились (где-то нет даты рождения, где-то фото), а оформление —
 * раскрывашка «▶ 📍 Адрес и документы» с эмодзи вместо заголовков.
 */

export interface NewCustomerData {
  name: string;
  phone: string;
  /** Дополнительные номера (до двух) */
  extraPhones?: CustomerPhone[];
  photo?: string;
  address?: string;
  passportSeries?: string;
  passportNumber?: string;
  passportIssuedBy?: string;
  birthDate?: string;
  documents?: CustomerDocument[];
}

interface Props {
  /** Есть — редактирование, нет — новый клиент */
  customer?: Customer;
  onClose: () => void;
  /** Новый клиент. Ошибка — форма остаётся открытой с сообщением */
  onCreate?: (data: NewCustomerData) => Promise<unknown> | unknown;
  /** Сохранить изменения существующего */
  onUpdate?: (customer: Customer) => void;
  /** Распознавание паспорта — только там, где его разрешает тариф */
  canScanPassport?: boolean;
  watchlistCheck?: WatchlistCheckAccess;
}

/** Дата из паспорта (ДД.ММ.ГГГГ) — в вид для поля даты. Не разобралась — пусто */
const toIsoDate = (value: string | undefined): string => {
  const m = String(value || '').match(/^(\d{2})[.\-/](\d{2})[.\-/](\d{4})$/);
  if (!m) return '';
  const [, dd, mm, yyyy] = m;
  const year = Number(yyyy);
  if (Number(mm) < 1 || Number(mm) > 12 || Number(dd) < 1 || Number(dd) > 31) return '';
  if (year < 1900 || year > new Date().getFullYear()) return '';
  return `${yyyy}-${mm}-${dd}`;
};

const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('') || '?';

const CustomerFormSheet: React.FC<Props> = ({ customer, onClose, onCreate, onUpdate, canScanPassport = false, watchlistCheck }) => {
  const parentParked = React.useContext(ModalParkContext);
  const nameInputId = useId();
  const editing = !!customer;
  const initial = useMemo(() => ({
    name: customer?.name || '',
    phone: customer?.phone || '',
    extraPhones: (customer?.extraPhones || []) as CustomerPhone[],
    photo: customer?.photo || '',
    address: customer?.address || '',
    birthDate: customer?.birthDate || '',
    passportSeries: customer?.passportSeries || '',
    passportNumber: customer?.passportNumber || '',
    passportIssuedBy: customer?.passportIssuedBy || '',
    notes: customer?.notes || '',
    allowWhatsapp: customer ? customer.allowWhatsappNotification !== false : true,
  }), [customer]);
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [documents, setDocuments] = useState<CustomerDocument[]>([]);
  const [documentsOpen, setDocumentsOpen] = useState(false);
  const [documentsBusy, setDocumentsBusy] = useState(false);
  const [uploadingDocuments, setUploadingDocuments] = useState(false);
  const documentDraft = useRef<ReturnType<typeof createCustomerDocumentDraft> | null>(null);
  useEffect(() => {
    const draft = createCustomerDocumentDraft(); documentDraft.current = draft;
    return () => { draft.dispose(); if (documentDraft.current === draft) documentDraft.current = null; };
  }, []);
  const showWatchlistCheck = !editing && Boolean(watchlistCheck);
  const birthYear = watchlistBirthYear(form.birthDate);
  const watchlist = useWatchlistSearch({
    userId: watchlistCheck?.userId || '', status: watchlistCheck?.status ?? null,
    name: form.name, year: birthYear, active: showWatchlistCheck && !saving, manual: true,
  });
  const checking = watchlist.phase === 'waiting' || watchlist.phase === 'loading';
  const set = <K extends keyof typeof initial>(key: K, value: (typeof initial)[K]) => {
    if (key === 'name' || key === 'birthDate') watchlist.reset();
    setForm(f => ({ ...f, [key]: value }));
  };

  // Дополнительные номера — список: сравниваем по содержимому, а не по ссылке
  const dirty = documents.length > 0 || (Object.keys(initial) as (keyof typeof initial)[]).some(k =>
    k === 'extraPhones' ? JSON.stringify(form[k]) !== JSON.stringify(initial[k]) : form[k] !== initial[k]);
  const setExtra = (i: number, patch: Partial<CustomerPhone>) =>
    setForm(f => ({ ...f, extraPhones: f.extraPhones.map((p, j) => (j === i ? { ...p, ...patch } : p)) }));
  const valid = form.name.trim().length > 0 && form.phone.trim().length > 0;
  const canSave = valid && !saving && !documentsBusy && (editing ? dirty : true);

  // Фото клиента хранится в самой карточке и показывается кружком — 512 точек
  // хватает с запасом. Снимок с телефона целиком (3–12 МБ) не проходил на сервер
  // (413) и раздувал загрузку всех данных при каждом входе.
  const onPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    set('photo', await fileToJpeg(file, 512, 150_000));
  };

  // Распознанный паспорт заполняет только пустые поля: набранное руками
  // важнее — его вводили осознанно, а распознавание ошибается.
  // Форма до подстановки из паспорта — для «Отменить»
  const beforePassport = useRef<typeof form | null>(null);
  const applyPassport = (f: PassportFields) => {
    watchlist.reset();
    setForm(prev => (beforePassport.current = prev, {
      ...prev,
      name: prev.name.trim() ? prev.name : f.name || prev.name,
      // Адрес прописки — со страницы прописки; нет его — место рождения с главного разворота
      address: prev.address.trim() ? prev.address : f.address || f.birthPlace || prev.address,
      passportSeries: prev.passportSeries.trim() ? prev.passportSeries : f.series || prev.passportSeries,
      passportNumber: prev.passportNumber.trim() ? prev.passportNumber : f.number || prev.passportNumber,
      passportIssuedBy: prev.passportIssuedBy.trim() ? prev.passportIssuedBy : f.issuedBy || prev.passportIssuedBy,
      birthDate: prev.birthDate || toIsoDate(f.birthDate),
    }));
  };

  const save = async (close: () => void) => {
    if (!canSave) return;
    const clean = {
      name: form.name.trim(),
      phone: form.phone.trim(),
      extraPhones: cleanExtraPhones(form.extraPhones, form.phone),
      address: form.address.trim() || undefined,
      passportSeries: form.passportSeries.trim() || undefined,
      passportNumber: form.passportNumber.trim() || undefined,
      passportIssuedBy: form.passportIssuedBy.trim() || undefined,
      birthDate: form.birthDate || undefined,
    };
    if (editing && customer) {
      onUpdate?.({
        ...customer,
        ...clean,
        photo: form.photo || undefined,
        notes: form.notes,
        allowWhatsappNotification: form.allowWhatsapp,
      });
      close();
      return;
    }
    setSaving(true);
    try {
      let uploaded: CustomerDocument[] = [];
      if (documents.length) {
        setUploadingDocuments(true);
        if (!documentDraft.current) throw new Error('Черновик документов закрыт. Откройте форму заново.');
        uploaded = await documentDraft.current.upload(documents);
        setUploadingDocuments(false);
      }
      await onCreate?.({ ...clean, photo: form.photo || undefined, documents: uploaded });
      close();
    } catch (e) {
      console.error('Ошибка создания клиента:', e);
      await appAlert({ title: 'Клиент не сохранён', message: e instanceof Error ? e.message : 'Проверьте связь и попробуйте ещё раз.' });
    } finally {
      setSaving(false);
      setUploadingDocuments(false);
    }
  };

  return (
    <>
    <ModalParkContext.Provider value={parentParked || documentsOpen}>
    <GlassSheet
      title={editing ? 'Клиент' : 'Новый клиент'}
      subtitle={editing ? (form.name.trim() || 'Без имени') : 'Обязательны только имя и телефон'}
      onClose={onClose}
      cancelLabel="Отмена"
      action={{ label: uploadingDocuments ? 'Загружаем файлы…' : saving ? 'Сохраняем…' : editing ? 'Готово' : 'Добавить', submit: true, disabled: !canSave }}
      onSubmit={save}
      confirmClose={() => !saving && (!dirty || appConfirm({
        title: editing ? 'Закрыть без сохранения?' : 'Не добавлять клиента?',
        message: 'Введённые данные пропадут.',
        confirmLabel: 'Закрыть',
        cancelLabel: 'Остаться',
        destructive: true,
      }))}
    >
      <div className="space-y-6">
        {/* Фото и основное — как карточка контакта */}
        <div className="flex flex-col items-center gap-2">
          <label className="relative w-24 h-24 rounded-full overflow-hidden cursor-pointer bg-gradient-to-br from-indigo-100 to-indigo-200 dark:from-indigo-500/20 dark:to-indigo-500/30 ring-4 ring-white dark:ring-slate-800 shadow-sm active:scale-95 transition-transform">
            {form.photo
              ? <img src={form.photo} alt="" className="w-full h-full object-cover" />
              : <span className="w-full h-full flex items-center justify-center text-[30px] font-bold text-indigo-600 dark:text-indigo-300">
                  {form.name.trim() ? initials(form.name) : (
                    <svg width="40" height="40" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="opacity-80">
                      <circle cx="12" cy="8.5" r="4" /><path d="M4 20.5c.6-4 3.9-6.5 8-6.5s7.4 2.5 8 6.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
                    </svg>
                  )}
                </span>}
            <input type="file" accept="image/*" className="hidden" onChange={onPhoto} />
          </label>
          <div className="flex gap-4 text-[14px] font-medium">
            <label className="text-indigo-600 dark:text-indigo-400 cursor-pointer active:opacity-60">
              {form.photo ? 'Заменить фото' : 'Добавить фото'}
              <input type="file" accept="image/*" className="hidden" onChange={onPhoto} />
            </label>
            {form.photo && (
              <button type="button" onClick={() => set('photo', '')} className="text-rose-600 dark:text-rose-400 active:opacity-60">Убрать</button>
            )}
          </div>
        </div>

        <SheetSection>
          <div className="px-4 py-2.5">
            <label htmlFor={nameInputId} className="block text-[12px] font-medium text-slate-500 dark:text-slate-400">ФИО</label>
            <div className="relative">
              <input id={nameInputId} className={`${sheetInputClass} ${canScanPassport && showWatchlistCheck ? 'min-h-12 pr-24' : canScanPassport || showWatchlistCheck ? 'min-h-12 pr-12' : ''}`}
                     value={form.name} onChange={e => set('name', e.target.value)}
                     autoComplete="off" autoCorrect="off" spellCheck={false} autoCapitalize="words"
                     enterKeyHint="next" placeholder="Иванов Иван Иванович" required />
              {showWatchlistCheck && <button
                type="button" aria-label="Проверить в ЧС"
                title={!watchlist.online ? 'Проверка в ЧС недоступна без интернета' : 'Проверить в ЧС'}
                disabled={!watchlist.canCheck}
                onClick={watchlist.retry}
                className={`absolute ${canScanPassport ? 'right-12' : 'right-1'} top-0 flex size-11 items-center justify-center rounded-lg text-indigo-600 transition hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 active:scale-95 disabled:opacity-50 dark:text-indigo-300 dark:hover:bg-indigo-900/30`}
              >
                {checking ? <Loader2 size={20} className="animate-spin" aria-hidden="true" /> : <ShieldCheck size={22} aria-hidden="true" />}
              </button>}
              {canScanPassport && <PassportScan variant="icon" onApply={applyPassport}
                onUndo={() => { if (beforePassport.current) setForm(beforePassport.current); beforePassport.current = null; watchlist.reset(); }} />}
            </div>
            {!editing && watchlistCheck && <CustomerWatchlistResult result={watchlist} year={birthYear} userId={watchlistCheck.userId} manual />}
          </div>
          <SheetField label="Телефон">
            <input className={sheetInputClass} value={form.phone} onChange={e => set('phone', e.target.value)}
                   type="tel" inputMode="tel" autoComplete="off" enterKeyHint="next"
                   placeholder="+7 900 000-00-00" required />
          </SheetField>
          {/* Дополнительные номера: жена, родственник, работа — на случай, если основной не отвечает */}
          {form.extraPhones.map((p, i) => (
            <div key={i} className="px-4 py-2.5">
              <span className="block text-[12px] font-medium text-slate-500 dark:text-slate-400">Дополнительный номер {i + 1}</span>
              <div className="mt-0.5 flex items-center gap-2">
                <input className={`${sheetInputClass} min-w-0 flex-1`} value={p.phone}
                       onChange={e => setExtra(i, { phone: e.target.value })}
                       type="tel" inputMode="tel" autoComplete="off" enterKeyHint="next"
                       placeholder="+7 900 000-00-00" aria-label={`Дополнительный номер ${i + 1}`} />
                <select value={p.label || ''} onChange={e => setExtra(i, { label: e.target.value })}
                        aria-label="Чей это номер"
                        className="shrink-0 max-w-[40%] rounded-lg bg-slate-100 dark:bg-slate-700 text-[13px] font-medium text-slate-600 dark:text-slate-200 px-2 py-1.5 outline-none">
                  <option value="">Без подписи</option>
                  {PHONE_LABELS.map(l => <option key={l} value={l}>{l}</option>)}
                  {p.label && !(PHONE_LABELS as readonly string[]).includes(p.label) && <option value={p.label}>{p.label}</option>}
                </select>
                <button type="button" aria-label="Убрать номер"
                        onClick={() => setForm(f => ({ ...f, extraPhones: f.extraPhones.filter((_, j) => j !== i) }))}
                        className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/30 active:scale-90 transition">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
                </button>
              </div>
            </div>
          ))}
          {form.extraPhones.length < MAX_EXTRA_PHONES && (
            <button type="button" onClick={() => set('extraPhones', [...form.extraPhones, { phone: '', label: '' }])}
                    className="w-full px-4 py-3 text-left text-[15px] font-semibold text-indigo-600 dark:text-indigo-400 flex items-center gap-2 active:bg-slate-50 dark:active:bg-slate-700/50 transition-colors">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
              Добавить номер
            </button>
          )}
        </SheetSection>

        <SheetSection title="Адрес и документы" hint="Паспорт необязателен — нужен для печати полного договора.">
          <SheetField label="Адрес">
            <input className={sheetInputClass} value={form.address} onChange={e => set('address', e.target.value)}
                   autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="next"
                   placeholder="г. Москва, ул. Ленина, д. 1" />
          </SheetField>
          <SheetField label="Дата рождения">
            <SheetDateInput value={form.birthDate} max={new Date().toISOString().slice(0, 10)} onChange={v => set('birthDate', v)} />
          </SheetField>
          <div className="grid grid-cols-2 divide-x divide-slate-100 dark:divide-slate-700/70">
            <SheetField label="Серия паспорта">
              <input className={`${sheetInputClass} font-mono tracking-wider`} value={form.passportSeries}
                     onChange={e => set('passportSeries', e.target.value.replace(/[^0-9A-ZА-Я]/gi, '').toUpperCase().slice(0, 4))}
                     inputMode="numeric" maxLength={4} placeholder="4501" autoComplete="off" />
            </SheetField>
            <SheetField label="Номер">
              <input className={`${sheetInputClass} font-mono tracking-wider`} value={form.passportNumber}
                     onChange={e => set('passportNumber', e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                     inputMode="numeric" maxLength={6} placeholder="123456" autoComplete="off" />
            </SheetField>
          </div>
          <SheetField label="Кем выдан">
            <input className={sheetInputClass} value={form.passportIssuedBy}
                   onChange={e => set('passportIssuedBy', e.target.value)} maxLength={100}
                   autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="УФМС России по г. Москве" />
          </SheetField>
        </SheetSection>

        {!editing && <SheetSection hint="Фото и PDF сохранятся вместе с клиентом.">
          <button type="button" disabled={saving} onClick={() => setDocumentsOpen(true)}
            className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-700/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-400 disabled:opacity-50">
            <FileText size={22} className="shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <span className="min-w-0 flex-1 text-[15px] font-semibold text-slate-800 dark:text-white">Документы</span>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-500 dark:bg-slate-700 dark:text-slate-300">{documents.length || 'Добавить'}</span>
            <ChevronRight size={18} className="shrink-0 text-slate-400" aria-hidden="true" />
          </button>
        </SheetSection>}

        {editing && (
          <>
            <SheetSection title="Заметки">
              <textarea
                className="block w-full px-4 py-3 bg-transparent outline-none resize-none text-[16px] text-slate-900 dark:text-white placeholder:text-slate-300 dark:placeholder:text-slate-600"
                rows={3} value={form.notes} onChange={e => set('notes', e.target.value)}
                placeholder="Что важно помнить об этом клиенте"
              />
            </SheetSection>
            <SheetSection hint="Автоматические напоминания о платежах этому клиенту.">
              <SheetToggle label="Напоминания в WhatsApp" checked={form.allowWhatsapp} onChange={v => set('allowWhatsapp', v)} />
            </SheetSection>
          </>
        )}

      </div>
    </GlassSheet>
    </ModalParkContext.Provider>
    {documentsOpen && <CustomerDocumentsSheet
      customer={{ id:'new-customer-draft',name:form.name,phone:form.phone,documents } as Customer}
      zIndex={240} onClose={() => setDocumentsOpen(false)} onBusyChange={setDocumentsBusy}
      onUpdate={updated => setDocuments(updated.documents || [])}
      onAddFile={(file, category) => {
        if (!documentDraft.current) return Promise.reject(new Error('Форма закрыта.'));
        return documentDraft.current.add(file, category);
      }}
      onRemoveFile={doc => documentDraft.current?.remove(doc)}
    />}
    </>
  );
};

export default CustomerFormSheet;
