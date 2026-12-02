import React, { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import GlassSheet from './GlassSheet';
import WatchlistBulkImportSheet, { type BulkImportResult } from './WatchlistBulkImportSheet';
import WatchlistArchiveSheet from './WatchlistArchiveSheet';
import { ChevronRight, FileUp, ListPlus, ShieldCheck, Users } from 'lucide-react';
import { appConfirm } from '../src/dialogs';
import { WATCHLIST_BASES, WATCHLIST_POLICY_VERSION, WATCHLIST_REASONS, WATCHLIST_STATUS, watchlistBirthDateLabel, watchlistDate, watchlistDateTime } from '../src/watchlist';
import { WatchlistError, WatchlistField, wlButton, wlCard, wlInput, wlSecondary } from './WatchlistUI';

type Tab = 'entries' | 'contributors' | 'appeals' | 'access' | 'settings' | 'events';
const labels: Record<Tab, string> = { entries: 'Записи', contributors: 'Авторы', appeals: 'Обращения', access: 'Доступ', settings: 'Настройки', events: 'Журнал' };
const EVENT_NAMES: Record<string, string> = {
  ACCESS_REQUESTED: 'Запрошен доступ', ACCESS_GRANTED: 'Выдан доступ', ACCESS_REJECTED: 'Отказ в доступе', ACCESS_REVOKED: 'Доступ отозван',
  RULES_ACCEPTED: 'Приняты правила', SEARCH: 'Выполнен поиск', ENTRY_SUBMITTED: 'Подана заявка', ENTRY_RESUBMITTED: 'Дополнена заявка',
  ENTRY_WITHDRAWN: 'Публикация отозвана', ENTRY_PUBLISH: 'Опубликовано', ENTRY_HIDE: 'Скрыто на проверку', ENTRY_TERMINATE: 'Публикация прекращена',
  ENTRY_REJECT: 'Заявка отклонена', ENTRY_NEEDS_INFO: 'Запрошены сведения', APPEAL_SUBMITTED: 'Подано обращение',
  EXTERNAL_APPEAL_REGISTERED: 'Зарегистрировано внешнее обращение', APPEAL_REVIEWING: 'Обращение рассматривается', APPEAL_RESOLVED: 'Обращение рассмотрено',
  ADMIN_VERIFIED: 'Подтверждён вход', ADMIN_OVERVIEW_READ: 'Просмотрена сводка', ADMIN_ACCESS_READ: 'Просмотрены права',
  ADMIN_CONTRIBUTORS_READ: 'Просмотрена статистика авторов',
  ADMIN_ENTRIES_READ: 'Просмотрены записи', ADMIN_ENTRY_READ: 'Прочитаны материалы записи', ADMIN_APPEALS_READ: 'Просмотрены обращения', SETTINGS_CHANGED: 'Изменены настройки',
  ENTRY_AUTO_PUBLISHED: 'Запись опубликована автоматически', ENTRY_DELETED: 'Запись удалена администратором',
  ENTRY_ADMIN_IMPORTED: 'Запись добавлена администратором',
  ENTRY_CUSTOMER_UPDATED: 'Автор обновил данные в своей базе клиентов',
  ARCHIVE_UPLOADED: 'Загружен архив Telegram', ARCHIVE_ENTRY_CORRECTED: 'Исправлена запись из архива',
  PUBLICATION_TERM_REMOVED: 'Публикация продлена до удаления',
  AUTO_PUBLICATION_ENABLED: 'Автопубликация включена', AUTO_PUBLICATION_DISABLED: 'Автопубликация выключена',
};
const AdminClientWatchlist: React.FC<{ userId: string }> = ({ userId }) => {
  const [lock, setLock] = useState<{ configured: boolean; encryptionReady: boolean } | null>(null);
  const [proof, setProof] = useState(''), [password, setPassword] = useState(''), [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<Tab>('entries'), [filter, setFilter] = useState('pending'), [offset, setOffset] = useState(0);
  const [overview, setOverview] = useState<any>(null), [items, setItems] = useState<any[]>([]), [hasMore, setHasMore] = useState(false);
  const [selected, setSelected] = useState<any>(null), [action, setAction] = useState(''), [note, setNote] = useState(''), [verified, setVerified] = useState(false);
  const [canSearch, setCanSearch] = useState(true), [canSubmit, setCanSubmit] = useState(true), [pilot, setPilot] = useState(false);
  const [draft, setDraft] = useState<any>(null), [settingsReason, setSettingsReason] = useState(''), [target, setTarget] = useState('');
  const [external, setExternal] = useState(false), [externalId, setExternalId] = useState(''), [externalMessage, setExternalMessage] = useState(''), [externalReference, setExternalReference] = useState('');
  const [bulkOpen, setBulkOpen] = useState(false), [bulkResult, setBulkResult] = useState<BulkImportResult | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const alive = useRef(true), sequence = useRef(0), actionLock = useRef(false), expires = useRef<number>(0), proofRef = useRef('');
  const releaseProof = () => {
    const token = proofRef.current; proofRef.current = '';
    if (token) void api.watchlistRequest('/admin/watchlist/lock', { method: 'POST', body: {}, proof: token }).catch(() => {});
  };
  const clear = () => { releaseProof(); sequence.current++; setProof(''); setPassword(''); setCode(''); setItems([]); setOverview(null); setSelected(null); setDraft(null); setExternal(false); setNote(''); setExternalMessage(''); setExternalReference(''); setBulkOpen(false); setBulkResult(null); setArchiveOpen(false); };
  useEffect(() => {
    alive.current = true;
    api.watchlistRequest<typeof lock>('/admin/watchlist/lock').then(r => alive.current && setLock(r)).catch(e => alive.current && setError(e.message));
    const gracePeriod = 15 * 60 * 1000;
    let hiddenAt: number | null = document.hidden ? Date.now() : null;
    let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
    const hidden = () => {
      if (hiddenTimer) clearTimeout(hiddenTimer);
      if (document.hidden) {
        hiddenAt ??= Date.now();
        hiddenTimer = setTimeout(clear, Math.max(0, gracePeriod - (Date.now() - hiddenAt)));
      } else {
        // В фоне браузер может приостановить таймер — проверяем срок при возврате.
        if (hiddenAt !== null && Date.now() - hiddenAt >= gracePeriod) clear();
        hiddenAt = null;
        if (proofRef.current && Date.now() >= expires.current) clear();
      }
    };
    hidden();
    document.addEventListener('visibilitychange', hidden);
    return () => { alive.current = false; sequence.current++; if (hiddenTimer) clearTimeout(hiddenTimer); releaseProof(); document.removeEventListener('visibilitychange', hidden); };
  }, []);
  useEffect(() => {
    if (!proof) return;
    const timer = setTimeout(clear, Math.max(0, expires.current - Date.now()));
    return () => clearTimeout(timer);
  }, [proof]);
  const request = async (path: string, body?: any, token = proof) => {
    try { return await api.watchlistRequest(`/admin/watchlist${path}`, { method: body === undefined ? 'GET' : 'POST', body, proof: token }); }
    catch (e: any) { if (e.status === 403 && e.message.includes('Подтвердите административный вход')) clear(); throw e; }
  };
  const load = async (token = proof, nextTab = tab, nextFilter = filter, nextOffset = offset, entryId = target) => {
    if (!alive.current || document.hidden) return;
    const seq = ++sequence.current;
    setLoading(true); setItems([]); setError(null);
    try {
      const search = entryId ? (/^[a-f0-9-]{36}$/.test(entryId) ? `&id=${encodeURIComponent(entryId)}` : `&name=${encodeURIComponent(entryId)}`) : '';
      const [o, list] = await Promise.all([request('/overview', undefined, token), ['settings'].includes(nextTab) ? Promise.resolve(null) : request(`/${nextTab}?offset=${nextOffset}${['events', 'contributors'].includes(nextTab) ? '' : `&status=${encodeURIComponent(nextFilter)}`}${nextTab === 'entries' ? search : ''}`, undefined, token)]);
      if (!alive.current || seq !== sequence.current) return;
      setOverview(o); setDraft(o.settings); setSettingsReason(''); setItems(list?.items || []); setHasMore(!!list?.hasMore);
    } finally { if (alive.current && seq === sequence.current) setLoading(false); }
  };
  const run = async (fn: () => Promise<void>) => {
    if (actionLock.current) return;
    actionLock.current = true; setBusy(true); setError(null);
    try { await fn(); } catch (e: any) { if (alive.current) setError(e.message); }
    finally { actionLock.current = false; if (alive.current) setBusy(false); }
  };
  const change = (nextTab: Tab, nextFilter?: string) => {
    const value = nextFilter || ({ entries: 'pending', contributors: '', appeals: 'new', access: 'requested', settings: '', events: '' }[nextTab]);
    setTab(nextTab); setFilter(value); setOffset(0); setTarget(''); setSelected(null);
    void run(() => load(proof, nextTab, value, 0, ''));
  };
  const open = (item: any) => {
    const newAccess = tab === 'access' && item.status === 'requested';
    setSelected(item); setNote(''); setVerified(false);
    setCanSearch(newAccess || (item.canSearch ?? true));
    setCanSubmit(newAccess || (item.canSubmit ?? true));
    setPilot(!!item.pilot);
    setAction(tab === 'access' ? (newAccess ? 'granted' : item.status) : tab === 'appeals' ? 'reviewing' : entryActions[item.status]?.[0]?.id || '');
  };
  const decide = async () => {
    if (!selected) return;
    if (action === 'publish' && !await appConfirm(`Опубликовать ФИО, ${selected.birthDate ? 'полную дату рождения' : 'год рождения'} и причину для допущенных участников? Для «Другой причины» будет показано её описание. Подтверждение основания проверено отдельно.`)) return;
    if (tab === 'access') await request(`/access/${encodeURIComponent(selected.userId)}`, { version: selected.version, status: action, canSearch, canSubmit, pilot, reason: note });
    else if (tab === 'appeals') await request(`/appeals/${selected.id}/decision`, { version: selected.version, status: action === 'reviewing' ? 'reviewing' : 'resolved', outcome: action === 'reviewing' ? null : action, response: note, identityVerified: verified });
    else await request(`/entries/${selected.id}/decision`, { version: selected.version, action, note, basisVerified: verified, shownVersion: WATCHLIST_POLICY_VERSION });
    setSelected(null); await load();
  };
  const deleteSelected = async () => {
    if (!selected || !await appConfirm('Удалить запись из чёрного списка? ФИО, причина и описание публикации будут удалены. Клиент и договоры сохранятся.')) return;
    await request(`/entries/${selected.id}/delete`, { version: selected.version, confirmed: true });
    setSelected(null); await load();
  };
  const entryActions: Record<string, { id: string; label: string }[]> = {
    pending: [{ id: 'publish', label: 'Опубликовать' }, { id: 'needs_info', label: 'Запросить сведения' }, { id: 'reject', label: 'Отклонить' }],
    needs_info: [{ id: 'reject', label: 'Отклонить' }], published: [{ id: 'hide', label: 'Скрыть на время проверки' }, { id: 'terminate', label: 'Прекратить публикацию' }],
    hidden: [{ id: 'publish', label: 'Вернуть после проверки' }, { id: 'terminate', label: 'Прекратить публикацию' }], expired: [{ id: 'terminate', label: 'Прекратить публикацию' }],
  };
  const availableEntryActions = selected ? (entryActions[selected.status] || []).filter(item => !selected.adminImport || item.id !== 'needs_info') : [];
  return <div className="space-y-5 text-slate-900 dark:text-white">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-bold">Чёрный список</h2><p className="text-sm text-slate-500 dark:text-slate-400">Заявки, обращения и доступ участников</p></div>{proof && <button className={wlSecondary} onClick={() => run(async () => { await request('/lock', {}); clear(); })}>Закрыть доступ</button>}</div>
    <WatchlistError message={error} />
    {!proof ? <form className={`${wlCard} max-w-lg space-y-4`} onSubmit={e => { e.preventDefault(); run(async () => {
      const seq = sequence.current;
      const result = await request('/unlock', { password, code }, '');
      if (!alive.current || document.hidden || seq !== sequence.current) return;
      setPassword(''); setCode(''); expires.current = new Date(result.expiresAt).getTime(); proofRef.current = result.proof; setProof(result.proof); await load(result.proof);
    }); }}><h3 className="font-bold">Подтвердите вход</h3><p className="text-sm text-slate-500">Пароль и код из приложения-аутентификатора. Доступ действует 8 часов. При сворачивании можно вернуться в течение 15 минут. Выход из раздела закрывает доступ.</p>
      {lock && !lock.configured ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">Сначала настройте второй фактор общего списка на сервере. Инструкция: docs/client-watchlist-operations.md.</p> : <>
        <WatchlistField label="Пароль администратора"><input type="password" autoComplete="current-password" className={wlInput} value={password} onChange={e => setPassword(e.target.value)} maxLength={200} required /></WatchlistField>
        <WatchlistField label="Одноразовый код"><input className={wlInput} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} pattern="[0-9]{6}" required /></WatchlistField>
        <button className={wlButton} disabled={busy || !lock || code.length !== 6 || !password}>{busy ? 'Проверяем…' : 'Открыть управление'}</button>
      </>}
      {lock && !lock.encryptionReady && <p className="text-sm text-slate-500">Ключи шифрования ещё не настроены. Общий поиск останется выключен.</p>}
    </form> : <>
      {overview && <section className={`${wlCard} flex flex-wrap items-center justify-between gap-4`} aria-label="Одобренные записи в чёрном списке">
        <button type="button" disabled={busy} className="flex items-center gap-3 text-left" onClick={() => change('entries', 'published')}>
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-300"><ShieldCheck size={24} aria-hidden="true" /></span>
          <span><span className="block text-xs font-medium text-slate-500 dark:text-slate-400">Одобрено в ЧС</span><span className="block text-3xl font-bold tracking-tight tabular-nums">{overview.counts.published?.toLocaleString('ru-RU') ?? '—'}</span><span className="block text-xs text-slate-500 dark:text-slate-400">Действующие публикации</span></span>
        </button>
        <button type="button" disabled={busy} className={`${wlSecondary} inline-flex items-center gap-2`} onClick={() => change('contributors')}><Users size={16} aria-hidden="true" />Кто добавил<ChevronRight size={16} aria-hidden="true" /></button>
      </section>}
      {overview && <div className="grid grid-cols-3 gap-2 sm:gap-3">{[
        { label: 'Заявки на доступ', count: overview.counts.access, tab: 'access' as Tab }, { label: 'На проверке', count: overview.counts.pending, tab: 'entries' as Tab },
        { label: 'Обращения', count: overview.counts.appeals, tab: 'appeals' as Tab },
      ].map(c => <button key={c.label} disabled={busy} className="min-w-0 rounded-2xl border border-slate-200 bg-white p-3 text-left dark:border-slate-700 dark:bg-slate-900 sm:p-4" onClick={() => change(c.tab)}><span className="block text-[10px] text-slate-500 dark:text-slate-400 sm:text-xs">{c.label}</span><span className="mt-1 block text-xl font-bold tabular-nums sm:text-2xl">{c.count.toLocaleString('ru-RU')}</span></button>)}</div>}
      <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Управление общим списком">{(Object.keys(labels) as Tab[]).map(t => <button role="tab" aria-selected={tab === t} disabled={busy} className={`shrink-0 ${tab === t ? wlButton : wlSecondary}`} key={t} onClick={() => change(t)}>{labels[t]}</button>)}</div>
      {tab !== 'settings' && tab !== 'events' && tab !== 'contributors' && <div className="flex flex-wrap items-center gap-2"><select aria-label="Статус записей" className={`${wlInput} max-w-xs`} disabled={busy} value={filter} onChange={e => change(tab, e.target.value)}>
        {(tab === 'entries' ? ['pending', 'needs_info', 'published', 'hidden', 'rejected', 'withdrawn', 'terminated', 'expired', 'deleted'] : tab === 'access' ? ['requested', 'granted', 'rejected', 'revoked'] : ['new', 'reviewing', 'resolved']).map(k => <option key={k} value={k}>{WATCHLIST_STATUS[k] || ({ new: 'Новые', reviewing: 'Рассматриваются', resolved: 'Рассмотрены' }[k])}</option>)}
      </select><button className={wlSecondary} disabled={busy} onClick={() => run(() => load())}>Обновить</button>{tab === 'appeals' && <button className={wlSecondary} onClick={() => { setExternal(true); setExternalId(''); setExternalMessage(''); setExternalReference(''); }}>Обращение из почты</button>}</div>}
      {tab === 'entries' && <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); setOffset(0); run(() => load(proof, tab, filter, 0, target.trim())); }}><input aria-label="ФИО или идентификатор записи" className={`${wlInput} min-w-0 flex-1`} value={target} maxLength={200} onChange={e => setTarget(e.target.value)} placeholder="Полное ФИО или идентификатор записи" /><button className={wlSecondary} disabled={busy}>Найти</button></form>}
      {tab === 'entries' && <>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={`${wlSecondary} inline-flex items-center gap-2`} disabled={busy || !overview?.protection.encryptionReady || overview.settings.submissionsPaused}
            onClick={() => { setBulkResult(null); setBulkOpen(true); }}><ListPlus size={18} aria-hidden="true" />Добавить списком</button>
          <button type="button" className={`${wlSecondary} inline-flex items-center gap-2`} disabled={busy || !overview?.protection.encryptionReady}
            onClick={() => setArchiveOpen(true)}><FileUp size={18} aria-hidden="true" />Импорт из Telegram</button>
        </div>
        {bulkResult && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">
          Опубликовано {bulkResult.published} · На проверку {bulkResult.pending} · Пропущено {bulkResult.skipped}
        </p>}
      </>}
      {tab === 'contributors' && <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold">Кто добавил записи</h3><p className="mt-1 max-w-lg text-xs leading-relaxed text-slate-500 dark:text-slate-400">Добавлено — записи автора без удалённых и отозванных. Одобрено — действующие публикации. Загрузки администратора также учтены.</p></div><button className={wlSecondary} disabled={busy || loading} onClick={() => run(() => load())}>Обновить</button></div>}
      {loading && <p role="status" className="py-8 text-center text-slate-500">Загружаем…</p>}
      {!loading && tab !== 'settings' && !items.length && <p className={`${wlCard} text-sm text-slate-500`}>В этом разделе записей пока нет.</p>}
      {!loading && tab === 'contributors' && items.length > 0 && <div className={`${wlCard} overflow-hidden`}><table className="w-full table-fixed text-left text-sm"><thead><tr className="border-b border-slate-100 text-[10px] text-slate-500 dark:border-slate-700 dark:text-slate-400 sm:text-xs"><th className="pb-3 pr-2 font-medium" scope="col">Автор</th><th className="w-[68px] pb-3 text-right font-medium sm:w-24" scope="col">Добавлено</th><th className="w-[68px] pb-3 text-right font-medium sm:w-24" scope="col">Одобрено</th></tr></thead><tbody>{items.map(item => <tr key={item.userId} className="border-b border-slate-100 last:border-0 dark:border-slate-700/70"><td className="min-w-0 py-4 pr-2"><p className="break-words font-semibold">{item.name || 'Без имени'}</p><p className="mt-1 break-all text-[11px] text-slate-500 dark:text-slate-400">{item.email || 'Почта не указана'}</p></td><td className="py-4 text-right font-semibold tabular-nums">{item.added.toLocaleString('ru-RU')}</td><td className="py-4 text-right font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{item.published.toLocaleString('ru-RU')}</td></tr>)}</tbody></table></div>}
      {!loading && tab !== 'settings' && tab !== 'contributors' && <div className="space-y-3">{items.map(item => tab === 'events' ? <div key={item.id} className={`${wlCard} text-sm space-y-1`}><p className="font-semibold">{EVENT_NAMES[item.action] || item.action}</p><p className="text-xs text-slate-500">{watchlistDateTime(item.createdAt)}</p><p className="text-xs text-slate-400 break-all">Пользователь: {item.actorId || '—'}{item.targetId ? ` · Запись: ${item.targetId}` : ''}</p></div> :
        <button key={item.id || item.userId} className={`${wlCard} w-full text-left space-y-2`} onClick={() => open(item)}><p className="font-semibold break-words">{tab === 'access' ? item.name : tab === 'appeals' ? (item.entry?.name || 'Публикация') : item.name}</p>
          <p className="text-sm text-slate-500 break-words">{tab === 'access' ? item.email : tab === 'appeals' ? (item.channel === 'external' ? 'Обращение клиента из почты' : item.reporterEmail) : `${watchlistBirthDateLabel(item)} · ${item.ownerEmail}`}</p>
          <p className="text-xs text-slate-400">{WATCHLIST_STATUS[item.status] || ({ new: 'Новое обращение', reviewing: 'Рассматривается', resolved: 'Рассмотрено' }[item.status])} · {item.status === 'published' && item.publishedAt ? watchlistDateTime(item.publishedAt) : watchlistDate(item.createdAt || item.requestedAt)}</p>
        </button>)}</div>}
      {tab !== 'settings' && (offset > 0 || hasMore) && <div className="flex gap-2"><button disabled={busy || offset === 0} className={wlSecondary} onClick={() => { const n = Math.max(0, offset - 20); setOffset(n); run(() => load(proof, tab, filter, n)); }}>Назад</button><button disabled={busy || !hasMore} className={wlSecondary} onClick={() => { const n = offset + 20; setOffset(n); run(() => load(proof, tab, filter, n)); }}>Далее</button></div>}
      {tab === 'settings' && draft && <form className="space-y-4" onSubmit={e => { e.preventDefault(); run(async () => {
        if (!await appConfirm(draft.mode === 'off' ? 'Сохранить настройки общего списка?' : 'Сохранить настройки допуска? Убедитесь, что основание и документы проверены.')) return;
        await request('/settings', { ...draft, reason: settingsReason }); await load();
      }); }}><section className={`${wlCard} space-y-4`}><h3 className="font-bold">Запуск и ограничения</h3>
        <WatchlistField label="Режим"><select className={wlInput} value={draft.mode} onChange={e => setDraft({ ...draft, mode: e.target.value })}><option value="off">Выключено</option><option value="pilot">Только допущенные к пилоту</option><option value="on">Допущенные участники</option></select></WatchlistField>
        <label className="flex gap-3 text-sm"><input type="checkbox" checked={draft.searchPaused} onChange={e => setDraft({ ...draft, searchPaused: e.target.checked })} />Приостановить общий поиск</label>
        <label className="flex gap-3 text-sm"><input type="checkbox" checked={draft.submissionsPaused} onChange={e => setDraft({ ...draft, submissionsPaused: e.target.checked })} />Приостановить новые заявки</label>
        <p className="text-xs text-slate-500">Отзыв публикаций и рассмотрение обращений остаются доступны.</p>
        <label className="flex gap-3 text-sm"><input type="checkbox" checked={!!draft.autoPublish} onChange={e => setDraft({ ...draft, autoPublish: e.target.checked })} />Публиковать новые записи автоматически</label>
        <p className="text-xs text-slate-500 dark:text-slate-400">Новые записи участников с правом отправки публикуются сразу. Уже поданные заявки и записи с замечаниями проходят ручную проверку.</p>
        {draft.autoPublish && (draft.mode === 'off' || !draft.legalReady || draft.submissionsPaused) && (
          <p className="text-xs text-amber-700 dark:text-amber-300">Автопубликация не действует: {draft.mode === 'off' ? 'общий режим выключен.' : !draft.legalReady ? 'проверка оснований не подтверждена.' : 'приём записей приостановлен.'}</p>
        )}
        <WatchlistField label="Поисков в час на пользователя"><input type="number" min={1} max={100} className={wlInput} value={draft.searchLimit} onChange={e => setDraft({ ...draft, searchLimit: Number(e.target.value) })} required /></WatchlistField>
        <label className="flex gap-3 text-sm"><input type="checkbox" checked={!!draft.publicationUntilRemoved} onChange={e => setDraft({ ...draft, publicationUntilRemoved: e.target.checked })} />Публиковать до удаления</label>
        {draft.publicationUntilRemoved ? <p className="text-xs text-slate-500 dark:text-slate-400">Без автоматического снятия через 90 дней. Действующие публикации тоже продлеваются; отозванные и истёкшие не возвращаются.</p>
          : <WatchlistField label="Срок новой публикации, дней"><input type="number" min={7} max={90} className={wlInput} value={draft.publicationDays} onChange={e => setDraft({ ...draft, publicationDays: Number(e.target.value) })} required /></WatchlistField>}
      </section><section className={`${wlCard} space-y-4`}><h3 className="font-bold">Основание и правила</h3><p className="text-sm text-slate-500">Версия: {overview.policyVersion}. Галочка участника не заменяет согласия его клиента. Перед включением нужны проверенное основание передачи и согласованные документы.</p>
        <label className="flex gap-3 text-sm"><input type="checkbox" checked={draft.legalReady} onChange={e => setDraft({ ...draft, legalReady: e.target.checked })} />Основание, круг получателей и документы проверены</label>
        <WatchlistField label="Документ, дата и результат проверки"><textarea className={wlInput} maxLength={1500} minLength={20} rows={4} required={draft.legalReady} value={draft.legalReference} onChange={e => setDraft({ ...draft, legalReference: e.target.value })} /></WatchlistField>
      </section><section className={`${wlCard} space-y-2 text-sm`}><h3 className="font-bold">Защита</h3><p>Шифрование: {overview.protection.encryptionReady ? `настроено · ключ ${overview.protection.keyVersion}` : 'не настроено'}</p><p>Журнал отзыва: {overview.protection.revocationsReady ? 'подключён' : 'недоступен · общий поиск закрыт'}</p><p>Второй фактор: вход подтверждён</p><p>Восстановление резервной копии: не подтверждено для этого сервера</p><p className="text-xs text-slate-500">Ключи и паспорта в панели не показываются. Настройка ключей не подтверждает безопасность всего сервера.</p></section>
        <WatchlistField label="Причина изменения"><input className={wlInput} value={settingsReason} minLength={5} maxLength={500} required onChange={e => setSettingsReason(e.target.value)} /></WatchlistField><button className={wlButton} disabled={busy || settingsReason.trim().length < 5}>Сохранить настройки</button>
      </form>}
    </>}
    {proof && selected && <GlassSheet title={tab === 'access' ? 'Доступ участника' : tab === 'appeals' ? 'Обращение' : 'Проверка записи'} onClose={() => setSelected(null)} confirmClose={() => !busy}><div className="space-y-4 p-4"><WatchlistError message={error} />
      <h3 className="text-lg font-bold break-words">{selected.name || selected.entry?.name}</h3>
      <p className="text-sm text-slate-500 break-words">{selected.ownerEmail || selected.email || selected.reporterEmail}</p>
      {tab === 'entries' && <div className="space-y-3 text-sm"><p>{watchlistBirthDateLabel(selected)} · {WATCHLIST_STATUS[selected.status]}</p>
        {selected.status === 'published' && selected.publishedAt && <p>{watchlistDateTime(selected.publishedAt)}</p>}
        {selected.subjectKind === 'guarantor' && <p className="font-medium">Поручитель по договору</p>}
        {selected.adminImport && <p className="text-slate-500 dark:text-slate-400">Добавлено администратором</p>}
        {selected.telegramSource && <p className="break-words">Источник: {selected.telegramSource.source} · {watchlistDateTime(selected.telegramSource.publishedAt)}{selected.telegramSource.dateFromImport && ' (дата импорта)'}</p>}
        {selected.status === 'published' && selected.publicationMode === 'auto' && <p className="text-indigo-600 dark:text-indigo-300">Опубликовано автоматически</p>}
        <p>Причина: {WATCHLIST_REASONS[selected.reason] || '—'}</p>{selected.reasonDetails && <p className="whitespace-pre-wrap break-words">{selected.reasonDetails}</p>}{selected.response && <p className="whitespace-pre-wrap break-words">Ответ автора: {selected.response}</p>}{selected.basis && <p>Основание: {WATCHLIST_BASES[selected.basis] || '—'}</p>}{selected.evidence && <p className="whitespace-pre-wrap break-words">{selected.evidence}</p>}{selected.note && <p className="whitespace-pre-wrap break-words">{selected.note}</p>}{selected.decision && <p className="whitespace-pre-wrap break-words">Предыдущее решение: {selected.decision}</p>}<p className="text-xs text-slate-400 break-all">Запись: {selected.id}</p></div>}
      {tab === 'appeals' && <div className="space-y-3 text-sm"><p className="whitespace-pre-wrap break-words">{selected.message}</p>{selected.reference && <p className="whitespace-pre-wrap break-words">Источник: {selected.reference}</p>}{selected.response && <p className="whitespace-pre-wrap break-words">Ответ: {selected.response}</p>}
        {selected.entry?.status === 'published' && <button className={wlSecondary} disabled={busy} onClick={() => run(async () => { await request(`/entries/${selected.entryId}/decision`, { version: selected.entry.version, action: 'hide', note: 'Временное скрытие на период рассмотрения обращения' }); setSelected(null); await load(); })}>Скрыть запись на время проверки</button>}
      </div>}
      {tab === 'access' && <div className="space-y-3 text-sm">{[{ key: 'search', label: 'Разрешить поиск', value: canSearch, setter: setCanSearch }, { key: 'submit', label: 'Разрешить отправку записей', value: canSubmit, setter: setCanSubmit }, { key: 'pilot', label: 'Допустить к пилоту', value: pilot, setter: setPilot }].map(t => <label key={t.key} className="flex gap-3"><input type="checkbox" checked={t.value} onChange={e => t.setter(e.target.checked)} />{t.label}</label>)}</div>}
      {(tab === 'access' || (tab === 'appeals' && selected.status !== 'resolved') || (tab === 'entries' && availableEntryActions.length > 0)) && <>
        <WatchlistField label="Решение"><select className={wlInput} value={action} onChange={e => setAction(e.target.value)}>
          {(tab === 'access' ? [{ id: 'granted', label: 'Предоставить / сохранить доступ' }, { id: 'rejected', label: 'Отказать' }, { id: 'revoked', label: 'Отозвать доступ' }] : tab === 'appeals' ? [{ id: 'reviewing', label: 'Взять в работу' }, { id: 'publication_stopped', label: 'Завершить и прекратить публикацию' }, { id: 'author_correction', label: 'Завершить: исправлено автором' }, { id: 'not_confirmed', label: 'Завершить: ошибка не подтверждена' }] : availableEntryActions).map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select></WatchlistField>
        {((tab === 'entries' && action === 'publish') || tab === 'appeals') && <label className="flex gap-3 text-sm"><input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} /><span>{tab === 'appeals' ? 'Личность заявителя проверена по установленной процедуре' : 'Основание передачи, допустимые данные и круг получателей проверены'}</span></label>}
        <WatchlistField label={tab === 'appeals' ? 'Ответ и результат проверки' : 'Пояснение решения'}><textarea className={wlInput} rows={4} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} /></WatchlistField>
        <button className={`${wlButton} w-full`} disabled={busy || note.trim().length < (tab === 'appeals' ? 10 : 5) || (tab === 'entries' && action === 'publish' && !verified)} onClick={() => run(decide)}>Сохранить решение</button>
      </>}
      {tab === 'entries' && selected.status !== 'deleted' && <button className="w-full rounded-xl bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-600 transition active:scale-[.98] disabled:opacity-50 dark:bg-red-950/40 dark:text-red-300" disabled={busy} onClick={() => run(deleteSelected)}>Удалить запись</button>}
    </div></GlassSheet>}
    {proof && bulkOpen && <WatchlistBulkImportSheet userId={userId} request={request} onClose={() => setBulkOpen(false)} onSaved={result => {
      setBulkOpen(false); setBulkResult(result); change('entries', result.published ? 'published' : 'pending');
    }} />}
    {proof && archiveOpen && <WatchlistArchiveSheet userId={userId} request={request} onClose={() => setArchiveOpen(false)} onSubmitted={() => change('entries', 'pending')} />}
    {proof && external && <GlassSheet title="Обращение клиента из почты" onClose={() => setExternal(false)} confirmClose={() => !busy}><div className="space-y-4 p-4"><WatchlistError message={error} /><p className="text-sm text-slate-500">Для обращения человека без аккаунта. Паспорт и полный адрес сюда не копируйте.</p>
      <WatchlistField label="Идентификатор публикации"><input className={wlInput} maxLength={36} value={externalId} onChange={e => setExternalId(e.target.value.trim())} /></WatchlistField>
      <WatchlistField label="Номер обращения и дата"><input className={wlInput} maxLength={500} value={externalReference} onChange={e => setExternalReference(e.target.value)} /></WatchlistField>
      <WatchlistField label="Суть обращения"><textarea className={wlInput} rows={5} maxLength={1500} value={externalMessage} onChange={e => setExternalMessage(e.target.value)} /></WatchlistField>
      <button className={wlButton} disabled={busy || externalId.length !== 36 || externalReference.trim().length < 10 || externalMessage.trim().length < 15} onClick={() => run(async () => { await request('/appeals', { entryId: externalId, message: externalMessage, reference: externalReference }); setExternal(false); setExternalMessage(''); setExternalReference(''); await load(); })}>Зарегистрировать обращение</button>
    </div></GlassSheet>}
  </div>;
};
export default AdminClientWatchlist;
