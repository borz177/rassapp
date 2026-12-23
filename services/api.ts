import {clearAgentCache} from '../src/agentPrivacy';
import type { AuditReport, AuditSource, AccountingAuditRequest } from '../src/accountingAudit';
import { CalculatorCategory, DownDiscount, User, Sale, Customer, Product, Expense, Account, Investor, Partnership, SubscriptionPlan, AppSettings, WhatsAppSettings, AppNotification, BackupSettings, BackupFrequency, PlanLimits, PartnerRow, PartnerSummary, AdminPayment, PLAN_CONTRACT_LIMITS, ApiKeyInfo, ApiKeyCreated, ApiKeyScope, OAuthConnection, OAuthClientInfo, OAuthClientCreated} from "../types";
import { offlineStorage, sessionOwnerId } from "./offlineStorage";
import { withTimeout } from '../src/timeout';
import { NO_CONNECTION_TEXT, SLOW_CONNECTION_TEXT } from '../src/friendlyError';
import { postJson, mayBeLostRegistration } from '../src/authRequest';
import { mergeInvestor } from '../src/syncMerge';
import { contractsTowardLimit, contractLimitOf, COUNTS_ALL_CONTRACTS } from '../src/contractLimit';
import { isBundledApp, SERVER_ORIGIN } from '../src/platform';
import { WATCHLIST_CUSTOMER_SAVED, type WatchlistSubmissionInput, type WatchlistSubmissionResult } from '../src/watchlist';

export interface AIConversationFocus {
  name: string;
  product?: string;
  contractId?: string;
  customerId?: string;
}

// ── Отложенные сохранения инвесторов: от какой версии сделано изменение ─────────
// Инвестор уходит на сервер целиком. Если сохранение отложено (нет связи), а
// инвестора тем временем поменяли с другого устройства, прежняя версия затёрла бы
// эти изменения. Поэтому в очередь кладём и исходную версию (base) — последнюю,
// что подтвердил сервер этому устройству, а если перед ней в очереди уже есть
// отложенное сохранение этого инвестора — его. При отправке применяется только
// разница (см. mergeInvestor в src/syncMerge.ts).
const MERGED_COLLECTIONS = new Set(['investors']);
const requireSyncedAccountingAudit = async () => {
  const owner = sessionOwnerId();
  const queue = await offlineStorage.getQueue();
  if (queue.some(item => !item.ownerId || item.ownerId === owner))
    throw new Error('Есть несинхронизированные изменения. Дождитесь синхронизации и повторите проверку.');
};
const serverKnown = new Map<string, any>();
const knownKey = (collection: string, id: string) => `${collection}:${id}`;
const rememberServer = (collection: string, item: any) => {
  if (MERGED_COLLECTIONS.has(collection) && item?.id) serverKnown.set(knownKey(collection, item.id), JSON.parse(JSON.stringify(item)));
};

const queueSave = async (collection: string, item: any, intent?: { kind: string; label?: string }) => {
  let base: any;
  if (MERGED_COLLECTIONS.has(collection) && item?.id) {
    const queue = await offlineStorage.getQueue().catch(() => [] as any[]);
    const earlier = [...queue].reverse().find((q: any) => q.type === 'saveItem' && q.collection === collection && q.payload?.id === item.id);
    base = earlier ? earlier.payload : serverKnown.get(knownKey(collection, item.id));
    if (base === undefined) {
      const cached = await offlineStorage.getCache('all_data').catch(() => null);
      base = (cached?.[collection] || []).find((i: any) => i.id === item.id);
    }
  }
  await offlineStorage.addToQueue({
    type: 'saveItem',
    collection,
    payload: item,
    ...(collection==='customerRecords'?{ownerId:item.createdByUserId}:{}),
    intent,
    ...(base !== undefined ? { base } : {}),
  } as any);
};

// ── Порядок записей одной и той же записи ───────────────────────────────────────
// Договор и платёж уходят на сервер целиком, и сервер хранит последнюю пришедшую
// версию. Раньше отложенная версия могла приехать ПОСЛЕ более новой:
//   платёж 1 — связь плохая, договор ушёл в очередь;
//   связь вернулась, платёж 2 — договор (с обоими платежами) ушёл сразу;
//   очередь догнала — и записала поверх версию только с платежом 1.
// Платёж 2 пропадал с экрана при следующем обновлении, и его вносили заново.
// Отсюда три правила:
//   — записи одного объекта идут строго по очереди (writeChains);
//   — пока в очереди есть неотправленная версия объекта, новая встаёт за ней,
//     а не обгоняет её напрямую;
//   — дошла новая версия — старые версии того же объекта из очереди убираются:
//     они уже целиком в ней (интерфейс собирает новую версию поверх старой).
// ── Снимок данных на устройстве (all_data) ──────────────────────────────────────
// Снимок пишется при каждой загрузке с сервера. Раньше записи, дошедшие ПОСЛЕ
// загрузки, в нём не появлялись: при обрыве связи fetchAllData отдавал этот
// старый снимок, и только что внесённый платёж пропадал с экрана до следующей
// удачной загрузки. Теперь дошедшая запись сразу попадает и в снимок, а сами
// изменения снимка идут строго по очереди — иначе две записи подряд затирали бы
// друг друга при чтении-изменении-записи.
let snapshotChain: Promise<unknown> = Promise.resolve();
const withSnapshot = (fn: () => Promise<void>): Promise<void> => {
  const run = snapshotChain.catch(() => {}).then(fn);
  snapshotChain = run;
  return run.catch(() => {});
};
/** Последние дошедшие записи: накладываются на снимок, собранный сервером раньше них */
const deliveredWrites: { collection: string; id: string; item: any | null; at: number; poolAccountId?: string; poolRevision?: number }[] = [];
let deliveredSellerSignature:{ownerId:string;signature:AppSettings['sellerSignature'];revision:number;at:number}|null=null;
const noteDelivered = (collection: string, id: string, item: any | null, poolMeta?: {poolAccountId:string;poolRevision:number}) => {
  const now = Date.now();
  deliveredWrites.push({ collection, id, item, at: now, ...poolMeta });
  while (deliveredWrites.length && now - deliveredWrites[0].at > 120000) deliveredWrites.shift();
  void withSnapshot(async () => {
    const data = await offlineStorage.getCache('all_data').catch(() => null);
    if (!data || !Array.isArray(data[collection])) return;
    if(poolMeta&&(data.accounts||[]).some((a:any)=>a.id===poolMeta.poolAccountId&&(a.poolAccounting?.revision||0)>poolMeta.poolRevision))return;
    const list = (data[collection] as any[]).filter(i => i?.id !== id);
    data[collection] = item ? [item, ...list] : list;
    await offlineStorage.setCache('all_data', data);
  });
};
const applyDelivered = (data: any, since: number) => {
  const signature=deliveredSellerSignature;
  if(signature&&signature.ownerId===sessionOwnerId()&&signature.at>=since&&data.settings&&(data.settings.sellerSignatureRevision||0)<signature.revision)
    Object.assign(data.settings,{sellerSignature:signature.signature,sellerSignatureRevision:signature.revision,sellerSignatureOwnerId:signature.ownerId});
  for (const w of deliveredWrites) {
    if (w.at < since || !Array.isArray(data?.[w.collection])) continue;
    if(w.poolAccountId&&(data.accounts||[]).some((a:any)=>a.id===w.poolAccountId&&(a.poolAccounting?.revision||0)>(w.poolRevision||0)))continue;
    const existing=data[w.collection].find((i:any)=>i.id===w.id);
    if(w.item?.poolRevision&&existing?.poolRevision>w.item.poolRevision)continue;
    const list = (data[w.collection] as any[]).filter(i => i?.id !== w.id);
    data[w.collection] = w.item ? [w.item, ...list] : list;
  }
};

const writeChains = new Map<string, Promise<unknown>>();
const serializeWrite = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
  const prev = writeChains.get(key) || Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  writeChains.set(key, run);
  run.catch(() => {}).finally(() => { if (writeChains.get(key) === run) writeChains.delete(key); });
  return run;
};
const recordIdOf = (q: any): string | undefined => q?.payload?.id ?? q?.itemId;

/** В очереди ждёт отправки версия этого объекта (отвергнутые сервером — не в счёт) */
const hasPendingFor = async (collection: string, id: string): Promise<boolean> => {
  const queue = await offlineStorage.getQueue().catch(() => [] as any[]);
  return queue.some((q: any) => !q.failed && q.collection === collection && recordIdOf(q) === id);
};

/** Дошла версия объекта — более ранние сохранения его из очереди больше не нужны */
const dropSupersededSaves = async (collection: string, id: string, before: number, exceptId?: string) => {
  const queue = await offlineStorage.getQueue().catch(() => [] as any[]);
  for (const q of queue as any[]) {
    if (q.id !== exceptId && q.type === 'saveItem' && q.collection === collection
        && q.payload?.id === id && q.timestamp <= before) {
      await offlineStorage.removeFromQueue(q.id).catch(() => {});
    }
  }
};

// Запись встала в очередь при живой связи (за более ранней версией) — отправляем
// очередь сразу, а не через пять минут. Шла синхронизация — она повторится.
let resyncRequested = false;
const kickSync = () => { setTimeout(() => { api.sync().catch(() => {}); }, 0); };

/**
 * Сервер ответил, но исход записи неизвестен или отказ временный: 5xx (сервер
 * перезапускается, упал после записи), 408/429, вместо JSON — страница
 * провайдера или обрезанный ответ при смене сети. Такая запись не отвергнута —
 * её надо повторить, а не откатывать на экране: при откате человек вносил
 * операцию ещё раз, а первая, уже записанная, потом появлялась — и выходил дубль.
 * Повтор безопасен: запись идёт с тем же id и просто перезаписывается.
 */
const transientError = (message: string) => Object.assign(new Error(message), { isTransient: true });
const isRetryableStatus = (status: number) => status >= 500 || status === 408 || status === 429;

// Helper to determine the API URL dynamically
const getBaseUrl = () => {
    // iOS-приложение: интерфейс внутри него, сервер — отдельно (см. src/platform.ts)
    if (isBundledApp()) return `${SERVER_ORIGIN}/api`;

    const { hostname, protocol } = window.location;

    // Локальная разработка. VITE_API_URL — если порт 5000 занят (на Mac его
    // держит приёмник AirPlay), сервер запускают на другом.
    if (import.meta.env.DEV && import.meta.env.VITE_API_URL) return import.meta.env.VITE_API_URL;
    if (hostname === 'localhost' || hostname.startsWith('192.168.')) {
        return `${protocol}//${hostname === 'localhost' ? '127.0.0.1' : hostname}:5000/api`;
    }

    // Продакшен: используем тот же домен и протокол, без порта
    return '/api';
};

export const API_URL = getBaseUrl();

// База для путей ВНЕ /api — например /uploads/documents/... Локально бэкенд живёт на
// отдельном порту, в проде это тот же origin, что и фронтенд.
const getOrigin = () => (API_URL === '/api' ? '' : API_URL.replace(/\/api$/, ''));

const getAuthHeader = () => {
    const token = localStorage.getItem('token');
    return token ? { 'x-auth-token': token, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
};

/**
 * Связь только что оборвалась — не ждём таймаут на каждой следующей записи.
 *
 * Одна операция в интерфейсе почти никогда не одна запись: чек магазина — это
 * сам чек плюс движение и остаток на каждую позицию, договор — договор, расход
 * закупа и отгрузка. На зависшей связи каждая из них честно выжидала свои
 * восемь секунд, и корзина из пяти позиций держала кассира полторы минуты с
 * заблокированной кнопкой. Поведение при этом было верным — всё уходило в
 * очередь, — но выглядело намертво зависшим.
 *
 * Поэтому после первого сетевого отказа несколько секунд считаем связь мёртвой
 * и кладём записи в очередь сразу. Окно короткое: оно должно покрывать одну
 * пачку записей, а не запоминать обрыв надолго — сеть могла вернуться.
 */
/** Сколько ждём ответ, прежде чем считать запрос провалившимся. */
const DEFAULT_TIMEOUT_MS = 8000;

// Окно обязано быть длиннее таймаута запроса: отметка ставится в catch, то есть
// уже после ожидания, и если окно окажется короче, оно закроется раньше, чем
// придёт отказ по следующей записи — та снова уйдёт ждать свои восемь секунд.
// Поэтому считаем от таймаута, а не подбираем отдельное число.
const NETWORK_DOWN_WINDOW_MS = DEFAULT_TIMEOUT_MS + 4000;
let networkDownUntil = 0;
const markNetworkDown = () => { networkDownUntil = Date.now() + NETWORK_DOWN_WINDOW_MS; };
const markNetworkUp = () => { networkDownUntil = 0; };
/** Нет смысла пытаться: браузер знает, что сети нет, либо предыдущая запись только что не дошла. */
const skipNetworkAttempt = () => !navigator.onLine || Date.now() < networkDownUntil;

let isSyncing = false;

let lastSyncAttempt = 0;

// 🔒 Единая проверка "это сбой связи, а не отказ сервера".
// Раньше проверка была скопирована в четырёх местах и опознавала только формулировку
// Chrome ("Failed to fetch"). Firefox говорит "NetworkError when attempting to fetch
// resource", Safari — "Load failed", а WebView на iOS — "cancelled"/"The network
// connection was lost". Из-за этого на iPhone (там любой браузер под капотом Safari)
// настоящий обрыв связи считался отказом сервера: сохранение НЕ попадало в офлайн-очередь,
// ошибка летела наверх, и договор или платёж просто не сохранялся.
// Ключевая часть — проверка по типу: fetch() при любом сетевом сбое бросает TypeError,
// независимо от браузера и формулировки. Строки оставлены как подстраховка.
const isNetworkFailure = (error: any): boolean => {
  if (!error) return false;
  if (!navigator.onLine) return true;
  if (error.name === 'AbortError') return true;          // сработал наш таймаут
  if (error.name === 'TimeoutError') return true;        // AbortSignal.timeout()
  if (error.code === 'TIMEOUT' || error.code === 'NETWORK') return true; // fetchWithAuth
  if (error instanceof TypeError) return true;           // 🔑 любой сетевой сбой fetch()
  if (error.name === 'TypeError') return true;           // тот же случай после сериализации
  const msg = String(error.message || '');
  return /Failed to fetch|NetworkError|Load failed|Network request failed|The network connection was lost|cancelled|TIMEOUT|Captive Portal/i.test(msg);
};

// 🔔 Офлайн-очередь для "отметить прочитанным" — без неё пометка, сделанная при плохой связи,
// молча терялась: UI уже показывал "прочитано", а сервер — нет, и после восстановления сети
// следующий опрос счётчика откатывал уведомление обратно в непрочитанные.
const PENDING_NOTIF_READS_KEY = 'finuchet_pending_notif_reads';
const PENDING_NOTIF_READ_ALL_KEY = 'finuchet_pending_notif_read_all';

const getPendingNotifReads = (): string[] => {
    try { return JSON.parse(localStorage.getItem(PENDING_NOTIF_READS_KEY) || '[]'); } catch { return []; }
};
const addPendingNotifRead = (id: string) => {
    const set = new Set(getPendingNotifReads());
    set.add(id);
    localStorage.setItem(PENDING_NOTIF_READS_KEY, JSON.stringify([...set]));
};

// ── Потеря входа ──────────────────────────────────────────────────────────────
// Раньше при отказе сервера в токене показывалось окно «Сессия истекла», а
// в памяти оставался пользователь без токена: следующие сохранения уходили
// без него и падали с «Нет токена», а платёж казался потерянным. Теперь потеря
// входа — одно событие: запоминаем, кто работал, убираем токен и просим
// приложение показать вход с его e-mail. Записи, которые не дошли, уже лежат
// в очереди и уедут после входа (см. saveItem/deleteItem и sync).
export const SESSION_USER_KEY = 'finuchet_session_user';
const AUTH_ENDPOINT_RE = /\/auth\/(login|register|verify|resend|reset-password|forgot|send-code)/;

export const loseSession = (message?: string) => {
  clearAgentCache();
  try {
    const u = JSON.parse(localStorage.getItem('user') || 'null');
    if(u?.role==='employee') void withSnapshot(()=>offlineStorage.setCache('all_data',null));
    if (u?.id) localStorage.setItem(SESSION_USER_KEY, JSON.stringify({ id: u.id, email: u.email, name: u.name }));
  } catch { /* нет пользователя — e-mail просто не подставится */ }
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  localStorage.removeItem('refreshToken');
  window.dispatchEvent(new Event('finuchet-session-cleared'));
  (window as any).__onSessionLost?.(message);
};

/** Нужно ли входить снова — и под каким e-mail */
export const lostSessionUser = (): { id: string; email?: string; name?: string } | null => {
  if (localStorage.getItem('token')) return null;
  try { return JSON.parse(localStorage.getItem(SESSION_USER_KEY) || 'null'); } catch { return null; }
};

const fetchWithAuth = async (
  url: string,
  options: RequestInit & { timeout?: number } = {}
): Promise<Response> => {
  const { timeout = DEFAULT_TIMEOUT_MS, ...fetchOptions } = options;

  // 🔹 Создаём AbortController для принудительного обрыва запроса
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);

  if (fetchOptions.signal) {
    fetchOptions.signal.addEventListener('abort', () => controller.abort());
  }

  try {
    const baseHeaders = getAuthHeader();
    // Браузер сам добавит multipart boundary для файлов.
    if (typeof FormData !== 'undefined' && fetchOptions.body instanceof FormData) delete baseHeaders['Content-Type'];
    const optionHeaders = fetchOptions.headers;
    let mergedHeaders: Record<string, string> = { ...baseHeaders };

    if (optionHeaders) {
      if (optionHeaders instanceof Headers) {
        optionHeaders.forEach((value, key) => { mergedHeaders[key] = value; });
      } else if (Array.isArray(optionHeaders)) {
        optionHeaders.forEach(([key, value]) => { mergedHeaders[key] = value; });
      } else if (typeof optionHeaders === 'object') {
        mergedHeaders = { ...mergedHeaders, ...optionHeaders as Record<string, string> };
      }
    }

    const res = await fetch(url, {
      ...fetchOptions,
      headers: mergedHeaders,
      signal: controller.signal // 🔑 Подключаем таймаут
    });

    clearTimeout(timeoutId);

    // Сервер продлил токен (скользящий срок, см. auth в server/index.js).
    // Только если вход ещё есть: ответ мог прийти уже после выхода.
    const renewed = res.headers.get('x-renewed-token');
    const sameSession = (baseHeaders['x-auth-token'] || null) === localStorage.getItem('token');
    if (renewed && sameSession && baseHeaders['x-auth-token']) localStorage.setItem('token', renewed);

    if (res.status === 401) {
      // Вход, регистрация, сброс пароля: 401 там значит «неверный пароль» —
      // это строка в форме, а не конец сессии. Отдаём ответ как есть.
      if (AUTH_ENDPOINT_RE.test(url) || !sameSession) return res;

      let errorMessage = '';
      try {
        const errorData = await res.clone().json();
        errorMessage = errorData?.msg || errorData?.message || '';
      } catch (e) {}

      // Токена не было, и никто не работал — это запрос до входа (например,
      // синхронизация на старте). Ответ как есть, без шума.
      const hadToken = !!localStorage.getItem('token');
      if (!hadToken && !localStorage.getItem('user')) return res;

      console.warn('🔒 Auth error detected:', res.status, res.url);
      loseSession(errorMessage || 'Сессия истекла');
      throw new Error('TOKEN_EXPIRED');
    }
    // ---------------------------------------------------------------------------------

    return res;
  } catch (error: any) {
    clearTimeout(timeoutId);
    // Человек видит текст ошибки (окна, формы), поэтому он сразу понятный, а
    // узнают её как сетевую по name/code — isNetworkFailure, очередь, App.
    if (error.name === 'AbortError') {
      console.warn(`⏱️ Request timeout (${timeout}ms):`, url);
      const e: any = new Error(SLOW_CONNECTION_TEXT);
      e.name = 'TimeoutError';
      e.code = 'TIMEOUT';
      throw e;
    }
    if (error instanceof TypeError) {
      console.warn('📴 Network error:', error.message, url);
      const e: any = new TypeError(NO_CONNECTION_TEXT);
      e.code = 'NETWORK';
      throw e;
    }
    throw error;
  }
};

// Ответ встроенного WhatsApp: при ошибке — текст сервера, чтобы показать его человеку
const waJson = async (res: Response) => {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.msg || data?.error || 'WhatsApp-сервис не ответил');
    return data;
};

const blobToBase64 = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
});

export interface AdminWhatsAppRow {
    userId: string;
    email: string;
    name: string;
    plan: string | null;
    provider: 'builtin' | 'greenapi';
    enabled: boolean;
    phone: string | null;
    idInstance: string | null;
    since: string | null;
    reminderTime: string | null;
    reminderDays: number[] | null;
    live: { loggedIn: boolean; connected: boolean } | null;
    quota: { limit: number; sent: number; left: number } | null;
    today: { sent: number; failed: number; skipped: number; uncertain?: number };
    week: { sent: number; failed: number; skipped: number; uncertain?: number };
    queue?: { pending: number };
    lastAt: string | null;
    lastError: string | null;
}

/** Админ: самоулучшение агента (GET /api/admin/ai/quality) */
export interface AdminAiQuality {
    dialogues?: {label:string;total:number;repeated:number;corrected:number;unfinished:number}[];
    feedback?:{ratings:{key:string;label:string;count:number}[];checks:{key:string;label:string;count:number;active:boolean;passed?:boolean;at?:string}[]};
    regressionScenarios?: {id:string;title:string;kinds:string[];file:string}[];
    versions?: { id: number; lesson_id: number; action: string; actor: string | null; created_at: string }[];
    kinds: Record<string, string>;
    kindGroups?: Record<string, 'quality' | 'guard' | 'user' | 'wish'>;
    outcomeLabels?: Record<string, string>;
    autoReviewMinSignals?: number;
    byDay: { day: string; kind: string; n: number }[];
    recent: { id?: number | string; turn_id?: string | null; diagnostics?: { model?: string; httpStatus?: number; providerCode?: string | number; requestId?: string; finishReason?: string; stage?: string }; kind: string; tool: string | null; question: string | null; answer: string | null; detail: string | null; created_at: string; outcome?: string; run_id?: string | null }[];
    /** Что просили, а агент не умеет (cant_do) — за полгода */
    wishes?: { kind: string; tool: string | null; question: string | null; answer: string | null; created_at: string }[];
    lessons: { id: number; rule: string; why: string | null; kinds: string | null; cases: number; status: 'proposed' | 'active' | 'rejected'; created_at: string; decided_at: string | null; similarTo?: number | string | null }[];
    autoApply: boolean; lastReviewAt: string | null; pendingReview: number;
}

/** Админ: расход и доход FinUchetGPT (GET /api/admin/ai) */
export interface AdminAiUser {
    id: string; email: string; name: string;
    plan: string | null; planExpiresAt: string | null;
    trialUsed: number; trialTotal: number; consent: boolean;
    requests: number; promptTokens: number; completionTokens: number; costUsd: number; cachedTokens: number;
    autoLimit: number | null; morningDigest: boolean;
}
export interface AdminAiReport {
  activity?:{users:number;returning:number;completed:number;uncertain:number}|null;
    month: string;
    users: AdminAiUser[];
    months: { month: string; requests: number; cost_usd: number; users: number; revenueRub: number; payments: number; prompt_tokens: number; cached_tokens: number }[];
}

export interface AdminWhatsAppReport {
    service: { available: boolean; reachable: boolean; sessions?: number | null };
    rows: AdminWhatsAppRow[];
}

const pendingPoolRequests = new Map<string,string>();
const latestPoolRevisions = new Map<string,number>();
async function excelRequest<T>(path:string,owner:string,body?:unknown):Promise<T>{
  if(body)await requireSyncedAccountingAudit();
  if(!owner||sessionOwnerId()!==owner)throw Error('Аккаунт изменился. Откройте импорт заново.');
  const payload=body?JSON.stringify(body):undefined;
  if(payload&&new Blob([payload]).size>14*1024*1024)throw Error('Разделите большую книгу на несколько файлов.');
  const response=await fetchWithAuth(API_URL+'/excel-import'+path,{
    cache:'no-store',method:body?'POST':'GET',body:payload,timeout:95000,
  });
  const result=await response.json().catch(()=>null);
  if(sessionOwnerId()!==owner)throw Error('Аккаунт изменился.');
  if(!response.ok||!result)throw Object.assign(Error(result?.msg||'Сервис импорта недоступен. Повторите позже.'),{status:response.status,code:result?.code});
  return result;
}

export const api = {
    excelImport:{
      info:(owner:string)=>excelRequest<{accounts:import('../src/excelImport').Source[];last:import('../src/excelImport').Batch|null;empty:boolean;cofund:boolean}>('',owner),
      history:(owner:string,before?:string)=>excelRequest<{items:import('../src/excelImport').Batch[];more:boolean}>('/history',owner,{before}),
      suggest:(owner:string,structure:string[][][],requestId:string)=>excelRequest<{mapping:any[];left:number}>('/suggest',owner,{structure,requestId}),
      preview:(owner:string,input:unknown)=>excelRequest<import('../src/excelImport').Preview>('/preview',owner,{input}),
      commit:(owner:string,input:unknown,token:string)=>excelRequest<import('../src/excelImport').Batch>('/commit',owner,{input,token}),
      undo:(owner:string,batch:string)=>excelRequest<{ok:true}>('/undo',owner,{batch})
    },
    support: {
      send: async (input:{ticketId?:string;admin?:boolean;subject?:string;priority?:string;message:string;files:File[];requestId:string}) => {
        const owner=sessionOwnerId();
        const path=input.ticketId?`${input.admin?'/admin':''}/support/tickets/${encodeURIComponent(input.ticketId)}/messages`:'/support/tickets';
        const fields={message:input.message,requestId:input.requestId,...(!input.ticketId?{subject:input.subject,priority:input.priority}:{})};
        let body:FormData|string;
        if(input.files.length){const form=new FormData();for(const [key,value] of Object.entries(fields))if(value!=null)form.append(key,value);
          form.append('fileNames',JSON.stringify(input.files.map(file=>file.name)));input.files.forEach(file=>form.append('files',file));body=form;
        }else body=JSON.stringify(fields);
        const res=await fetchWithAuth(API_URL+path,{method:'POST',body,timeout:120000});
        const data=await res.json().catch(()=>({}));
        if(!res.ok||!data.success||!data.ticketId||!data.messageId)throw new Error(data.msg||(res.status===413?'Файлы слишком большие.':'Не удалось отправить. Повторите попытку.'));
        if(sessionOwnerId()!==owner)throw new Error('Аккаунт изменился.');
        return data as {success:true;ticketId:string;messageId:string};
      },
      attachment: async (id:string,signal?:AbortSignal):Promise<Blob> => {
        const owner=sessionOwnerId();
        const res=await fetchWithAuth(`${API_URL}/support/attachments/${encodeURIComponent(id)}`,{signal,timeout:45000});
        if(!res.ok){const data=await res.json().catch(()=>({}));throw new Error(data.msg||'Не удалось загрузить файл.');}
        const blob=await res.blob();if(sessionOwnerId()!==owner)throw new Error('Аккаунт изменился.');return blob;
      },
    },
    noteSellerSignature:async(result:{ownerId:string;signature:AppSettings['sellerSignature'];revision:number})=>{
      if(result.ownerId!==sessionOwnerId())return;
      if(deliveredSellerSignature?.ownerId===result.ownerId&&deliveredSellerSignature.revision>result.revision)return;
      deliveredSellerSignature={...result,at:Date.now()};
      await withSnapshot(async()=>{
        if(result.ownerId!==sessionOwnerId())return;
        const data=await offlineStorage.getCache('all_data');
        if(data?.settings&&(data.settings.sellerSignatureRevision||0)<=result.revision){
          Object.assign(data.settings,{sellerSignature:result.signature,sellerSignatureRevision:result.revision,sellerSignatureOwnerId:result.ownerId});
          await offlineStorage.setCache('all_data',data);
        }
      });
    },
    cashEntry: async (body: {requestId:string; accountId:string; destinationId?:string; amount:number; kind:'REINVEST'|'TRANSFER'; revision:number}
      | {requestId:string;accountId:string;investorId:string;revision:number;planId:string;kind:'PROFIT_TRANSFER';amount:number;
         destination:'PROFIT'|'CAPITAL';confirmed:true;managerBefore:number;investorBefore:number;capitalBefore?:number}
      | {requestId:string;accountId:string;entryId:string;revision:number;confirmed:true;kind:'CANCEL_REINVEST'}
      | {requestId:string;accountId:string;investorId:string;revision:number;planId:string;kind:'PLAN';manager:boolean;investor:boolean}
      | {requestId:string;accountId:string;investorId:string;revision:number;planId:string;kind:'MANUAL';source:'manager'|'investor';amount:number}) => {
      const owner = sessionOwnerId();
      await requireSyncedAccountingAudit();
      if (!owner || owner !== sessionOwnerId()) throw new Error('Обновите данные.');
      const res = await fetchWithAuth(API_URL + (body.kind==='CANCEL_REINVEST'?'/cash/reinvestments/cancel':body.kind==='MANUAL'||body.kind==='PLAN'||body.kind==='PROFIT_TRANSFER' ? '/cash/investor' : '/cash/entries'), {
        method: 'POST', timeout: 30000, body: JSON.stringify(body),
      });
      const changed = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(changed.accounts) || owner !== sessionOwnerId())
        throw new Error(changed.msg || 'Не удалось подтвердить операцию. Обновите данные.');
      for (const investor of changed.investors || []) {
        noteDelivered('investors', investor.id, investor);
        rememberServer('investors', investor);
      }
      for (const account of changed.accounts) {
        noteDelivered('accounts', account.id, account);
        rememberServer('accounts', account);
      }
      return changed;
    },
    poolRequest: async (accountId: string, action?: string, body: Record<string,unknown> = {}): Promise<any> => {
      await requireSyncedAccountingAudit();
      const owner=sessionOwnerId();
      let requestId: string | undefined, key = '';
      if(action){
        const content=JSON.stringify([sessionOwnerId(),accountId,action,body]);
        const digest=globalThis.crypto?.subtle ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(content)))).map(n=>n.toString(16).padStart(2,'0')).join('') : '';
        key=digest ? `pool_request_${digest}` : content;
        requestId=pendingPoolRequests.get(key);
        if(!requestId&&digest){try{requestId=sessionStorage.getItem(key)||undefined;}catch{}}
        if(!requestId)requestId=crypto.randomUUID();
        pendingPoolRequests.set(key,requestId);
        if(digest){try{sessionStorage.setItem(key,requestId);}catch{}}
      }
      const res=await fetchWithAuth(`${API_URL}/pools/${encodeURIComponent(accountId)}${action?`/${encodeURIComponent(action)}`:''}`,{
        method:action?'POST':'GET',cache:'no-store',timeout:45000,body:action?JSON.stringify({...body,requestId}):undefined,
      });
      const data=await res.json().catch(()=>({}));
      if(!res.ok)throw Object.assign(new Error(data.msg||'Не удалось выполнить операцию пула.'),{status:res.status});
      if(sessionOwnerId()!==owner)throw new Error('Аккаунт изменился. Обновите данные.');
      if(!data.account?.id||!Array.isArray(data.investors)||!Array.isArray(data.reports)||action&&action!=='preview'&&!data.changed)throw new Error('Ответ не подтверждён. Повторите операцию: повторного списания не будет.');
      const revision=Number(data.account.poolAccounting?.revision||0),revisionKey=`${owner}:${data.account.id}`;
      if(revision<(latestPoolRevisions.get(revisionKey)||0))data.changed={};
      else latestPoolRevisions.set(revisionKey,revision);
      if(action){pendingPoolRequests.delete(key);if(key.startsWith('pool_request_')){try{sessionStorage.removeItem(key);}catch{}}
        const poolMeta=revision?{poolAccountId:data.account.id,poolRevision:revision}:undefined;
        for(const collection of ['accounts','investors','sales','expenses','products'])for(const item of data.changed?.[collection]||[]){noteDelivered(collection,item.id,item,poolMeta);rememberServer(collection,item);}
        for(const collection of ['sales','expenses','stockMovements'])for(const id of data.changed?.deleted?.[collection]||[])noteDelivered(collection,id,null,poolMeta);
      }
      return data;
    },
    submitWatchlistEntry: (body: WatchlistSubmissionInput, signal?: AbortSignal): Promise<WatchlistSubmissionResult> => {
      const ownerId = sessionOwnerId();
      return serializeWrite(`customers:${body.customerId}`, async () => {
        if (body.syncCustomer && await hasPendingFor('customers', body.customerId))
          throw new Error('Есть несинхронизированные изменения клиента. Дождитесь синхронизации и откройте форму заново.');
        const result = await api.watchlistRequest<WatchlistSubmissionResult>('/watchlist/entries', { method: 'POST', body, signal });
        if (result.updatedCustomer && ownerId === sessionOwnerId()) {
          noteDelivered('customers', result.updatedCustomer.id, result.updatedCustomer);
          window.dispatchEvent(new CustomEvent(WATCHLIST_CUSTOMER_SAVED, { detail: { ownerId, customer: result.updatedCustomer } }));
        }
        return result;
      });
    },
    // Только онлайн: реестр не попадает в очередь синхронизации и кеш клиентов.
    watchlistRequest: async <T = any>(path: string, options: { method?: 'GET' | 'POST'; body?: unknown; proof?: string; signal?: AbortSignal } = {}): Promise<T> => {
      if (!/^\/(?:admin\/)?watchlist(?:\/|$)/.test(path)) throw new Error('Некорректный адрес раздела');
      const res = await fetchWithAuth(`${API_URL}${path}`, {
        method: options.method || 'GET', cache: 'no-store', signal: options.signal,
        headers: options.proof ? { 'x-watchlist-admin': options.proof } : undefined,
        body: options.body instanceof FormData ? options.body : options.body === undefined ? undefined : JSON.stringify(options.body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(data.msg || 'Не удалось выполнить запрос.'), { status: res.status });
      return data;
    },


      healthCheck: async (): Promise<boolean> => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(`${API_URL}/health`, {
        method: 'HEAD',
        signal: controller.signal,
        cache: 'no-store'
      });
      clearTimeout(timeoutId);
      return res.ok;
    } catch {
      return false;
    }
  },
    // Sync Logic
   sync: async (): Promise<{ success: boolean; syncedCollections: Set<string> }> => {
  const now = Date.now(); // ← ОБЯЗАТЕЛЬНО определить now!

  // 🔹 ПРАВИЛЬНЫЙ ПОРЯДОК ПРОВЕРОК:

  // 1️⃣ СНАЧАЛА проверяем, не залипла ли синхронизация (>30 сек)
  if (isSyncing && (now - lastSyncAttempt) > 30000) {
    console.warn('⚠️ Sync stuck >30s, force reset');
    isSyncing = false;
  }

  // 2️⃣ ПОТОМ проверяем, не запущена ли она прямо сейчас
  if (isSyncing) {
    console.log('⏳ Sync already in progress, skipping');
    // То, что встало в очередь во время отправки, не должно ждать следующего круга
    resyncRequested = true;
    return { success: false, syncedCollections: new Set() };
  }

  // 3️⃣ И ТОЛЬКО ПОТОМ проверяем онлайн-статус
  if (!navigator.onLine) {
    return { success: false, syncedCollections: new Set() };
  }
  // Без входа сервер отклонит каждую запись, и после пяти отказов они
  // пометились бы «не отправлено» навсегда. Ждём входа.
  if (!localStorage.getItem('token')) {
    return { success: false, syncedCollections: new Set() };
  }

  // 🔹 Всё хорошо — запускаем синхронизацию
  isSyncing = true;
  lastSyncAttempt = now;
  const syncedCollections = new Set<string>();

  try {
    const queue = await offlineStorage.getQueue();
    if (queue.length === 0) return { success: true, syncedCollections };

    // Текущие серверные версии для слияния отложенных правок (см. queueSave) —
    // один запрос на всю синхронизацию и только когда такие правки есть. Не удалось
    // загрузить — правка остаётся в очереди до следующей попытки, вслепую не шлём.
    let serverNow: Map<string, any> | null = null;
    const loadServerNow = async () => {
      if (serverNow) return serverNow;
      const res = await fetchWithAuth(`${API_URL}/data`);
      if (!res.ok) throw new Error(`Не удалось сверить с сервером: HTTP ${res.status}`);
      const data = await res.json();
      const map = new Map<string, any>();
      MERGED_COLLECTIONS.forEach(c => (data[c] || []).forEach((i: any) => map.set(knownKey(c, i.id), i)));
      serverNow = map;
      return map;
    };

    const processItem = async (item: any): Promise<boolean> => {
      try {
        if(item.collection==='customerRecords'){
          if(item.ownerId&&item.ownerId!==sessionOwnerId())return false;
          if(item.type==='saveItem'){
            const waiting=await offlineStorage.getQueue();
            if(waiting.some(q=>q.type==='saveItem'&&(!q.ownerId||q.ownerId===item.ownerId)&&((q.collection==='customers'&&q.payload?.id===item.payload?.customerId)||(q.collection==='sales'&&q.payload?.id===item.payload?.saleId)))){
              item.error='Ожидает отправки клиента или договора';await offlineStorage.updateQueueItem(item);return false;
            }
          }
          if(item.ownerId&&item.ownerId!==sessionOwnerId())return false;
        }
        let res: Response;
        let sent: any = null;
        // Позже в очереди есть более новая версия того же объекта — эта целиком
        // в ней. Не шлём: иначе сервер на миг получил бы старую версию, а при
        // обрыве между ними она так бы и осталась. Инвесторов это не касается —
        // их правки сливаются по разнице (mergeInvestor) и идут все по порядку.
        if (item.type === 'saveItem' && !MERGED_COLLECTIONS.has(item.collection) && item.payload?.id
            && pending.some(q => q !== item && q.type === 'saveItem' && q.collection === item.collection
              && q.payload?.id === item.payload.id && q.timestamp > item.timestamp)) {
          await offlineStorage.removeFromQueue(item.id);
          return true;
        }
        if (item.type === 'saveItem') {
          sent = item.payload;
          if (MERGED_COLLECTIONS.has(item.collection) && item.base !== undefined && item.payload?.id) {
            const now = await loadServerNow();
            sent = mergeInvestor(item.base, item.payload, now.get(knownKey(item.collection, item.payload.id)));
          }
          res = await fetchWithAuth(`${API_URL}/data/${item.collection}`, {
            method: 'POST',
            body: JSON.stringify(sent)
          });
          if (res.ok && MERGED_COLLECTIONS.has(item.collection) && sent?.id) {
            // Следующая отложенная правка этого же инвестора сливается уже с этой версией
            serverNow?.set(knownKey(item.collection, sent.id), sent);
            rememberServer(item.collection, sent);
          }
        } else if (item.type === 'deleteItem') {
          res = await fetchWithAuth(`${API_URL}/data/${item.collection}/${item.itemId}`, {
            method: 'DELETE'
          });
        } else {
          return false;
        }

        if (res.ok) {
          // Отправленное из очереди — тоже в снимок: иначе после выхода из очереди
          // запись была бы только на сервере и пропала бы при следующем обрыве связи
          if (item.type === 'saveItem' && sent?.id) noteDelivered(item.collection, sent.id, sent);
          else if (item.type === 'deleteItem' && item.itemId) noteDelivered(item.collection, item.itemId, null);
          await offlineStorage.removeFromQueue(item.id);
          // Отвергнутые раньше версии того же объекта устарели: после повтора при
          // следующем запуске они записали бы старое поверх только что отправленного
          if (item.type === 'saveItem' && item.payload?.id) {
            await dropSupersededSaves(item.collection, item.payload.id, item.timestamp, item.id);
          }
          if (item.collection) syncedCollections.add(item.collection);
          return true;
        } else {
          const errorText = await res.text().catch(() => '');
          let errorCode = '';
          try { errorCode = JSON.parse(errorText)?.code || ''; } catch { /* не JSON */ }

          // 409 — сервер говорит «это у меня уже есть» (например, дубликат
          // платежа). Значит запись доехала раньше, и цель элемента очереди
          // выполнена: убираем его, а не копим бесконечные попытки. Иначе он
          // висел бы в списке неотправленного навсегда, хотя терять нечего —
          // и человек привыкал бы не обращать внимания на предупреждение.
          // Но не всякий 409 — «уже есть». ID_TAKEN: запись НЕ сохранена (id занят
          // чужой записью). «Дубликат платежа»: сервер отверг всю версию договора,
          // потому что в ней платёж с той же суммой и датой, что уже зачислен, — а
          // повтор того же платежа (тот же id) сервер дубликатом не считает, значит
          // это другая запись, и в этой же версии могли быть и другие, настоящие
          // платежи. Выбросить молча — потерять их; оставляем как «не отправлено»
          // с причиной, решает человек.
          const isDuplicatePayment = /Дубликат платежа/.test(errorText);
          if (res.status === 409 && (errorCode === 'ID_TAKEN' || isDuplicatePayment)) {
            item.retryCount = (item.retryCount || 0) + 1;
            try { item.error = JSON.parse(errorText)?.msg || errorText; } catch { item.error = errorText; }
            item.failed = true;
            await offlineStorage.updateQueueItem(item);
            return false;
          }
          if (res.status === 409) {
            console.warn(`↩️ ${item.collection}/${item.payload?.id || item.itemId}: сервер уже имеет эту запись — снимаем из очереди`);
            await offlineStorage.removeFromQueue(item.id);
            if (item.collection) syncedCollections.add(item.collection);
            return true;
          }

          console.error(`❌ Sync failed for ${item.collection}/${item.payload?.id || item.itemId}:`,
            res.status, errorText);

          item.retryCount = (item.retryCount || 0) + 1;
          item.error = errorText || `HTTP ${res.status}`;
          // 5xx/408/429 — сервер временно недоступен/перегружен, это неотличимо от плохой
          // связи и МОЖЕТ получиться позже — такие элементы ретраим бесконечно, не удаляя.
          if (!isRetryableStatus(res.status) && item.retryCount > 5) {
            // Сервер стабильно и явно отклоняет запрос (валидация/конфликт/права) — дальше
            // ретраить бессмысленно. Но элемент НЕ удаляется из очереди: раньше он тихо
            // выбрасывался из syncQueue, из-за чего несинхронизированный договор при
            // следующей перезагрузке приложения пропадал без следа и без предупреждения.
            // Помеченный failed элемент остаётся в очереди (виден в getQueue()) и
            // продолжает подмешиваться в данные при их чтении (см. fetchAllData ниже
            // и загрузку кэша в App.tsx), поэтому запись не исчезает из интерфейса.
            item.failed = true;
          }
          await offlineStorage.updateQueueItem(item);
          return false;
        }
      } catch (error) {
        if (error instanceof Error && error.message === 'TOKEN_EXPIRED') {
          throw error;
        }
        console.error(`Failed to sync item ${item.id}`, error);
        item.retryCount = (item.retryCount || 0) + 1;
        item.error = error instanceof Error ? error.message : String(error);
        // Сюда попадают таймауты, обрывы соединения, "Failed to fetch" и т.п. — то есть
        // именно офлайн/плохая связь/VPN. Сервер здесь ничего не отклонял, поэтому нельзя
        // считать это окончательным провалом: элемент никогда не удаляется по числу попыток,
        // иначе договор, так и не добравшийся до сервера, терялся бы безвозвратно.
        await offlineStorage.updateQueueItem(item);
        return false;
      }
    };

    const baseCollections = ['customers', 'accounts', 'investors', 'products'];
    // Записи другого аккаунта (вошли под другим после потери входа) не
    // отправляем — они ждут, пока вернётся их владелец.
    const me = sessionOwnerId();
    const pending = queue.filter(item => !item.failed && (!item.ownerId || !me || item.ownerId === me));

    // 1. Базовые сущности (SAVE)
    for (const item of pending) {
      if (item.type === 'saveItem' && baseCollections.includes(item.collection!)) {
        await processItem(item);
      }
    }
    // 2. Базовые сущности (DELETE)
    for (const item of pending) {
      if (item.type === 'deleteItem' && baseCollections.includes(item.collection!)) {
        await processItem(item);
      }
    }
    // 3. Зависимые сущности (SAVE)
    for (const item of pending) {
      if (item.type === 'saveItem' && !baseCollections.includes(item.collection!)) {
        await processItem(item);
      }
    }
    // 4. Зависимые сущности (DELETE)
    for (const item of pending) {
      if (item.type === 'deleteItem' && !baseCollections.includes(item.collection!)) {
        await processItem(item);
      }
    }

    return { success: true, syncedCollections };
  } catch (error) {
    console.error('Sync error:', error);
    return { success: false, syncedCollections };
  } finally {
    isSyncing = false; // 🔹 Гарантированный сброс в любом случае
    if (resyncRequested) { resyncRequested = false; kickSync(); }
  }
},

    // Auth (ПУБЛИЧНЫЕ — обычный fetch)
    // Отправку кода не повторяем при обрыве: если первый запрос всё же дошёл,
    // пришло бы второе письмо с другим кодом, и человек ввёл бы не тот.
    sendCode: async (email: string, type: 'REGISTER' | 'RESET'): Promise<void> => {
        await postJson(`${API_URL}/auth/send-code`, { email, type }, {
            fallbackMsg: 'Ошибка отправки кода',
        });
    },

    register: async (userData: any): Promise<any> => {
        // Регистрацию повторяем один раз. Это последний шаг после кода из письма,
        // пара минут простоя — и соединение успевает закрыться; Safari тогда
        // выдаёт «Load failed», не отправив запрос вовсе.
        let retried = false;
        let data: any;
        try {
            data = await postJson(`${API_URL}/auth/register`, userData, {
                fallbackMsg: 'Ошибка регистрации',
                retries: 1,
                onRetry: () => { retried = true; },
            });
        } catch (error: any) {
            // Первый запрос мог дойти и создать аккаунт — потерялся только ответ.
            // Тогда повтор получит отказ, и человек застрял бы перед экраном
            // «уже существует» с аккаунтом, которым не может воспользоваться.
            // Входим теми же email и паролем, что он только что ввёл.
            if (mayBeLostRegistration(error, retried) && userData?.email && userData?.password) {
                try {
                    return await api.login({ email: userData.email, password: userData.password });
                } catch {
                    // Войти не вышло — значит, аккаунта всё-таки нет; показываем исходный отказ.
                }
            }
            console.error('API Register Error:', error);
            throw error;
        }

        localStorage.setItem('token', data.token);
        localStorage.setItem('user', JSON.stringify(data.user));
        await offlineStorage.setCache('user_me', data.user);
        return data.user;
    },

    // Смену пароля не повторяем: код удаляется сразу после успеха, и повтор
    // уже прошедшей смены упёрся бы в «Сначала запросите код».
    resetPassword: async (resetData: any): Promise<void> => {
        await postJson(`${API_URL}/auth/reset-password`, resetData, {
            fallbackMsg: 'Ошибка смены пароля',
        });
    },

    login: async (creds: any): Promise<any> => {
        // Вход безопасно повторять: он ничего не создаёт и не меняет.
        let data: any;
        try {
            data = await postJson(`${API_URL}/auth/login`, creds, {
                fallbackMsg: 'Ошибка входа',
                retries: 1,
            });
        } catch (error: any) {
            console.error('API Login Error:', error);
            throw error;
        }

        localStorage.setItem('token', data.token);
        localStorage.setItem('user', JSON.stringify(data.user));
        await offlineStorage.setCache('user_me', data.user);
        return data.user;
    },

    // 🔥 ЗАЩИЩЁННЫЕ МЕТОДЫ (используют fetchWithAuth)
       getMe: async (): Promise<User> => {
        try {
            const res = await fetchWithAuth(`${API_URL}/auth/me`);
            
            // 🔥 НОВОЕ: Защита от HTML-страниц (Captive Portal)
            const contentType = res.headers.get("content-type");
            if (contentType && !contentType.includes("application/json")) {
                throw new Error('Captive Portal detected (HTML instead of JSON)');
            }

            if (!res.ok) throw new Error('Failed to fetch user');
            const user = await res.json();
            await offlineStorage.setCache('user_me', user);
            return user;
        } catch (error: any) {
            // Вход потерян — не отдаём кэш: вызывающий вернул бы в приложение
            // пользователя без токена, ровно то состояние, из которого уводим.
            if (error.message === 'TOKEN_EXPIRED') throw error;
            // 🔥 ЛОВИМ ЛЮБЫЕ СЕТЕВЫЕ ОШИБКИ И ОТДАЕМ КЭШ
            const isNetworkError = isNetworkFailure(error);

            if (isNetworkError) {
                const cachedUser = await offlineStorage.getCache('user_me');
                if (cachedUser) return cachedUser;
            }
            
            const cachedUser = await offlineStorage.getCache('user_me');
            if (cachedUser) return cachedUser;
            
            throw error;
        }
    },
    createSubUser: async (userData: any): Promise<any> => {
        const res = await fetchWithAuth(`${API_URL}/users/manage`, {
            method: 'POST',
            body: JSON.stringify({ action: 'create', userData })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.msg || 'Ошибка создания пользователя');
        return data;
    },

    updateSubscription: async (plan: SubscriptionPlan, months: number): Promise<any> => {
        const res = await fetchWithAuth(`${API_URL}/user/subscription`, {
            method: 'POST',
            body: JSON.stringify({ plan, months })
        });
        const data = await res.json();
        if (!res.ok) throw new Error('Failed to update subscription');
        return data.subscription;
    },

    saveWhatsAppSettings: async (settings: WhatsAppSettings): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/user/whatsapp`, {
            method: 'POST',
            body: JSON.stringify(settings)
        });
        if (!res.ok) throw new Error('Failed to save WhatsApp settings');
    },

    // Сумма здесь намеренно не передаётся: её считает сервер по plan + months.
    // Раньше amount приходил с клиента и не проверялся — можно было оплатить рубль
    // и получить год максимального тарифа.
    createPayment: async (paymentData: { returnUrl: string, plan: SubscriptionPlan, months: number, method?: 'sbp' | 'card', aiAddon?: string }): Promise<any> => {
        // Сервер сам обращается к платёжной системе — на слабом интернете 8 секунд мало
        const res = await fetchWithAuth(`${API_URL}/payment/create`, {
            method: 'POST',
            body: JSON.stringify(paymentData),
            timeout: 20000,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.msg || 'Ошибка создания платежа');
        return data;
    },

    /** Статус своего платежа ЮKassa: pending | waiting_for_capture | succeeded | canceled */
    getPaymentStatus: async (paymentId: string): Promise<{ status: string; paid: boolean; reason: string | null }> => {
        const res = await fetchWithAuth(`${API_URL}/payment/status/${encodeURIComponent(paymentId)}`, { timeout: 20000 });
        const data = await res.json();
        if (!res.ok) throw new Error(data.msg || 'Не удалось проверить оплату');
        return data;
    },

    // Data Sync
     fetchAllData: async (): Promise<any> => {
    const employeeSession=JSON.parse(localStorage.getItem('user')||'null')?.role==='employee';
    let data: any = null;
    const requestedAt = Date.now();
    try {
      const res = await fetchWithAuth(`${API_URL}/data`);
      
      // 🔥 1. ЗАЩИТА ОТ CAPTIVE PORTAL (Wi-Fi в кафе/поездах)
      // Если роутер перехватил запрос и отдал HTML-страницу авторизации, мы это поймем и не упадем.
      const contentType = res.headers.get("content-type");
      if (contentType && !contentType.includes("application/json")) {
        throw new Error('Captive Portal detected (HTML instead of JSON)');
      }

      if (!res.ok) throw new Error('Failed to fetch data');

      data = await res.json();

      // 🔹 ЗАЩИТА: проверяем, что массивы действительно массивы
      const requiredArrays = ['customers', 'products', 'sales', 'expenses', 'accounts', 'investors', 'customerRecords'];
      if(!Array.isArray(data.customerRecords))data.customerRecords=[];
      for (const key of requiredArrays) {
        if (data[key] !== undefined && !Array.isArray(data[key])) {
          console.warn(`⚠️ Server returned non-array for "${key}". Fixing to empty array.`);
          data[key] = [];
        }
      }

      if(employeeSession && !data.employeeAccess) throw new Error('Не удалось проверить доступ сотрудника.');
      if(data.employeeAccess){
        if(!employeeSession || data.employeeId!==sessionOwnerId()) throw new Error('Аккаунт изменился.');
        // Не смешиваем ответ с ранее разрешёнными полями и чужим снимком на общем устройстве.
        await withSnapshot(()=>offlineStorage.setCache('all_data',null));
        return data;
      }
      // Сервер собирал ответ до записей, дошедших за время запроса, — накладываем их
      for(const a of data.accounts||[])if(a.poolAccounting?.revision)latestPoolRevisions.set(`${sessionOwnerId()}:${a.id}`,Math.max(latestPoolRevisions.get(`${sessionOwnerId()}:${a.id}`)||0,a.poolAccounting.revision));
      applyDelivered(data, requestedAt);
      const snapshot = JSON.parse(JSON.stringify(data));
      await withSnapshot(() => offlineStorage.setCache('all_data', snapshot));
      // Серверные версии — до наложения очереди ниже: от них считается разница отложенных правок
      MERGED_COLLECTIONS.forEach(c => (data[c] || []).forEach((i: any) => rememberServer(c, i)));
    } catch (error: any) {
      if(employeeSession) throw error;
      // 🔥 2. УМНАЯ ОБРАБОТКА ОШИБОК (не пугаем пользователя и консоль)
      const isNetworkError =
          error.message === 'TOKEN_EXPIRED' ||
          isNetworkFailure(error);

      if (error.message === 'TOKEN_EXPIRED') {
        const cachedData = await offlineStorage.getCache('all_data');
        if (cachedData) return { ...cachedData, __fromCache: true };
        throw error;
      }

      if (isNetworkError) {
        // Если это просто обрыв связи, логируем как предупреждение, а не как критическую ошибку
        console.warn("📴 Нет сети или Captive Portal. Загружаем данные из локального кэша.");
      } else {
        console.error("❌ Fetch Data Error:", error);
      }

      const cachedData = await offlineStorage.getCache('all_data');
      if (cachedData) {
        // Это не ответ сервера, а снимок с устройства: на экране может быть
        // уже новее. Метка не даёт App принять его за свежие данные (см. mergeServerData).
        data = { ...cachedData, __fromCache: true };
      } else {
        throw error;
      }
    }

    // Твой существующий код применения офлайн-очереди
        // 🔥 ИСПРАВЛЕННЫЙ блок применения офлайн-очереди к полученным данным
    if (data) {
      try {
        const queue = await offlineStorage.getQueue();
        for (const item of queue) {
          if (!item.collection) continue;
          // Ключа может не быть в ответе — например, фронт уже умеет
          // коллекцию, а сервер ещё не выкачен. Раньше такая запись просто
          // пропускалась: в очереди она лежала, а на экране исчезала после
          // перезагрузки — человек видел, что чек пропал. Сравнение именно с
          // undefined: settings приходит как null и массивом становиться не должен.
          if (data[item.collection] === undefined) data[item.collection] = [];
          
          // 🔥 ИСПРАВЛЕНО: saveItem и deleteItem теперь на одном уровне!
          if (item.type === 'saveItem') {
            if (Array.isArray(data[item.collection])) {
              const list = data[item.collection] as any[];
              let idx = list.findIndex(i => i.id === item.payload.id);
              if (idx === -1 && item.collection === 'investors' && item.payload.email) {
                idx = list.findIndex(i => i.email === item.payload.email);
                if (idx >= 0) { list[idx] = { ...list[idx], ...item.payload, id: item.payload.id }; continue; }
              }
              if (idx >= 0) { 
                list[idx] = item.payload; 
              } else {
                const isDuplicate = item.collection === 'investors' && item.payload.email && list.some(i => i.email === item.payload.email);
                if (!isDuplicate) list.unshift(item.payload);
              }
            } else {
              data[item.collection] = { ...data[item.collection], ...item.payload };
            }
          } 
          // 🔥 КРИТИЧНО: вынесли deleteItem из saveItem (было внутри!)
          else if (item.type === 'deleteItem') {
            if (Array.isArray(data[item.collection])) {
              data[item.collection] = data[item.collection].filter(
                (i: any) => i.id !== item.itemId
              );
            }
          }
        }
      } catch (e) {
        console.error("Error applying offline queue to data", e);
      }
    }
    return data;
  },

    /**
     * Распознавание паспорта по фотографии.
     *
     * Снимок уходит на наш сервер, а он уже обращается к сервису распознавания:
     * ключ не должен попадать в браузер, иначе его достанет любой желающий из
     * публичного бандла. Сам снимок нигде не сохраняется — ни у нас, ни в
     * очереди синхронизации: в базу попадёт только то, что человек подтвердит
     * в форме.
     *
     * Офлайн-очереди здесь нет намеренно. Распознавание имеет смысл только
     * сейчас, пока форма открыта; отложенный ответ через час пришёл бы в пустоту.
     */
    recognizePassport: async (imageDataUrl: string): Promise<{
      name: string; series: string; number: string;
      issuedBy: string; address: string; birthDate: string; birthPlace?: string; trialLeft?: number;
    }> => {
      const res = await fetch(`${API_URL}/ai/passport`, {
        method: 'POST',
        headers: getAuthHeader(),
        body: JSON.stringify({ image: imageDataUrl }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // Сервер объясняет отказ человеческими словами — показываем именно их,
        // а не «HTTP 503», за которым не видно, что делать дальше.
        throw new Error(data.msg || data.error || (res.status === 413
          ? 'Фото слишком большое — снимите паспорт камерой или выберите фото поменьше.'
          : 'Не удалось распознать паспорт. Попробуйте ещё раз или заполните поля вручную.'));
      }
      return data;
    },

    // CRUD
    /**
     * Что ещё не уехало на сервер.
     *
     * До этого очередь была видна только изнутри кода: человек видел свой
     * договор на экране и не знал, что на сервере его нет и коллега его не видит.
     */
    getSyncStatus: async (): Promise<{
      pending: number;
      failed: number;
      items: { id: string; collection?: string; action: string; failed: boolean; retryCount: number; error?: string; timestamp: number; payload?: any; itemId?: string; intent?: { kind: string; label?: string } }[];
    }> => {
      try {
        const queue = await offlineStorage.getQueue();
        return {
          pending: queue.filter((i: any) => !i.failed).length,
          failed: queue.filter((i: any) => i.failed).length,
          items: queue.map((i: any) => ({
            id: i.id,
            collection: i.collection,
            action: i.type,
            failed: !!i.failed,
            retryCount: i.retryCount || 0,
            error: i.error,
            timestamp: i.timestamp,
            payload: i.payload,
            itemId: i.itemId,
            intent: i.intent,
          })),
        };
      } catch {
        return { pending: 0, failed: 0, items: [] };
      }
    },

    /**
     * Убрать запись из очереди — когда отправить её невозможно и не нужно.
     *
     * Без этого отвергнутая сервером запись висела в списке вечно: повтор
     * упирался в ту же причину, а убрать её было нечем. Постоянный значок с
     * единицей приучает не смотреть на предупреждения, и следующая — настоящая —
     * потеря прошла бы незамеченной.
     */
    discardQueueItem: async (id: string): Promise<void> => {
      await offlineStorage.removeFromQueue(id);
    },

    /**
     * Снять пометку «не удалось» и попробовать снова.
     *
     * Без этого отказ был навсегда: запись, отвергнутая из-за истёкшей
     * подписки или лимита, не уходила на сервер даже после оплаты тарифа.
     */
    retryFailed: async (): Promise<number> => {
      const queue = await offlineStorage.getQueue();
      const stuck = queue.filter((i: any) => i.failed);
      for (const item of stuck) {
        await offlineStorage.updateQueueItem({ ...item, failed: false, retryCount: 0, error: undefined });
      }
      return stuck.length;
    },

    /**
     * `intent` — чем эта запись является для человека.
     *
     * По самой записи это не восстановить: платёж по рассрочке и правка договора
     * приходят одним и тем же объектом sales, и список неотправленного называл
     * оба «Договором». Смысл операции знает только тот, кто её затеял, — он его и
     * передаёт.
     */
    updateSaleGuarantor: (saleId: string, fields: import('../src/saleGuarantor').SaleGuarantorData): Promise<Sale> => {
      const session = sessionOwnerId();
      return serializeWrite(`sales:${saleId}`, async () => {
        if (!session || sessionOwnerId() !== session) throw new Error('Аккаунт изменился. Откройте договор заново.');
        if (!navigator.onLine) throw new Error('Для сохранения поручителя нужен интернет. Изменения остались в форме.');
        if (await hasPendingFor('sales', saleId)) throw new Error('Дождитесь синхронизации договора и повторите сохранение поручителя.');
        if (sessionOwnerId() !== session) throw new Error('Аккаунт изменился. Откройте договор заново.');
        const res = await fetchWithAuth(`${API_URL}/data/sales/${encodeURIComponent(saleId)}/guarantor`, {method:'PATCH',body:JSON.stringify(fields)});
        const saved = await res.json().catch(()=>({}));
        if (!res.ok) throw new Error(saved.msg || saved.error || 'Не удалось сохранить поручителя.');
        if (!saved.id || saved.id !== saleId) throw new Error('Ответ сервера не подтверждён. Повторите сохранение.');
        if (sessionOwnerId() !== session) throw new Error('Аккаунт изменился. Откройте договор заново.');
        rememberServer('sales', saved);
        noteDelivered('sales', saved.id, saved);
        return saved;
      });
    },

    saveItem: (type: string, item: any, options?: { skipLimitCheck?: boolean; sales?: Sale[]; intent?: { kind: string; label?: string } }): Promise<any> => {
      if (!item?.id) return api.saveItemNow(type, item, options);
      // Записи одного объекта — строго по очереди (см. writeChains выше)
      return serializeWrite(`${type}:${item.id}`, async () => {
        if (await hasPendingFor(type, item.id)) {
          // Более ранняя версия ещё не отправлена — встаём за ней, а не обгоняем.
          // Это не «нет связи»: человеку предупреждение не показываем.
          console.log(`📦 ${type}/${item.id}: earlier version still queued — queuing behind it`);
          await queueSave(type, item, options?.intent);
          kickSync();
          return item;
        }
        const startedAt = Date.now();
        const saved = await api.saveItemNow(type, item, options);
        if (!saved?._isOffline) await dropSupersededSaves(type, item.id, startedAt);
        return saved;
      });
    },

    saveItemNow: async (type: string, item: any, options?: { skipLimitCheck?: boolean; sales?: Sale[]; intent?: { kind: string; label?: string } }): Promise<any> => {
      const recordSession=type==='customerRecords'?sessionOwnerId():undefined;
      if(type==='customerRecords'&&(!recordSession||recordSession!==item.createdByUserId))throw new Error('Аккаунт изменился. Откройте запись заново.');
      console.log(`💾 Saving ${type}:`, { id: item.id });

      // Связи нет — сразу в очередь, без восьмисекундного ожидания. Результат
      // тот же, что и после таймаута, только мгновенно.
      if (skipNetworkAttempt()) {
        console.log('📦 Queuing without attempt (network down)');
        await queueSave(type, item, options?.intent);
        return { ...item, _isOffline: true };
      }

      // Входа нет (истёк или потерян) — запрос заведомо отклонят. Сохраняем
      // в очередь и просим войти: запись уедет сразу после входа.
      if (!localStorage.getItem('token')) {
        await queueSave(type, item, options?.intent);
        loseSession();
        return { ...item, _isOffline: true };
      }

      try {
        // 🔥 fetchWithAuth сам добавит заголовки
        const res = await fetchWithAuth(`${API_URL}/data/${type}`, {
          method: 'POST',
          body: JSON.stringify(item)
        });

        if (!res.ok) {
          const errorData = await res.json().catch(() => ({}));

          if (res.status === 403 && (errorData.details?.limit || errorData.msg?.includes('лимит'))) {
            const limitError: any = new Error('LIMIT_EXCEEDED');
            limitError.isLimitError = true;
            limitError.message = errorData.msg || 'Превышен лимит договоров';
            limitError.details = errorData.details;
            limitError.hint = errorData.hint;
            throw limitError;
          }

          if (isRetryableStatus(res.status)) {
            throw transientError(`HTTP ${res.status}: ${errorData.msg || errorData.error || 'сервер временно недоступен'}`);
          }
          throw new Error(errorData.msg || errorData.error || `Failed to save ${type}`);
        }

        // Ответ «успех», но не JSON или оборван (смена сети на середине, страница
        // провайдера) — запись, скорее всего, дошла, но наверняка не знаем: повторим.
        const savedItem = await res.json().catch(() => { throw transientError('Ответ сервера не прочитан'); });
        if(type==='customerRecords'&&sessionOwnerId()!==recordSession)throw new Error('Аккаунт изменился. Откройте запись заново.');
        console.log(`✅ Saved ${type}: ${item.id}`);
        // Запись дошла — значит связь жива, и следующие можно пробовать сразу.
        markNetworkUp();
        rememberServer(type, savedItem && savedItem.id ? savedItem : item);
        noteDelivered(type, item.id, savedItem && savedItem.id ? savedItem : item);
        return savedItem;

        } catch (error: any) {
  if (error.message === 'TOKEN_EXPIRED') {
    // 🔒 Сессия истекла посреди сохранения — запись в очереди, после входа
    // уедет сама. Для вызывающего это то же, что сохранение без связи.
    console.warn("📦 Queuing for offline sync (session expired mid-save)");
    await queueSave(type, item, options?.intent);
    return { ...item, _isOffline: true };
  }

  console.warn("⚠️ Save error:", error);

  const isLimitError = error.isLimitError === true;
  
  // 🔹 ИСПРАВЛЕННАЯ ПРОВЕРКА: теперь ловит таймауты и отмены
  const isNetworkError = isNetworkFailure(error) || error?.isTransient === true;

  // Сверка с лимитом без сети — только для записи в лог, без отказа.
  //
  // Офлайн мы не выбрасываем работу человека: число договоров здесь — догадка
  // по кэшу, который мог устареть, а цена ошибки — потерянный договор или платёж.
  // Решает сервер при синхронизации — там есть настоящий счёт.
  //
  // Раньше здесь был throw внутри собственного try/catch: ошибка тут же
  // глоталась, то есть проверка ничего не делала, но выглядела работающей.
  if (isNetworkError && type === 'sales' && item.status !== 'DELETED') {
    try {
      const userStr = localStorage.getItem('user');
      if (userStr) {
        const user = JSON.parse(userStr);
        const limit = PLAN_CONTRACT_LIMITS[user.subscription?.plan] ?? 0;
        if (user.role !== 'admin' && limit !== -1) {
          const salesData = options?.sales ||
            (await offlineStorage.getCache('all_data'))?.sales || [];
          // Лимит касается только НОВЫХ договоров — ровно как на сервере:
          // правка и платёж по уже существующему лимитом не ограничены.
          const isNewContract = !salesData.some((s: any) => s.id === item.id);
          const currentCount = contractsTowardLimit(user.subscription?.plan, salesData);
          if (isNewContract && currentCount >= limit) {
            console.warn(
              `⚠️ Офлайн-сохранение договора сверх лимита тарифа ` +
              `${user.subscription?.plan}: сейчас ${currentCount}, лимит ${limit}. ` +
              `Запись всё равно в очереди; решит сервер при синхронизации.`
            );
          }
        }
      }
    } catch (limitErr) {
      console.warn('⚠️ Limit check in offline mode failed:', limitErr);
    }
  }

  if (isNetworkError && !isLimitError) {
    // Следующие записи этой же пачки ждать таймаут уже не будут.
    // Временный отказ сервера — не обрыв связи: следующие записи пусть пробуют.
    if (!error?.isTransient) markNetworkDown();
    console.log("📦 Queuing for offline sync (network/timeout)");
    await queueSave(type, item, options?.intent);
    
    // 🔑 🔑 🔑 КЛЮЧЕВОЕ ИЗМЕНЕНИЕ: возвращаем с флагом _isOffline!
    return { ...item, _isOffline: true };
  }

  console.error("❌ Validation/limit error (not queued):", error.message || error);
  throw error;
}
    },

    // 🔒 Документы клиентов (паспорта, договоры) больше не отдаются напрямую по ссылке —
    // сервер проверяет, что файл принадлежит этому пользователю. Значит запросить его
    // тегами <img src> / <a href> нельзя: браузер не шлёт с ними x-auth-token. Тянем
    // файл с заголовком и отдаём наружу blob-URL, который уже можно подставить в вёрстку.
    //
    // Возвращаемый URL создан через createObjectURL — вызывающий код обязан освободить
    // его через revokeObjectURL, иначе blob останется в памяти вкладки до перезагрузки.
    getDocumentUrl: async (fileUrl: string): Promise<string> => {
      // Старые документы лежали прямо в записи как base64 — их отдаём как есть
      if (fileUrl.startsWith('data:')) return fileUrl;

      // Сохранённые офлайн: файл ещё не уехал на сервер, лежит в IndexedDB
      if (fileUrl.startsWith('temp_doc_')) {
        const temp = await offlineStorage.getTempFile(fileUrl);
        if (!temp) throw new Error('Файл не найден в локальном хранилище');
        return URL.createObjectURL(temp.blob);
      }

      // Уже скачивали — не ходим в сеть повторно (и это же даёт офлайн-доступ)
      const cached = await offlineStorage.getCachedFile(fileUrl);
      if (cached) return URL.createObjectURL(cached.blob);

      const res = await fetchWithAuth(`${getOrigin()}${fileUrl}`, { timeout: 30000 });
      if (!res.ok) {
        if (res.status === 403) throw new Error('Нет доступа к этому документу');
        if (res.status === 404) throw new Error('Файл не найден на сервере');
        throw new Error(`Не удалось загрузить документ (${res.status})`);
      }

      const blob = await res.blob();
      // Кладём в кеш, чтобы документ открывался и без сети
      try {
        await offlineStorage.cacheFile({
          url: fileUrl,
          blob,
          mimeType: blob.type || 'application/octet-stream',
          fileName: fileUrl.split('/').pop() || 'document',
          fileSize: blob.size,
        });
      } catch { /* переполнен квотой — не повод не показать файл */ }

      return URL.createObjectURL(blob);
    },

    // Удаление файла документа с диска. Вызывать ДО сохранения карточки без этого
    // документа: сервер проверяет права по ссылке, которая ещё должна быть в записи.
    deleteDocumentFile: async (fileUrl: string): Promise<void> => {
      if (!fileUrl?.startsWith('/uploads/')) return; // офлайновые и base64 файла не имеют
      await fetchWithAuth(`${API_URL}/upload/document`, {
        method: 'DELETE',
        body: JSON.stringify({ fileUrl }),
      });
      // Локальный кеш тоже чистим, иначе удалённый документ продолжит открываться офлайн
      try { await offlineStorage.removeCachedFile(fileUrl); } catch { /* не критично */ }
    },

    // Полное удаление учётной записи. Пароль подтверждает, что это владелец.
    deleteAccount: async (password: string): Promise<{ deletedAccounts: number; deletedFiles: number }> => {
      const res = await fetchWithAuth(`${API_URL}/user/account`, {
        method: 'DELETE',
        body: JSON.stringify({ password }),
        timeout: 30000,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Не удалось удалить учётную запись');
      }
      return res.json();
    },

    // 🎁 Реферальная программа
    getReferralStats: async (): Promise<{
      code: string; invited: number; paid: number; daysEarned: number; rewardDays: number;
    }> => {
      const res = await fetchWithAuth(`${API_URL}/referral/stats`);
      if (!res.ok) throw new Error('Не удалось загрузить статистику приглашений');
      return res.json();
    },

    getReferralPending: async (): Promise<{ count: number; days: number; rewardDays: number }> => {
      const res = await fetchWithAuth(`${API_URL}/referral/pending`);
      if (!res.ok) return { count: 0, days: 0, rewardDays: 10 };
      return res.json();
    },

    markReferralPendingSeen: async (): Promise<void> => {
      await fetchWithAuth(`${API_URL}/referral/pending/seen`, { method: 'POST' });
    },

    adminGetReferrals: async (): Promise<any> => {
      const res = await fetchWithAuth(`${API_URL}/admin/referrals`);
      if (!res.ok) throw new Error('Не удалось загрузить реферальные данные');
      return res.json();
    },

    deleteItem: (type: string, id: string): Promise<{ success: boolean; isOffline?: boolean }> => {
      const recordSession=type==='customerRecords'?sessionOwnerId():undefined;
      return serializeWrite(`${type}:${id}`, async () => {
        if(type==='customerRecords'&&(!recordSession||recordSession!==sessionOwnerId()))throw new Error('Аккаунт изменился.');
        // Неотправленное сохранение этого объекта ещё в очереди — удаление за ним,
        // иначе очередь потом «воскресила» бы удалённое
        if (await hasPendingFor(type, id)) {
          if(type==='customerRecords'&&recordSession!==sessionOwnerId())throw new Error('Аккаунт изменился.');
          await offlineStorage.addToQueue({ type: 'deleteItem', collection: type, itemId: id,...(type==='customerRecords'?{ownerId:recordSession}:{}) });
          kickSync();
          return { success: true };
        }
        if(type==='customerRecords'&&recordSession!==sessionOwnerId())throw new Error('Аккаунт изменился.');
        return api.deleteItemNow(type, id);
      });
    },

    deleteItemNow: async (type: string, id: string): Promise<{ success: boolean; isOffline?: boolean }> => {
  const recordSession=type==='customerRecords'?sessionOwnerId():undefined;
  if(type==='customerRecords'&&!recordSession)throw new Error('Войдите в аккаунт.');
  // Удаление обычно идёт пачкой вместе с записями — по тем же причинам не ждём
  // таймаут на каждом, если связь только что оборвалась.
  if (skipNetworkAttempt()) {
    await offlineStorage.addToQueue({ type: 'deleteItem', collection: type, itemId: id,...(type==='customerRecords'?{ownerId:recordSession}:{}) });
    return { success: true, isOffline: true };
  }
  if (!localStorage.getItem('token')) {
    await offlineStorage.addToQueue({ type: 'deleteItem', collection: type, itemId: id,...(type==='customerRecords'?{ownerId:recordSession}:{}) });
    loseSession();
    return { success: true, isOffline: true };
  }

  try {
    const res = await fetchWithAuth(`${API_URL}/data/${type}/${id}`, {
      method: 'DELETE'
    });
    // Сервер временно недоступен — удаление не выполнено, повторим из очереди
    if (isRetryableStatus(res.status)) throw transientError(`HTTP ${res.status}`);
    if(type==='customerRecords'&&recordSession!==sessionOwnerId())throw new Error('Аккаунт изменился.');
    if(!res.ok&&type==='customerRecords'){
      const error=await res.json().catch(()=>({}));
      throw new Error(error.msg||error.error||'Не удалось удалить запись.');
    }
    markNetworkUp();
    if (res.ok) noteDelivered(type, id, null);
    return { success: true };
  } catch (error: any) {
    if (error.message === 'TOKEN_EXPIRED') {
      // 🔒 Сессия истекла посреди удаления — кладём в очередь, как и при сохранении,
      // чтобы действие пользователя не потерялось при жёстком редиректе на /login.
      await offlineStorage.addToQueue({
        type: 'deleteItem',
        collection: type,
        itemId: id,
        ...(type==='customerRecords'?{ownerId:recordSession}:{})
      });
      return { success: true, isOffline: true };
    }

    // 🔥 Отличаем реальный сетевой обрыв от настоящего отказа сервера (например,
    // "нельзя удалить поставщика с непогашенным долгом") — раньше сюда попадала
    // ЛЮБАЯ ошибка и молча уходила в офлайн-очередь, из-за чего легитимный отказ
    // сервера через 5 неудачных попыток синхронизации тихо исчезал без следа.
    const isNetworkError = isNetworkFailure(error) || error?.isTransient === true;

    if (!isNetworkError) {
      console.error("❌ Delete rejected by server (not queued):", error.message || error);
      throw error;
    }

    if (!error?.isTransient) markNetworkDown();
    console.warn("Offline mode: queuing delete", error);
    await offlineStorage.addToQueue({
      type: 'deleteItem',
      collection: type,
      itemId: id,
      ...(type==='customerRecords'?{ownerId:recordSession}:{})
    });

    // 🔑 Возвращаем статус, что удаление в офлайн-режиме
    return { success: true, isOffline: true };
  }
},

    resetAccountData: async () => {
        const res = await fetchWithAuth(`${API_URL}/user/data`, {
            method: 'DELETE'
        });
        if (!res.ok) throw new Error('Failed to reset account');
    },

    teamAccess: async () => {
        const res=await fetchWithAuth(API_URL+'/team/access',{cache:'no-store'});
        if(!res.ok) throw new Error('Не удалось проверить доступ.');
        return res.json();
    },
    teamActions: async (action?: Record<string,unknown>, employeeId?:string) => {
        const res=await fetchWithAuth(API_URL+'/team/actions'+(employeeId?'?employeeId='+encodeURIComponent(employeeId):''),{
          method:action?'POST':'GET',body:action?JSON.stringify(action):undefined,
        });
        const data=await res.json();
        if(!res.ok) throw new Error(data.msg||'Операция не выполнена.');
        return data;
    },

    updateUser: async (user: User) => {
        const res = await fetchWithAuth(API_URL+'/users/manage', {
          method: 'POST', body: JSON.stringify({ action:'update', userData:user })
        });
        const data=await res.json();
        if(!res.ok || !data.success) throw new Error(data.msg||'Изменения не сохранены.');
        return data;
    },

    deleteUser: async (userId: string) => {
        const response = await fetchWithAuth(API_URL+'/users/manage', {
            method: 'POST', body: JSON.stringify({ action:'delete', userData:{ id:userId } })
        });
        const data=await response.json();
        if(!response.ok || !data.success) throw Object.assign(new Error(data.msg||'Удаление не выполнено.'),{code:data.code});
    },

    updateProfile: async (userId: string, profileData: { name?: string; phone?: string; email?: string }): Promise<User> => {
        const res = await fetchWithAuth(`${API_URL}/users/manage`, {
            method: 'POST',
            body: JSON.stringify({
                action: 'update',
                userData: {
                    id: userId,
                    ...profileData
                }
            })
        });

        if (!res.ok) {
            const errorText = await res.text();
            throw new Error(`Server error ${res.status}: ${errorText}`);
        }

        const data = await res.json();

        if (data.user) {
            await offlineStorage.setCache('user_me', data.user);
            return data.user;
        }

        try {
            const updatedUser = await api.getMe();
            await offlineStorage.setCache('user_me', updatedUser);
            return updatedUser;
        } catch (error) {
            console.warn('⚠️ Failed to fetch fresh user, using local merge as last resort');
            const currentUser = await offlineStorage.getCache('user_me');
            const updatedUser: User = {
                ...(currentUser || {}),
                id: userId,
                ...profileData
            } as User;

            await offlineStorage.setCache('user_me', updatedUser);
            return updatedUser;
        }
    },

    updateOwnProfile: async (profile: { name: string; phone: string }): Promise<Pick<User, 'id' | 'name' | 'phone'>> => {
        const res = await fetchWithAuth(`${API_URL}/auth/profile`, { method: 'PATCH', body: JSON.stringify(profile) });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.msg || 'Не удалось сохранить профиль');
        return body;
    },

    requestPasswordCode: async (): Promise<{ expiresAt: string; retryAt: string }> => {
        const res = await fetchWithAuth(`${API_URL}/auth/password-code`, { method: 'POST', body: '{}', timeout: 30000 });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(body.msg || 'Не удалось отправить код'), { retryAt: body.retryAt });
        return body;
    },

    changePasswordWithCode: async (code: string, newPassword: string): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/auth/change-password`, {
            method: 'POST', body: JSON.stringify({ code, newPassword }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(body.msg || 'Не удалось сменить пароль'), { code: body.code });
    },

    changePassword: async (currentPassword: string, newPassword: string): Promise<{ success: true }> => {
        const res = await fetchWithAuth(`${API_URL}/auth/change-password`, {
            method: 'POST',
            body: JSON.stringify({ currentPassword, newPassword })
        });

        if (!res.ok) {
            const error = await res.json();
            if (res.status === 400 && error.code === 'WRONG_CURRENT_PASSWORD') {
                throw new Error('Неверный текущий пароль');
            }
            if (res.status === 400 && error.code === 'WEAK_PASSWORD') {
                throw new Error('Новый пароль слишком простой');
            }
            throw new Error(error.msg || error.error || 'Не удалось сменить пароль');
        }

        return { success: true };
    },

    // --- INTEGRATIONS ---
    /**
     * Срок подписки инстанса WhatsApp. Живёт на сервере, а не здесь: срок отдаёт
     * партнёрский метод Green API, а он требует партнёрский токен — секрет,
     * которому в браузере не место.
     */
    // ── Встроенный WhatsApp: подключение номера прямо в приложении ──────────
    // Ошибки сервера отдаём текстом — экран подключения показывает их как есть.
    waBuiltin: {
        start: async (): Promise<{ loggedIn: boolean }> => waJson(await fetchWithAuth(`${API_URL}/integrations/whatsapp/builtin/start`, { method: 'POST', timeout: 30000 })),
        qr: async (): Promise<{ loggedIn: boolean; qr?: string | null }> => waJson(await fetchWithAuth(`${API_URL}/integrations/whatsapp/builtin/qr`, { timeout: 20000 })),
        pair: async (phone: string): Promise<{ code: string; loggedIn?: boolean }> => waJson(await fetchWithAuth(`${API_URL}/integrations/whatsapp/builtin/pair`, {
            method: 'POST', body: JSON.stringify({ phone }), timeout: 40000,
        })),
        status: async (): Promise<{ exists: boolean; loggedIn: boolean; connected?: boolean; phone?: string | null; quota?: { limit: number; sent: number; left: number } | null }> =>
            waJson(await fetchWithAuth(`${API_URL}/integrations/whatsapp/builtin/status`, { timeout: 15000 })),
        disconnect: async (): Promise<void> => { await waJson(await fetchWithAuth(`${API_URL}/integrations/whatsapp/builtin/disconnect`, { method: 'POST', timeout: 20000 })); },
        /** PDF клиенту через встроенный WhatsApp — файл уходит через наш сервер */
        sendDocument: async (phone: string, fileName: string, blob: Blob): Promise<boolean | 'queued'> => {
            const base64 = await blobToBase64(blob);
            const res = await fetchWithAuth(`${API_URL}/integrations/whatsapp/send-document`, {
                method: 'POST', body: JSON.stringify({ phone, fileName, base64 }), timeout: 90000,
            });
            const outcome = await waJson(res);
            return outcome.queued ? 'queued' : outcome.success === true;
        },
    },

    getWhatsAppSubscription: async (): Promise<{
        connected: boolean;
        available?: boolean;
        reason?: string;
        expirationDate?: string | null;
        isExpired?: boolean;
        isFree?: boolean;
        tariff?: string | null;
        daysLeft?: number | null;
        planIssue?: 'quota' | 'unavailable' | null;
    }> => {
        const res = await fetchWithAuth(`${API_URL}/integrations/whatsapp/subscription`);
        if (!res.ok) return { connected: false };
        return res.json();
    },

    createWhatsAppInstance: async (phoneNumber: string): Promise<{ idInstance: string, apiTokenInstance: string }> => {
        try {
            const res = await fetchWithAuth(`${API_URL}/integrations/whatsapp/create`, {
                method: 'POST',
                body: JSON.stringify({ phoneNumber })
            });

            const contentType = res.headers.get("content-type");
            if (contentType && contentType.indexOf("application/json") !== -1) {
                const data = await res.json();
                if (!res.ok) throw new Error(data.msg || data.details || 'Ошибка создания инстанса');
                return data;
            } else {
                const text = await res.text();
                console.error("Non-JSON response from server:", text);
                throw new Error(`Server returned non-JSON error: ${res.status} ${res.statusText}`);
            }
        } catch (error: any) {
            console.error("Create WhatsApp Instance Error:", error);
            throw error;
        }
    },

    // --- ADMIN METHODS ---
    // --- 🛒 МАГАЗИН ---
    /**
     * Загружает картинку товара. Сжатие делается ДО вызова, в браузере
     * (см. src/imageCompress.ts): снимок с телефона иначе упирается в лимит
     * загрузки в 5 МБ и подолгу едет на мобильном интернете.
     */
    uploadProductImage: async (file: File): Promise<string> => {
        const form = new FormData();
        form.append('file', file);
        const token = localStorage.getItem('token');
        const res = await fetch(`${API_URL}/upload/product-image`, {
            method: 'POST',
            headers: token ? { 'x-auth-token': token } : undefined,
            body: form
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.fileUrl) throw new Error(data.error || 'Не удалось загрузить картинку');
        return data.fileUrl as string;
    },

    // --- 🧾 ОПЛАТЫ И ЧЕКИ ---
    /** Админ: у кого подключён WhatsApp, на связи ли, сколько отправлено */
    adminGetWhatsApp: async (): Promise<AdminWhatsAppReport> => {
        const res = await fetchWithAuth(`${API_URL}/admin/whatsapp`, { timeout: 30000 });
        if (!res.ok) throw new Error('Не удалось загрузить WhatsApp-подключения');
        return res.json();
    },
    /** Админ: самоулучшение агента — сигналы, выводы, разбор */
    adminCheckAiFeedback:async(key:string)=>{
        const r=await fetchWithAuth(API_URL+'/admin/ai/quality/checks/'+encodeURIComponent(key),{method:'POST'});
        if(!r.ok)throw new Error('Проверка недоступна');
    },
    adminGetAiQuality: async (): Promise<AdminAiQuality> => {
        const res = await fetchWithAuth(`${API_URL}/admin/ai/quality`, { timeout: 30000 });
        if (!res.ok) throw new Error('Не удалось загрузить');
        return res.json();
    },
    adminAiReview: async (): Promise<{ proposed: number; cases: number; skipped?: boolean }> => {
        const res = await fetchWithAuth(`${API_URL}/admin/ai/quality/review`, { method: 'POST', timeout: 120000 });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.msg || 'Разбор не получился');
        return data;
    },
    adminAiLesson: async (id: number, action: 'apply' | 'reject' | 'remove'): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/admin/ai/lessons/${id}/${action}`, { method: 'POST', timeout: 200000 });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.msg || 'Не получилось');
    },
    adminAiAutoApply: async (autoApply: boolean): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/admin/ai/quality/settings`, { method: 'PUT', body: JSON.stringify({ autoApply }) });
        if (!res.ok) throw new Error('Не удалось сохранить');
    },
    /** Админ: запросы, токены и стоимость ИИ по пользователям за месяц (ГГГГ-ММ) */
    adminGetAi: async (month?: string): Promise<AdminAiReport> => {
        const res = await fetchWithAuth(`${API_URL}/admin/ai${month ? `?month=${encodeURIComponent(month)}` : ''}`, { timeout: 30000 });
        if (!res.ok) throw new Error('Не удалось загрузить данные ИИ');
        return res.json();
    },
    adminDisconnectWhatsApp: async (userId: string): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/admin/whatsapp/${encodeURIComponent(userId)}/disconnect`, { method: 'POST', timeout: 20000 });
        if (!res.ok) throw new Error('Не удалось отключить');
    },

    adminGetPayments: async (): Promise<AdminPayment[]> => {
        const res = await fetchWithAuth(`${API_URL}/admin/payments`);
        if (!res.ok) throw new Error('Не удалось загрузить оплаты');
        return res.json();
    },

    // Прикладывает чек НПД к оплате и отправляет его человеку письмом.
    adminAttachReceipt: async (
        paymentId: string,
        receipt: { number?: string; url?: string; send?: boolean }
    ): Promise<{ success: boolean; sent: boolean }> => {
        const res = await fetchWithAuth(`${API_URL}/admin/payments/${paymentId}/receipt`, {
            method: 'POST',
            body: JSON.stringify(receipt)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.msg || 'Не удалось сохранить чек');
        return data;
    },

    // --- 🧾 «МОЙ НАЛОГ»: автоматические чеки самозанятого ---
    adminNpd: async (path: string = '', body?: any): Promise<any> => {
        const res = await fetchWithAuth(`${API_URL}/admin/npd${path}`, body === undefined
            ? { timeout: 20000 }
            : { method: 'POST', body: JSON.stringify(body), timeout: 30000 });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.msg || 'Ошибка «Мой налог»');
        return data;
    },
    adminNpdPayment: async (paymentId: string, action: 'npd-issue' | 'npd-cancel', body: any = {}): Promise<any> => {
        const res = await fetchWithAuth(`${API_URL}/admin/payments/${encodeURIComponent(paymentId)}/${action}`, {
            method: 'POST', body: JSON.stringify(body), timeout: 30000,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.msg || 'Ошибка «Мой налог»');
        return data;
    },

    // --- 🤝 БИЗНЕС-ПАРТНЁРЫ ---
    // Условия партнёрства. termMonths: null — бессрочно.
    adminSetPartner: async (
        userId: string,
        params: { enabled: boolean; percent?: number; termMonths?: number | null }
    ): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/admin/users/${userId}/partner`, {
            method: 'PATCH',
            body: JSON.stringify(params)
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.msg || 'Не удалось сохранить условия партнёрства');
        }
    },

    adminGetPartners: async (): Promise<PartnerRow[]> => {
        const res = await fetchWithAuth(`${API_URL}/admin/partners`);
        if (!res.ok) throw new Error('Не удалось загрузить партнёров');
        return res.json();
    },

    adminPayPartner: async (
        partnerId: string,
        // requestId — если выплата закрывает заявку партнёра: тогда она
        // помечается исполненной той же транзакцией, что записывает перевод.
        payout: { amount: number; method?: string; receipt?: string; note?: string; requestId?: string }
    ): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/admin/partners/${partnerId}/payout`, {
            method: 'POST',
            body: JSON.stringify(payout)
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.msg || 'Не удалось записать выплату');
        }
    },

    // Своя статистика партнёра. isPartner: false — блок просто не показывается.
    getPartnerSummary: async (): Promise<PartnerSummary> => {
        const res = await fetchWithAuth(`${API_URL}/partner/summary`);
        if (!res.ok) return { isPartner: false };
        return res.json();
    },

    /**
     * Заявка на вывод партнёрского вознаграждения.
     *
     * Без офлайн-очереди намеренно: это просьба к живому человеку, а не запись
     * в свой учёт. Отложенная на сутки заявка пришла бы с суммой, которой уже
     * может не быть, — лучше честный отказ «нет связи» и повтор.
     */
    requestPartnerPayout: async (body: {
      amount: number; method?: string; details: string; comment?: string;
    }): Promise<{ success: boolean; id: string }> => {
        const res = await fetchWithAuth(`${API_URL}/partner/payout-request`, {
            method: 'POST',
            body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        // Сервер объясняет отказ словами — показываем именно их: за «HTTP 400»
        // не видно ни порога, ни доступной суммы.
        if (!res.ok) throw new Error(data.msg || 'Не удалось отправить заявку');
        return data;
    },

    cancelPartnerPayout: async (id: string): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/partner/payout-request/${id}/cancel`, {
            method: 'POST',
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.msg || 'Не удалось отменить заявку');
        }
    },

    getPartnerPayoutRequests: async (status: 'pending' | 'all' = 'pending'): Promise<any[]> => {
        const res = await fetchWithAuth(`${API_URL}/admin/partner-payout-requests?status=${status}`);
        if (!res.ok) return [];
        return res.json();
    },

    rejectPartnerPayout: async (id: string, reason: string): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/admin/partner-payout-requests/${id}/reject`, {
            method: 'POST',
            body: JSON.stringify({ reason }),
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.msg || 'Не удалось отклонить заявку');
        }
    },

    adminGetUsers: async (): Promise<User[]> => {
        const res = await fetchWithAuth(`${API_URL}/admin/users`);
        if (!res.ok) throw new Error('Failed to fetch users');
        return res.json();
    },

    adminSetSubscription: async (
        userId: string,
        plan: SubscriptionPlan,
        duration: { unit: 'days' | 'months'; amount: number; unlimited?: boolean }
    ): Promise<any> => {
        const res = await fetchWithAuth(`${API_URL}/admin/set-subscription`, {
            method: 'POST',
            body: JSON.stringify({ userId, plan, unit: duration.unit, amount: duration.amount, unlimited: !!duration.unlimited })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.msg || 'Failed to set subscription');
        return data.subscription;
    },

    // Личный образец договора: файлы передаются только по явному действию пользователя.
    recognizeContractTemplate: async (files: File[], signal?: AbortSignal): Promise<{
      id: string; name: string; fontFamily: 'serif' | 'sans'; fontSize: number;
      layout: import('../types').CustomContractTemplate['layout'];
      warnings: string[]; pages: number; attemptsLeft: number | null;
    }> => {
      const body = new FormData();
      files.forEach(file => body.append('files', file));
      body.append('consent', 'true');
      const res = await fetchWithAuth(`${API_URL}/contract-templates/recognize`, {
        method: 'POST', body, timeout: 150000, signal,
      });
      const data = await res.json().catch(() => ({
        msg: res.status === 413 ? 'Файл слишком большой. Попробуйте уменьшить его.' : 'Не удалось распознать образец.',
      }));
      if (!res.ok) throw new Error(data.msg || 'Не удалось распознать образец.');
      return data;
    },

    // === ВХОД «ЧЕРЕЗ FINUCHET» ДЛЯ ПОМОЩНИКОВ ===
    // Страницу согласия рисует приложение, а решение и выдачу кода делает сервер.
    oauthAuthorizeInfo: async (request: Record<string, string>): Promise<{
        app: { name: string };
        scopes: { key: string; title: string }[];
        allowed: boolean;
        reason: string | null;
    }> => {
        const qs = new URLSearchParams(request).toString();
        const res = await fetchWithAuth(`${API_URL}/oauth/authorize-info?${qs}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error_description || data.msg || 'Не удалось подготовить подключение');
        return data;
    },

    oauthApprove: async (request: Record<string, string>): Promise<{ redirectTo: string }> => {
        const res = await fetchWithAuth(`${API_URL}/oauth/authorize`, {
            method: 'POST',
            body: JSON.stringify(request)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error_description || data.msg || 'Не удалось подтвердить доступ');
        return data;
    },

    listOAuthConnections: async (): Promise<OAuthConnection[]> => {
        const res = await fetchWithAuth(`${API_URL}/oauth/connections`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.msg || 'Не удалось загрузить подключения');
        return data.connections || [];
    },

    revokeOAuthConnection: async (id: string): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/oauth/connections/${id}`, { method: 'DELETE' });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.msg || 'Не удалось отключить');
        }
    },

    adminListOAuthClients: async (): Promise<OAuthClientInfo[]> => {
        const res = await fetchWithAuth(`${API_URL}/admin/oauth/clients`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.msg || 'Не удалось загрузить список');
        return data.clients || [];
    },

    adminCreateOAuthClient: async (name: string, redirectUris: string[]): Promise<OAuthClientCreated> => {
        const res = await fetchWithAuth(`${API_URL}/admin/oauth/clients`, {
            method: 'POST',
            body: JSON.stringify({ name, redirectUris })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.msg || 'Не удалось создать помощника');
        return data;
    },

    adminUpdateOAuthClientUris: async (id: string, redirectUris: string[]): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/admin/oauth/clients/${id}`, {
            method: 'PATCH',
            body: JSON.stringify({ redirectUris })
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.msg || 'Не удалось обновить адреса возврата');
        }
    },

    adminDisableOAuthClient: async (id: string): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/admin/oauth/clients/${id}`, { method: 'DELETE' });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.msg || 'Не удалось отключить помощника');
        }
    },

    // === API-КЛЮЧИ ===
    // Сам ключ сервер отдаёт один раз — при создании. Дальше у нас есть только
    // начало ключа для опознания в списке.
    listApiKeys: async (): Promise<ApiKeyInfo[]> => {
        const res = await fetchWithAuth(`${API_URL}/api-keys`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.msg || 'Не удалось загрузить ключи');
        return data.keys || [];
    },

    createApiKey: async (name: string, scopes: ApiKeyScope[]): Promise<ApiKeyCreated> => {
        const res = await fetchWithAuth(`${API_URL}/api-keys`, {
            method: 'POST',
            body: JSON.stringify({ name, scopes })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.msg || 'Не удалось создать ключ');
        return data;
    },

    revokeApiKey: async (id: string): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/api-keys/${id}`, { method: 'DELETE' });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.msg || 'Не удалось отозвать ключ');
        }
    },

    adminListUserApiKeys: async (userId: string): Promise<ApiKeyInfo[]> => {
        const res = await fetchWithAuth(`${API_URL}/admin/users/${userId}/api-keys`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.msg || 'Не удалось загрузить ключи');
        return data.keys || [];
    },

    adminRevokeApiKey: async (id: string): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/admin/api-keys/${id}`, { method: 'DELETE' });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.msg || 'Не удалось отозвать ключ');
        }
    },

    adminGenerateUserApiKey: async (userId: string): Promise<string> => {
        const res = await fetchWithAuth(`${API_URL}/admin/generate-user-api-key`, {
            method: 'POST',
            body: JSON.stringify({ userId })
        });
        const data = await res.json();
        if (!res.ok) throw new Error('Failed to generate API Key');
        return data.apiKey;
    },

    // === КАЛЬКУЛЯТОР ===
    saveCalculatorConfig: async (config: {
        defaultRate: number;
        termRates: { months: number; rate: number }[];
        // Правила расчёта тоже уходят в ссылку — иначе клиент увидит не ту сумму,
        // которую посчитал менеджер
        roundStep?: number;
        roundDir?: 'up' | 'down';
        markupOnRemainder?: boolean;
        categories?: CalculatorCategory[];
        downDiscounts?: DownDiscount[];
        /** Адрес ссылки: rassrochka.pro/c/<slug>; пусто — из названия компании */
        slug?: string;
        companyName?: string;
    }): Promise<{ configId: string; slug?: string }> => {
        const res = await fetchWithAuth(`${API_URL}/calculator-configs`, {
            method: 'POST',
            body: JSON.stringify(config)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.msg || data.error || 'Не удалось сохранить настройки калькулятора');
        return { configId: data.configId, slug: data.slug || undefined };
    },

    // 🔥 ПУБЛИЧНЫЙ — обычный fetch (без токена)
    getCalculatorConfig: async (configId: string): Promise<{ defaultRate: number; termRates: { months: number; rate: number }[]; sellerPhone?: string; roundStep?: number; roundDir?: 'up' | 'down'; markupOnRemainder?: boolean; categories?: CalculatorCategory[]; downDiscounts?: DownDiscount[]; }> => {
        const res = await fetch(`${API_URL}/calculator-configs/${configId}`, {
            headers: { 'Content-Type': 'application/json' }
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.msg || data.error || 'Не удалось загрузить настройки калькулятора');
        return data;
    },

    // === УНИВЕРСАЛЬНЫЕ HTTP МЕТОДЫ (используют fetchWithAuth) ===
    get: async <T>(url: string, params?: Record<string, any>): Promise<T> => {
        const queryString = params ? '?' + new URLSearchParams(params).toString() : '';
        const res = await fetchWithAuth(`${API_URL}${url}${queryString}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.msg || data.error || `GET ${url} failed`);
        return data;
    },

    post: async <T>(url: string, data?: any): Promise<T> => {
        const res = await fetchWithAuth(`${API_URL}${url}`, {
            method: 'POST',
            body: data ? JSON.stringify(data) : undefined
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.msg || json.error || `POST ${url} failed`);
        return json;
    },

    put: async <T>(url: string, data?: any): Promise<T> => {
        const res = await fetchWithAuth(`${API_URL}${url}`, {
            method: 'PUT',
            body: data ? JSON.stringify(data) : undefined
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.msg || json.error || `PUT ${url} failed`);
        return json;
    },

    patch: async <T>(url: string, data?: any): Promise<T> => {
        const res = await fetchWithAuth(`${API_URL}${url}`, {
            method: 'PATCH',
            body: data ? JSON.stringify(data) : undefined
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.msg || json.error || `PATCH ${url} failed`);
        return json;
    },

    delete: async <T>(url: string): Promise<T> => {
        const res = await fetchWithAuth(`${API_URL}${url}`, {
            method: 'DELETE'
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.msg || json.error || `DELETE ${url} failed`);
        return json;
    },

    /**
     * Лента уведомлений. `since` — ISO-дата, старше которой не показываем
     * (окно уведомлений берёт неделю), `unread` — только непрочитанные,
     * `cursor` — продолжение ленты с последней загруженной записи.
     */
    getNotifications: async (opts?: {
        cursor?: string; archived?: boolean; since?: string; unread?: boolean; limit?: number;
    }): Promise<{ items: AppNotification[]; nextCursor: string | null }> => {
        const params: Record<string, string> = {};
        if (opts?.cursor) params.cursor = opts.cursor;
        if (opts?.archived) params.archived = 'true';
        if (opts?.since) params.since = opts.since;
        if (opts?.unread) params.unread = 'true';
        if (opts?.limit) params.limit = String(opts.limit);
        return api.get('/notifications', Object.keys(params).length ? params : undefined);
    },

    getUnreadNotificationCount: async (): Promise<number> => {
        const data = await api.get<{ count: number }>('/notifications/unread-count');
        return data.count;
    },

    markNotificationRead: async (id: string): Promise<{ success: boolean }> => {
        try {
            return await api.post(`/notifications/${id}/read`);
        } catch (error) {
            // Скорее всего офлайн/таймаут — не теряем действие, дожмём при следующем подключении
            addPendingNotifRead(id);
            throw error;
        }
    },

    markAllNotificationsRead: async (): Promise<{ success: boolean }> => {
        try {
            return await api.post('/notifications/read-all');
        } catch (error) {
            localStorage.setItem(PENDING_NOTIF_READ_ALL_KEY, 'true');
            throw error;
        }
    },

    // Дожимает пропущенные из-за офлайна пометки "прочитано" — безопасно звать часто
    // (при пустой очереди ничего не делает и не бросает ошибок).
    flushPendingNotificationReads: async (): Promise<void> => {
        const readAllPending = localStorage.getItem(PENDING_NOTIF_READ_ALL_KEY) === 'true';
        if (readAllPending) {
            try {
                await api.post('/notifications/read-all');
                localStorage.removeItem(PENDING_NOTIF_READ_ALL_KEY);
                localStorage.removeItem(PENDING_NOTIF_READS_KEY);
            } catch {
                // всё ещё офлайн — попробуем в следующий раз
            }
            return;
        }

        const pending = getPendingNotifReads();
        if (pending.length === 0) return;

        const stillFailed: string[] = [];
        for (const id of pending) {
            try {
                await api.post(`/notifications/${id}/read`);
            } catch {
                stillFailed.push(id);
            }
        }
        if (stillFailed.length > 0) {
            localStorage.setItem(PENDING_NOTIF_READS_KEY, JSON.stringify(stillFailed));
        } else {
            localStorage.removeItem(PENDING_NOTIF_READS_KEY);
        }
    },

    archiveNotification: async (id: string): Promise<{ success: boolean }> => {
        return api.post(`/notifications/${id}/archive`);
    },

    unarchiveNotification: async (id: string): Promise<{ success: boolean }> => {
        return api.post(`/notifications/${id}/unarchive`);
    },

    getPushPublicKey: async (): Promise<{ publicKey: string | null }> => {
        return api.get('/push/public-key');
    },

    subscribePush: async (subscription: PushSubscriptionJSON): Promise<{ success: boolean }> => {
        return api.post('/push/subscribe', subscription);
    },

    unsubscribePush: async (endpoint: string): Promise<{ success: boolean }> => {
        return api.post('/push/unsubscribe', { endpoint });
    },

    getPushSubscriptions: async (): Promise<{ id: string; userAgent?: string; createdAt: string }[]> => {
        return api.get('/push/subscriptions');
    },

    // Push в iOS-приложении через APNs (см. src/nativePush.ts)
    /** Учётные цены ЦБ на золото и серебро, ₽ за грамм — для нисаба закята */
    getMetalPrices: async (): Promise<{ gold: number; silver: number; date: string; source: string }> => {
        return api.get('/zakat/metal-prices');
    },
    getNativePushConfig: async (): Promise<{ ios: boolean }> => {
        return api.get('/push/native-config');
    },

    subscribeNativePush: async (token: string): Promise<{ success: boolean }> => {
        return api.post('/push/native/subscribe', { token, platform: 'ios' });
    },

    unsubscribeNativePush: async (token: string): Promise<{ success: boolean }> => {
        return api.post('/push/native/unsubscribe', { token });
    },

    // Цены и скидки задаёт сервер (PLAN_PRICES/DURATION_DISCOUNTS в server/index.js) —
    // он же считает сумму платежа, поэтому витрина должна показывать именно их.
    getPricing: async (): Promise<{
        prices: Record<string, number>;
        discounts: Record<string, number>;
        limits: Record<string, PlanLimits>;
        /** Тарифы FinUchetGPT, которые можно добавить к оплате (нет у старого сервера) */
        aiPlans?: { key: string; name: string; price: number; monthly: number }[];
    }> => {
        return api.get('/payment/pricing');
    },

    // 💰 Премия сотрудника. Считается на сервере: в браузере у сотрудника
    // данные урезаны по доступным счетам, и расчёт в пуле вышел бы неверным.
    getMyBonus: async (): Promise<{
        enabled: boolean; percentage?: number; base?: string; source?: string;
        since?: string | null; accrued?: number; paid?: number; balance?: number;
    }> => {
        return api.get('/my-bonus');
    },

    // === РЕЗЕРВНОЕ КОПИРОВАНИЕ НА ПОЧТУ (server/backup.js) ===
    // Настройки хранятся на сервере отдельно от AppSettings, поэтому свои методы,
    // а не общий saveItem('settings', ...).
    getBackupSettings: async (): Promise<BackupSettings> => {
        return api.get('/backup/settings');
    },

    updateBackupSettings: async (payload: { enabled: boolean; frequency: BackupFrequency }): Promise<BackupSettings> => {
        return api.put('/backup/settings', payload);
    },

    runBackupNow: async (): Promise<{ ok: boolean; status: string }> => {
        return api.post('/backup/run-now');
    },

    requestBackupExtraEmail: async (email: string): Promise<{ ok: boolean }> => {
        return api.post('/backup/extra-email/request', { email });
    },

    confirmBackupExtraEmail: async (code: string): Promise<BackupSettings> => {
        return api.post('/backup/extra-email/confirm', { code });
    },

    // Отмена незавершённого подтверждения: гасит extra_email_pending на сервере,
    // иначе карточка при следующем открытии снова покажет ввод кода.
    cancelBackupExtraEmail: async (): Promise<BackupSettings> => {
        return api.post('/backup/extra-email/cancel');
    },

    removeBackupExtraEmail: async (): Promise<BackupSettings> => {
        return api.delete('/backup/extra-email');
    },

    sendOverdueReminder: async (payload: {
      customerId: string;
      phone: string;
      customerName: string;
      productName: string;
      overdueAmount: number;
      monthlyPayment?: number;
      totalToPay?: number;
      monthsOverdue: number;
      template?: 'overdue';
    }): Promise<{ success: boolean }> => {
      const res = await fetchWithAuth(`${API_URL}/integrations/whatsapp/send-reminder`, {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || data.msg || 'Не удалось отправить напоминание');
      }
      return data;
    },

    sendOverdueReminderAll: async (payload?: {
      template?: 'overdue';
    }): Promise<{
      success: boolean;
      /** Встроенный WhatsApp: рассылка идёт в фоне, итог — уведомлением */
      background?: boolean;
      results: {
        total: number;
        sent: number;
        failed: number;
        errors: Array<{ customer: string; error: string }>;
      }
    }> => {
      const res = await fetchWithAuth(`${API_URL}/integrations/whatsapp/send-reminder-all`, {
        method: 'POST',
        body: JSON.stringify(payload || {})
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || data.msg || 'Не удалось отправить напоминания');
      }
      return data;
    },

    adminGetStats: async (): Promise<{
      totalUsers: number;
      activeSubscriptions: number;
      totalContracts: number;
      planBreakdown: Record<string, number>;
      expiringSoon: number;
      newUsersLast7Days: number;
    }> => {
      const res = await fetchWithAuth(`${API_URL}/admin/stats`);
      if (!res.ok) throw new Error('Failed to fetch stats');
      return res.json();
    },

    /** ИИ-агент (server/ai/assistant.js) */
    aiAssistant: {
      rate:async(turnId:string,rating:string|null)=>{
        const r=await fetchWithAuth(API_URL+'/ai/assistant/feedback',{method:'PUT',body:JSON.stringify({turnId,rating})});
        if(!r.ok)throw new Error('Не удалось сохранить оценку.');
      },
      ensureSynced: requireSyncedAccountingAudit,
      myDay: async () => {
        await requireSyncedAccountingAudit();
        const res=await fetchWithAuth(`${API_URL}/ai/assistant/my-day`,{cache:'no-store'});
        const data=await res.json();
        if(!res.ok)throw new Error(data.msg||'Не удалось получить сводку.');
        return data;
      },
      accountingAudit: {
        create: async (body: AccountingAuditRequest): Promise<any> => {
          await requireSyncedAccountingAudit();
          const res=await fetchWithAuth(`${API_URL}/ai/assistant/accounting-audit`,{method:'POST',body:JSON.stringify(body),timeout:60000});
          const data=await res.json();if(!res.ok)throw Object.assign(new Error(data.msg || 'Проверка не выполнена.'),{code:data.code});return data;
        },
        report: async (id:string, opts:{offset?:number;limit?:number;severity?:string;kind?:string;status?:string}={}):Promise<AuditReport> => {
          const query=new URLSearchParams(Object.entries(opts).filter(([,v])=>v!==undefined&&v!=='').map(([k,v])=>[k,String(v)]));
          const res=await fetchWithAuth(`${API_URL}/ai/assistant/accounting-audit/${encodeURIComponent(id)}?${query}`,{timeout:60000});
          const data=await res.json();if(!res.ok)throw new Error(data.msg || 'Отчёт недоступен.');return data;
        },
        review: async (reportId:string,findingId:string,checked:boolean):Promise<void> => {
          await requireSyncedAccountingAudit();
          const res=await fetchWithAuth(`${API_URL}/ai/assistant/accounting-audit/${encodeURIComponent(reportId)}/findings/${encodeURIComponent(findingId)}/review`,{method:'POST',body:JSON.stringify({checked})});
          const data=await res.json();if(!res.ok)throw new Error(data.msg||'Отметка не сохранена.');
        },
        prepareRepair:async(reportId:string,findingId:string,requestId:string):Promise<import('../src/accountingAudit').AuditRepairPreview>=>{
          await requireSyncedAccountingAudit();
          const res=await fetchWithAuth(`${API_URL}/ai/assistant/accounting-audit/${encodeURIComponent(reportId)}/findings/${encodeURIComponent(findingId)}/repair`,{method:'POST',body:JSON.stringify({requestId})});
          const data=await res.json();if(!res.ok)throw new Error(data.msg||'Не удалось подготовить исправление.');return data;
        },
        repairAction:async(id:string,action:'confirm'|'undo'|'cancel'):Promise<{ok:boolean;text?:string;undoUntil?:string|null}>=>{
          if(action!=='cancel')await requireSyncedAccountingAudit();
          const res=await fetchWithAuth(`${API_URL}/ai/assistant/accounting-audit/repairs/${encodeURIComponent(id)}/${action}`,{method:'POST',body:JSON.stringify({confirmed:true})});
          const data=await res.json();if(!res.ok)throw new Error(data.msg||'Действие не выполнено.');return data;
        },
        source: async (reportId:string, source:{kind:string;id:string;contractId?:string}):Promise<AuditSource> => {
          const query=new URLSearchParams(Object.entries(source).filter(([k,v])=>['kind','id','contractId'].includes(k)&&v!=null).map(([k,v])=>[k,String(v)]));
          const res=await fetchWithAuth(`${API_URL}/ai/assistant/accounting-audit/${encodeURIComponent(reportId)}/source?${query}`);
          const data=await res.json();if(!res.ok)throw new Error(data.msg || 'Запись недоступна.');return data;
        },
      },

      claimClientAction: async (id: string, cancelDocument = false, paymentReceipt?: {retryAfter?: string}): Promise<import('../components/AIActionCard').PaymentReceipt & {claimed:boolean;result?:any;document?:{sale:Sale;customer:Customer}}> => {
        await requireSyncedAccountingAudit();
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/client-actions/${encodeURIComponent(id)}/claim`,{method:'POST',body:JSON.stringify({contractDelivery:1,receiptDelivery:1,cancelDocument,
          ...(paymentReceipt && {paymentReceipt:true,retryAfter:paymentReceipt.retryAfter})})});
        const body=await res.json(); if (!res.ok) throw new Error(body.msg || 'Действие недоступно'); return body;
      },
      sendContractDocument: async (id: string, fileName: string, blob: Blob) => {
        const base64 = await blobToBase64(blob);
        try {
          const res = await fetchWithAuth(`${API_URL}/ai/assistant/client-actions/${encodeURIComponent(id)}/contract`, {
            method:'POST', body:JSON.stringify({base64,fileName}), timeout:90000,
          });
          const body = await res.json();
          if(res.ok && typeof body.result?.ok==='boolean' && typeof body.result.text==='string')return {...body.result,recorded:true};
          if(res.status===403 || res.status===429)return {ok:false,refused:res.status,text:res.status===429
            ? 'Документ не отправлен. Достигнут лимит отправки. Повторите запрос позже.'
            : 'Документ не отправлен. Проверьте доступ к WhatsApp.'};
        } catch { /* запоздалый ответ не означает отказ WhatsApp */ }
        return {ok:false,uncertain:true,recorded:true,text:'Не удалось подтвердить отправку. Проверьте чат клиента перед повтором.'};
      },
      finishClientAction: async (id: string, result: any): Promise<any> => {
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/client-actions/${encodeURIComponent(id)}/finish`,{method:'POST',body:JSON.stringify(result)});
        const body=await res.json(); if (!res.ok) throw new Error(body.msg || 'Проверьте результат операции'); return body.result;
      },
      previewStatement: async (csv: string): Promise<{ rows: any[] }> => {
        await requireSyncedAccountingAudit();
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/statement/preview`, { method: 'POST', body: JSON.stringify({ csv }) });
        const result = await res.json();
        if (!res.ok) throw new Error(result.msg || 'Не удалось проверить выписку');
        return result;
      },
      history: async (): Promise<{ threadId: string; messages: any[]; focus?: AIConversationFocus | null }> => {
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/history`);
        if (!res.ok) throw new Error('История недоступна');
        return res.json();
      },
      clearHistory: async (archive = false): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/history${archive ? '/new' : ''}`, { method: archive ? 'POST' : 'DELETE' });
        if (!res.ok) throw new Error((await res.json()).msg || 'Не удалось очистить историю');
      },
      journal: async (): Promise<{ actions: any[] }> => {
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/journal`);
        if (!res.ok) throw new Error('Журнал недоступен');
        return res.json();
      },
      aliceInbox: async (): Promise<{ messages: { id: string; question: string; reply: string; actions: any[]; expired?: boolean }[] }> => {
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/alice/inbox`);
        if (!res.ok) throw new Error('Не удалось получить ответы Алисы');
        return res.json();
      },
      acknowledgeAlice: async (ids: string[]): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/alice/inbox/ack`, { method: 'POST', body: JSON.stringify({ ids }) });
        if (!res.ok) throw new Error('Не удалось отметить ответы Алисы');
      },
      status: async (): Promise<any> => {
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/status`);
        if (!res.ok) throw new Error('Не удалось загрузить агента');
        return res.json();
      },
      consent: async (): Promise<void> => {
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/consent`, { method: 'POST' });
        if (!res.ok) throw new Error('Не удалось сохранить согласие');
      },
      /**
       * Ответ агента; ошибка несёт code: AI_CONSENT_REQUIRED | AI_LIMIT.
       * onStep — что агент делает сейчас («Ищу клиента…»): тогда сервер
       * отвечает потоком строк JSON (NDJSON), итог — в последней строке.
       */
      message: async (
        body: { quickView?:'day'|'cash'; dayFilter?:{ids:string[];days?:number;promises?:boolean}; screen?:Omit<import('../src/agentScreen').AgentScreen,'label'>; text?: string; history?: { role: string; text: string; image?: string }[]; image?: string; images?: string[]; audio?: { data: string; format: string }; mode?: 'auto' | 'confirm'; requestId?: string; sharedHistory?: boolean; auditReportId?: string },
        signal?: AbortSignal,
        onStep?: (label: string) => void,
        /** Текст ответа по мере появления: кусок; null — начать заново */
        onDelta?: (piece: string | null) => void,
      ): Promise<{ reply: string; actions: any[]; left: number; dayData?:import('../components/AIMyDay').DayReport; reportContext?: {account:string;period:string;metric:string;investor?:string}; cancelled?: boolean; heard?: string; focus?: AIConversationFocus | null }> => {
        await requireSyncedAccountingAudit();
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/message`, {
          method: 'POST', body: JSON.stringify(onStep ? { ...body, stream: true } : body), timeout: 200000, signal,
        });
        if (onStep && res.ok && res.body && /ndjson/.test(res.headers.get('content-type') || '')) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (value) buf += decoder.decode(value, { stream: true });
            let nl: number;
            while ((nl = buf.indexOf('\n')) >= 0) {
              const line = buf.slice(0, nl).trim();
              buf = buf.slice(nl + 1);
              if (!line) continue;
              const msg = JSON.parse(line);
              if (msg.step) onStep(msg.step);
              else if (msg.delta) onDelta?.(msg.delta);
              else if (msg.reset) onDelta?.(null);
              else if (msg.error) throw Object.assign(new Error(msg.msg || 'Агент не ответил'), { code: msg.code });
              else if (msg.done) return msg;
            }
            if (done) break;
          }
          throw new Error('Агент не ответил — попробуйте ещё раз.');
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(data.msg || 'Агент не ответил'), { code: data.code });
        return data;
      },
      confirm: async (id: string): Promise<{ ok: boolean; text: string; replacement?: import('../components/AIActionCard').AIAction; queued?: boolean; undoable?: boolean }> => {
        await requireSyncedAccountingAudit();
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/actions/${encodeURIComponent(id)}/confirm`, { method: 'POST', timeout: 60000 });
        return res.json().catch(() => ({ ok: false, text: 'Не удалось выполнить' }));
      },
      /** «Отменить» выполненное действие (в течение 30 минут) */
      undo: async (id: string): Promise<{ ok: boolean; text: string }> => {
        await requireSyncedAccountingAudit();
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/actions/${encodeURIComponent(id)}/undo`, { method: 'POST', timeout: 60000 });
        return res.json().catch(() => ({ ok: false, text: 'Не удалось отменить' }));
      },
      /** Настройки агента (порог «Авто», утренняя сводка, подсказки) */
      saveSettings: async (patch: { rules?:import('../components/AIAssistantSettings').AgentRules; removeWatches?:string[]; preferences?: string; anomalyAlerts?: boolean; autoLimit?: number | null; morningDigest?: boolean; eveningDigest?:boolean; eveningHour?:number; digestHour?: number; digestWeekdays?: boolean; proactiveTips?: boolean }): Promise<{ settings: { preferences?: string; anomalyAlerts?: boolean; autoLimit: number | null; morningDigest: boolean; digestHour?: number; digestWeekdays?: boolean; proactiveTips?: boolean } }> => {
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/settings`, { method: 'PUT', body: JSON.stringify(patch) });
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.msg || 'Не удалось сохранить');
        return res.json();
      },
      /** Фото паспорта поручителя из черновика договора — к клиенту в документы */
      guarantorPhoto: async (customerId: string, image: string, name?: string): Promise<boolean> => {
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/guarantor-photo`, { method: 'POST', body: JSON.stringify({ customerId, image, name }), timeout: 30000 });
        return res.ok;
      },
      /** «Стоп»: сервер остановит запрос в безопасной точке и вернёт, что успел сделать */
      stop: async (requestId: string): Promise<void> => {
        await fetchWithAuth(`${API_URL}/ai/assistant/requests/${encodeURIComponent(requestId)}/cancel`, { method: 'POST', timeout: 10000 }).catch(() => {});
      },
      cancel: async (id: string): Promise<void> => {
        await fetchWithAuth(`${API_URL}/ai/assistant/actions/${encodeURIComponent(id)}/cancel`, { method: 'POST' }).catch(() => {});
      },
      /** Оплата тарифа ИИ: ссылка ЮKassa */
      buy: async (plan: string, method?: 'sbp' | 'card'): Promise<{ id: string; confirmationUrl: string }> => {
        const res = await fetchWithAuth(`${API_URL}/ai/assistant/buy`, {
          method: 'POST',
          body: JSON.stringify({ plan, method, returnUrl: 'https://rassrochka.pro/?ai_payment=success' }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.msg || 'Не удалось создать оплату');
        return data;
      },
    },

    /** Вкладка «Удержание»: по каждому владельцу аккаунта — путь, оплаты, посещения */
    adminGetRetention: async (): Promise<{ generatedAt: string; trackingSince: string | null; users: any[] }> => {
      const res = await fetchWithAuth(`${API_URL}/admin/retention`);
      if (!res.ok) throw new Error('Не удалось загрузить данные удержания');
      return res.json();
    },

    adminGetUserTimeline: async (userId: string): Promise<any> => {
      const res = await fetchWithAuth(`${API_URL}/admin/users/${encodeURIComponent(userId)}/timeline`);
      if (!res.ok) throw new Error('Не удалось загрузить историю');
      return res.json();
    },

    /** Ответ на опрос «Почему не продолжили?» */
    sendChurnFeedback: async (reason: string, details?: string): Promise<void> => {
      const res = await fetchWithAuth(`${API_URL}/feedback/churn`, {
        method: 'POST',
        body: JSON.stringify({ reason, details }),
      });
      if (!res.ok) throw new Error('Не удалось отправить ответ');
    },

    adminGetAuditLog: async (limit = 100): Promise<Array<{
      id: string;
      action: string;
      details: any;
      createdAt: string;
      adminName: string;
      adminEmail?: string;
      targetName?: string;
      targetEmail?: string;
    }>> => {
      const res = await fetchWithAuth(`${API_URL}/admin/audit-log?limit=${limit}`);
      if (!res.ok) throw new Error('Failed to fetch audit log');
      return res.json();
    },

    adminSetUserStatus: async (userId: string, status: { blocked: boolean }): Promise<void> => {
      const res = await fetchWithAuth(`${API_URL}/admin/users/${userId}/status`, {
        method: 'PATCH',
        body: JSON.stringify(status)
      });
      if (!res.ok) throw new Error('Failed to update user status');
    },

    adminResetUserPassword: async (userId: string, newPassword: string): Promise<void> => {
      const res = await fetchWithAuth(`${API_URL}/admin/users/${userId}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword })
      });
      if (!res.ok) throw new Error('Failed to reset password');
    },

    checkLocalContractLimit: async (sales: Sale[], saleId?: string): Promise<{
      allowed: boolean;
      reason?: string;
      current: number;
      limit: number;
    }> => {
      try {
        const userStr = localStorage.getItem('user');
        if (!userStr) return { allowed: false, reason: 'Пользователь не авторизован', current: 0, limit: 0 };

        const user = JSON.parse(userStr);
        if (!user?.subscription) return { allowed: false, reason: 'Нет активной подписки', current: 0, limit: 0 };

        const { plan } = user.subscription;
        // Лимиты — общие с сервером (PLAN_CONTRACT_LIMITS, src/contractLimit.ts). Здесь
        // была своя копия, и у пробного периода стояло 10 договоров против 1000 на
        // сервере: пробный пользователь упирался в лимит, которого на деле нет.
        const limit = contractLimitOf(plan);

        // Как на сервере: админ и сотрудник без ограничений, правка существующего
        // договора — всегда (лимит только на новые).
        if (user.role === 'admin' || user.role === 'employee' || limit === -1
            || (saleId && sales.some(s => s.id === saleId))) {
          return { allowed: true, current: 0, limit: -1 };
        }

        const currentCount = contractsTowardLimit(plan, sales);

        if (currentCount >= limit) {
          return {
            allowed: false,
            reason: COUNTS_ALL_CONTRACTS[plan]
              ? `На тарифе «Старт» доступно ${limit} договоров. У вас уже ${currentCount}.`
              : `Превышен лимит активных договоров для тарифа "${plan}". Максимум: ${limit}. У вас сейчас: ${currentCount}.`,
            current: currentCount,
            limit: limit
          };
        }

        return { allowed: true, current: currentCount, limit: limit };

      } catch (err) {
        console.error('checkLocalContractLimit error:', err);
        return { allowed: true, current: 0, limit: -1, reason: 'Ошибка проверки лимита' };
      }
    },
};
