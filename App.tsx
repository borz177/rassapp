import EmployeeCash, {ReasonSheet, type ReasonRequest} from './components/EmployeeCash';
import { canEmployee, employeeRights, employeeScope } from './shared/employeeAccess';
import {currentAgentScreen,type AgentScreen} from './src/agentScreen';
import {clearAgentCache} from './src/agentPrivacy';
import {isContractSigningEnabled} from './shared/contractSigning.js';
import { undoPoolPayment, deletePoolContract } from './src/poolPaymentUndo';
import type { AccountingAuditRequest } from './src/accountingAudit';
import type {CustomerRecord,CustomerRecordContent} from './types';
import {customerRecordContent,filterCustomerRecords} from './shared/customerRecords.js';
import {toast} from './src/toast';
import {passportPatchForDraft} from './src/assistantPassport';
import {poolCapitalRequest,type MoneyActionContext} from './src/poolMoneyForms';

import React, { useState, useEffect, useMemo, useRef, Suspense, lazy } from 'react';
const CustomerRecordSheet=lazy(()=>import('./components/CustomerRecordSheet'));
import { friendlyError } from './src/friendlyError';
import { moneyOperationIssue } from './src/moneyAccountPolicy';
import RetailSale from './components/RetailSale';
import Warehouse from './components/Warehouse';
import Journal from './components/Journal';
import PartnerPage from './components/PartnerPage';
import Layout from './components/Layout';
import Dashboard from './components/Dashboard';
import CashRegister from './components/CashRegister';
import Investors from './components/Investors';
import Contracts from './components/Contracts';
import type { NewCustomerData } from './components/CustomerFormSheet';
import { WATCHLIST_CUSTOMER_SAVED, watchlistCanRequestAccess, watchlistCanSearch, watchlistUiVisible } from './src/watchlist';
import { useWatchlistStatus } from './src/hooks/useWatchlistSubmitAccess';
import NewSale from './components/NewSale';
import NewIncome from './components/NewIncome';
import NewExpense from './components/NewExpense';
import SelectionList from './components/SelectionList';
import Products from './components/Products';
import Customers from './components/Customers';
import CustomerDetails from './components/CustomerDetails';
import ReleaseNotesSheet,{RELEASE_NOTES_ID} from './components/ReleaseNotesSheet';
import InvestorDetails from './components/InvestorDetails';
import Employees from './components/Employees';
import EmployeeActivity from './components/EmployeeActivity';
import Operations from './components/Operations';
import History from './components/History';
import { buildSegmentIndex } from './src/customerSegments';
import Settings from './components/Settings';
import Reports from './components/Reports';
import Profile from './components/Profile';
import Partners from './components/Partners';
import Suppliers from './components/Suppliers';
import Tasks from './components/Tasks';
import SupplierDetails from './components/SupplierDetails';
import InvestorDashboard from './components/InvestorDashboard';
import { collectionAmount, isCustomerSale } from './shared/collections.js';
import Tariffs from './components/Tariffs';
import Help from './components/Help';
import Auth from './components/Auth';
import PagePush from './components/transitions/PagePush';
// 🔹 Редко открываемые/тяжёлые экраны — грузим отдельными чанками по требованию,
// чтобы не тащить их в основной бандл (особенно заметно на медленном соединении/VPN).
const AdminPanel = lazy(() => import('./components/AdminPanel'));
const AdminSupportPanel = lazy(() => import('./components/AdminSupportPanel'));
const Integrations = lazy(() => import('./components/Integrations'));
const ContractSettings = lazy(() => import('./components/ContractSettings'));
const CustomContractTemplateEditor = lazy(() => import('./components/CustomContractTemplateEditor'));
const Calculator = lazy(() => import('./components/Calculator'));
const AIAssistant = lazy(() => import('./components/AIAssistant'));
const AITariffs = lazy(() => import('./components/AITariffs'));
import AIOrb from './components/AIOrb';
import { findSameCustomer } from './src/sameCustomer';
import { assistantSaleProblem, buildAssistantSale, rateForPrice } from './src/saleMath';
import { contractPdfFile } from './components/contractPrint';
import { sendWhatsAppDocument } from './services/whatsapp';
import { isStaleBundleError, reloadForNewBuild } from './src/staleBundle';
const Referral = lazy(() => import('./components/Referral'));
import { SuccessCheck } from './components/feedback';
const LazyFallback: React.FC = () => (
  <div className="flex items-center justify-center py-20">
    <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-indigo-600"></div>
  </div>
);
import { reconcileSalePaymentPlan } from './src/salePlan';
import { regeneratePaymentPlan, parseInputDate, toInputDate } from './src/saleMath';
import { cleanExtraPhones } from './src/customerPhones';
import { Customer, CustomerPhone, CustomContractTemplate, Product, Sale, ViewState, Expense, User, Account, Investor, Payment, AppSettings, InvestorPermissions, Partnership, SubscriptionPlan, Supplier, Task, LossEvent, StockMovement, SaleStockItem, RetailSale as RetailSaleType, StockLocation, DEFAULT_WAREHOUSE_ID} from './types';
import { getAppSettings, saveAppSettings } from './services/storage';
import { withAppSettingsDefaults } from './src/appSettings';
import { warmProductImages } from './src/productImageCache';
import { watchWindowFocus } from './src/windowFocus';
import { investorRelinkPlan } from './src/investorRelink';
import { manualIncomeKind, investorAfterIncomeCancel } from './src/incomeCancel';
import { rootScrollTo } from './src/rootScroll';
import { ModalParkContext } from './components/ModalPortal';
import { api, loseSession, lostSessionUser, SESSION_USER_KEY } from './services/api';
import { ICONS } from './constants';
import SplashScreen from "./components/SplashScreen"

import SupportButton from './components/SupportButton';
import SupportChat from './components/SupportChat';
import NotificationsPanel from './components/NotificationsPanel';
import NotificationsPage from './components/NotificationsPage';
import { expandFundedSales, saleTouchesAccount, primaryPurchaseView, coFundExpenses, isCoFundExpenseOf, fundingPieces } from './src/funding';
import { mergeServerLists, setShowCentsDefault, buyPriceExpenseAction, stockShipmentPlan, realAccountType, formatCurrency, formatDate, getAccountShares, getManagerSharePercent, getInvestorAccount, getInvestorProfileAccount, isAccountForInvestor, getCapitalShares, getActivePeriodAt, applyCapitalChange, revertCapitalChange, calculateSaleOverdue, addMonthsClamped, contractNumberFor, getManagerProfitDeduction, moneyInProfit, saleProfitMargin, participationDates, paymentProfitShares, paymentManagerPercent, expectedProfitShares, expectedManagerPercent, saleMoneyIn, applyStockDelta, retailRemaining, stockAtWarehouse, computeAccountBalances, buildRetailReturn, employeeWarehouseScope, listedWarehouses, scopeStockMovements, scopeRetailSales, stockDocReversal, formatRuPhone, getSellerPhone, normalizePhoneForWhatsApp} from './src/utils';
import { setUnsyncedIds, getUnsyncedIds } from './src/unsynced';
import { useSwipeable } from "react-swipeable"

import Landing from './components/Landing.tsx';
import GlobalSearch from './components/GlobalSearch';
import { PUBLIC_LEGAL_ROUTES } from './components/LegalPublic';
const ApiDocs = lazy(() => import('./components/ApiDocs'));
const OAuthConsent = lazy(() => import('./components/OAuthConsent'));
const LegalPublic = lazy(() => import('./components/LegalPublic'));
const ClientWatchlist = lazy(() => import('./components/ClientWatchlist'));
import { NotificationModal } from './components/NotificationModal';
import { withTimeout } from './src/timeout';
import { isNetworkError } from './src/authRequest';
import { offlineStorage, sessionOwnerId } from "./services/offlineStorage";
import { StatusBar, Style } from '@capacitor/status-bar';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { isIOSApp } from './src/platform';
import { refreshNativePush, forgetNativePushOnLogout } from './src/nativePush';
import { PushNotifications } from '@capacitor/push-notifications';
import { appConfirm } from './src/dialogs';
import { triggerPagePushBack } from './components/transitions/PagePush';
import { useTheme } from './src/theme/ThemeContext';
import { getPendingPayment, clearPendingPayment, PAYMENT_RESOLVED_EVENT } from './src/pendingPayment';

async function enablePersistentStorage() {
  if (navigator.storage && navigator.storage.persist) {
    const isPersisted = await navigator.storage.persisted();
    if (!isPersisted) {
      const granted = await navigator.storage.persist();
    }
  }
}




// Views pushed on top of the mobile "Еще" menu — kept stacked over MORE (which stays mounted
// underneath, gated on previousView === 'MORE') so swiping back reveals the real menu, not blank space.
const MORE_PUSH_VIEWS = new Set<ViewState>([
  'PROFILE', 'SETTINGS', 'EMPLOYEES', 'SUPPLIERS', 'TARIFFS', 'ADMIN_PANEL', 'CLIENT_WATCHLIST',
  'REPORTS', 'CONTRACTS', 'INVESTORS', 'TASKS', 'REFERRAL', 'PARTNER', 'WAREHOUSE', 'RETAIL_SALE', 'HELP',
]);

// 🎁 Код приглашения из адреса сохраняем СРАЗУ при загрузке любой страницы.
//
// Раньше захват жил внутри компонента Auth, и это не работало: по адресу «/» открывается
// лендинг, Auth не смонтирован, эффект не выполняется. А кнопка «Войти» на лендинге —
// обычная ссылка на /app, то есть полная перезагрузка, при которой ?ref= теряется.
// Здесь код перехватывается до какой-либо развилки и переживает переход на /app.
const capturePendingReferral = () => {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('ref');
    if (fromUrl) {
      const code = fromUrl.trim().toUpperCase().slice(0, 16);
      if (code) localStorage.setItem('pending_referral', code);
    }
  } catch { /* приватный режим без localStorage — приглашение просто не засчитается */ }
};
capturePendingReferral();

const MainApp: React.FC = () => {
    const path = window.location.pathname
const isLanding = path === "/"
// Документация API — открытая страница рядом с лендингом. Грузится отдельным
// куском: в приложении она не нужна ни одному экрану.
const isApiDocs = path === "/api" || path === "/api/"
  const { resolvedTheme } = useTheme();
  // Auth State
  const [user, setUser] = useState<User | null>(null);
  const [reasonRequest,setReasonRequest]=useState<ReasonRequest|null>(null);
  const askReason=(title:string,approval:boolean)=>new Promise<string>(resolve=>setReasonRequest({title,approval,resolve}));
  const watchlistStatus = useWatchlistStatus(user);
  const showWatchlist = watchlistUiVisible(user);
  const watchlistCheck = user && watchlistStatus && watchlistCanSearch(watchlistStatus)
    ? { userId: user.id, status: watchlistStatus } : undefined;
  const [isLoading, setIsLoading] = useState(true);
  const [isPublicMode, setIsPublicMode] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [isSyncing, setIsSyncing] = useState(false);
  // Сколько записей ещё не на сервере. Держим в состоянии, чтобы человек видел
  // это постоянно, а не узнавал случайно.
  const [syncStatus, setSyncStatus] = useState<{ pending: number; failed: number; items: any[] }>(
    { pending: 0, failed: 0, items: [] }
  );
  // 🔒 Синхронный guard от параллельных handleSync(): событие 'online' и стартовый
  // setTimeout(handleSync, 1000) вызывают handleSync() напрямую, без проверки isSyncing
  // (в отличие от 5-минутного интервала — см. ниже). React-стейт isSyncing тут не подходит:
  // event-хендлеры объявлены один раз в useEffect([]) и видели бы устаревшее значение.
  // Несколько одновременных handleSync() гоняют собственные fetchAllData()+setSales(merge...),
  // что расширяет окно гонки, в которой свежая правка платежа может быть затёрта устаревшими
  // данными с сервера.
  const isSyncingRef = React.useRef(false);

  // App State
  // ?open=tariffs — ссылка «Оплатить» из письма о конце подписки: сразу тарифы,
  // а если человек не вошёл, то они же после входа (экран при входе не сбрасывается).
  // В iOS-приложении витрины тарифов нет (src/platform.ts) — там обычная главная.
  // ?open=ai — пуш утренней сводки FinUchetGPT: сразу чат агента
  const [currentView, setCurrentView] = useState<ViewState>(() => {
    const open = new URLSearchParams(window.location.search).get('open');
    return open === 'tariffs' && !isIOSApp() ? 'TARIFFS' : open === 'ai' ? 'AI_ASSISTANT' : 'DASHBOARD';
  });

  // По умолчанию — все договоры по дате оформления; статус выбирают в заголовке страницы
  const [activeContractTab, setActiveContractTab] = useState<'ALL' | 'ACTIVE' | 'OVERDUE' | 'ARCHIVE'>('ALL');

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [investors, setInvestors] = useState<Investor[]>([]);
  // 🔒 Инвесторы сверх лимита тарифа. Список считает сервер и отдаёт в /api/data —
  // так интерфейс и проверки при записи опираются на одно правило и не расходятся.
  // Данные таких инвесторов сохраняются: они блокируются, а не удаляются.
  const [lockedInvestorIds, setLockedInvestorIds] = useState<string[]>([]);
  // Счета заблокированных инвесторов — операции по ним тоже закрыты, иначе деньги
  // можно было бы проводить через тот же счёт, просто не указывая инвестора.
  const [lockedAccountIds, setLockedAccountIds] = useState<string[]>([]);
  const [employees, setEmployees] = useState<User[]>([]);
  const [partnerships, setPartnerships] = useState<Partnership[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [customerRecords,setCustomerRecords]=useState<CustomerRecord[]>([]);
  const [customerRecordDraft,setCustomerRecordDraft]=useState<{id:string;customerId:string;saleId?:string;session:string;createdAt:string}|null>(null);
  // Движения склада: остаток товара — их сумма, а не отдельное число.
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [retailSales, setRetailSales] = useState<RetailSaleType[]>([]);
  const [warehouses, setWarehouses] = useState<StockLocation[]>([]);
  // Заготовка задачи, переданная со страницы договоров или карточки клиента
  const [taskDraft, setTaskDraft] = useState<Partial<Task> | null>(null);
  const [appSettings, setAppSettings] = useState<AppSettings>(() => withAppSettingsDefaults());
  // До отрисовки экранов: formatCurrency без второго аргумента берёт копейки отсюда
  setShowCentsDefault(appSettings.showCents === true);

  const [whatsappRefreshKey, setWhatsAppRefreshKey] = useState<number>(0);
  const [templatesRefreshKey, setTemplatesRefreshKey] = useState<number>(0);

  // Drafts & Temporary State
  const [draftSaleData, setDraftSaleData] = useState<any>({});
  const [previousView, setPreviousView] = useState<ViewState>('DASHBOARD');
  // Remembers whether a customer's details were left open, so tapping the "Клиенты" tab
  // again (from elsewhere in the app) resumes there instead of resetting to the list.
  const [customersSubView, setCustomersSubView] = useState<'LIST' | 'DETAILS'>('LIST');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [investorPoolOrigin, setInvestorPoolOrigin] = useState<string | null>(null);
  const [selectedInvestorId, setSelectedInvestorId] = useState<string | null>(null);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | null>(null);
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(null);
  // Документ журнала, который нужно открыть сразу — переход из карточки поставщика
  const [journalDocId, setJournalDocId] = useState<string | null>(null);
  const [draftExpenseData, setDraftExpenseData] = useState<any>(null);
  const [operationsAccountId, setOperationsAccountId] = useState<string | null>(null);
  // Операция, открытая из поиска: лента сразу показывает её (см. Operations)
  const [operationsFocusId, setOperationsFocusId] = useState<string | null>(null);
  // Товар, открытый из поиска (см. Warehouse / Products, focusProductId)
  const [productsFocusId, setProductsFocusId] = useState<string | null>(null);
  const [editingSale, setEditingSale] = useState<Sale | null>(null);
  // Куда вернуться из формы договора, прихода и расхода. Раньше все три
  // всегда закрывались на главную: отмена правки договора выбрасывала из списка
  // договоров, хотя ничего не менялось и вернуться надо было туда же.
  const [formReturnView, setFormReturnView] = useState<ViewState>('DASHBOARD');
  const [initialSaleIdForDetails, setInitialSaleIdForDetails] = useState<string | null>(null);
  // Договор открыт сам по себе (график с Главной, из «Договоров», поиска) — «назад» с него
  // уводит туда, откуда пришли. После платежа, начатого внутри карточки клиента, —
  // нет: возвращаемся к карточке, как было до платежа.
  const [initialSaleDirect, setInitialSaleDirect] = useState(true);

  const [moreExpandedSection, setMoreExpandedSection] = useState<string | null>(null);

  const [supportUnreadCount, setSupportUnreadCount] = useState(0);
  const [showSupportChat, setShowSupportChat] = useState(false);

  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [showNotificationsPanel, setShowNotificationsPanel] = useState(false);

  const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null);
  const [showReleaseNotes, setShowReleaseNotes] = useState(false);
  const releaseNotesKey = user ? `release_notes_${RELEASE_NOTES_ID}:${user.id}` : null;
  const dismissReleaseNotes = () => {
    if (releaseNotesKey) {
      try { localStorage.setItem(releaseNotesKey, '1'); } catch { /* без хранилища просто закроем */ }
    }
    setShowReleaseNotes(false);
  };
  // Когда данные последний раз реально доехали с сервера. Нужен ровно для
  // подписи «обновлено N назад»: без неё непонятно, свежее ли то, что на экране.
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);


  const [showSplash, setShowSplash] = useState(true);
  const [showBlockedDeleteModal, setShowBlockedDeleteModal] = useState<{
  customerId: string;
  customerName: string;
  contracts: Array<{ id: string; productName: string }>;
} | null>(null);

// Вход потерян посреди работы (токен истёк/отозван): вместо приложения —
// экран входа с e-mail того, кто работал. См. loseSession в services/api.ts.
const [lostSession, setLostSession] = useState<{ email?: string } | null>(() => lostSessionUser());

  // 🎁 Поздравление о начисленных реферальных днях. Одно окно на все накопившиеся
  // награды: если человек неделю не заходил, а за это время оплатили трое, он увидит
  // одно сообщение о 30 днях, а не три подряд.
  const [referralBonus, setReferralBonus] = useState<{ count: number; days: number } | null>(null);

// 🔹 Возврат из оплаты тарифа (?payment=success): статус активной проверки подписки
const [paymentReturnStatus, setPaymentReturnStatus] = useState<'checking' | 'success' | 'timeout' | null>(null);

  const [myProfitPeriod, setMyProfitPeriod] = useState(() => {
    const today = toInputDate(new Date());
    return { start: '2023-01-01', end: today };
  });

  const [reportFilters, setReportFilters] = useState({
      accountId: 'ALL',
      period: myProfitPeriod
  });



  // 🔹 Состояние для модала уведомлений
const [showNotification, setShowNotification] = useState(false);
const [notificationData, setNotificationData] = useState<{
  title: string;
  message: string;
  type: 'success' | 'error' | 'warning' | 'info';
  actionLabel?: string;
  onAction?: () => void;
  cancelLabel?: string;
} | null>(null);


// 🔹 Функция для показа уведомления (доступна из любых функций)
const showNotificationModal = (
  title: string,
  message: string,
  type: 'success' | 'error' | 'warning' | 'info',
  actionLabel?: string,
  onAction?: () => void,
  cancelLabel?: string
) => {
  setNotificationData({ title, message, type, actionLabel, onAction, cancelLabel });
  setShowNotification(true);
};



    // Оболочка, а не браузер: Electron, Android/iOS (Capacitor). Метка "wv" есть
    // только в User-Agent Android WebView — на iOS её нет, и без проверки Capacitor
    // приложение на iPhone показывало лендинг вместо входа.
    const isNative =
  Capacitor.isNativePlatform() ||
  navigator.userAgent.includes("Electron") ||
  navigator.userAgent.includes("wv")





 // 🔒 Метки времени последних ЛОКАЛЬНЫХ записей (см. updateList ниже) — id → когда записали.
// Решает гонку, описанную в комментарии isSyncingRef выше в другом разрезе: даже ОДИН
// handleSync(), запущенный ДО локальной правки (например, удаления платежа) и завершившийся
// ПОСЛЕ неё, до этой правки вернул бы устаревшую версию записи с сервера и мог затереть её
// через mergeServerData — платёж, который пользователь только что удалил, "внезапно"
// появлялся бы обратно после фоновой синхронизации. isSyncingRef защищает только от
// параллельных ДРУГ ДРУГУ handleSync(), но не от этого — синхронизация тут всего одна.
const recentLocalWritesRef = React.useRef<Map<string, number>>(new Map());
useEffect(() => {
  const saved = (event: Event) => {
    const { ownerId, customer } = (event as CustomEvent<{ ownerId: string; customer: Customer }>).detail || {};
    if (!user?.id || ownerId !== user.id || !customer?.id) return;
    recentLocalWritesRef.current.set(customer.id, Date.now());
    setCustomers(prev => prev.map(item => item.id === customer.id ? customer : item));
  };
  window.addEventListener(WATCHLIST_CUSTOMER_SAVED, saved);
  return () => window.removeEventListener(WATCHLIST_CUSTOMER_SAVED, saved);
}, [user?.id]);
// 30 секунд, а не 10: таймаут запроса — 8 секунд, и при прежнем значении между
// приходом медленного ответа и истечением гарда оставалось всего 2 секунды. Синхронизация
// теперь запускается ещё и при возврате в приложение, то есть чаще, и попасть в это окно
// стало проще. Гард лишь говорит «столько-то секунд доверяй локальной версии этой записи» —
// свежие данные по ней всё равно приедут следующей синхронизацией.
const RECENT_WRITE_GUARD_MS = 30000;

/**
 * Верна ли локальная версия записи больше серверной прямо сейчас.
 *
 * Тот же вопрос, что решает mergeServerLists для списков, — но настройки
 * приходят одним объектом, а не списком, и через слияние не проходят. Без этой
 * проверки переключатель, только что сдвинутый человеком, откатывался бы на
 * экране ответом, собранным до его нажатия.
 */
const isLocallyFresher = (
  id: string,
  writes: Map<string, number>,
  unsynced: ReadonlySet<string>,
  now: number = Date.now()
): boolean => {
  if (!id) return false;
  if (unsynced.has(id)) return true;
  const writtenAt = writes.get(id);
  return !!writtenAt && now - writtenAt < RECENT_WRITE_GUARD_MS;
};

 // 🔹 Слияние живёт в src/utils.ts — там его можно проверить тестами, а здесь
// остаётся только подстановка текущего состояния: очередь, отметки локальных
// записей и роль. Правила и причины расписаны у самой mergeServerLists.
const mergeServerData = <T extends { id: string }>(
    current: T[],
    fresh: T[],
    collectionName: string = 'unknown',
    // Пришёл снимок с устройства (обрыв связи), а не ответ сервера: на экране
    // может быть новее — такой снимок только дополняет список, ничего не заменяя
    fromCache = false
): T[] => {
    if (fromCache && current.length > 0) {
        const have = new Set(current.map(i => i.id));
        const unsynced = getUnsyncedIds();
        const removedRecently = (id: string) => {
            const at = recentLocalWritesRef.current.get(id);
            return !!at && Date.now() - at < RECENT_WRITE_GUARD_MS;
        };
        const missing = fresh.filter(i => !have.has(i.id) && !removedRecently(i.id) && !unsynced.has(i.id));
        return missing.length ? [...current, ...missing] : current;
    }
    if (fresh.length === 0 && current.length > 0) {
        console.warn(`⚠️ Server returned empty array for "${collectionName}", keeping local data.`);
    }
    return mergeServerLists(current, fresh, {
        unsyncedIds: getUnsyncedIds(),
        recentWrites: recentLocalWritesRef.current,
        guardMs: RECENT_WRITE_GUARD_MS,
        isEmployee: user?.role === 'employee',
    });
};

// Сверка графика платежей с остатком — src/salePlan.ts








  useEffect(() => {
      setReportFilters(prev => ({...prev, period: myProfitPeriod}));
  }, [myProfitPeriod]);


  // 🔹 Фоновая синхронизация каждые 5 минут, если приложение открыто
const backgroundSyncInterval = React.useRef<ReturnType<typeof setInterval> | null>(null);


  // Network Status & Sync
useEffect(() => {
  const handleOnline = async () => {
    console.log('🌐 Network online detected');
    setIsOnline(true);

    // 🔹 Ждём стабилизации сети (VPN/модем)
    await new Promise(resolve => setTimeout(resolve, 1500));

    // 🔹 Проверяем, реально ли сервер доступен
    try {
      const isReachable = await api.healthCheck();
      if (!isReachable) {
        console.warn('⚠️ Network online but server unreachable');
        return;
      }
    } catch {
      console.warn('⚠️ Health check failed');
      return;
    }

    // 🔔 Дожать уведомления, которые были отмечены прочитанными офлайн/при плохой связи —
    // иначе сервер по-прежнему считает их непрочитанными, и после реального восстановления
    // сети счётчик и статус "прочитано" откатываются назад.
    api.flushPendingNotificationReads().catch(() => {});

    await handleSync();
  };

  const handleOffline = () => {
    console.log('📴 Network offline');
    setIsOnline(false);
  };

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);

  // Синхронизация до входа бессмысленна: отправлять нечего, а сервер на запрос
  // без токена отвечает отказом — и человек, ещё не введя пароль, видел поверх
  // формы окно «Срок действия токена истёк».
  if (navigator.onLine && localStorage.getItem('token')) {
    // Снимаем пометку «не удалось» один раз за запуск. Отказ сервера почти
    // всегда временный по сути — истёк тариф, кончился лимит, слетели права, —
    // но помеченная запись не отправлялась больше НИКОГДА, даже после оплаты.
    // Раз за запуск — и попытки ограничены, и запись не хоронится навсегда.
    setTimeout(() => { api.retryFailed().finally(() => handleSync()); }, 1000);
  }

  return () => {
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
    clearInterval(backgroundSyncInterval.current); // Очистка интервала (см. ниже)
  };
}, []);





useEffect(() => {
  if (!user) return;

  backgroundSyncInterval.current = setInterval(() => {
    if (navigator.onLine) {
      console.log('🔄 Background sync triggered');
      handleSync();   // сам выйдет, если синхронизация уже идёт (isSyncingRef)
    }
  }, 5 * 60 * 1000); // 5 минут

  return () => {
    if (backgroundSyncInterval.current) clearInterval(backgroundSyncInterval.current);
  };
  // 🔒 isSyncing намеренно НЕ в зависимостях: он переключается дважды за каждую
  // синхронизацию, эффект перезапускался, и пятиминутный отсчёт всё время обнулялся —
  // реальный интервал плавал. Защита от параллельного запуска и так есть внутри
  // handleSync (isSyncingRef) и в api.sync().
}, [user]);

// 📶 Пока в очереди есть неотправленное — пробуем каждые 20 секунд, а не раз в пять минут.
// При смене сети (Wi-Fi → мобильный) событие 'online' не приходит: браузер считает,
// что связь была всё время. Платёж или договор лежал на одном устройстве до пяти минут,
// на других его не было — и его вносили второй раз.
const hasPendingWrites = syncStatus.pending > 0;
useEffect(() => {
  if (!user || !hasPendingWrites) return;
  const t = setInterval(() => {
    if (navigator.onLine && document.visibilityState === 'visible') handleSync();
  }, 20000);
  return () => clearInterval(t);
}, [user, hasPendingWrites]);

// 🔄 Обновление при возврате в приложение.
//
// Основной сценарий: договор внесли на телефоне, а на компьютере приложение открыто,
// но свёрнуто. Пятиминутный таймер в фоне душится браузером (в Electron — ещё и
// backgroundThrottling), поэтому переключение на окно ничего не обновляло и данные
// появлялись только после перезапуска. Такой же обработчик уже стоял на счётчике
// уведомлений — здесь он для основных данных.
//
// Момент возврата вдобавок самый безопасный для обновления: пользователь только что
// пришёл и заведомо ничего не редактировал последние секунды.
// Клавиатура «пропадает», когда фокус уходит из документа: во фрейм печати,
// который потом удалили, или в открытую ссылкой вкладку WhatsApp. Нажатие мышью
// возвращает его приложению — раньше помогало только свернуть окно и открыть
// снова (см. src/windowFocus.ts).
useEffect(() => watchWindowFocus(), []);

const lastFocusSyncRef = React.useRef(0);
useEffect(() => {
  if (!user) return;

  const FOCUS_SYNC_THROTTLE_MS = 20000; // чаще раза в 20 сек не дёргаем сервер

  const syncOnReturn = () => {
    if (!navigator.onLine) return;
    const now = Date.now();
    if (now - lastFocusSyncRef.current < FOCUS_SYNC_THROTTLE_MS) return;
    lastFocusSyncRef.current = now;
    handleSync();
  };

  const onVisible = () => { if (document.visibilityState === 'visible') syncOnReturn(); };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', syncOnReturn);

  return () => {
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', syncOnReturn);
  };
}, [user]);


  // 🎁 Есть ли непоказанные реферальные награды. Отдельным эффектом, а не внутри
  // loadData: это редкое событие, и сбой запроса не должен влиять на загрузку данных.
  useEffect(() => {
    if (!user || user.role !== 'manager') return;
    let cancelled = false;
    const check = async () => {
      try {
        const p = await api.getReferralPending();
        if (!cancelled && p.count > 0) setReferralBonus({ count: p.count, days: p.days });
      } catch { /* не критично: уведомление в колокольчике всё равно придёт */ }
    };
    check();
    // Проверяем и при возврате в приложение: приглашённый мог оплатить, пока
    // вкладка висела в фоне
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { cancelled = true; document.removeEventListener('visibilitychange', onVisible); };
  }, [user?.id, user?.role]);

const clearEmployeeView=()=>{
  setAccounts([]); setCustomers([]); setSales([]); setExpenses([]); setInvestors([]);
  setProducts([]); setStockMovements([]); setWarehouses([]); setRetailSales([]);
  setTasks([]); setCustomerRecords([]); setEditingSale(null); setSelectedCustomerId(null);
  setDraftSaleData({}); setDraftExpenseData(null); setCustomerRecordDraft(null);
  setCurrentView('DASHBOARD');
};
useEffect(() => {
  (window as any).__onSessionLost = () => {
    if(user?.role==='employee') clearEmployeeView();
    setLostSession(lostSessionUser() || {});
    setUser(null);
  };
  return () => { delete (window as any).__onSessionLost; };
}, [user?.id,user?.role]);

// Сверяем только права. Полный набор данных нужен лишь при смене доступа.
useEffect(()=>{
  if(user?.role!=='employee') return;
  let cancelled=false, checking=false;
  const check=async()=>{
    if(cancelled || checking || !navigator.onLine || document.hidden) return;
    checking=true;
    try {
      const result=await api.teamAccess();
      const current=JSON.parse(localStorage.getItem('user')||'null');
      if(cancelled || result.employeeId!==user.id || current?.id!==user.id) return;
      if(employeeAccessChanged(user,result.employeeAccess)){
        clearEmployeeView();
        await loadData();
      }
    } catch { /* Повтор при восстановлении связи. 401 обрабатывается в fetchWithAuth. */ }
    finally {checking=false;}
  };
  const timer=window.setInterval(check,45000);
  document.addEventListener('visibilitychange',check);
  window.addEventListener('online',check);
  const onStorage=(event: StorageEvent)=>{
    if(cancelled || event.key!=='user') return;
    const saved=JSON.parse(event.newValue||'null');
    if(saved?.id!==user.id){
      clearEmployeeView();
      setUser(null);
    } else if(employeeAccessChanged(user,saved)){
      clearEmployeeView();
      void check();
    }
  };
  window.addEventListener('storage',onStorage);
  return ()=>{
    cancelled=true;
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange',check);
    window.removeEventListener('online',check);
    window.removeEventListener('storage',onStorage);
  };
},[user?.id,user?.role,user?.permissions,user?.allowedInvestorIds,user?.fullAccessInvestorIds]);

// 🔹 В App.tsx — исправленная часть handleSync
  const refreshSyncStatus = React.useCallback(async () => {
    try {
      const status = await api.getSyncStatus();
      setSyncStatus(status);
      // Идентификаторы отдаём в общее хранилище — по ним списки рисуют точку
      // «есть только на этом устройстве», не получая ничего через пропсы.
      setUnsyncedIds(
        status.items.map(i => i.payload?.id || i.itemId).filter(Boolean) as string[]
      );
    } catch { /* хранилище недоступно — не мешаем работе */ }
  }, []);

  // Очередь меняется и без синхронизации — при каждом сохранении без связи,
  // поэтому опрашиваем её по времени, а не только после обмена с сервером.
  React.useEffect(() => {
    refreshSyncStatus();
    const t = window.setInterval(refreshSyncStatus, 15000);
    return () => window.clearInterval(t);
  }, [refreshSyncStatus]);

// Для сотрудника пустой список от сервера означает в том числе отзыв доступа.
const employeeAccessChanged=(current:any,access:any)=>['permissions','allowedInvestorIds','fullAccessInvestorIds'].some(key=>JSON.stringify(current[key])!==JSON.stringify(access[key]));
const applyEmployeeData=(data:any)=>{
  if(!data?.employeeAccess) return false;
  const current=JSON.parse(localStorage.getItem('user')||'null');
  if(!current || current.role!=='employee' || current.id!==data.employeeId) return true;
  const access=data.employeeAccess;
  const updated={...current,...access};
  const changed=employeeAccessChanged(current,access);
  localStorage.setItem('user',JSON.stringify(updated));
  setUser(updated);
  setAccounts(data.accounts||[]);setCustomers(data.customers||[]);setProducts(data.products||[]);
  setSales(data.sales||[]);setExpenses(data.expenses||[]);setInvestors(data.investors||[]);
  setEmployees([]);setSuppliers([]);setPartnerships([]);setTasks(data.tasks||[]);
  setRetailSales(data.retailSales||[]);setStockMovements(data.stockMovements||[]);setWarehouses(data.warehouses||[]);
  setCustomerRecords(data.customerRecords||[]);setLockedInvestorIds(data.lockedInvestorIds||[]);setLockedAccountIds(data.lockedAccountIds||[]);
  setAppSettings(withAppSettingsDefaults(data.settings));
  if(changed){
    setEditingSale(null);setDraftSaleData({});setDraftExpenseData(null);setSelectedCustomerId(null);
    setCustomerRecordDraft(null);setCurrentView('DASHBOARD');
  }
  return true;
};

const handleSync = async () => {
  if (!navigator.onLine) return;
  // Никого нет — нечего и синхронизировать. Проверяем здесь, а не только у
  // вызывающих: путей к синхронизации много (старт, возврат сети, таймер,
  // ручная кнопка), и достаточно одного забытого, чтобы неавторизованный
  // запрос ушёл на сервер.
  if (!localStorage.getItem('token')) return;
  if (isSyncingRef.current) {
    console.log('⏳ handleSync уже выполняется, пропускаем повторный вызов');
    return;
  }
  isSyncingRef.current = true;
  setIsSyncing(true);

  try {


    const syncResult = await api.sync();
    if (syncResult.success) {
      console.log(`🔄 Synced collections: ${[...syncResult.syncedCollections].join(', ') || 'none'}`);
    }

    // 🔹 ВСЕГДА пытаемся получить свежие данные
    try {
      const freshData = await api.fetchAllData();
      if (freshData && !applyEmployeeData(freshData)) {
        if (freshData.customers) setCustomers(prev => mergeServerData(prev, freshData.customers, 'customers', !!freshData.__fromCache));
        if (freshData.sales) setSales(prev => mergeServerData(prev, freshData.sales, 'sales', !!freshData.__fromCache));
        if (freshData.expenses) setExpenses(prev => mergeServerData(prev, freshData.expenses, 'expenses', !!freshData.__fromCache));
        if (freshData.accounts) setAccounts(prev => mergeServerData(prev, freshData.accounts, 'accounts', !!freshData.__fromCache));
        if (freshData.investors) setInvestors(prev => mergeServerData(prev, freshData.investors, 'investors', !!freshData.__fromCache));
        if (Array.isArray(freshData.lockedInvestorIds)) setLockedInvestorIds(freshData.lockedInvestorIds);
        if (Array.isArray(freshData.lockedAccountIds)) setLockedAccountIds(freshData.lockedAccountIds);
        if (freshData.products) setProducts(prev => mergeServerData(prev, freshData.products, 'products', !!freshData.__fromCache));
        if (freshData.partnerships) setPartnerships(prev => mergeServerData(prev, freshData.partnerships, 'partnerships', !!freshData.__fromCache));
        if (freshData.suppliers) setSuppliers(prev => mergeServerData(prev, freshData.suppliers, 'suppliers', !!freshData.__fromCache));
        if (freshData.tasks) setTasks(prev => mergeServerData(prev, freshData.tasks, 'tasks', !!freshData.__fromCache));
        if (freshData.customerRecords) setCustomerRecords(prev => mergeServerData(prev, freshData.customerRecords, 'customerRecords', !!freshData.__fromCache));
        if (freshData.stockMovements) setStockMovements(prev => mergeServerData(prev, freshData.stockMovements, 'stockMovements', !!freshData.__fromCache));
        if (freshData.retailSales) setRetailSales(prev => mergeServerData(prev, freshData.retailSales, 'retailSales', !!freshData.__fromCache));
        if (freshData.warehouses) setWarehouses(prev => mergeServerData(prev, freshData.warehouses, 'warehouses', !!freshData.__fromCache));

        // Настройки — единственный объект, идущий мимо слияния списков, поэтому
        // защита от гонки проверяется здесь вручную.
        if (freshData.settings && !freshData.__fromCache && !isLocallyFresher(
              user ? `settings_${user.id}` : '',
              recentLocalWritesRef.current,
              getUnsyncedIds())) {
          setAppSettings(withAppSettingsDefaults(freshData.settings));
          saveAppSettings(freshData.settings);
        }
       
        // Отметку ставим только здесь: очередь могла уехать, а данные не
        // приехать — тогда «обновлено только что» было бы неправдой.
        if (!freshData.__fromCache) setLastSyncedAt(Date.now());
      }
    } catch (fetchErr: any) {
      console.warn('⚠️ Failed to fetch fresh data:', fetchErr.message);
    }
  } catch (e) {
    console.error("❌ Sync failed", e);
  } finally {
    isSyncingRef.current = false;
    refreshSyncStatus();
    setIsSyncing(false);
  }
};

  /** Убрать запись, которую сервер принять не может: висеть вечно она не должна. */
  const handleDiscardQueueItem = async (id: string) => {
    await api.discardQueueItem(id);
    await refreshSyncStatus();
  };

  /** Повтор для записей, которые сервер отверг: снимаем пометку и шлём заново. */
  const handleRetrySync = async () => {
    await api.retryFailed();
    await handleSync();
    await refreshSyncStatus();
  };



// 🔹 Возврат из оплаты тарифа: YooKassa обрабатывает платёж и шлёт webhook серверу
// АСИНХРОННО, независимо от редиректа пользователя обратно в приложение — поэтому
// подписка на сервере может обновиться на 1-20 секунд позже, чем открылась эта страница.
// Активно опрашиваем /api/auth/me, пока не увидим изменение, вместо того чтобы ждать
// фоновую синхронизацию (которая может сработать через несколько минут).
// Вынесено на уровень компонента, т.к. вызывается и при старте, и кнопкой "Проверить снова".
// Платёж, ушедший в ЮKassa, когда вернулись мимо «Вернуться в магазин»
// (src/pendingPayment.ts): оплатили — та же проверка подписки, что после
// возврата по ссылке; отменён — так и говорим; ещё не оплачен — молчим,
// человек может оплатить позже или выбрать другой способ.
const resolvingPaymentRef = useRef(false);
const resolvePendingPayment = async () => {
  const id = getPendingPayment();
  if (!id || resolvingPaymentRef.current || !localStorage.getItem('token')) return;
  resolvingPaymentRef.current = true;
  try {
    const { status } = await api.getPaymentStatus(id);
    if (status === 'succeeded' || status === 'canceled') {
      clearPendingPayment();
      window.dispatchEvent(new CustomEvent(PAYMENT_RESOLVED_EVENT, { detail: status }));
    }
    if (status === 'succeeded') checkPaymentReturn();
    else if (status === 'canceled') showNotificationModal('Оплата не завершена', 'Попробуйте ещё раз.', 'warning');
  } catch (e) {
    // Нет сети или платёж не найден — проверим при следующем возвращении
    console.warn('⚠️ Проверка платежа после возврата:', e);
  } finally {
    resolvingPaymentRef.current = false;
  }
};

useEffect(() => {
  const onReturn = () => { if (document.visibilityState === 'visible') resolvePendingPayment(); };
  window.addEventListener('pageshow', onReturn);
  document.addEventListener('visibilitychange', onReturn);
  return () => {
    window.removeEventListener('pageshow', onReturn);
    document.removeEventListener('visibilitychange', onReturn);
  };
}, []);

const checkPaymentReturn = async () => {
  setPaymentReturnStatus('checking');

  let previousExpiresAt: string | undefined;
  try {
    const cached = localStorage.getItem('user');
    if (cached) previousExpiresAt = JSON.parse(cached)?.subscription?.expiresAt;
  } catch (e) {}

  const maxAttempts = 10; // ~20 секунд суммарно
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const freshUser = await api.getMe();
      if (freshUser?.subscription?.expiresAt && freshUser.subscription.expiresAt !== previousExpiresAt) {
        setUser(prev => {
          const merged = { ...(prev || freshUser), ...freshUser };
          localStorage.setItem('user', JSON.stringify(merged));
          return merged;
        });
        setPaymentReturnStatus('success');
        return;
      }
    } catch (e) {
      console.warn('⚠️ Проверка оплаты тарифа: попытка не удалась, повторяем...', e);
    }
    if (attempt < maxAttempts - 1) {
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  }

  setPaymentReturnStatus('timeout');
};

// 🔒 Момент реального появления сплеша (мгновение монтирования App) — от него отсчитываем
// минимальное время показа ниже, чтобы на быстром соединении/из кэша сплеш не мелькал долями
// секунды (именно резкое почти-мгновенное появление-и-исчезновение и воспринимается как "мерцание",
// а не сама анимация перехода).
const splashShownAtRef = useRef<number>(Date.now());
const MIN_SPLASH_VISIBLE_MS = 700;

// 🔒 Единая точка скрытия сплеша — если он был на экране меньше MIN_SPLASH_VISIBLE_MS (данные
// загрузились почти мгновенно, например из офлайн-кэша), сначала досиживаем оставшееся время.
// На медленном соединении, где загрузка и так дольше этого порога, задержки нет — hideSplash
// сработает сразу.
const hideSplash = () => {
  const elapsed = Date.now() - splashShownAtRef.current;
  const remaining = Math.max(0, MIN_SPLASH_VISIBLE_MS - elapsed);
  setTimeout(() => {
    setIsLoading(false);
    setShowSplash(false);
  }, remaining);
};

useEffect(() => {
  setShowSplash(true);
  enablePersistentStorage();

  const initApp = async () => {
    // 🔥 1. КРИТИЧЕСКАЯ СТРАХОВКА (WATCHDOG)
    // Если что-то зависнет (StatusBar, IndexedDB, сеть), мы всё равно покажем приложение через 5 секунд
    const initTimeout = setTimeout(() => {
        console.error('⚠️ initApp завис! Принудительно показываем интерфейс.');
        hideSplash();
    }, 5000);

    try {
        if (window.Capacitor && window.Capacitor.isNativePlatform()) {
            // 🔥 2. ОБЕРТЫВАЕМ StatusBar В ТАЙМАУТЫ (2 секунды)
            // Если плагин зависнет, мы просто пропустим этот шаг и пойдем дальше
            // overlay: true — приложение занимает и область статус-бара. Фон полосе не
            // задаём: её закрывает шапка приложения, выросшая на высоту выреза.
            await withTimeout(StatusBar.setOverlaysWebView({ overlay: true }), 2000).catch(() => {});
            await withTimeout(StatusBar.setStyle({ style: resolvedTheme === 'dark' ? Style.Dark : Style.Light }), 2000).catch(() => {});
        }
    } catch (e) {
        console.warn('StatusBar init skipped (web/timeout)');
    }

    const staticSplash = document.getElementById('static-splash');
    if (staticSplash) {
        staticSplash.classList.add('hidden');
        setTimeout(() => staticSplash.remove(), 400);
    }

    // 1. Проверка на публичный режим
    const searchParams = new URLSearchParams(window.location.search);
    const pathName = window.location.pathname;
    if (
        searchParams.get('view') === 'public_calc' ||
        searchParams.get('v') === 'calc' ||
        decodeURIComponent(pathName).startsWith('/calc') ||
        /^\/c\/[a-z0-9-]+\/?$/i.test(pathName)
    ) {
        clearTimeout(initTimeout); // Снимаем страховку
        setIsPublicMode(true);
        hideSplash();
        return;
    }

    // Метка ссылки из письма своё сделала (см. currentView) — убираем её из адреса
    if (searchParams.get('open')) {
        window.history.replaceState({}, '', window.location.pathname);
    }

    // 1.5 Возврат из оплаты тарифа (?payment=success из returnUrl ЮKassa)
    if (searchParams.get('payment') === 'success') {
        // Убираем маркер из URL сразу, чтобы обновление страницы не запускало проверку повторно
        window.history.replaceState({}, '', window.location.pathname);
        clearPendingPayment();
        checkPaymentReturn();
    } else {
        // Вернулись не по ссылке ЮKassa, а открыли приложение заново
        resolvePendingPayment();
    }

    // 2. Читаем локального пользователя
    const token = localStorage.getItem('token');
    const localUserStr = localStorage.getItem('user');
    let localUser: User | null = null;
    if (localUserStr && !token) {
        // Пользователь есть, входа нет — раньше приложение открывалось как обычно,
        // и каждое сохранение падало с «Нет токена». Просим войти снова.
        loseSession();
        setLostSession(lostSessionUser() || {});
    } else if (localUserStr) {
        try {
            localUser = JSON.parse(localUserStr);
            if (localUser) setUser(localUser);
        } catch (e) {
            console.error("❌ Failed to parse local user", e);
            clearAgentCache();
            localStorage.removeItem('user');
            localStorage.removeItem('token');
            window.dispatchEvent(new Event('finuchet-session-cleared'));
        }
    }

    const hasLocalData = !!localUser;

    // 3. 🔥 ВСЕГДА загружаем данные из кэша IndexedDB мгновенно
        
    if (hasLocalData && localUser?.role!=='employee') {
        setAppSettings(getAppSettings());
        try {
            // 🔥 ОБЕРТЫВАЕМ IndexedDB В ТАЙМАУТ (3 секунды)
            const cachedData = await withTimeout(offlineStorage.getCache('all_data'), 3000);
            if (cachedData) {
                if(!Array.isArray(cachedData.customerRecords))cachedData.customerRecords=[];
                

                // 🔥 НОВОЕ: Применяем офлайн-очередь к кэшу ПЕРЕД показом!
                // Теперь при перезагрузке офлайн-данные не потеряются
                try {
                    const queue = await offlineStorage.getQueue();
                    if (queue.length > 0) {
                        
                        for (const item of queue) {
                            if (!item.collection || !cachedData[item.collection]) continue;
                            
                            if (item.type === 'saveItem') {
                                if (Array.isArray(cachedData[item.collection])) {
                                    const list = cachedData[item.collection] as any[];
                                    let idx = list.findIndex(i => i.id === item.payload.id);
                                    
                                    // Специальная логика для инвесторов (по email)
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
                                    cachedData[item.collection] = { ...cachedData[item.collection], ...item.payload };
                                }
                            } 
                            // 🔥 Корректная обработка удалений в офлайн-очереди
                            else if (item.type === 'deleteItem') {
                                if (Array.isArray(cachedData[item.collection])) {
                                    cachedData[item.collection] = cachedData[item.collection].filter(
                                        (i: any) => i.id !== item.itemId
                                    );
                                }
                            }
                        }
                    }
                } catch (qErr) {
                    console.warn('⚠️ Не удалось применить офлайн-очередь при старте:', qErr);
                }

                // 🔥 Теперь устанавливаем стейт уже с примененной очередью!
                if (cachedData.customers) setCustomers(cachedData.customers);
                if (cachedData.products) setProducts(cachedData.products);
                if (cachedData.sales) setSales(cachedData.sales);
                if (cachedData.expenses) setExpenses(cachedData.expenses);
                if (cachedData.accounts) setAccounts(cachedData.accounts);
                if (cachedData.investors) setInvestors(cachedData.investors);
                if (cachedData.partnerships) setPartnerships(cachedData.partnerships);
                if (cachedData.suppliers) setSuppliers(cachedData.suppliers);
                if (cachedData.tasks) setTasks(cachedData.tasks);
                if (cachedData.customerRecords) setCustomerRecords(cachedData.customerRecords);
                if (cachedData.stockMovements) setStockMovements(cachedData.stockMovements);
                if (cachedData.retailSales) setRetailSales(cachedData.retailSales);
                if (cachedData.warehouses) setWarehouses(cachedData.warehouses);
                if (cachedData.employees) setEmployees(cachedData.employees);
                if (cachedData.settings) setAppSettings(withAppSettingsDefaults(cachedData.settings));
            }
        } catch (e) {
            console.warn('⚠️ Не удалось загрузить кэш (таймаут или ошибка):', e);
        }
    }

    // 4. 🔥 МГНОВЕННО показываем приложение пользователю (не ждем сервер!)
    clearTimeout(initTimeout); // 🔥 Снимаем страховку, так как мы успешно дошли до конца
    hideSplash();


    // 5. 🔥 ФОНОВАЯ СИНХРОНИЗАЦИЯ (запускается, но НЕ блокирует интерфейс)
    if (token && navigator.onLine && localUser) {
      // Мы не используем await здесь, чтобы не останавливать выполнение кода
      (async () => {
        try {
          
          const isReachable = await api.healthCheck();

          if (isReachable) {
            // Обновляем данные пользователя (например, если изменилась подписка)
            const freshUser = await api.getMe();
            const mergedUser = {
              ...freshUser,
              permissions: freshUser.permissions || localUser.permissions,
              allowedInvestorIds: freshUser.allowedInvestorIds || localUser.allowedInvestorIds,
              fullAccessInvestorIds: freshUser.fullAccessInvestorIds || localUser.fullAccessInvestorIds
            };

            setUser(mergedUser);
            localStorage.setItem('user', JSON.stringify(mergedUser));

            // Получаем свежие данные и умно мёржим их с локальными
            const freshData = await api.fetchAllData();
            if (freshData && !applyEmployeeData(freshData)) {
              if (freshData.customers) setCustomers(prev => mergeServerData(prev, freshData.customers, 'customers', !!freshData.__fromCache));
              if (freshData.sales) setSales(prev => mergeServerData(prev, freshData.sales, 'sales', !!freshData.__fromCache));
              if (freshData.expenses) setExpenses(prev => mergeServerData(prev, freshData.expenses, 'expenses', !!freshData.__fromCache));
              if (freshData.accounts) setAccounts(prev => mergeServerData(prev, freshData.accounts, 'accounts', !!freshData.__fromCache));
              if (freshData.investors) setInvestors(prev => mergeServerData(prev, freshData.investors, 'investors', !!freshData.__fromCache));
              if (Array.isArray(freshData.lockedInvestorIds)) setLockedInvestorIds(freshData.lockedInvestorIds);
              if (Array.isArray(freshData.lockedAccountIds)) setLockedAccountIds(freshData.lockedAccountIds);
              if (freshData.products) setProducts(prev => mergeServerData(prev, freshData.products, 'products', !!freshData.__fromCache));
              if (freshData.partnerships) setPartnerships(prev => mergeServerData(prev, freshData.partnerships, 'partnerships', !!freshData.__fromCache));
              if (freshData.suppliers) setSuppliers(prev => mergeServerData(prev, freshData.suppliers, 'suppliers', !!freshData.__fromCache));
              if (freshData.tasks) setTasks(prev => mergeServerData(prev, freshData.tasks, 'tasks', !!freshData.__fromCache));
              if (freshData.customerRecords) setCustomerRecords(prev => mergeServerData(prev, freshData.customerRecords, 'customerRecords', !!freshData.__fromCache));

              // То же, что и в handleSync: за секунды между входом и ответом
              // человек мог успеть что-то переключить.
              if (freshData.settings && !freshData.__fromCache && !isLocallyFresher(
                    `settings_${localUser.id}`,
                    recentLocalWritesRef.current,
                    getUnsyncedIds())) {
                setAppSettings(withAppSettingsDefaults(freshData.settings));
                saveAppSettings(freshData.settings);
              }
             
            }
          }
        } catch (err: any) {
          console.log('📴 Фоновая синхронизация пропущена (нет сети или таймаут), работаем с локальными данными');
        }
      })();
    }

    // 6. Если нет ни токена, ни пользователя
    if (!token && !localUser) {
      setUser(null);
      hideSplash();
    }

  };

  initApp();
}, []);

// 🔹 Аппаратная кнопка/жест "Назад" на Android: по умолчанию Capacitor выходит из приложения
// сразу, с любого экрана, т.к. в SPA нет истории браузера, по которой можно было бы "откатиться".
// Здесь мы сами решаем, что делать — сначала закрываем открытые модалки, затем "выехавшую"
// страницу (тем же способом, что и её кнопка/свайп "Назад"), затем возвращаемся на главную
// вкладку, и только если деваться больше некуда — спрашиваем подтверждение выхода.
// Слушатель регистрируется один раз при монтировании; актуальное состояние читается из рефа,
// чтобы не пересоздавать нативный listener на каждый чих (currentView меняется очень часто).
const backHandlerStateRef = useRef({
  showSupportChat, showNotification,
  showReleaseNotes, dismissReleaseNotes, showBlockedDeleteModal, showDeleteConfirm, currentView
});
useEffect(() => {
  backHandlerStateRef.current = {
    showSupportChat, showNotification,
    showReleaseNotes, dismissReleaseNotes, showBlockedDeleteModal, showDeleteConfirm, currentView
  };
});

useEffect(() => {
  if (!Capacitor.isNativePlatform()) return;

  let listenerHandle: { remove: () => void } | undefined;
  let cancelled = false;

  CapacitorApp.addListener('backButton', () => {
    const s = backHandlerStateRef.current;

    if (s.showSupportChat) { setShowSupportChat(false); return; }
    if (s.showNotification) { setShowNotification(false); return; }
    if (s.showReleaseNotes) { s.dismissReleaseNotes(); return; }
    if (s.showBlockedDeleteModal) { setShowBlockedDeleteModal(null); return; }
    if (s.showDeleteConfirm) { setShowDeleteConfirm(null); return; }

    if (triggerPagePushBack()) return;

    const tabRoots: ViewState[] = ['DASHBOARD', 'CASH_REGISTER', 'CUSTOMERS', 'MORE'];
    if (tabRoots.includes(s.currentView) && s.currentView !== 'DASHBOARD') {
      setCurrentView('DASHBOARD');
      return;
    }

    showNotificationModal(
      'Выход из приложения',
      'Вы уверены, что хотите выйти?',
      'warning',
      'Да, выйти',
      () => { CapacitorApp.exitApp(); },
      'Отмена'
    );
  }).then(h => {
    if (cancelled) h.remove();
    else listenerHandle = h;
  });

  return () => {
    cancelled = true;
    listenerHandle?.remove();
  };
}, []);

// 📱 Push на iPhone: после входа обновляем привязку токена к аккаунту
// (src/nativePush.ts — без выданного раньше разрешения ничего не делает).
useEffect(() => {
  if (user?.id) refreshNativePush();
}, [user?.id]);

// Нажали на уведомление — открываем список уведомлений
useEffect(() => {
  if (!isIOSApp()) return;
  const handle = PushNotifications.addListener('pushNotificationActionPerformed', () => {
    setCurrentView('NOTIFICATIONS');
  });
  return () => { handle.then(h => h.remove()).catch(() => {}); };
}, []);

useEffect(() => {
  if (Capacitor.isNativePlatform()) {
    // Фон статус-бару не задаётся — полоса прозрачная, под ней шапка приложения.
    // Меняются только иконки, иначе на светлой шапке они станут белыми и пропадут.
    // 🔥 Названия у плагина обратные интуиции: Style.Dark = светлые иконки (для тёмного
    // фона), Style.Light = тёмные иконки (для светлого фона) — см. definitions.d.ts.
    StatusBar.setStyle({ style: resolvedTheme === 'dark' ? Style.Dark : Style.Light }).catch(() => {});
  }
  // Меняем только общий цвет страницы. Цвет окна настольного PWA
  // задан отдельным тегом с media в index.html и совпадает с боковым меню.
  // Тег не правим, а заменяем целиком: Chrome в установленном PWA нередко не
  // замечает правку content у существующего тега, и полоса не меняла цвет при
  // переключении темы — новый узел он читает заново.
  const themeColor = resolvedTheme === 'dark' ? '#0f172a' : '#f8fafc';
  document.querySelectorAll('meta[name="theme-color"]:not([media])').forEach(el => el.remove());
  const meta = document.createElement('meta');
  meta.setAttribute('name', 'theme-color');
  meta.setAttribute('content', themeColor);
  document.head.appendChild(meta);
}, [resolvedTheme]);

// Вкладки нижней навигации живут на одной и той же прокрутке окна: пролистав
// «Клиентов» вниз и переключившись на «Главную», человек попадал на её середину.
// При смене вкладки возвращаем прокрутку наверх.
// Возврат с толкнутой страницы сюда не относится: она скроллится внутри своего
// слоя, вкладка под ней с места не двигалась — сбрасывать там нечего, да и
// потерять найденное место в списке было бы обиднее всего.
// ── Стопка экранов: «назад» возвращает туда, откуда пришли, и на то же место ──
// Разделы, из которых переходят дальше (в карточку клиента, график, форму
// платежа), остаются смонтированными под открытой страницей — с поиском,
// вкладками, прокруткой, открытыми окнами и документами — и при возврате всё на
// месте (см. components/transitions/park.ts).
//
// Каждый такой раздел помнит, откуда его открыли: previousView для этого не
// годится — после возврата с карточки клиента он сам равен разделу, и «назад»
// из раздела никуда не вёл.
const aiBackRef = useRef<ViewState>('DASHBOARD');
const BACK_TRACKED_VIEWS: ViewState[] = ['CONTRACTS', 'WAREHOUSE', 'JOURNAL', 'OPERATIONS'];
const backOfView = useRef<Partial<Record<ViewState, ViewState>>>({});
// Вход в раздел не «снизу» (не возврат с открытой из него страницы) — запоминаем,
// откуда пришли. Прямо при отрисовке: цепочка ниже нужна уже в этом кадре.
if (BACK_TRACKED_VIEWS.includes(currentView) && previousView !== currentView) {
  backOfView.current[currentView] = previousView;
}
const backOf = (view: ViewState): ViewState => backOfView.current[view] || 'DASHBOARD';
const settingsBack=useRef<ViewState>('MORE');
const customerTariffsOpen=useRef(false);
if(currentView!=='TARIFFS'&&currentView!=='CUSTOMER_DETAILS')customerTariffsOpen.current=false;
const settingsParents=useRef<{CONTRACT_SETTINGS:ViewState;INTEGRATIONS:ViewState}>({CONTRACT_SETTINGS:'SETTINGS',INTEGRATIONS:'SETTINGS'});
if(currentView==='SETTINGS'&&!['SETTINGS','CONTRACT_SETTINGS','INTEGRATIONS'].includes(previousView))settingsBack.current=previousView;
// В том числе после горячего обновления: «назад» из настроек не замыкается на них же.
if(['SETTINGS','CONTRACT_SETTINGS','INTEGRATIONS'].includes(settingsBack.current))settingsBack.current='MORE';

// Цепочка «что лежит под текущим экраном»: карточка клиента — над previousView,
// форма платежа — над тем, откуда её открыли, раздел — над тем, откуда пришли в
// него. Главная и Касса — корни вкладок: под ними ничего не держим.
const viewChain: ViewState[] = (() => {
  const chain: ViewState[] = [currentView];
  let view = currentView;
  for (let i = 0; i < 5; i++) {
    const next = view === 'TARIFFS'&&customerTariffsOpen.current ? 'CUSTOMER_DETAILS'
      : view === 'SETTINGS' ? settingsBack.current
      : view === 'CONTRACT_SETTINGS'||view === 'INTEGRATIONS' ? settingsParents.current[view]
      : view === 'AI_ASSISTANT' ? aiBackRef.current
      : view === 'CUSTOMER_DETAILS' ? previousView
      : view === 'CREATE_INCOME' ? formReturnView
      : view === 'INVESTOR_DETAILS' && investorPoolOrigin ? 'CASH_REGISTER'
      : view === 'CREATE_EXPENSE' && draftExpenseData?.investorId && (formReturnView === 'CASH_REGISTER' || formReturnView === 'INVESTOR_DETAILS') ? formReturnView
      : BACK_TRACKED_VIEWS.includes(view) ? backOfView.current[view]
      : undefined;
    if (!next || chain.includes(next)) break;
    chain.push(next);
    view = next;
  }
  return chain;
})();
/** Раздел смонтирован: открыт сам или лежит под открытой из него страницей */
const inViewChain = (view: ViewState) => viewChain.includes(view);

// Откуда открыли глобальный поиск, отложенный под найденное (см. globalSearchProps).
// Ушли из найденного не «назад», а в другой раздел — поиск больше не ждём.
const [searchOrigin, setSearchOrigin] = useState<ViewState | null>(null);
const SEARCH_FLOW_VIEWS: ViewState[] = ['CUSTOMER_DETAILS', 'WAREHOUSE', 'MANAGE_PRODUCTS', 'OPERATIONS', 'CREATE_INCOME', 'SELECT_CUSTOMER'];
useEffect(() => {
  if (searchOrigin && currentView !== searchOrigin && !SEARCH_FLOW_VIEWS.includes(currentView)) setSearchOrigin(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [currentView, searchOrigin]);


const TAB_ROOTS: ViewState[] = ['DASHBOARD', 'CASH_REGISTER', 'CUSTOMERS', 'MORE'];
const lastTabRootRef = useRef<ViewState | null>(null);
useEffect(() => {
  if (!TAB_ROOTS.includes(currentView)) return;
  if (lastTabRootRef.current === currentView) return;
  lastTabRootRef.current = currentView;
  rootScrollTo(0);
}, [currentView]);







// 🔥 Мгновенная и полная фильтрация стейта для сотрудника
// По умолчанию сотрудник видит только СВОИ записи (createdByUserId), кроме счетов/инвесторов
// из fullAccessInvestorIds — там менеджер разрешил видеть ВСЕ записи.
// Заменяет состояние только если набор id реально изменился — иначе setState создаёт
// новый массив с тем же содержимым каждый рендер, и раз accounts/sales есть в deps
// этого же эффекта, это уходит в бесконечный цикл ("Maximum update depth exceeded").
const replaceIfIdsChanged = <T extends { id: string }>(setter: React.Dispatch<React.SetStateAction<T[]>>, next: T[]) => {
    setter(prev => {
        if (prev.length === next.length && prev.every((p, i) => p.id === next[i].id)) return prev;
        return next;
    });
};

useEffect(() => {
    if (user?.role === 'employee') {
        const ids=user.allowedInvestorIds||[];
        const scope=employeeScope(accounts,ids,user.fullAccessInvestorIds,user.id,user.permissions);
        const shownAccounts=accounts.filter(a=>scope.levels.get(a.id));
        const shownSales=sales.filter(scope.visible);
        const contacts=new Set(shownSales.map(s=>s.customerId));
        replaceIfIdsChanged(setAccounts,shownAccounts);
        replaceIfIdsChanged(setSales,shownSales);
        replaceIfIdsChanged(setExpenses,expenses.filter(scope.visible));
        replaceIfIdsChanged(setInvestors,investors.filter(i=>ids.includes(i.id)));
        replaceIfIdsChanged(setCustomers,customers.filter(c=>contacts.has(c.id)||!!shownAccounts.length&&c.createdByUserId===user.id));
    }
}, [user, accounts, sales, customers, expenses, investors]);



















useEffect(() => {
  if (!releaseNotesKey || user?.role === 'investor' || isPublicMode || showSplash || isLoading) {
    setShowReleaseNotes(false);
    return;
  }
  let seen = false;
  try { seen = !!localStorage.getItem(releaseNotesKey); } catch { /* без хранилища — покажем */ }
  setShowReleaseNotes(!seen);
}, [releaseNotesKey, user?.role, isPublicMode, showSplash, isLoading]);



















const subStatus = useMemo(() => {
  if (!user?.subscription) {
    return { planName: 'Free', daysLeft: 0, expired: false, isWarning: false };
  }

  const { plan, expiresAt } = user.subscription;
  const endDate = new Date(expiresAt);
  const today = new Date();
  const daysLeft = Math.ceil((endDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

  const planNames: Record<string, string> = {
    TRIAL: 'Тест',
    START: 'Старт',
    STANDARD: 'Стандарт',
    BUSINESS: 'Бизнес'
  };

  return {
    planName: planNames[plan] || plan,
    daysLeft: Math.max(0, daysLeft),
    expired: daysLeft <= 0,
    isWarning: daysLeft > 0 && daysLeft <= 7  // Предупреждение за неделю
  };
}, [user?.subscription]);
// После useEffect с initApp добавьте:
useEffect(() => {
  if (!user) return;

  // Без сети и в свёрнутом приложении не опрашиваем. Каждый провал давал в консоли
  // две красные строки — сетевую ошибку браузера и нашу, — и за время без интернета
  // их набегали сотни: настоящие ошибки среди них было не найти, а телефон зря
  // просыпался каждые 30 секунд.
  const tick = () => {
    if (!navigator.onLine || document.visibilityState !== 'visible') return;
    loadSupportUnreadCount(user);
  };

  tick();
  const interval = setInterval(tick, 30000);
  // Сеть вернулась или приложение снова открыли — обновляем сразу, не дожидаясь круга.
  window.addEventListener('online', tick);
  document.addEventListener('visibilitychange', tick);

  return () => {
    clearInterval(interval);
    window.removeEventListener('online', tick);
    document.removeEventListener('visibilitychange', tick);
  };
}, [user]);

// 🖼 Фото товаров — в кеш заранее, пока есть сеть: без неё каталог и касса
// показывают фото всех товаров, а не только тех, что успели открыть.
// Отложено на пару секунд и до простоя, чтобы не спорить с загрузкой данных.
useEffect(() => {
  if (!user || products.length === 0) return;
  let idle = 0;
  const run = () => {
    const w = window as any;
    if (w.requestIdleCallback) idle = w.requestIdleCallback(() => { void warmProductImages(products); }, { timeout: 5000 });
    else void warmProductImages(products);
  };
  const timer = window.setTimeout(run, 2000);
  window.addEventListener('online', run);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener('online', run);
    const w = window as any;
    if (idle && w.cancelIdleCallback) w.cancelIdleCallback(idle);
  };
}, [user, products]);

const loadData = async (currentUser?: User, skipLoadingState = true) => {
  // 🔥 Мы больше НЕ трогаем setIsLoading здесь, чтобы не мерцал экран
  try {
    const data = await api.fetchAllData();
    if(applyEmployeeData(data)) return;

    if (!data) {
      console.warn('⚠️ loadData: получены пустые данные, сохраняем текущее состояние');
      return;
    }

    // 🔹 Слияние вместо слепой перезаписи (та же mergeServerData, что и в handleSync и в
    // фоновом обновлении после логина): fetchAllData() при сетевой ошибке/таймауте (плохая
    // связь, VPN) подставляет устаревший кэш из IndexedDB — прямая перезапись стирала из UI
    // записи, которых не было в этом устаревшем снимке, даже если они целы на сервере
    // (например, договор пропадал после действия с инвестором на плохой связи).
    if (data.customers) setCustomers(prev => mergeServerData(prev, data.customers, 'customers', !!data.__fromCache));
    if (data.products) setProducts(prev => mergeServerData(prev, data.products, 'products', !!data.__fromCache));
    if (data.sales) setSales(prev => mergeServerData(prev, data.sales, 'sales', !!data.__fromCache));
    if (data.expenses) setExpenses(prev => mergeServerData(prev, data.expenses, 'expenses', !!data.__fromCache));
    if (data.accounts) setAccounts(prev => mergeServerData(prev, data.accounts, 'accounts', !!data.__fromCache));
    if (data.investors) setInvestors(prev => mergeServerData(prev, data.investors, 'investors', !!data.__fromCache));
    if (Array.isArray(data.lockedInvestorIds)) setLockedInvestorIds(data.lockedInvestorIds);
    if (Array.isArray(data.lockedAccountIds)) setLockedAccountIds(data.lockedAccountIds);
    if (data.partnerships) setPartnerships(prev => mergeServerData(prev, data.partnerships, 'partnerships', !!data.__fromCache));
    if (data.suppliers) setSuppliers(prev => mergeServerData(prev, data.suppliers, 'suppliers', !!data.__fromCache));
    if (data.tasks) setTasks(prev => mergeServerData(prev, data.tasks, 'tasks', !!data.__fromCache));
    if (data.customerRecords) setCustomerRecords(prev => mergeServerData(prev, data.customerRecords, 'customerRecords', !!data.__fromCache));
    if (Array.isArray(data.employees) && !data.__fromCache) setEmployees(data.employees || []);

    // У нового аккаунта нет настроек. Не подставляем выбор предыдущего пользователя устройства.
    let loadedSettings = withAppSettingsDefaults(data.settings ?? (currentUser ? null : getAppSettings()));
    const activeUser = currentUser || user;

    if (activeUser?.whatsapp_settings) {
      loadedSettings = { ...loadedSettings, whatsapp: activeUser.whatsapp_settings };
    }

    setAppSettings(loadedSettings);
    saveAppSettings(loadedSettings);
  } catch (error) {
    console.error("Failed to load data in background", error);
    // При ошибке просто молча оставляем те данные, что уже есть на экране
  }
};

  const isManager = user?.role === 'manager' || user?.role === 'admin';
  // Прибыль только с платежей графика: первый взнос её не несёт (см. saleProfitMargin)
  const profitFromPaymentsOnly = !!appSettings?.profitFromPaymentsOnly;
  const isEmployee = user?.role === 'employee';
  const isInvestor = user?.role === 'investor';
  const activeInvestor = isInvestor && user ? investors.find(i => i.id === user.id) : null;


  // Сбой связи — не ошибка приложения: без сети запрос и не должен пройти.
  // Такие случаи в консоль не пишем, настоящие ответы сервера с ошибкой — пишем.
  const isConnectionProblem = (error: any): boolean =>
    !navigator.onLine || isNetworkError(error) || error?.code === 'TIMEOUT' || error?.code === 'NETWORK'
    || /TIMEOUT/i.test(String(error?.message || ''));

  const loadSupportUnreadCount = async (currentUser: User) => {
  if (!currentUser) return;

  try {
    // 🔹 У админа нет "своих" тикетов (он видит все чужие обращения) — считаем
    // непрочитанные сообщения от пользователей через админскую статистику, а не
    // через /support/tickets (тот эндпоинт про тикеты ТЕКУЩЕГО юзера и для админа
    // всегда возвращал 0 — счётчик на кнопке поддержки никогда не показывался).
    if (currentUser.role === 'admin') {
      const stats = await api.get<{ unread_messages: number }>('/admin/support/stats');
      setSupportUnreadCount(Number(stats.unread_messages) || 0);
      return;
    }

    const response = await api.get<{
      tickets: Array<{ unreadCount: number }>;
      broadcasts: any[];
      totalUnread: number
    }>('/support/tickets');

    setSupportUnreadCount(response.totalUnread || 0);
  } catch (error) {
    if (!isConnectionProblem(error)) console.error('Failed to load support unread count:', error);
  }
};

  // ... (Access checks and calculation logic remain the same)
  // Поле «Поставщик» доступно владельцу на тарифе «Бизнес Pro».
  // Уже выбранный в договоре поставщик виден всегда (см. NewSale).
  const supplierFieldAllowed = (() => {
    if (!user || isInvestor || isEmployee) return false;
    if (user.role === 'admin') return true;
    const s = user.subscription;
    return !!s && s.plan === 'BUSINESS_PRO' && new Date() <= new Date(s.expiresAt);
  })();

  const checkAccess = (feature: 'WRITE' | 'INVESTORS' | 'AI' | 'PASSPORT_SCAN' | 'WHATSAPP' | 'WHATSAPP_GREEN' | 'EMPLOYEES' | 'SUPPLIERS' | 'INVESTOR_POOLS' | 'NOTIFICATIONS' | 'TASKS' | 'SHOP' | 'CONTRACT_TEMPLATES' | 'API' | 'COFUND'): boolean => {
    if (!user) return false;

    // 🔒 ИИ (распознавание паспорта) решается до общего пропуска: строкой ниже
    // сотрудник и инвестор получают доступ ко всему. Сотруднику приходит тариф
    // менеджера (/api/auth/me), инвестор клиентов не заводит. Тарифы — «Бизнес» и
    // «Бизнес Pro», как PLAN_LIMITS.ai на сервере, который проверяет его ещё раз.
    // Скан паспорта: тарифы с ИИ — без ограничений, действующий пробный период —
    // PASSPORT_TRIAL_SCANS раз (считает и останавливает сервер, /api/ai/passport)
    if (feature === 'PASSPORT_SCAN') {
      if (checkAccess('AI')) return true;
      if (isInvestor) return false;
      const s = user.subscription;
      return !!s && s.plan === 'TRIAL' && new Date() <= new Date(s.expiresAt);
    }

    if (feature === 'AI') {
      if (isInvestor) return false;
      if (user.role === 'admin') return true;
      const aiSub = user.subscription;
      if (!aiSub || new Date() > new Date(aiSub.expiresAt)) return false;
      return aiSub.plan === 'BUSINESS' || aiSub.plan === 'BUSINESS_PRO';
    }

    if (isEmployee) {
      if (['INVESTORS','EMPLOYEES','SUPPLIERS','INVESTOR_POOLS','API','WHATSAPP_GREEN'].includes(feature)) return false;
      if (feature==='WHATSAPP' && !canEmployee(user,'whatsapp')) return false;
      if (feature==='SHOP' && !canEmployee(user,'canUseShop')) return false;
    }
    if (isInvestor || user.role === 'admin') return true;

    const sub = user.subscription || { plan: 'TRIAL', expiresAt: new Date(0).toISOString() };
    const isExpired = new Date() > new Date(sub.expiresAt);
    if (isExpired && feature === 'WRITE') return false;

    // Оплаченный тариф действует только до даты окончания: дальше остаются возможности
    // START, пока подписку не продлят. Та же логика на сервере — getEffectivePlan
    // в server/index.js, иначе интерфейс показывал бы кнопки, которые API уже не пропускает.
    const plan = isExpired ? 'START' : sub.plan;
    switch(feature) {
        case 'WRITE': return !isExpired;
        case 'INVESTORS': return (plan === 'START' && investors.length < 1) || (plan === 'STANDARD' && investors.length < 5) || true;
        // 🔒 BUSINESS_PRO — надстройка над BUSINESS (см. server/index.js PLAN_LIMITS: у обоих
        // ai/whatsapp/employees одинаково включены), поэтому везде, где разрешён BUSINESS,
        // должен быть разрешён и BUSINESS_PRO — иначе BUSINESS_PRO ошибочно лишался этих функций.
        // Встроенный WhatsApp (как PLAN_LIMITS на сервере) — в «Бизнесе» и «Бизнес Pro».
        // Green API этим не ограничен — подключается на любом тарифе, как раньше.
        case 'WHATSAPP': return plan === 'BUSINESS' || plan === 'BUSINESS_PRO';
        // Совместное финансирование договора с нескольких счетов — «Бизнес» и «Бизнес Pro»
        case 'COFUND': return plan === 'BUSINESS' || plan === 'BUSINESS_PRO';
        // Green API — со «Стандарта» (кто подключил раньше, работает и дальше)
        case 'WHATSAPP_GREEN': return plan === 'STANDARD' || plan === 'BUSINESS' || plan === 'BUSINESS_PRO';
        // Вторая печатная форма — со «Стандарта». На пробном тоже открыта: пробный
        // период для того и нужен, чтобы увидеть, за что платят.
        case 'CONTRACT_TEMPLATES': return plan === 'STANDARD' || plan === 'BUSINESS' || plan === 'BUSINESS_PRO' || plan === 'TRIAL';
        // 🔥 ИСПРАВЛЕНО: TRIAL имеет лимит 0, поэтому разрешаем только STANDARD и BUSINESS(_PRO)
        case 'EMPLOYEES': return plan === 'BUSINESS' || plan === 'BUSINESS_PRO';
        case 'SUPPLIERS': return plan === 'BUSINESS_PRO';
        // Магазин: розничные продажи и склад. TRIAL включён намеренно — пробный
        // период показывает всё, и на сервере в PLAN_LIMITS у него тот же доступ.
        case 'SHOP': return plan === 'BUSINESS_PRO' || plan === 'TRIAL';
        case 'INVESTOR_POOLS': return plan === 'BUSINESS_PRO';
        // Задачи — тарифы Бизнес и Бизнес Pro (см. PLAN_LIMITS.tasks на сервере)
        case 'TASKS': return plan === 'BUSINESS' || plan === 'BUSINESS_PRO';
        case 'NOTIFICATIONS': return plan !== 'START';
        // API — тарифы Бизнес и Бизнес Pro. На пробном открыто: пробный период
        // показывает возможности старших тарифов (см. PLAN_LIMITS.api на сервере).
        case 'API': return plan === 'BUSINESS' || plan === 'BUSINESS_PRO' || plan === 'TRIAL';
        default: return true;
    }
};
  const showUpgradeAlert = async (reason: string) => {
    // iOS: звать к оплате нельзя (см. src/platform.ts) — только сообщаем.
    if (isIOSApp()) { alert(`${reason} Функция недоступна на вашем тарифе.`); return; }
    if(await appConfirm(`${reason} Оформите подписку для доступа.`)) { setCurrentView('TARIFFS'); }
  };

  // 🔔 Опрос счётчика непрочитанных уведомлений (тариф Стандарт+) — раз в 45 сек +
  // немедленное обновление при возврате в приложение (мобильные браузеры сильно тормозят
  // фоновые setInterval, когда вкладка свёрнута/экран заблокирован — без этого счётчик
  // выглядел "живым" только пока открыта сама панель уведомлений)
  useEffect(() => {
    if (!user || !checkAccess('NOTIFICATIONS')) {
      setUnreadNotifCount(0);
      return;
    }

    let cancelled = false;
    const loadUnread = async () => {
      // Без сети и в свёрнутом приложении запрос заведомо лишний — см. опрос поддержки выше.
      if (!navigator.onLine || document.visibilityState !== 'visible') return;
      try {
        await api.flushPendingNotificationReads();
        const count = await api.getUnreadNotificationCount();
        if (!cancelled) setUnreadNotifCount(count);
      } catch (error) {
        if (!isConnectionProblem(error)) console.error('Failed to load unread notifications count:', error);
      }
    };

    loadUnread();
    const interval = setInterval(loadUnread, 45000);

    const onVisible = () => { if (document.visibilityState === 'visible') loadUnread(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', loadUnread);
    window.addEventListener('online', loadUnread);

    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', loadUnread);
      window.removeEventListener('online', loadUnread);
    };
  }, [user, user?.subscription?.plan]);

  // ... (Stats calculations omitted for brevity as they are unchanged) ...
const dashboardStats = useMemo(() => {
  let totalRevenue = 0;
  let totalOutstanding = 0;
  let overdueCount = 0;
  let installmentSalesTotal = 0;
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const investorIds = new Set(investors.map(i => i.id));
  sales.forEach(sale => {
    if (isCustomerSale(sale, investorIds)) {
      totalRevenue += collectionAmount(sale, appSettings.collectedWithoutDownPayment);
    }
    totalOutstanding += sale.remainingAmount;
    // ✅ ПРОВЕРКА: реальная сумма просрочки > 0
    const overdueAmount = calculateSaleOverdue(sale, today);
    if (overdueAmount > 0) overdueCount++;
    if (sale.type === 'INSTALLMENT') {
      installmentSalesTotal += sale.totalAmount;
    }
  });
  return { totalRevenue, totalOutstanding, overdueCount, installmentSalesTotal };
}, [sales, investors, appSettings.collectedWithoutDownPayment]);
  // Договоры, разложенные по счетам (shared/funding.js): совместный договор — по
  // части на каждый счёт с пропорциональными суммами. Всё, что считает деньги ПО
  // СЧЁТУ, берёт эти части; списки и счётчики — сами договоры. Без совместных
  // договоров это тот же массив sales.
  const moneySales = useMemo(() => expandFundedSales(sales), [sales]);
  const accountBalances = useMemo(
    () => computeAccountBalances(accounts, moneySales, expenses, retailSales),
    [accounts, moneySales, expenses, retailSales]
  );
  const workingCapital = useMemo(() => { const cashInAccounts = Object.values(accountBalances).reduce((sum: number, bal: number) => sum + bal, 0); return cashInAccounts + dashboardStats.totalOutstanding; }, [accountBalances, dashboardStats.totalOutstanding]);
  const totalExpectedProfit = useMemo(() => {
    if (!isManager) return 0;
    let totalProfit = 0;

    // Only consider active or completed sales that have a buy price
    const salesWithProfit = moneySales.filter(s => (s.status === 'ACTIVE' || s.status === 'COMPLETED') && s.buyPrice > 0);

    salesWithProfit.forEach(sale => {
        const saleProfit = sale.totalAmount - sale.buyPrice;
        if (saleProfit <= 0) return;

        const account = accounts.find(a => a.id === sale.accountId);
        // Полученное — по составу кассы на момент каждого платежа, остаток — прогноз
        // по текущему составу (см. paymentProfitShares в src/utils.ts). Сколько
        // прибыли несёт поступление, решает настройка (см. saleProfitMargin).
        saleMoneyIn(sale).forEach(p => {
          if (p.amount > 0) totalProfit += moneyInProfit(sale, p, profitFromPaymentsOnly) * paymentManagerPercent(account, investors, sale, p) / 100;
        });
        totalProfit += (sale.remainingAmount || 0) * saleProfitMargin(sale, profitFromPaymentsOnly) * expectedManagerPercent(account, investors, sale) / 100;
    });

    return totalProfit;
  }, [moneySales, accounts, investors, isManager, profitFromPaymentsOnly]);
  const realizedPeriodProfit = useMemo(() => {
    if (!isManager) return 0;
    let periodProfit = 0;
    const startDate = new Date(myProfitPeriod.start);
    const endDate = new Date(myProfitPeriod.end);
    endDate.setHours(23, 59, 59, 999);

    const salesWithProfit = moneySales.filter(s => s.buyPrice > 0);

    salesWithProfit.forEach(sale => {
        const totalSaleProfit = sale.totalAmount - sale.buyPrice;
        if (sale.totalAmount <= 0 || totalSaleProfit <= 0) return;

        const account = accounts.find(a => a.id === sale.accountId);

        // Collect all REAL money movements
        const allPayments = saleMoneyIn(sale);

        allPayments.forEach(p => {
            const paymentDate = new Date(p.date);
            if (paymentDate >= startDate && paymentDate <= endDate && p.amount > 0) {
                // Доля — на момент поступления платежа (см. paymentProfitShares в src/utils.ts)
                const managerProfitShare = paymentManagerPercent(account, investors, sale, p) / 100;
                periodProfit += moneyInProfit(sale, p, profitFromPaymentsOnly) * managerProfitShare;
            }
        });
    });
    return periodProfit;
  }, [moneySales, accounts, investors, myProfitPeriod, isManager, profitFromPaymentsOnly]);

  // 📱 Выход из аккаунта на iPhone: сначала отвязать телефон от его уведомлений —
  // пока жив токен входа, без него сервер запрос не примет. Без сети выход не ждёт
  // дольше трёх секунд.
  const afterPushForgotten = (logout: () => void) => {
    clearAgentCache();
    withTimeout(forgetNativePushOnLogout(), 3000, 'push logout')
      .catch(() => {})
      .finally(logout);
  };

  const handleAuthSuccess = async (loggedInUser: User) => {
      localStorage.removeItem(SESSION_USER_KEY);
      setLostSession(null);
      setAppSettings(withAppSettingsDefaults());
      setUser(loggedInUser);
      await loadData(loggedInUser);
      // Записи, отложенные, пока входа не было, — отправляем сразу
      handleSync();
  };

  // Второй аргумент — счёт, в контексте которого нажали. Его передаёт блок
  // баланса на Главной: форма должна открыться уже с выбранным счётом, иначе
  // кнопка просто дублирует меню «+».
  // Магазин доступен, когда он есть в тарифе, включён в настройках и — для
  // сотрудника — разрешён ему лично. Считаем один раз: тремя разными выражениями
  // по коду эти условия рано или поздно разошлись бы.
  const shopAvailable = checkAccess('SHOP') && !!appSettings.shopEnabled
    && (!isEmployee || !!user?.permissions?.canUseShop);

  // Форма не может быть точкой возврата для другой формы: отмена уводила бы
  // не назад, а в соседнюю незаполненную форму.
  const FORM_VIEWS: ViewState[] = ['CREATE_SALE', 'CREATE_INCOME', 'CREATE_EXPENSE', 'SELECT_CUSTOMER'];
  const rememberFormReturn = () => {
    if (!FORM_VIEWS.includes(currentView)) setFormReturnView(currentView);
  };

  /**
   * Сколько записей ссылается на каждый счёт. Нужен ровно для одного вопроса:
   * можно ли счёт удалить. Считаем ВСЕ ссылки, а не только видимые в кассе:
   * розничный чек и платёж по нему тоже привязаны к счёту, и оставить их без
   * него значило бы потерять деньги из баланса без единого следа.
   */
  const accountUsage = useMemo(() => {
    const map: Record<string, number> = {};
    const bump = (id?: string) => { if (id) map[id] = (map[id] || 0) + 1; };
    moneySales.forEach(x => bump(x.accountId));
    expenses.forEach(x => bump(x.accountId));
    retailSales.forEach(r => {
      bump(r.accountId);
      (r.payments || []).forEach(pm => bump(pm.accountId));
    });
    accounts.forEach(a => { if (a.cashEntries?.length) bump(a.id); });
    warehouses.forEach(w => bump(w.accountId));
    return map;
  }, [accounts, moneySales, expenses, retailSales, warehouses]);

  /**
   * Удаление счёта. Разрешено только пустому: счёт — это не карточка, а точка,
   * к которой привязаны деньги, и удалить его с историей значит оставить
   * договоры и чеки без счёта, а суммы — не сходящимися ни с чем.
   *
   * Счёт с историей не удаляют, а скрывают: данные остаются, карточка уходит
   * из списка. Поэтому здесь только отказ с объяснением — предлагать «удалить
   * вместе со всеми операциями» нельзя, такую кнопку нажмут случайно.
   */
  const handleDeleteAccount = async (id: string) => {
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return; }
    const acc = accounts.find(a => a.id === id);
    if (!acc) return;

    if (acc.type === 'INVESTOR' || acc.type === 'POOL') {
      showNotificationModal('Счёт инвестора', 'Он удаляется вместе с самим инвестором — иначе инвестор останется без счёта.', 'warning');
      return;
    }
    if (acc.isMain || acc.type === 'MAIN') {
      showNotificationModal('Основной счёт', 'Сначала назначьте основным другой счёт — без него кассе некуда зачислять деньги.', 'warning');
      return;
    }
    if (accountUsage[id]) {
      showNotificationModal(
        'Счёт не пустой',
        `На нём ${accountUsage[id]} операций. Удаление оставило бы их без счёта, и суммы перестали бы сходиться. Скройте счёт — карточка уйдёт из списка, а данные останутся.`,
        'warning'
      );
      return;
    }

    try {
      await api.deleteItem('accounts', id);
      removeFromList(setAccounts, id);
    } catch (e: any) {
      showNotificationModal('Не удалось удалить счёт', e?.message || 'Попробуйте ещё раз.', 'error');
    }
  };

  const handleAction = (action: string, ctx?: MoneyActionContext) => {
      const required:Record<string,string>={CREATE_SALE:'createContract',INCOME:'collect',EXPENSE:'expense'};
      if(required[action]&&!canEmployee(user,required[action])) return alert('Нет доступа к этой операции.');
      switch (action) {
        case 'VIEW_CONTRACTS':
            setActiveContractTab('ALL');
            setPreviousView(currentView);
            setCurrentView('CONTRACTS');
            break;
        case 'VIEW_OVERDUE':  // ← НОВОЕ: переход на просроченные договоры
            setActiveContractTab('OVERDUE');
            setCurrentView('CONTRACTS');
            break;
          case 'CREATE_SALE': setDraftSaleData({}); setEditingSale(null); rememberFormReturn(); setCurrentView('CREATE_SALE'); break;
          case 'INCOME': setDraftSaleData(ctx?.accountId ? { accountId:ctx.accountId,...(ctx.investorId?{investorId:ctx.investorId,type:'INVESTOR_DEPOSIT'}:{}) } : {}); rememberFormReturn(); setCurrentView('CREATE_INCOME'); break;
          case 'EXPENSE': setDraftExpenseData(ctx?.accountId ? { accountId:ctx.accountId,category:ctx.category,sourceType:ctx.sourceType,...(ctx.investorId?{investorId:ctx.investorId,payoutType:ctx.payoutType,poolPayout:ctx.poolPayout}:{} ) } : null); rememberFormReturn(); setCurrentView('CREATE_EXPENSE'); break;
          case 'OPERATIONS': if (currentView !== 'OPERATIONS') setPreviousView(currentView); setOperationsAccountId(ctx?.accountId ?? null); setCurrentView('OPERATIONS'); break;
          case 'CALCULATOR': setCurrentView('CALCULATOR'); break;
          case 'PARTNER': setPreviousView(currentView); setCurrentView('PARTNER'); break;
          // Разделы магазина закрыты и по переходу, а не только прятанием пунктов
          // меню: право могли снять, пока экран уже открыт.
          case 'WAREHOUSE': if (!shopAvailable) break; setPreviousView(currentView); setCurrentView('WAREHOUSE'); break;
          case 'JOURNAL': if (!shopAvailable) break; setJournalDocId(null); setPreviousView(currentView); setCurrentView('JOURNAL'); break;
          case 'SUPPLIERS': setPreviousView(currentView); setCurrentView('SUPPLIERS'); break;
          case 'RETAIL_SALE': if (!shopAvailable || !canEmployee(user,'shopWrite')) break; setPreviousView(currentView); setCurrentView('RETAIL_SALE'); break;
          case 'MANAGE_PRODUCTS': setCurrentView('MANAGE_PRODUCTS'); break;
          case 'TASKS': setPreviousView(currentView); setCurrentView('TASKS'); break;
          case 'ADD_CUSTOMER': setCurrentView('CUSTOMERS'); break;
          case 'ADD_PRODUCT': setCurrentView('MANAGE_PRODUCTS'); break;
          // Из плашки об истекающей подписке на главной
          case 'TARIFFS': setPreviousView(currentView); setCurrentView('TARIFFS'); break;
      }
  };

const updateList = <T extends { id: string }>(
  setter: React.Dispatch<React.SetStateAction<T[]>>,
  item: T,
  oldId?: string,           // ← Старый ID, если он менялся (для замены)
  storageKey?: string       // ← Ключ localStorage для отладки (опционально)
) => {
  // 🔒 Отмечаем момент локальной записи — mergeServerData на RECENT_WRITE_GUARD_MS доверяет
  // этой версии больше, чем тому, что вернёт следующий handleSync (см. комментарий там же).
  if (item?.id) recentLocalWritesRef.current.set(item.id, Date.now());

  setter(prev => {
    // 🔹 Защита от невалидных данных
    if (!item?.id) {
      console.warn('⚠️ updateList: item without id', item);
      return prev;
    }

    let newList: T[];

    // 🔹 СЛУЧАЙ 1: Меняем ID (старый → новый)
    if (oldId && oldId !== item.id) {
      // 1. Удаляем старый элемент
      const withoutOld = prev.filter(i => i.id !== oldId);

      // 2. Проверяем, нет ли уже нового (защита от дублей)
      const exists = withoutOld.some(i => i.id === item.id);

      if (exists) {
        // Уже есть — просто возвращаем список без старого
        newList = withoutOld;

      } else {
        // Добавляем новый в начало
        newList = [item, ...withoutOld];

      }
    }
    // 🔹 СЛУЧАЙ 2: Обновляем существующий или добавляем новый
    else {
      const idx = prev.findIndex(i => i.id === item.id);

      if (idx >= 0) {
        // Обновляем существующий
        newList = prev.map(i => i.id === item.id ? item : i);

      } else {
        // Добавляем новый в начало
        newList = [item, ...prev];

      }
    }

    // 🔹 ОТЛАДКА: Принудительное сохранение в localStorage (только для отладки!)
    if (storageKey && typeof window !== 'undefined') {
      try {
        localStorage.setItem(storageKey, JSON.stringify(newList));

      } catch (e) {
        console.error(`❌ Failed to save to localStorage["${storageKey}"]`, e);
      }
    }

    return newList;
  });
};
const removeFromList = <T extends { id: string }>(setter: React.Dispatch<React.SetStateAction<T[]>>, id: string) => {
  // 🔒 Та же защита, что и в updateList — иначе фоновая синхронизация, стартовавшая ДО
  // удаления, могла бы "воскресить" только что удалённую запись (см. mergeServerData).
  recentLocalWritesRef.current.set(id, Date.now());
  setter(prev => prev.filter(i => i.id !== id));
};

// ✅ ОБНОВЛЁННЫЙ handleSaveSale — проверка лимита + правильная обработка ошибок
/**
 * Расходы закупа совместных счетов договора (Sale.funding): у каждого счёта,
 * давшего часть закупа, — свой расход на эту часть. Лишние (счёт убрали из
 * договора, договор перестал быть совместным) удаляются, изменившиеся —
 * пересохраняются. Основной счёт ведёт обычный расход exp_sale_<id>.
 * Ошибка не прерывает сохранение договора: запись уйдёт с очередью.
 */
const syncCoFundExpenses = async (saleId: string, data: Partial<Sale>, ownerId: string) => {
  if (!user) return;
  const want = coFundExpenses(saleId, data);
  const have = expenses.filter(e => isCoFundExpenseOf(e.id, saleId));
  for (const e of have) {
    if (want.some(w => w.id === e.id)) continue;
    try { await api.deleteItem('expenses', e.id); removeFromList(setExpenses, e.id); }
    catch (err: any) { console.warn('⚠️ Расход совместного счёта не удалён:', err?.message); }
  }
  for (const w of want) {
    const cur = have.find(e => e.id === w.id);
    const title = `Закуп: ${data.productName}`;
    if (cur && cur.amount === w.amount && cur.accountId === w.accountId && cur.title === title) continue;
    const exp: Expense = {
      ...cur,
      id: w.id,
      userId: ownerId,
      createdByUserId: cur?.createdByUserId || user.id,
      accountId: w.accountId,
      title,
      amount: w.amount,
      category: 'Себестоимость',
      date: cur?.date || (data.startDate as string),
      isRefund: false,
    };
    try { const saved = await api.saveItem('expenses', exp); updateList(setExpenses, saved || exp); }
    catch (err: any) { console.warn('⚠️ Расход совместного счёта не сохранён:', err?.message); updateList(setExpenses, exp); }
  }
};

const handleSaveSale = async (data: any): Promise<any> => {
  if (!user) return;

  // Без активной подписки запись закрыта — тот же запрет стоит на сервере.
  // Проверяем и здесь, чтобы человек увидел понятное объяснение, а не ошибку API.
  if (!checkAccess('WRITE')) {
    showUpgradeAlert("Срок подписки истек.");
    return;
  }

  // 🔒 Собирается внутри try — храним ссылку здесь, чтобы offline-фолбэк в catch
  // мог переиспользовать уже готовую запись (правильный id, график платежей, статус),
  // а не собирать параллельную с другим id, рассинхронизированную с очередью в api.saveItem.
  let saleToSave: any = null;

  try {
    // 🔹 1. ПРОВЕРКА ЛИМИТА ПЕРЕД СОХРАНЕНИЕМ
    const limitCheck = await api.checkLocalContractLimit(sales, data.id);
    if (!limitCheck.allowed) {
      const limitError: any = new Error('LIMIT_EXCEEDED');
      limitError.isLimitError = true;
      limitError.message = limitCheck.reason;
      limitError.hint = 'Удалите старые договоры или оформите подписку выше.';
      limitError.details = limitCheck;
      throw limitError;
    }

    // 🔹 2. Подготовка данных
    const ownerId = isEmployee && user.managerId ? user.managerId : user.id;
    const saleId = data.id || Date.now().toString();

    const paymentScheduleStartDate = data.paymentDate
      ? new Date(data.paymentDate)
      : new Date(data.startDate);
    if (!data.paymentDate) {
      // addMonthsClamped, а не setMonth: на 29-31 числе обычное прибавление
      // «переливается» в следующий месяц (31 января + 1 мес = 3 марта).
      paymentScheduleStartDate.setTime(addMonthsClamped(paymentScheduleStartDate, 1).getTime());
    }
    const preferredDay = paymentScheduleStartDate.getDate();

    const saleData = {
      ...data,
      id: saleId,
      userId: ownerId,
      createdByUserId: data.createdByUserId || user.id, // Сохраняем создателя при редактировании, ставим текущего при создании
      supplierId: data.supplierId || undefined,
      partnerDebtPaidAmount: data.partnerDebtPaidAmount || 0,
      isPartnerDebtPaid: !!data.isPartnerDebtPaid,
      paymentDay: preferredDay,
      paymentPlan: data.type === 'CASH'
        ? []
        : (data.paymentPlan || Array.from({ length: data.installments }).map((_, idx) => {
            // 🔒 Ключевое место: тут строится весь график. С обычным setMonth договор
            // с платежом 31-го числа терял февральский платёж — он «переливался»
            // в март, а весь дальнейший ряд съезжал на месяц.
            const pDate = addMonthsClamped(paymentScheduleStartDate, idx);
            return {
              id: `pay_${Date.now()}_${idx}`,
              saleId: saleId,
              amount: Number((data.remainingAmount / data.installments).toFixed(2)),
              date: pDate.toISOString(),
              isPaid: false,
              isRealPayment: false
            };
          }))
    };

    const existingSaleIndex = sales.findIndex(s => s.id === data.id);
    // Договор до правки — эталон того, что уже списано со счёта и отгружено со склада.
    const prevSale = existingSaleIndex >= 0 ? sales[existingSaleIndex] : null;
    saleToSave = existingSaleIndex >= 0
      ? { ...sales[existingSaleIndex], ...saleData }
      : { ...saleData, status: data.type === 'CASH' ? 'COMPLETED' : 'ACTIVE' };

    // 🔒 Гарантируем, что график платежей полностью покрывает сумму договора и remainingAmount
    // ей соответствует — даже если форма (или офлайн-сохранение) сгенерировали неполный график.
    if (saleToSave.type === 'INSTALLMENT') {
      saleToSave = reconcileSalePaymentPlan(saleToSave);
    }

    // 🔹 3. Сохранение на сервер (или в очередь офлайн)
    const savedSale = await api.saveItem('sales', saleToSave, {
      intent: { kind: 'contract', label: saleToSave.productName },
    });
    
    // 🔑 🔑 🔑 КЛЮЧЕВОЕ: проверяем флаг _isOffline
    const isOfflineMode = savedSale._isOffline === true;

    // 🔹 4. Обновление стейта (работает и онлайн, и офлайн)
    updateList(setSales, savedSale);

    // 🔹 🔑 🔑 5. СОЗДАЁМ / СИНХРОНИЗИРУЕМ РАСХОД ЗАКУПА — ОБЯЗАТЕЛЬНО И ОНЛАЙН, И ОФЛАЙН!
    // При редактировании закупочная цена могла измениться — держим связанный расход в актуальном состоянии,
    // иначе учёт себестоимости/прибыли разойдётся с фактическими данными договора.
    {
      const buyPriceExpenseId = `exp_sale_${saleId}`;
      const linkedExpense = expenses.find(e => e.id === buyPriceExpenseId);
      // Совместное финансирование: основной счёт тратит только свою часть закупа,
      // остальное — расходы совместных счетов (syncCoFundExpenses ниже)
      const newBuyPrice = Number(primaryPurchaseView(data).buyPrice);
      // 🔒 Правка, не затрагивающая закуп, не заводит расход заново. У части договоров
      // расхода нет вовсе (оформлен офлайн и запись не дошла, сохранение упало, договор
      // старше связки) — и раньше смена даты или клиента списывала закуп второй раз.
      const buyAction = buyPriceExpenseAction(prevSale && primaryPurchaseView(prevSale), primaryPurchaseView(data), linkedExpense);

      try {
        if (buyAction === 'delete') {
          // Появился поставщик (это долг, а не трата) или закуп обнулили.
          await api.deleteItem('expenses', buyPriceExpenseId);
          removeFromList(setExpenses, buyPriceExpenseId);
        } else if (buyAction === 'save') {
          const buyPriceExpense: Expense = {
            ...linkedExpense,
            id: buyPriceExpenseId,
            userId: ownerId,
            // Без автора расход невидим сотруднику без полного доступа к счёту
            // (filterDataForEmployee оставляет только свои записи) — и тогда при
            // удалении договора его нечем было найти, списание закупа оставалось висеть.
            createdByUserId: linkedExpense?.createdByUserId || user.id,
            accountId: data.accountId,
            title: `Закуп: ${data.productName}`,
            amount: newBuyPrice,
            category: 'Себестоимость',
            date: linkedExpense?.date || data.startDate,
            isRefund: false
          };
          const savedExpense = await api.saveItem('expenses', buyPriceExpense);
          updateList(setExpenses, savedExpense);
        }
      } catch (e: any) {
        console.warn('⚠️ Расход закупа не синхронизирован (будет учтён при синхронизации):', e.message);
        // 🔹 НЕ прерываем выполнение — договор уже сохранён
      }
      await syncCoFundExpenses(saleId, data, ownerId);
    }

    // 🔹 🔑 🔑 5.5 ОТГРУЗКА СО СКЛАДА ПО ДОГОВОРУ
    //
    // Товар, взятый со склада, списывается движением с contractId — по нему
    // журнал собирает отдельный документ «Договор». Движение на каждую позицию
    // одно, с предсказуемым id: правка договора обновляет его, а не добавляет
    // второе, и остаток двигается ровно на разницу. Иначе повторное сохранение
    // списывало бы товар второй раз — ровно так же, как это делал закуп.
    {
      const nextItems: SaleStockItem[] = Array.isArray(data.stockItems) ? data.stockItems : [];
      const prevItems: SaleStockItem[] = (prevSale?.stockItems || []) as SaleStockItem[];

      if (nextItems.length > 0 || prevItems.length > 0) {
        const shipWarehouseId = data.stockWarehouseId || (prevSale as any)?.stockWarehouseId
          || saleWarehouse?.id || DEFAULT_WAREHOUSE_ID;
        const batchId = `ship_${saleId}`;
        // Номер держится за договором: у уже проведённой отгрузки он не должен
        // смениться оттого, что договор открыли на правку.
        const alreadyShipped = stockMovements.filter(m => m.contractId === saleId);
        const docNumber = alreadyShipped[0]?.docNumber
          || String(new Set(stockMovements.filter(m => m.contractId).map(m => m.contractId)).size + 1).padStart(4, '0');

        for (const change of stockShipmentPlan(prevItems, nextItems)) {
          const movementId = `mv_sale_${saleId}_${change.productId}`;
          try {
            if (change.quantity > 0) {
              const movement: StockMovement = {
                id: movementId,
                userId: ownerId,
                createdByUserId: user.id,
                productId: change.productId,
                type: 'SALE',
                quantity: -change.quantity,
                unitPrice: change.price,
                saleId,
                contractId: saleId,
                warehouseId: shipWarehouseId,
                batchId,
                docNumber,
                date: data.startDate,
              };
              const savedMovement = await api.saveItem('stockMovements', movement);
              updateList(setStockMovements, savedMovement);
            } else {
              await api.deleteItem('stockMovements', movementId);
              removeFromList(setStockMovements, movementId);
            }

            if (change.stockDelta !== 0) {
              const prod = products.find(pr => pr.id === change.productId);
              if (prod) {
                const savedProd = await api.saveItem('products', applyStockDelta(prod, shipWarehouseId, change.stockDelta));
                updateList(setProducts, savedProd);
              }
            }
          } catch (e: any) {
            console.warn('⚠️ Отгрузка со склада не синхронизирована:', e?.message);
          }
        }
      }
    }

    // 🔹 🔑 🔑 6. ОБНОВЛЯЕМ ОСТАТКИ ТОВАРА — ОБЯЗАТЕЛЬНО И ОНЛАЙН, И ОФЛАЙН!
    // Состав со склада списан выше, по позициям: старое «минус одна штука по
    // productId» здесь только задвоило бы списание.
    if (existingSaleIndex < 0 && data.productId && !(Array.isArray(data.stockItems) && data.stockItems.length > 0)) {
      try {
        const prod = products.find(p => p.id === data.productId);
        if (prod) {
          const updatedProd = { ...prod, stock: prod.stock - 1 };
          const savedProd = await api.saveItem('products', updatedProd);
          updateList(setProducts, savedProd);
         
        }
      } catch (e: any) {
        console.warn('⚠️ Остаток товара не обновлён:', e.message);
        // 🔹 НЕ прерываем выполнение
      }
    }

    // 🔹 7. Показываем уведомление ТОЛЬКО если офлайн
    if (isOfflineMode) {
      showNotificationModal(
        '⚠️ Офлайн-режим',
        'Нет соединения с сервером.\n\nДоговор сохранен локально и будут синхронизирован при подключении.',
        'warning'
      );
    }

    // 🔹 8. Возвращаем результат
    setEditingSale(null);
    return savedSale;

  } catch (error: any) {
    console.error('❌ Save sale error:', error);

    // 🔹 Обработка ошибки лимита
    if (error.isLimitError === true) {
      // iOS: подсказка «оформите/повысьте тариф» и переход к тарифам — призыв к
      // покупке вне App Store (см. src/platform.ts), там только сам факт.
      const ios = isIOSApp();
      showNotificationModal(
        '🚫 Лимит превышен',
        ios ? error.message : `${error.message}\n\n${error.hint || ''}`.trim(),
        'error',
        ios ? undefined : 'Перейти к тарифам',
        ios ? undefined : () => setCurrentView('TARIFFS')
      );
      throw error;
    }

    // 🔹 Обработка сетевых ошибок (фолбэк, если saveItem не успел обработать)
    const isNetworkError = 
      error.message?.includes('Failed to fetch') ||
      error.message?.includes('TIMEOUT') ||
      error.code === 'TIMEOUT' || error.code === 'NETWORK' ||
      error.name === 'AbortError' ||
      !navigator.onLine;

    if (isNetworkError) {
      const offlineLimitCheck = await api.checkLocalContractLimit(sales, data.id);
      if (!offlineLimitCheck.allowed) {
        showNotificationModal(
          '🚫 Лимит превышен',
          `${offlineLimitCheck.reason}\n\n💡 В офлайн-режиме тоже действует лимит!`,
          'error'
        );
        return;
      }

      showNotificationModal(
        '⚠️ Офлайн-режим',
        'Нет соединения с сервером.\n\nДоговор сохранён локально и будет синхронизирован при подключении.',
        'warning'
      );

      // 🔒 Переиспользуем уже собранную saleToSave (тот же id, график платежей, статус) —
      // именно этот id уже мог быть положен в офлайн-очередь внутри api.saveItem
      // (сетевая ошибка или истёкшая сессия), поэтому здесь нельзя фабриковать новый id,
      // иначе локальное состояние и очередь синхронизации разъедутся, а запись потеряется.
      const tempSale = saleToSave
        ? { ...saleToSave, _isOffline: true }
        : { ...data, id: `temp_${Date.now()}`, _isOffline: true };
      updateList(setSales, tempSale);

      // 🔹 🔑 СОЗДАЁМ РАСХОД ЗАКУПА (только если поставщик не выбран — иначе это долг, а не списание)
      const offlineBuyExpenseId = `exp_sale_${tempSale.id}`;
      const offlineLinked = expenses.find(e => e.id === offlineBuyExpenseId);
      const prevSaleOffline = data.id ? sales.find((s: any) => s.id === data.id) : null;
      // Та же защита, что и в онлайн-ветке: правка, не касающаяся закупа, расход не заводит.
      if (buyPriceExpenseAction(prevSaleOffline && primaryPurchaseView(prevSaleOffline), primaryPurchaseView(data), offlineLinked) === 'save') {
        const buyPriceExpense: Expense = {
          ...offlineLinked,
          id: offlineBuyExpenseId,
          userId: isEmployee && user.managerId ? user.managerId : user.id,
          createdByUserId: offlineLinked?.createdByUserId || user.id,
          accountId: data.accountId,
          title: `Закуп: ${data.productName}`,
          amount: Number(primaryPurchaseView(data).buyPrice),
          category: 'Себестоимость',
          date: offlineLinked?.date || data.startDate,
          isRefund: false
        };
        updateList(setExpenses, buyPriceExpense);
        // 🔒 Раньше расход оставался только в памяти: на сервер он не уходил вовсе и
        // после перезагрузки исчезал — закуп «возвращался» на счёт, а при следующем
        // редактировании договора списывался заново. Ставим его в очередь, как договор.
        try {
          await api.saveItem('expenses', buyPriceExpense, {
            intent: { kind: 'buyPrice', label: data.productName },
          });
        } catch (e: any) {
          console.warn('⚠️ Расход закупа не встал в очередь:', e?.message);
        }
      }
      
      await syncCoFundExpenses(tempSale.id, data, isEmployee && user.managerId ? user.managerId : user.id);

      // 🔹 🔑 ОБНОВЛЯЕМ ОСТАТОК ТОВАРА ЛОКАЛЬНО (только для новых договоров)
      const isOfflineEdit = data.id && sales.some((s: any) => s.id === data.id);
      if (!isOfflineEdit && data.productId) {
        const prod = products.find((p: any) => p.id === data.productId);
        if (prod) {
          const updatedProd = { ...prod, stock: prod.stock - 1 };
          updateList(setProducts, updatedProd);
        }
      }
      
      setEditingSale(null);
      return tempSale;
    }

    // 🔹 Другие ошибки сервера
    showNotificationModal(
      '❌ Ошибка сохранения',
      error.message || 'Не удалось сохранить договор. Попробуйте ещё раз.',
      'error'
    );
    throw error;
  }
};
const handleStartEditSale = (sale: Sale) => { 
  if (!canEmployee(user,'editContract')) {
        alert("⛔ У вас нет прав на редактирование договоров.");
        return;
    }
  setEditingSale(sale); rememberFormReturn(); setCurrentView('CREATE_SALE'); };



// Причины отказа бросаем наружу: их показывает та же модалка, в которой пользователь
// подтвердил удаление. Своего window.confirm здесь нет — модалка уже спросила,
// второй системный вопрос поверх неё выглядел дублем.
const handleDeleteSale = async (saleId: string) => {
  if (!canEmployee(user,'deleteContract')) {
    throw new Error('У вас нет прав на удаление договоров.');
  }

  const sale = sales.find(s => s.id === saleId);
  if (!sale) {
    throw new Error('Договор не найден.');
  }

  if(isEmployee){
    const reason=await askReason('Удаление договора',!!user?.permissions?.approveDelete);
    if(!reason?.trim()) throw Object.assign(new Error('Удаление отменено.'),{code:'CANCELLED'});
    const result=await api.teamActions({kind:'deleteContract',id:saleId,reason});
    if(result.pending) {alert('Запрос отправлен владельцу. Договор пока сохранён.');throw Object.assign(new Error('Ожидает подтверждения.'),{code:'CANCELLED'});}
    await loadData();
    return;
  }
  const monthlyPool = accounts.find(a => a.poolAccounting?.version === 1
    && (a.id === sale.accountId || sale.funding?.some(f => f.accountId === a.id)));
  if (monthlyPool && !isEmployee) {
    const result = await deletePoolContract(monthlyPool.id, saleId);
    if (!result) throw Object.assign(new Error('Удаление отменено.'), { code: 'CANCELLED' });
    handlePoolChanged(result.changed);
    return;
  }

  const installmentPayments = sale.paymentPlan.filter(p => p.isPaid && p.isRealPayment !== false);
  const installmentAmount = installmentPayments.reduce((sum, p) => sum + Number(p.amount), 0);

  if (installmentAmount > 0) {
    throw new Error(`Нельзя удалить договор с платежами по графику. Оплачено: ${formatCurrency(installmentAmount, appSettings?.showCents)} ₽`);
  }

  if (sale.supplierId && !sale.isPartnerDebtPaid && (sale.partnerDebtPaidAmount || 0) > 0) {
    throw new Error(`Нельзя удалить договор с частично оплаченным долгом поставщику. Оплачено: ${formatCurrency(sale.partnerDebtPaidAmount || 0, appSettings?.showCents)} ₽`);
  }

  // 🔹 🔑 ОПТИМИСТИЧНОЕ УДАЛЕНИЕ: сначала удаляем из UI
  removeFromList(setSales, saleId);

  try {
    // 🔹 1. ВОЗВРАТ ПЕРВОГО ВЗНОСА (изолированно)
    try {
      // Совместный договор: взнос возвращается с каждого счёта в его доле
      for (const piece of fundingPieces(sale)) {
        if (!(piece.downPayment > 0) || !piece.accountId) continue;
        const refundExpense: Expense = {
          id: piece.accountId === sale.accountId ? `refund_${saleId}_${Date.now()}` : `refund_${saleId}_${Date.now()}__${piece.accountId}`,
          userId: sale.userId,
          accountId: piece.accountId,
          title: `Возврат: ${sale.productName}`,
          amount: piece.downPayment,
          category: 'Возврат клиенту',
          date: new Date().toISOString(),
          isRefund: true
        };
        await api.saveItem('expenses', refundExpense);
        updateList(setExpenses, refundExpense);
      }
    } catch (e) {
      console.warn('⚠️ Refund expense save failed:', e);
    }

    // 🔹 2. УДАЛЕНИЕ РАСХОДА ЗАКУПА (изолированно)
    try {
      if (sale.buyPrice > 0 && sale.accountId && !sale.supplierId) {
        // Сначала ищем по точному ID (все текущие договоры используют этот формат)
        let buyExpense = expenses.find(e => e.id === `exp_sale_${saleId}`);
        // Запасной вариант для старых договоров с другим форматом ID
        if (!buyExpense) {
          buyExpense = expenses.find(e =>
            e.accountId === sale.accountId &&
            e.category === 'Себестоимость' &&
            e.title === `Закуп: ${sale.productName}` &&
            Math.abs(e.amount - sale.buyPrice) < 0.01
          );
        }
        if (buyExpense) {
          const result = await api.deleteItem('expenses', buyExpense.id);
          removeFromList(setExpenses, buyExpense.id);
          if (result.isOffline) {
            console.log('📦 Расход закупа удалён локально');
          }
        } else {
          // Расхода нет в локальном списке — это нормально для сотрудника: без полного
          // доступа к счёту он не видит чужие записи, а у договоров, созданных до
          // появления createdByUserId, автор не проставлен вовсе. Id детерминированный,
          // поэтому удаляем вслепую: если записи нет, сервер просто ничего не тронет.
          await api.deleteItem('expenses', `exp_sale_${saleId}`);
          removeFromList(setExpenses, `exp_sale_${saleId}`);
        }
      }
      // Расходы закупа совместных счетов: id известны из самого договора — удаляем
      // и те, что сотруднику не видны (чужой счёт)
      const coIds = new Set([
        ...coFundExpenses(saleId, sale).map(x => x.id),
        ...expenses.filter(x => isCoFundExpenseOf(x.id, saleId)).map(x => x.id),
      ]);
      for (const id of coIds) {
        await api.deleteItem('expenses', id);
        removeFromList(setExpenses, id);
      }
    } catch (e) {
      console.warn('⚠️ Buy expense delete failed:', e);
    }

    // 🔹 2.5 ВОЗВРАТ ТОВАРА НА СКЛАД (изолированно)
    // Договора нет — значит и отгрузки по нему не было: товар возвращаем на тот
    // склад, с которого он ушёл, а движение убираем, чтобы документ не остался
    // висеть в журнале без своего договора.
    try {
      const shippedItems: SaleStockItem[] = ((sale as any).stockItems || []) as SaleStockItem[];
      if (shippedItems.length > 0) {
        const shipWarehouseId = (sale as any).stockWarehouseId || DEFAULT_WAREHOUSE_ID;
        for (const item of shippedItems) {
          const movementId = `mv_sale_${saleId}_${item.productId}`;
          await api.deleteItem('stockMovements', movementId);
          removeFromList(setStockMovements, movementId);
          const prod = products.find(pr => pr.id === item.productId);
          if (prod) {
            const savedProd = await api.saveItem('products', applyStockDelta(prod, shipWarehouseId, item.quantity));
            updateList(setProducts, savedProd);
          }
        }
      }
    } catch (e) {
      console.warn('⚠️ Возврат товара на склад не выполнен:', e);
    }

    // 🔹 3. УДАЛЕНИЕ САМОГО ДОГОВОРА (изолированно)
    try {
      const result = await api.deleteItem('sales', saleId);
      if (result.isOffline) {
        showNotificationModal(
          '⚠️ Офлайн-режим',
          'Договор удалён локально и будет синхронизирован при подключении.',
          'warning'
        );
      }
      // Успех показывает модалка удаления — своей анимацией, без системного alert
    } catch (e) {
      console.warn('⚠️ Sale delete failed:', e);
    }

    // 🔹 4. ВОЗВРАТ ТОВАРА НА СКЛАД (изолированно)
    try {
      if (sale.productId) {
        const prod = products.find(p => p.id === sale.productId);
        if (prod) {
          const updatedProd = { ...prod, stock: (prod.stock || 0) + 1, updatedAt: new Date().toISOString() };
          const savedProd = await api.saveItem('products', updatedProd);
          updateList(setProducts, savedProd);
        }
      }
    } catch (e) {
      console.warn('⚠️ Product stock restore failed:', e);
    }
  } catch (error) {
    console.error('❌ Ошибка удаления договора:', error);
    // 🔹 НЕ откатываем удаление из UI — оно уже произошло
  }
};
// Возврат — туда, откуда открыли: из «Договоров» в «Договоры», с Главной на Главную
// (раньше всегда в «Договоры», и свайп с графика уводил с Главной в чужой раздел)
const handleViewSaleSchedule = (sale: Sale) => { setSelectedCustomerId(sale.customerId); setInitialSaleIdForDetails(sale.id); setInitialSaleDirect(true); setPreviousView(currentView); setCurrentView('CUSTOMER_DETAILS'); };
const handleIncomeSubmit = async (data: any, onSaved?: (result: { offline: boolean }) => Promise<void>) => {
    if (!user) return;
    if (user.role==='employee' && (!canEmployee(user,'collect')||data.type!=='CUSTOMER_PAYMENT')) throw new Error('Можно принимать только разрешённые платежи клиентов.');
    const issue = moneyOperationIssue(data, accounts, investors);
    if (issue) throw new Error(issue);
    const poolCapital=poolCapitalRequest(data,accounts);
    if(poolCapital){
        const result=await api.poolRequest(poolCapital.accountId,'capital',poolCapital.body);
        handlePoolChanged(result.changed||{accounts:[result.account],investors:result.investors});
        if(onSaved)await onSaved({offline:false});
        setCurrentView(formReturnView);return;
    }


    if (data.type === 'RETAIL_PAYMENT') {
        await handleRetailPayment(data.retailSaleId, {
            amount: data.amount, date: data.date,
            accountId: data.accountId, note: data.note,
        });
        setSelectedCustomerId(data.customerId || null);
        // «Назад» — туда, откуда открыли форму (склад, журнал, история), а не в неё
        if (formReturnView !== 'CUSTOMER_DETAILS') setPreviousView(formReturnView);
        setCurrentView(data.customerId ? 'CUSTOMER_DETAILS' : 'OPERATIONS');
        return;
    }

    if (data.type === 'CUSTOMER_PAYMENT') {
        // 🆕 Извлекаем данные о скидке
        const { saleId, amount, discountAmount = 0, discountPercent = 0 } = data;
        const sale = sales.find(s => s.id === saleId);

        if (sale) {
            const updatedSale = { ...sale, paymentPlan: [...sale.paymentPlan] };

            // 🆕 ЛОГИКА СО СКИДКОЙ: полное погашение с дисконтом
            if (discountAmount > 0) {
                updatedSale.paymentPlan.push({
                    id: `paid_${Date.now()}`,
                    saleId: sale.id,
                    amount: amount, // Фактически полученная сумма (с учётом скидки)
                    date: data.date,
                    actualDate: data.actualDate,
                    isPaid: true,
                    isRealPayment: true,
                    recordedByUserId: user.id,
                    ...(data.confirmedRepeat ? { confirmedRepeat: true } : {}),
                    // 🆕 Метаданные скидки — для истории и отчётов
                    discountAmount: discountAmount,
                    discountPercent: discountPercent,
                    // Скидка — из прибыли, по процентам инвесторов и менеджера (shared/profit.js)
                    discountFromProfit: true,
                    note: `Полное погашение со скидкой ${discountPercent.toFixed(1)}% (−${discountAmount} ₽)`
                } as any);
            }
            // 🟢 ОБЫЧНАЯ ЛОГИКА: стандартное погашение без скидки
            else {
                updatedSale.paymentPlan.push({
                    id: `paid_${Date.now()}`,
                    saleId: sale.id,
                    amount: amount,
                    date: data.date,
                    actualDate: data.actualDate,
                    isPaid: true,
                    isRealPayment: true,
                    recordedByUserId: user.id,
                    // Человек подтвердил: отдельный платёж с той же суммой и датой (см. NewIncome)
                    ...(data.confirmedRepeat ? { confirmedRepeat: true } : {}),
                } as any);
            }

            // 🔒 remainingAmount и isPaid плановых слотов пересчитываются здесь же, единым
            // способом (reconcileSalePaymentPlan) — раньше remainingAmount выставлялся вручную
            // отдельно от факта в paymentPlan, и эти два числа могли разойтись.
            const reconciledSale = reconcileSalePaymentPlan(updatedSale);
            const finalSale = { ...reconciledSale, status: reconciledSale.remainingAmount <= 0 ? 'COMPLETED' as const : updatedSale.status };

             updateList(setSales, finalSale);

            // 🔹 Сохраняем на сервер (или в офлайн-очередь — api.saveItem сам это делает
            // и не бросает ошибку в этом случае). Синхронизируем стейт с ответом сервера,
            // а если сохранение реально упало — откатываем локальное изменение и сообщаем
            // пользователю, чтобы платёж не "терялся" молча.
            let savedOffline = false;
            try {
                const savedSale = await api.saveItem('sales', finalSale, {
                  // Платёж сохраняется как договор целиком — без этой подписи
                  // список неотправленного назвал бы его «Договором».
                  intent: {
                    kind: 'payment',
                    label: `${Number(amount).toLocaleString('ru-RU')} ₽ · ${sale.productName}`,
                  },
                });
                updateList(setSales, savedSale);
                savedOffline = savedSale._isOffline === true;
                if(user.role==='employee' && !savedOffline && canEmployee(user,'balance')) void loadData();
            } catch (err: any) {
                // 🔒 Потерю входа api.saveItem обрабатывает сам: платёж в очереди,
                // результат — как без связи. Ветка ниже — на случай старого поведения.
                if (err?.message === 'TOKEN_EXPIRED') {
                    console.warn('⚠️ Сессия истекла во время сохранения платежа — платёж в офлайн-очереди, будет применён после входа');
                    savedOffline = true;
                } else {
                    console.error('❌ Ошибка сохранения платежа:', err);
                    updateList(setSales, sale);
                    throw err;
                }
            }
            // Сбой WhatsApp не откатывает уже сохранённый платёж.
            await onSaved?.({ offline: savedOffline });
            // Переходим после сохранения и единого подтверждения прихода/чека.
            setSelectedCustomerId(sale.customerId);
            setInitialSaleIdForDetails(saleId);
            setInitialSaleDirect(formReturnView !== 'CUSTOMER_DETAILS');
            // «Назад» с договора — туда, откуда открыли форму (окно на Главной, раздел),
            // а не в саму форму. Форму открыли с карточки клиента — previousView и так
            // указывает, откуда пришли на неё.
            if (formReturnView !== 'CUSTOMER_DETAILS') setPreviousView(formReturnView);
            setCurrentView('CUSTOMER_DETAILS');


            return;
        }
        throw new Error('Договор не найден. Обновите данные перед зачислением.');
    } else {
        // Остальной код для инвестора и прочего (без изменений)
        const ownerId = isEmployee && user.managerId ? user.managerId : user.id;
        const newTransaction: Sale = {
            id: `inc_${Date.now()}`,
            userId: ownerId,
            createdByUserId: user.id,
            type: 'CASH',
            customerId: data.investorId || 'system_income',
            productName: data.note || 'Приход',
            category: data.category || undefined,
            buyPrice: 0,
            accountId: data.accountId,
            totalAmount: data.amount,
            downPayment: data.amount,
            remainingAmount: 0,
            interestRate: 0,
            installments: 0,
            startDate: data.date,
            status: 'COMPLETED',
            paymentPlan: []
        };
        updateList(setSales, newTransaction);
        setCurrentView('OPERATIONS');
        
        api.saveItem('sales', newTransaction).catch(err => {
            console.error('❌ Ошибка сохранения транзакции:', err);
        });

        if (data.type === 'INVESTOR_DEPOSIT') {
            const inv = investors.find(i => i.id === data.investorId);
            if (inv) {
                // И верхнее поле, и активный период, с датой пополнения: иначе у
                // инвестора с периодами деньги попадали в кассу, а доля не росла.
                const updatedInv = applyInvestmentDelta(inv, Number(data.amount), data.date, newTransaction.id);
                updateList(setInvestors, updatedInv);
                api.saveItem('investors', updatedInv).catch(err => {
                    console.error('❌ Ошибка обновления инвестора:', err);
                });
            }
        }
    }
};  const handleExpenseSubmit = async (data: any) => { if (!user) return;
    if(isEmployee && (!canEmployee(user,'expense')||data.investorId||data.payoutType||data.employeeId||data.supplierId||data.managerPayoutSource||data.ownerSplit)) throw new Error('Доступны только обычные расходы.');
    const issue = moneyOperationIssue(data, accounts, investors); if (issue) throw new Error(issue); const poolCapital=poolCapitalRequest(data,accounts); if(poolCapital){const result=await api.poolRequest(poolCapital.accountId,'capital',poolCapital.body);handlePoolChanged(result.changed||{accounts:[result.account],investors:result.investors});return;} const ownerId = isEmployee && user.managerId ? user.managerId : user.id; const newExpense: Expense = { id: crypto.randomUUID(), userId: ownerId, createdByUserId: user.id, accountId: data.accountId, title: data.title, amount: data.amount, category: data.category, date: data.date, payoutType: data.payoutType, managerPayoutSource: data.managerPayoutSource, fromProfit: data.fromProfit, investorId: data.investorId, supplierId: data.supplierId, saleId: data.saleId, supplyDocId: data.supplyDocId, employeeId: data.employeeId, profitSource: data.profitSource, description: data.description || undefined }; const limit=employeeRights(user.permissions).expenseLimit;
    if(isEmployee && limit>0 && newExpense.amount>=limit){
      const result=await api.teamActions({...newExpense,kind:'expense'});
      if(result.pending) return {pending:true};
    }
    const savedExpense = await api.saveItem('expenses', newExpense); updateList(setExpenses, savedExpense);
    if(isEmployee && !savedExpense._isOffline && canEmployee(user,'balance')) void loadData();
    if(data.payoutType === 'INVESTMENT' && data.investorId) { const inv = investors.find(i => i.id === data.investorId); if (inv) { const updatedInv = applyInvestmentDelta(inv, -Number(data.amount), data.date, newExpense.id); const savedInv = await api.saveItem('investors', updatedInv); updateList(setInvestors, savedInv); } } if (data.category === 'Оплата партнёру' && data.saleId) { const sale = sales.find(s => s.id === data.saleId); if (sale) { const newPaid = (sale.partnerDebtPaidAmount || 0) + Number(data.amount); const updatedSale = { ...sale, partnerDebtPaidAmount: newPaid, isPartnerDebtPaid: newPaid >= sale.buyPrice }; const savedSale = await api.saveItem('sales', updatedSale); updateList(setSales, savedSale); } } setDraftExpenseData(null); setCurrentView('OPERATIONS'); };
 const handleAddEmployee = async (data: any) => {
    if(!isManager || !checkAccess('EMPLOYEES')) throw new Error('Проверьте доступ по тарифу.');
    const created=await api.createSubUser({...data,role:'employee'});
    if(!created?.id) throw new Error('Сотрудник не создан.');
    setEmployees(prev=>[...prev,created]);
    await loadData();
  };
  const handleUpdateEmployee = async (updatedData:User) => {
    if(!isManager) throw new Error('Только для владельца.');
    const result=await api.updateUser(updatedData);
    updateList(setEmployees,{...updatedData,...result.user,password:undefined});
  };
  const handleDeleteEmployee = async (id: string) => { if (isManager) { await api.deleteUser(id); removeFromList(setEmployees, id); } };
const handlePoolChanged = (changed: any) => {
  for(const item of changed.accounts || []) updateList(setAccounts,item,undefined,'accounts');
  for(const item of changed.investors || []) updateList(setInvestors,item,undefined,'investors');
  for(const item of changed.sales || []) updateList(setSales,item,undefined,'sales');
  for(const item of changed.expenses || []) updateList(setExpenses,item,undefined,'expenses');
  for(const item of changed.products || []) updateList(setProducts,item,undefined,'products');
  for(const id of changed.deleted?.sales || []) removeFromList(setSales,id);
  for(const id of changed.deleted?.expenses || []) removeFromList(setExpenses,id);
  for(const id of changed.deleted?.stockMovements || []) removeFromList(setStockMovements,id);
};
const handleAddInvestor = async (
  name: string,
  phone: string,
  email: string,
  pass: string,
  amount: number,
  profitPercentage: number,
  permissions: InvestorPermissions,
  poolChoice?: ({ mode: 'EXISTING'; accountId: string } | { mode: 'NEW'; name: string } | { mode: 'ACCOUNT'; accountId: string }) & { disposition?: 'PAYABLE' | 'REINVEST' },
  joinedDate?: string,
  leftPoolDate?: string
) => {
  if (!user || !isManager) return;

  if (!checkAccess('INVESTORS')) {
    showUpgradeAlert("Превышен лимит инвесторов для вашего тарифа.");
    return;
  }

  if (poolChoice && poolChoice.mode !== 'ACCOUNT' && !checkAccess('INVESTOR_POOLS')) {
    showUpgradeAlert("Общий инвестиционный пул доступен только на тарифе Бизнес Pro.");
    return;
  }

  try {
    if(poolChoice && poolChoice.mode !== 'ACCOUNT') {
      if(leftPoolDate)throw new Error('Выход из общего пула оформляется после возврата вложений.');
      const accountId=poolChoice.mode==='EXISTING'?poolChoice.accountId:'new';
      const result=await api.poolRequest(accountId,'addInvestor',{name,phone,email,password:pass,amount,rate:profitPercentage,permissions,
        disposition:poolChoice.disposition||'PAYABLE',date:joinedDate,
        ...(poolChoice.mode==='NEW'?{newPoolName:poolChoice.name}:{})});
      handlePoolChanged(result.changed||{accounts:[result.account],investors:result.investors});
      return result.investors.find((i:Investor)=>i.name===name&&i.joinedDate===joinedDate)||result.investors.at(-1);
    }
    const hasLogin = !!(email && email.trim() && pass && pass.trim());

    // 1. Создаём пользователя ТОЛЬКО если заданы email и пароль — иначе это "пассивный"
    // инвестор без доступа в приложение (просто учёт доли в прибыли). Его id остаётся
    // с префиксом inv_ (не u_inv_) — тем самым уже существующая логика "активации" в
    // handleUpdateInvestor сама заведёт ему логин позже, если email/пароль укажут при редактировании.
    const investorId = hasLogin
      ? (await api.createSubUser({ name, email, password: pass, role: 'investor', phone, permissions })).id
      : `inv_${Date.now()}`;

    // 2. Создаём запись инвестора
    const newInvestor: Investor = {
      id: investorId,
      userId: user.id,
      name,
      phone,
      email,
      initialAmount: amount,
      joinedDate: joinedDate || new Date().toISOString(),
      leftPoolDate: leftPoolDate || undefined,
      profitPercentage,
      permissions
    };

    const savedInv = await api.saveItem('investors', newInvestor);
    updateList(setInvestors, savedInv);

    // 3. Счёт инвестора — свой отдельный (по умолчанию) или общий пул (BUSINESS_PRO)
    let targetAccount: Account;
    if (poolChoice?.mode === 'NEW') {
      targetAccount = {
        id: `pool_${Date.now()}`,
        userId: user.id,
        name: poolChoice.name,
        type: 'POOL',
        poolMemberIds: [investorId],
        currency: 'RUB',
        isArchived: false
      };
    } else if (poolChoice?.mode === 'ACCOUNT') {
      // Привязка к уже существующему обычному счёту (например, перенесённому из
      // FinPay): договоры остаются на нём, инвестор получает долю всей прибыли счёта
      const existingAcc = accounts.find(a => a.id === poolChoice.accountId) as Account;
      targetAccount = {
        ...existingAcc,
        type: 'INVESTOR',
        ownerId: investorId,
        typeBeforeInvestor: existingAcc.type,
      };
    } else if (poolChoice?.mode === 'EXISTING') {
      const existingPool = accounts.find(a => a.id === poolChoice.accountId);
      targetAccount = {
        ...(existingPool as Account),
        poolMemberIds: [...((existingPool?.poolMemberIds) || []), investorId]
      };
    } else {
      targetAccount = {
        id: `acc_${investorId}`,
        userId: user.id,
        name: `Счет: ${name}`,
        type: 'INVESTOR',
        ownerId: investorId,
        currency: 'RUB',
        isArchived: false
      };
    }

    const savedAcc = await api.saveItem('accounts', targetAccount);
    updateList(setAccounts, savedAcc);

    // 4. 🔹 Создаём транзакцию депозита ТОЛЬКО если сумма > 0
    if (amount > 0) {
      const depositTransaction: Sale = {
        id: `dep_${Date.now()}`,
        userId: user.id,
        type: 'CASH',
        customerId: `system_deposit_${investorId}`,
        productName: 'Начальный депозит',
        buyPrice: 0,
        accountId: savedAcc.id,
        totalAmount: amount,
        downPayment: amount,
        remainingAmount: 0,
        interestRate: 0,
        installments: 0,
        // Деньги поступают в кассу в ту же минуту, с которой капитал участвует в
        // прибыли. Раньше депозит всегда датировался днём создания, а дата входа
        // могла стоять раньше — и инвестор получал долю прибыли за время, когда
        // его денег в кассе ещё не было.
        startDate: newInvestor.joinedDate,
        status: 'COMPLETED',
        paymentPlan: []
      };

      const savedTx = await api.saveItem('sales', depositTransaction);
      updateList(setSales, savedTx);
    }

    alert(hasLogin ? "✅ Инвестор создан!" : "✅ Инвестор создан (без доступа в приложение — логин можно добавить позже при редактировании).");
    return savedInv;

  } catch(e: any) {
    if(poolChoice && poolChoice.mode !== 'ACCOUNT')throw e;
    if (e.message?.includes('Email уже занят') || e.message?.includes('already exists')) {
      alert('⚠️ Email уже занят');
      return;
    }
    console.error("❌ Ошибка создания инвестора:", e);
    alert(`Ошибка: ${friendlyError(e, 'Не удалось создать инвестора')}`);
    throw e;
  }
};




// Повторный вход инвестора в пул: кроме нового периода нужно оприходовать деньги на счёт.
// Раньше добавлялся только период — сумма числилась за инвестором, но на баланс счёта
// не попадала, и касса расходилась с долями участников.
/**
 * Меняет вложенную сумму инвестора на delta с даты atDate (отрицательная —
 * возврат инвестиций). Изменение пишется в журнал активного периода, поэтому доли
 * в договорах, оформленных раньше, не меняются задним числом — см.
 * applyCapitalChange в src/utils.ts.
 */
const applyInvestmentDelta = (
  investor: Investor,
  delta: number,
  atDate: string | number | Date,
  sourceId?: string
): Investor => applyCapitalChange(investor, delta, atDate, sourceId);

/**
 * Откат изменения капитала, сделанного ДО появления журнала: тогда сумма периода
 * менялась без даты. Отменяем так же — без записи в журнал, — иначе отмена старой
 * операции исказила бы долю на прошлые даты.
 */
const legacyShiftCapital = (investor: Investor, delta: number, atDate: string | number | Date): Investor => {
  const active = getActivePeriodAt(investor, new Date(atDate).getTime());
  const periods = investor.investmentPeriods || [];
  return {
    ...investor,
    investmentPeriods: active && periods.length
      ? periods.map(p => (p.id === active.id ? { ...p, initialAmount: Math.max(0, p.initialAmount + delta) } : p))
      : investor.investmentPeriods,
    initialAmount: Math.max(0, (investor.initialAmount || 0) + delta),
  };
};

// Убыток пула (мудараба). Раньше событие только записывалось в счёт и показывалось справкой —
// ни касса, ни доли участников не менялись. Теперь:
//  • деньги реально ушли (убыток не привязан к договору) → создаём расход по счёту пула;
//  • убыток по договору → расхода нет, деньги в кассу и не поступали;
//  • вина управляющего → капитал инвесторов не трогаем, потеря на менеджере.
const applyLossToCapital = (event: LossEvent, poolAccount: Account, sign: 1 | -1) => {
  // sign = 1 — уменьшить капитал (новый убыток), -1 — вернуть (убыток удалён)
  const shares = getCapitalShares(poolAccount, investors, event.date);
  const sourceId = `loss_${event.id}`;
  return shares.map(({ investor, percentage }) => {
    const amount = event.amount * percentage / 100;
    if (!getActivePeriodAt(investor, new Date(event.date).getTime())) return null;
    // Убыток уменьшает капитал с даты убытка — договоры до неё сохраняют прежние доли
    if (sign === 1) return applyCapitalChange(investor, -amount, event.date, sourceId);
    return revertCapitalChange(investor, sourceId) ?? legacyShiftCapital(investor, amount, event.date);
  }).filter((i): i is Investor => !!i);
};

const handlePoolLoss = async (poolAccount: Account, event: LossEvent) => {
  if(poolAccount.poolAccounting){alert('В месячном пуле используйте корректировку в окне учёта общего пула.');return;}
  if (!user) return;

  let expenseId: string | undefined;

  // 1. Реальные деньги ушли из кассы — списываем со счёта.
  //    По договору расход не создаём: эти деньги в кассу никогда не поступали.
  if (!event.saleId) {
    const lossExpense: Expense = {
      id: `loss_${event.id}`,
      userId: user.id,
      createdByUserId: user.id,
      accountId: poolAccount.id,
      title: event.description?.trim() || 'Убыток пула',
      amount: event.amount,
      category: 'Убыток пула',
      date: event.date,
      description: event.blamedOnManager ? 'Убыток по вине управляющего' : undefined,
    };
    try {
      const saved = await api.saveItem('expenses', lossExpense);
      updateList(setExpenses, saved || lossExpense);
      expenseId = lossExpense.id;
    } catch (e) {
      console.error('❌ Не удалось списать убыток со счёта:', e);
    }
  }

  // 2. Капитал участников уменьшаем только если убыток не на совести управляющего
  if (!event.blamedOnManager) {
    for (const inv of applyLossToCapital(event, poolAccount, 1)) {
      try {
        const saved = await api.saveItem('investors', inv);
        updateList(setInvestors, saved || inv);
      } catch (e) {
        console.error('❌ Не удалось уменьшить долю инвестора:', e);
      }
    }
  }

  // 3. Само событие сохраняем в счёте
  await handleUpdateAccount({
    ...poolAccount,
    lossEvents: [...(poolAccount.lossEvents || []), { ...event, expenseId }],
  });
};

// Удаление убытка обязано вернуть всё назад, иначе доли навсегда останутся заниженными
const handleDeletePoolLoss = async (poolAccount: Account, lossId: string) => {
  if(poolAccount.poolAccounting){alert('История месячного пула сохраняется. Исправление оформляется отдельной корректировкой.');return;}
  if (!user) return;
  const event = (poolAccount.lossEvents || []).find(e => e.id === lossId);
  if (!event) return;

  if (event.expenseId) {
    try {
      await api.deleteItem('expenses', event.expenseId);
      removeFromList(setExpenses, event.expenseId);
    } catch (e) {
      console.error('❌ Не удалось удалить списание убытка:', e);
    }
  }

  if (!event.blamedOnManager) {
    for (const inv of applyLossToCapital(event, poolAccount, -1)) {
      try {
        const saved = await api.saveItem('investors', inv);
        updateList(setInvestors, saved || inv);
      } catch (e) {
        console.error('❌ Не удалось вернуть долю инвестора:', e);
      }
    }
  }

  await handleUpdateAccount({
    ...poolAccount,
    lossEvents: (poolAccount.lossEvents || []).filter(e => e.id !== lossId),
  });
};

const handleInvestorReentry = async (
  updatedInvestor: Investor,
  deposit: { accountId: string; amount: number; date: string; note?: string }
) => {
  if (!user) return;
  await handleUpdateInvestor(updatedInvestor);

  if (!deposit.accountId || !(deposit.amount > 0)) return;

  const depositTransaction: Sale = {
    id: `dep_reentry_${updatedInvestor.id}_${Date.now()}`,
    userId: user.id,
    type: 'CASH',
    customerId: `system_deposit_${updatedInvestor.id}`,
    productName: `Пополнение доли: ${updatedInvestor.name}${deposit.note ? ` (${deposit.note})` : ''}`,
    buyPrice: 0,
    accountId: deposit.accountId,
    totalAmount: deposit.amount,
    downPayment: deposit.amount,
    remainingAmount: 0,
    interestRate: 0,
    installments: 0,
    startDate: new Date(deposit.date).toISOString(),
    status: 'COMPLETED',
    paymentPlan: []
  };

  try {
    const saved = await api.saveItem('sales', depositTransaction);
    updateList(setSales, saved || depositTransaction, undefined, 'sales');
  } catch (e) {
    console.error('❌ Не удалось оприходовать повторный вход инвестора:', e);
  }
};

const handleUpdateInvestor = async (updated: Investor, password?: string) => {
  if (!isManager) return;

  try {
    const monthlyAccount=accounts.find(a=>a.poolAccounting&&a.poolMemberIds?.includes(updated.id));
    if(monthlyAccount){
      const original=investors.find(i=>i.id===updated.id);
      if(original&&['initialAmount','profitPercentage','joinedDate','leftPoolDate','investmentPeriods'].some(key=>JSON.stringify((original as any)[key]??null)!==JSON.stringify((updated as any)[key]??null)))throw new Error('Условия и капитал изменяются в кассе: общий пул → Учёт общего пула.');
      const result=await api.poolRequest(monthlyAccount.id,'profile',{investorId:updated.id,name:updated.name,phone:updated.phone,email:updated.email,password,permissions:updated.permissions,isOwner:!!updated.isOwner});
      handlePoolChanged(result.changed);return;
    }

    const hasEmail = updated.email && updated.email.trim().length > 0;
    const hasPassword = password && password.trim().length > 0;
    const isImportedWithoutUser = updated.id.startsWith('inv_') && !updated.id.startsWith('u_inv_');

    // 🔹 АКТИВАЦИЯ: если есть email и (пароль или импортирован без пользователя)
    const needsActivation = hasEmail && (hasPassword || isImportedWithoutUser);

    if (needsActivation && !updated.id.startsWith('u_inv_') && !updated.id.startsWith('u_emp_')) {
      const oldInvestorId = updated.id;

      // 🔹 🔥 ОДНО ОБЪЯВЛЕНИЕ tempPassword
      const tempPassword = hasPassword ? password : `auto_${Math.random().toString(36).substr(2, 8)}`;

      // 🔹 1. Создаём ПОЛЬЗОВАТЕЛЯ — сервер сам проверит email глобально
      let newUser;
      try {
        newUser = await api.createSubUser({
          name: updated.name,
          email: updated.email!.trim(),
          password: tempPassword,
          role: 'investor',
          phone: updated.phone || '',
          permissions: updated.permissions || {}
        });
      } catch (userErr: any) {
        // 🔹 🔥 ПРОСТАЯ обработка: только "Email уже занят"
        if (userErr.message?.includes('Email уже занят') || userErr.message?.includes('already exists')) {
          alert('⚠️ Email уже занят');
          return;
        }
        throw userErr;
      }

      // 🔹 2. Создаём инвестора с НОВЫМ ID (ID пользователя)
      const linkedInvestor: Investor = {
        ...updated,
        id: newUser.id,           // 🔑 Новый ID = ID пользователя
        userId: user!.id,         // 🔑 ownerId менеджера
        email: updated.email!.trim(),
        phone: updated.phone,
        // 🔥 ЯВНО КОПИРУЕМ ВСЕ ПОЛЯ
        profitPercentage: updated.profitPercentage,
        initialAmount: updated.initialAmount,
        joinedDate: updated.joinedDate,
        permissions: updated.permissions
      };

      const savedInvestor = await api.saveItem('investors', linkedInvestor);

      // 🔹 3. Переносим на новый id всё, что было записано на старый: депозит и
      // пополнения, выплаты, счёт или место в общей кассе, совместные счета,
      // партнёрства, доступ сотрудников.
      //
      // Новый «Начальный депозит» здесь больше НЕ создаётся. Раньше он заводился,
      // чтобы вложение не пропало из карточки инвестора после смены id, — но
      // старый депозит оставался на счёте, и деньги в кассе удваивались. Теперь
      // старый депозит просто переписывается на новый id: сумма в кассе прежняя.
      const plan = investorRelinkPlan(oldInvestorId, newUser.id, { sales, expenses, accounts, partnerships, employees });

      for (const sale of plan.sales) {
        const saved = await api.saveItem('sales', sale);
        updateList(setSales, saved || sale, undefined, 'sales');
      }
      for (const expense of plan.expenses) {
        const saved = await api.saveItem('expenses', expense);
        updateList(setExpenses, saved || expense, undefined, 'expenses');
      }
      for (const account of plan.accounts) {
        // Личный счёт инвестора носит его имя; общий счёт — нет, его не переименовываем
        const next = account.ownerId === newUser.id ? { ...account, name: `Счет: ${updated.name}` } : account;
        const saved = await api.saveItem('accounts', next);
        updateList(setAccounts, saved || next, undefined, 'accounts');
      }
      for (const partnership of plan.partnerships) {
        const saved = await api.saveItem('partnerships', partnership);
        updateList(setPartnerships, saved || partnership, undefined, 'partnerships');
      }
      for (const employee of plan.employees) {
        try {
          await api.updateUser(employee);
          updateList(setEmployees, employee);
        } catch (empErr) {
          console.warn('⚠️ Не удалось перенести доступ сотрудника к инвестору:', empErr);
        }
      }

      // 🔹 4. Старого инвестора удаляем только теперь, когда на него больше
      // ничего не ссылается. Раньше он удалялся первым, и сбой посередине
      // оставлял депозиты и выплаты у несуществующего инвестора.
      try {
        await api.deleteItem('investors', oldInvestorId);
      } catch (delErr) {
        console.warn('⚠️ Не удалось удалить старого инвестора:', delErr);
      }

      // 🔹 5. Обновляем локальный стейт: ЗАМЕНЯЕМ старого на нового.
      // Отмечаем обе записи — и удаляемую, и новую: у замены своя логика с
      // проверкой дубля по почте, поэтому через updateList её не провести, а
      // без отметки фоновое обновление вернуло бы старого инвестора обратно.
      recentLocalWritesRef.current.set(oldInvestorId, Date.now());
      recentLocalWritesRef.current.set(savedInvestor.id, Date.now());
      setInvestors(prev => {
        const withoutOld = prev.filter(i => i.id !== oldInvestorId);
        // Проверка на дубликат по email
        const isDuplicate = withoutOld.some(i =>
          i.email?.toLowerCase() === updated.email?.toLowerCase() && i.id !== newUser.id
        );
        return isDuplicate ? withoutOld : [savedInvestor, ...withoutOld];
      });

      alert(`✅ Инвестор активирован!\nЛогин: ${updated.email}\nПароль: ${tempPassword}`);

      // 🔹 6. Перезагружаем данные с задержкой
      setTimeout(() => loadData(), 1000);
      return; // 🔥 ВАЖНО: выходим!
    }

    // ========================================
    // ОБЫЧНОЕ ОБНОВЛЕНИЕ (без активации)
    // ========================================
    const saved = await api.saveItem('investors', updated);
    updateList(setInvestors, saved, undefined, 'investors');

    // Дату входа перенесли — начальный депозит переезжает вместе с ней: дата денег в
    // кассе и дата начала участия капитала должны совпадать.
    const before = investors.find(i => i.id === updated.id);
    const oldJoined = before ? participationDates(before).joinedDate : undefined;
    const newJoined = participationDates(updated).joinedDate;
    if (oldJoined && newJoined && oldJoined !== newJoined) {
      const initialDeposits = sales.filter(s =>
        s.customerId === `system_deposit_${updated.id}` && String(s.productName || '').startsWith('Начальный депозит'));
      for (const dep of initialDeposits) {
        const moved = { ...dep, startDate: newJoined };
        try {
          const savedDep = await api.saveItem('sales', moved);
          updateList(setSales, savedDep || moved, undefined, 'sales');
        } catch (depErr) {
          console.warn('⚠️ Не удалось перенести дату начального депозита:', depErr);
        }
      }
    }

    // Обновляем пользователя ТОЛЬКО если это уже активированный инвестор
    if (updated.id.startsWith('u_inv_') || updated.id.startsWith('u_emp_')) {
      const userUpdateData: any = {
        id: updated.id,
        name: updated.name,
        email: updated.email,
        phone: updated.phone,
        permissions: updated.permissions,
        allowedInvestorIds: updated.allowedInvestorIds || []
      };

      if (hasPassword) {
        userUpdateData.password = password;
      }

      try {
        await api.updateUser(userUpdateData);
      } catch (userErr) {
        console.warn('⚠️ Не удалось обновить пользователя:', userErr);
      }
    }

    alert(hasPassword ? "✅ Инвестор и пароль обновлены!" : "✅ Инвестор обновлён!");

  } catch (error: any) {
    // 🔹 🔥 ПРОСТАЯ обработка ошибки занятого email
    if (error.message?.includes('Email уже занят') || error.message?.includes('already exists')) {
      alert('⚠️ Email уже занят');
      return;
    }
    console.error('❌ Ошибка обновления инвестора:', error);
    alert(`Не удалось обновить: ${friendlyError(error)}`);
  }
};




 const handleDeleteInvestor = async (id: string) => {
  if (!isManager) return;
  if (accounts.some(account => account.type === 'POOL' && account.poolAccounting?.version === 1 && account.poolMemberIds?.includes(id))) {
    showNotificationModal('Инвестор общего пула', 'Оформите выход через «Учёт общего пула». Карточка сохранится для истории.', 'warning');
    return;
  }
  if (!await appConfirm('Удалить инвестора?')) return;

  try {
    // 1. Удаляем пользователя
    await api.deleteUser(id);

    // 2. ✅ Обновляем UI напрямую (без хелпера)
    removeFromList(setInvestors, id);

    // 3. Счёт: если это общий пул — убираем инвестора из участников, счёт не трогаем
    // (другие инвесторы пула им пользуются); если это его отдельный счёт — удаляем как раньше.
    const acc = getInvestorAccount(id, accounts);
    if (acc?.type === 'POOL') {
      const updatedPool = { ...acc, poolMemberIds: (acc.poolMemberIds || []).filter(memberId => memberId !== id) };
      const savedPool = await api.saveItem('accounts', updatedPool);
      updateList(setAccounts, savedPool);
    } else if (acc?.typeBeforeInvestor) {
      // Счёт был до инвестора и на нём договоры — не удаляем, а отвязываем
      const { ownerId, typeBeforeInvestor, ...rest } = acc;
      const restored = await api.saveItem('accounts', { ...rest, type: typeBeforeInvestor });
      updateList(setAccounts, restored);
    } else if (acc) {
      await api.deleteItem('accounts', acc.id);
      removeFromList(setAccounts, acc.id);
    }

    // 4. ✅ Перезагружаем данные для синхронизации
    setTimeout(() => loadData(), 500);

  } catch (error) {
    console.error('Ошибка удаления инвестора:', error);
    if ((error as { code?: string })?.code === 'POOL_MEMBER_DELETE_BLOCKED') {
      showNotificationModal('Инвестор общего пула', friendlyError(error), 'warning');
    } else {
      alert('Не удалось удалить инвестора');
    }
    // ✅ Откат: перезагружаем данные
    loadData();
  }
};



const handleDeleteCustomer = async (customerId: string) => {
  if(!canEmployee(user,'deleteCustomer')) return alert('Нет доступа к удалению клиентов.');
  // 🔹 1. ГЛАВНАЯ ПРОВЕРКА: есть ли привязанные договоры?
  const customerSales = sales.filter(s => s.customerId === customerId);

  if (customerSales.length > 0) {
    // 🔹 Вместо alert — открываем красивую модалку
    setShowBlockedDeleteModal({
      customerId,
      customerName: customers.find(c => c.id === customerId)?.name || 'Клиент',
      contracts: customerSales.map(s => ({
        id: s.id,
        productName: s.productName
      }))
    });
    return;
  }

  // 🔹 2. Если договоров нет — показываем модалку подтверждения удаления
  setShowDeleteConfirm(customerId);
};

// 🔹 Внутренняя функция для фактического удаления (вызывается после подтверждения)
const confirmDeleteCustomer = async () => {
  const customerId = showDeleteConfirm;
  if (!customerId) return;

  // 🔹 🔑 ОПТИМИСТИЧНОЕ УДАЛЕНИЕ: сначала удаляем из UI
  removeFromList(setCustomers, customerId);

  if (selectedCustomerId === customerId) {
    setSelectedCustomerId(null);
    setCurrentView(previousView === 'CUSTOMER_DETAILS' ? 'CUSTOMERS' : previousView);
  }

  try {
    const result = await api.deleteItem('customers', customerId);
    
    if (result.isOffline) {
      showNotificationModal(
        '⚠️ Офлайн-режим',
        'Клиент удалён локально и будет синхронизирован при подключении.',
        'warning'
      );
    } else {
      alert('✅ Клиент успешно удален');
    }
  } catch (error) {
    console.error('❌ Ошибка удаления клиента:', error);
    // 🔹 НЕ откатываем — данные в очереди
  } finally {
    setShowDeleteConfirm(null);
  }
};


  // 🛒 Склад. Товар сохраняется целиком, а не по полям: карточка большая, и
  // точечные обновления пришлось бы держать в синхроне с каждым новым полем.
  const handleSaveProduct = async (product: Product) => {
    if(!canEmployee(user,'shopWrite')) throw new Error('Склад доступен только для просмотра.');
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return; }
    if (!user) return;
    const ownerId = isEmployee && user.managerId ? user.managerId : user.id;
    const saved = await api.saveItem('products', { ...product, userId: product.userId || ownerId });
    updateList(setProducts, saved);
  };

  const handleDeleteProductFull = async (id: string) => {
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return; }
    if (isEmployee && user?.permissions?.version===2) throw new Error('Товар может удалить только владелец.');
    await api.deleteItem('products', id);
    removeFromList(setProducts, id);
  };

  /**
   * Розничная продажа. Три вещи одной операцией: сам чек, движения склада по
   * каждой позиции и уменьшение остатков. Порядок важен — чек пишем первым,
   * чтобы движения ссылались на существующую продажу.
   *
   * Продажу в минус не запрещаем: на практике товар часто оприходуют задним
   * числом, и жёсткий запрет заставил бы людей обходить систему. Предупреждение
   * человек уже увидел в форме.
   */
  // Склады сотрудника: если менеджер открыл ему только часть складов, экраны
  // магазина показывают только их. Номера документов при этом считаются по
  // всем складам (полные списки остаются там, где выдаётся номер), иначе чеки
  // и накладные разных складов получали бы одинаковые номера. Запись по чужим
  // складам запрещает и сервер — см. checkEmployeeWriteAccess.
  // Склады так, как их видит человек: пока свой основной не заведён, в списке
  // стоит подставной «Основной склад» — на нём лежит весь товар, заведённый до
  // складов. Без него первый же новый склад прятал старый из операций и из
  // прав сотрудника.
  const shopWarehouses = useMemo(() => listedWarehouses(warehouses), [warehouses]);
  const warehouseScope = useMemo(() => employeeWarehouseScope(user, shopWarehouses), [user, shopWarehouses]);
  const scopedWarehouses = useMemo(
    () => (warehouseScope ? shopWarehouses.filter(w => warehouseScope.includes(w.id)) : shopWarehouses),
    [shopWarehouses, warehouseScope]
  );
  const scopedMovements = useMemo(() => scopeStockMovements(stockMovements, warehouseScope), [stockMovements, warehouseScope]);
  const scopedRetailSales = useMemo(
    () => scopeRetailSales(retailSales, stockMovements, warehouseScope),
    [retailSales, stockMovements, warehouseScope]
  );

  // Клиенты рассрочки и покупатели розницы (src/customerSegments.ts): с магазином
  // при продаже в кассе показываем своих, остальные находятся поиском.
  const customerSegments = useMemo(
    () => buildSegmentIndex(customers, sales, retailSales),
    [customers, sales, retailSales]
  );
  const notInstallmentIds = useMemo(
    () => new Set(shopAvailable ? customers.filter(c => !customerSegments.of(c.id).has('INSTALLMENT')).map(c => c.id) : []),
    [customers, customerSegments, shopAvailable]
  );
  const notRetailIds = useMemo(
    () => new Set(customers.filter(c => !customerSegments.of(c.id).has('RETAIL')).map(c => c.id)),
    [customers, customerSegments]
  );

  // Склад, с которого торгует магазин. Выбор склада в чеке — лишний вопрос
  // кассиру: точка продажи почти всегда одна, а её счёт задан в карточке склада.
  // У сотрудника со своими складами — основной из них или первый.
  const saleWarehouse = useMemo(
    () => scopedWarehouses.find(w => w.isMain && !w.isArchived) || scopedWarehouses.find(w => !w.isArchived),
    [scopedWarehouses]
  );

  /**
   * Погашение розничного долга. Платёж кладём внутрь чека, а не отдельной
   * записью: так он не может потеряться отдельно от продажи, к которой
   * относится, и не нужен новый тип данных на сервере.
   */
  const handleRetailPayment = async (retailSaleId: string, payment: { amount: number; date: string; accountId: string; note?: string }) => {
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return; }
    if (!user) return;
    const sale = retailSales.find(r => r.id === retailSaleId);
    if (!sale) return;

    const remaining = retailRemaining(sale);
    const updated: RetailSaleType = {
      ...sale,
      payments: [...(sale.payments || []), {
        id: crypto.randomUUID(),
        // Переплату не записываем: долг закрывается ровно на свою сумму, иначе
        // остаток ушёл бы в минус и отчёты показали бы отрицательный долг.
        amount: Math.min(payment.amount, remaining),
        date: payment.date,
        accountId: payment.accountId || sale.accountId,
        note: payment.note,
        recordedByUserId: user.id,
      }],
    };
    updateList(setRetailSales, updated);
    try {
      const saved = await api.saveItem('retailSales', updated, {
        intent: {
          kind: 'retailPayment',
          label: `${payment.amount.toLocaleString('ru-RU')} ₽${sale.docNumber ? ` по чеку №${sale.docNumber}` : ''}`,
        },
      });
      updateList(setRetailSales, saved);
    } catch (err: any) {
      if (err?.message === 'TOKEN_EXPIRED') return;
      updateList(setRetailSales, sale);
      alert(`❌ Не удалось сохранить платёж. Попробуйте ещё раз.\n${err?.message || ''}`);
    }
  };

  const handleInitiateRetailPayment = (sale: RetailSaleType) => {
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return; }
    setDraftSaleData({
      type: 'RETAIL_PAYMENT', customerId: sale.customerId,
      retailSaleId: sale.id, amount: retailRemaining(sale),
    });
    rememberFormReturn();
    setPreviousView(currentView);
    setCurrentView('CREATE_INCOME');
  };

  /**
   * Правка проведённого документа. Меняются только его «бумажные» поля: номер,
   * дата, комментарий, контрагент, счёт. Количества здесь не трогаем — остаток
   * объясняется движениями, и переписать проведённый документ значит задним
   * числом изменить историю склада так, что расхождение будет нечем объяснить.
   * Для количеств есть возврат, списание и инвентаризация.
   */
  /**
   * Удаление розничной продажи.
   *
   * Чек — не одна запись, а три следа: товар ушёл со склада, деньги пришли на
   * счёт, а по долговому чеку могли поступить платежи. Убрать только сам чек
   * значило бы оставить остаток заниженным навсегда, поэтому товар
   * возвращается на тот склад, с которого ушёл, вместе со своими движениями.
   *
   * Платежи по чеку лежат внутри него самого (RetailPayment) — отдельно их
   * удалять нечего и невозможно потерять: уходят вместе с чеком, и деньги,
   * которые они приносили на счёт, перестают считаться в тот же момент. Это же
   * снимает и долг покупателя — как с карточкой клиента, так и без неё.
   */
  const handleDeleteRetailSale = async (sale: RetailSaleType) => {
    if (!user) return;
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return; }

    // Остатки ведём локально по ходу удаления: чек с возвратами удаляется
    // несколькими документами подряд, и каждый следующий должен видеть остаток
    // после предыдущего, а не снимок из состояния до начала.
    const current = new Map<string, Product>(products.map(p => [p.id, p] as [string, Product]));
    let originals = retailSales;

    const removeDoc = async (doc: RetailSaleType) => {
      // Движения ищем по документу: у розничной продажи id движений случайные.
      // contractId отсекает отгрузку по договору — у неё тоже type 'SALE'.
      const related = stockMovements.filter(m => m.saleId === doc.id
        && (m.type === 'SALE' || m.type === 'RETURN') && !m.contractId);

      for (const m of related) {
        try {
          await api.deleteItem('stockMovements', m.id);
          removeFromList(setStockMovements, m.id);
          const prod = current.get(m.productId);
          if (prod) {
            // Обратно ровно на величину движения: продажа (минус) вернёт товар,
            // возврат (плюс) снова его заберёт
            const savedProd = await api.saveItem(
              'products',
              applyStockDelta(prod, m.warehouseId || DEFAULT_WAREHOUSE_ID, -(Number(m.quantity) || 0))
            );
            current.set(savedProd.id, savedProd);
            updateList(setProducts, savedProd);
          }
        } catch (e: any) {
          console.warn('⚠️ Остаток по удалённому документу не восстановлен:', e?.message);
        }
      }

      // Возврат по чеку в долг списал часть долга — удаляя возврат, долг возвращаем
      if (doc.returnOf) {
        const original = originals.find(r => r.id === doc.returnOf);
        if (original && (original.returnedDebt || []).some(x => x.returnId === doc.id)) {
          const next = { ...original, returnedDebt: (original.returnedDebt || []).filter(x => x.returnId !== doc.id) };
          originals = originals.map(r => (r.id === next.id ? next : r));
          updateList(setRetailSales, next);
          try { await api.saveItem('retailSales', next); } catch (e: any) {
            console.warn('⚠️ Долг по чеку не восстановлен:', e?.message);
          }
        }
      }

      // Сам документ — последним: пока он на месте, по нему видно, что возвращать.
      removeFromList(setRetailSales, doc.id);
      try {
        await api.deleteItem('retailSales', doc.id);
      } catch (e: any) {
        console.warn('⚠️ Документ не удалён на сервере:', e?.message);
      }
    };

    // У чека сперва удаляем его возвраты: иначе товар вернулся бы на склад
    // дважды — по возврату и по удалению продажи.
    if (!sale.returnOf) {
      for (const ret of retailSales.filter(r => r.returnOf === sale.id)) await removeDoc(ret);
    }
    await removeDoc(sale);
  };

  /**
   * Возврат по чеку: отдельный документ с отрицательными суммами, товар —
   * обратно на склад, с которого продавали, деньги — со счёта покупателю (по
   * чеку в долг сперва списывается долг). Исходный чек не переписывается.
   */
  const handleRetailReturn = async (
    original: RetailSaleType,
    lines: { productId: string; quantity: number }[],
    meta: { accountId: string; date: string; note?: string },
  ): Promise<boolean> => {
    if (!user) return false;
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return false; }
    const ownerId = isEmployee && user.managerId ? user.managerId : user.id;

    const docNumber = String(retailSales.filter(r => r.returnOf && !r.isCancelled).length + 1).padStart(4, '0');
    const { record, debt } = buildRetailReturn(original, lines, retailSales, {
      id: crypto.randomUUID(), accountId: meta.accountId, date: meta.date, note: meta.note,
      docNumber, userId: ownerId, createdByUserId: user.id,
    });
    if (record.items.length === 0) return false;

    try {
      const saved = await api.saveItem('retailSales', record, {
        intent: { kind: 'retailSale', label: `Возврат ${Math.abs(record.total).toLocaleString('ru-RU')} ₽ · №${docNumber}` },
      });
      updateList(setRetailSales, saved);

      if (debt > 0) {
        const next = { ...original, returnedDebt: [...(original.returnedDebt || []), { returnId: record.id, amount: debt }] };
        updateList(setRetailSales, next);
        const savedOriginal = await api.saveItem('retailSales', next);
        updateList(setRetailSales, savedOriginal);
      }

      // Товар — на тот склад, с которого его продали
      const soldFrom = stockMovements.find(m => m.saleId === original.id && m.type === 'SALE' && !m.contractId)?.warehouseId
        || saleWarehouse?.id || DEFAULT_WAREHOUSE_ID;
      const current = new Map<string, Product>(products.map(p => [p.id, p] as [string, Product]));
      for (const item of record.items) {
        const qty = Math.abs(item.quantity);
        const movement: StockMovement = {
          id: crypto.randomUUID(), userId: ownerId, productId: item.productId, type: 'RETURN',
          quantity: qty, unitPrice: item.price, saleId: record.id, warehouseId: soldFrom,
          date: record.date, note: `Возврат по чеку №${original.docNumber || original.id.slice(0, 6)}`,
          docNumber, createdByUserId: user.id,
        };
        const savedMovement = await api.saveItem('stockMovements', movement);
        updateList(setStockMovements, savedMovement);
        const product = current.get(item.productId);
        if (product) {
          const savedProduct = await api.saveItem('products', applyStockDelta(product, soldFrom, qty));
          current.set(savedProduct.id, savedProduct);
          updateList(setProducts, savedProduct);
        }
      }
      return true;
    } catch (e: any) {
      if (e?.message === 'TOKEN_EXPIRED') return false;
      alert(`❌ Возврат не оформлен.\n${e?.message || ''}`);
      return false;
    }
  };

  /**
   * Удаление складского документа — прихода, списания или инвентаризации.
   *
   * Остаток сдвигается ровно обратно тому, как его сдвинул документ
   * (stockDocReversal), и только после этого документ перестаёт существовать.
   * Работаем по товару: сперва его движения, затем карточка с откатанным
   * остатком. Если запрос сорвётся посередине, расходится один товар, а не весь
   * документ, — и остаток этого товара всё ещё объясняется оставшимися строками.
   *
   * @returns true, если документ удалён полностью
   */
  const handleDeleteStockDoc = async (movements: StockMovement[]): Promise<boolean> => {
    if (!user || movements.length === 0) return false;
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return false; }
    if (isEmployee && (user.permissions?.version===2 || !user.permissions?.canDelete)) return false;

    const { products: reverted, shortages } = stockDocReversal(movements, products);
    // Окно подтверждения это уже не пускает, но проверяем и здесь: запрет
    // продажи в минус — правило учёта, а не подсказка интерфейса.
    if (shortages.length > 0 && !appSettings.shopAllowNegativeStock) {
      alert('Товар из документа уже продан или списан — остаток уйдёт в минус. Поправьте остаток инвентаризацией.');
      return false;
    }

    const byProduct = new Map<string, StockMovement[]>();
    movements.forEach(m => byProduct.set(m.productId, [...(byProduct.get(m.productId) || []), m]));

    try {
      for (const [productId, rows] of byProduct) {
        for (const m of rows) {
          await api.deleteItem('stockMovements', m.id);
          removeFromList(setStockMovements, m.id);
        }
        const next = reverted.find(p => p.id === productId);
        if (next) {
          const saved = await api.saveItem('products', next);
          updateList(setProducts, saved);
        }
      }
      return true;
    } catch (e: any) {
      if (e?.message === 'TOKEN_EXPIRED') return false;
      alert(`❌ Документ удалён не полностью.
${e?.message || ''}`);
      return false;
    }
  };

  const handleUpdateRetailSale = async (sale: RetailSaleType) => {
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return; }
    const previous = retailSales.find(r => r.id === sale.id);
    updateList(setRetailSales, sale);
    try {
      const saved = await api.saveItem('retailSales', sale);
      updateList(setRetailSales, saved);
      // Дата чека — это и дата отгрузки: движения по складу должны совпасть с
      // документом, иначе история товара разойдётся с журналом.
      if (previous && previous.date !== sale.date) {
        for (const m of stockMovements.filter(x => x.saleId === sale.id)) {
          const savedMovement = await api.saveItem('stockMovements', { ...m, date: sale.date });
          updateList(setStockMovements, savedMovement);
        }
      }
    } catch (err: any) {
      if (err?.message === 'TOKEN_EXPIRED') return;
      if (previous) updateList(setRetailSales, previous);
      alert(`❌ Не удалось сохранить документ.\n${err?.message || ''}`);
    }
  };

  /** Правка складского документа: поля меняются сразу у всех его движений. */
  const handleUpdateStockDoc = async (updated: StockMovement[]) => {
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return; }
    for (const m of updated) {
      const saved = await api.saveItem('stockMovements', m);
      updateList(setStockMovements, saved);
    }
  };

  /**
   * Дописать позиции в проведённый документ.
   *
   * Добавление отличается от правки количеств тем, что оно ничего не переписывает:
   * появляется новое движение с той же датой и номером, остаток меняется на его
   * величину, и историю по-прежнему можно прочесть сверху вниз. Именно поэтому
   * дописывать разрешено, а править задним числом уже проведённые строки — нет.
   *
   * Уже имеющийся в документе товар не задваивается строкой, а увеличивается в
   * количестве: две строки одного товара в накладной — это почти всегда ошибка
   * ввода, и разбираться с ней потом дороже, чем не допустить.
   */
  const handleAddDocLines = async (
    docId: string,
    lines: { productId: string; quantity: number; price: number }[]
  ) => {
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return; }
    if (!user || lines.length === 0) return;
    const ownerId = isEmployee && user.managerId ? user.managerId : user.id;

    // ── Чек магазина ──
    if (docId.startsWith('sale_')) {
      const sale = retailSales.find(r => `sale_${r.id}` === docId);
      if (!sale) return;
      const warehouseId = saleWarehouse?.id || DEFAULT_WAREHOUSE_ID;

      const items = [...sale.items];
      for (const line of lines) {
        const product = products.find(p => p.id === line.productId);
        if (!product) continue;
        const at = items.findIndex(i => i.productId === line.productId);
        if (at >= 0) items[at] = { ...items[at], quantity: items[at].quantity + line.quantity };
        else items.push({
          productId: product.id, name: product.name, quantity: line.quantity,
          price: line.price, buyPrice: product.buyPrice, unit: product.unit || 'шт',
        });

        const movement: StockMovement = {
          id: crypto.randomUUID(), userId: ownerId, productId: product.id, type: 'SALE',
          quantity: -line.quantity, unitPrice: line.price, saleId: sale.id,
          warehouseId, date: sale.date, createdByUserId: user.id,
        };
        const savedMovement = await api.saveItem('stockMovements', movement);
        updateList(setStockMovements, savedMovement);

        const savedProduct = await api.saveItem('products', applyStockDelta(product, warehouseId, -line.quantity));
        updateList(setProducts, savedProduct);
      }

      // Итоги пересчитываем целиком по составу, а не прибавляем разницу:
      // накопленная сумма разошлась бы со строками на копейки округлений.
      const subtotal = items.reduce((n, i) => n + i.price * i.quantity, 0);
      const cost = items.reduce((n, i) => n + (i.buyPrice || 0) * i.quantity, 0);
      const total = Math.max(0, subtotal - sale.discount);
      const updated: RetailSaleType = { ...sale, items, subtotal, cost, total, profit: total - cost };
      updateList(setRetailSales, updated);
      const saved = await api.saveItem('retailSales', updated);
      updateList(setRetailSales, saved);
      return;
    }

    // ── Складской документ ──
    const batchKey = docId.replace(/^doc_/, '');
    const head = stockMovements.find(m => (m.batchId || `single_${m.id}`) === batchKey);
    if (!head) return;

    const warehouseId = head.warehouseId || DEFAULT_WAREHOUSE_ID;
    for (const line of lines) {
      const product = products.find(p => p.id === line.productId);
      if (!product) continue;

      const base = {
        userId: ownerId, productId: product.id, unitPrice: line.price || undefined,
        batchId: head.batchId, docNumber: head.docNumber, date: head.date,
        note: head.note, supplierId: head.supplierId, createdByUserId: user.id,
      };

      let next = product;
      const write = async (m: StockMovement) => {
        const saved = await api.saveItem('stockMovements', m);
        updateList(setStockMovements, saved);
      };

      if (head.type === 'IN') {
        await write({ ...base, id: crypto.randomUUID(), type: 'IN', quantity: line.quantity, warehouseId });
        next = applyStockDelta(next, warehouseId, line.quantity);
      } else if (head.type === 'WRITE_OFF') {
        await write({ ...base, id: crypto.randomUUID(), type: 'WRITE_OFF', quantity: -line.quantity, warehouseId });
        next = applyStockDelta(next, warehouseId, -line.quantity);
      } else if (head.type === 'TRANSFER') {
        const toWarehouseId = head.toWarehouseId || warehouseId;
        await write({ ...base, id: crypto.randomUUID(), type: 'TRANSFER', quantity: -line.quantity, warehouseId, toWarehouseId });
        await write({ ...base, id: crypto.randomUUID(), type: 'TRANSFER', quantity: line.quantity, warehouseId: toWarehouseId });
        next = applyStockDelta(applyStockDelta(next, warehouseId, -line.quantity), toWarehouseId, line.quantity);
      } else {
        // Инвентаризация: вводят фактический остаток, разницу считаем сами —
        // ровно так же, как при первом проведении документа.
        const delta = line.quantity - stockAtWarehouse(product, warehouseId);
        if (delta === 0) continue;
        await write({ ...base, id: crypto.randomUUID(), type: 'CORRECTION', quantity: delta, warehouseId });
        next = applyStockDelta(next, warehouseId, delta);
      }

      const savedProduct = await api.saveItem('products', next);
      updateList(setProducts, savedProduct);
    }
  };

  const handleRetailSale = async (sale: RetailSaleType) => {
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return; }
    if (!user) return;
    const ownerId = isEmployee && user.managerId ? user.managerId : user.id;

    const saleWarehouseId = saleWarehouse?.id || DEFAULT_WAREHOUSE_ID;

    const savedSale = await api.saveItem('retailSales', {
      ...sale, warehouseId:saleWarehouseId, userId: ownerId, createdByUserId: user.id,
    }, {
      intent: {
        kind: 'retailSale',
        label: `${sale.total.toLocaleString('ru-RU')} ₽${sale.docNumber ? ` · №${sale.docNumber}` : ''}`,
      },
    });
    updateList(setRetailSales, savedSale);

    for (const item of sale.items) {
      const movement: StockMovement = {
        id: crypto.randomUUID(),
        userId: ownerId,
        productId: item.productId,
        type: 'SALE',
        quantity: -item.quantity,
        unitPrice: item.price,
        saleId: sale.id,
        warehouseId: saleWarehouseId,
        date: sale.date,
        createdByUserId: user.id,
      };
      const savedMovement = await api.saveItem('stockMovements', movement);
      updateList(setStockMovements, savedMovement);

      const product = products.find(p => p.id === item.productId);
      if (product) {
        const savedProduct = await api.saveItem('products', applyStockDelta(product, saleWarehouseId, -item.quantity));
        updateList(setProducts, savedProduct);
      }
    }

    // Экран не покидаем: касса показывает подтверждение и остаётся готовой к
    // следующей продаже. Уводить отсюда после каждого чека — значит заставлять
    // возвращаться вручную на каждого покупателя.
  };

  /**
   * Проведение складского документа: приход, перемещение, списание,
   * инвентаризация. Движения пишем ПЕРЕД остатками — если сорвётся на середине,
   * в истории останутся записи без применённого остатка, и расхождение видно.
   * Обратный порядок дал бы изменённый остаток, который нечем объяснить.
   */
  const handlePostStockBatch = async (movements: StockMovement[], updatedProducts: Product[]) => {
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return; }
    if (!user) return;
    const ownerId = isEmployee && user.managerId ? user.managerId : user.id;

    for (const m of movements) {
      const saved = await api.saveItem('stockMovements', {
        ...m, userId: m.userId || ownerId, createdByUserId: user.id,
      });
      updateList(setStockMovements, saved);
    }
    for (const p of updatedProducts) {
      const saved = await api.saveItem('products', { ...p, userId: p.userId || ownerId });
      updateList(setProducts, saved);
    }
  };

  const handleSaveWarehouse = async (w: StockLocation) => {
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return; }
    if (!user) return;
    const ownerId = isEmployee && user.managerId ? user.managerId : user.id;
    // Основной склад может быть только один: иначе непонятно, куда идут
    // операции по умолчанию.
    if (w.isMain) {
      for (const other of warehouses.filter(x => x.isMain && x.id !== w.id)) {
        const saved = await api.saveItem('warehouses', { ...other, isMain: false });
        updateList(setWarehouses, saved);
      }
    }
    const saved = await api.saveItem('warehouses', { ...w, userId: w.userId || ownerId });
    updateList(setWarehouses, saved);
  };

  const handleDeleteWarehouse = async (id: string) => {
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return; }
    await api.deleteItem('warehouses', id);
    removeFromList(setWarehouses, id);
  };

  const handleAddStockMovement = async (movement: StockMovement) => {
    if (!checkAccess('WRITE')) { showUpgradeAlert('Срок подписки истек.'); return; }
    if (!user) return;
    const ownerId = isEmployee && user.managerId ? user.managerId : user.id;
    const saved = await api.saveItem('stockMovements', {
      ...movement,
      userId: movement.userId || ownerId,
      createdByUserId: user.id,
    });
    updateList(setStockMovements, saved);
  };

  const handleAddProduct = async (name: string, price: number, stock: number) => { if (!checkAccess('WRITE')) { showUpgradeAlert("Срок подписки истек."); return; } if (user) { const ownerId = isEmployee && user.managerId ? user.managerId : user.id; const newProd = { id: crypto.randomUUID(), userId: ownerId, name, price, category: 'Общее', stock }; const saved = await api.saveItem('products', newProd); updateList(setProducts, saved); } };
  const handleUpdateProduct = async (updated: Product) => { if (!canEmployee(user,'shopWrite')) return; const saved = await api.saveItem('products', updated); updateList(setProducts, saved); };
 const handleDeleteProduct = async (id: string) => {
  if (isEmployee && (user?.permissions?.version===2 || !user?.permissions?.canDelete)) return;
  
  // 🔹 🔑 ОПТИМИСТИЧНОЕ УДАЛЕНИЕ
  removeFromList(setProducts, id);
  
  try {
    const result = await api.deleteItem('products', id);
    if (result.isOffline) {
      console.log('📦 Товар удалён локально');
    }
  } catch (e) {
    console.warn('⚠️ Product delete failed:', e);
  }
};
const handleAddCustomer = async (data: NewCustomerData) => {
  if(!canEmployee(user,'createCustomer')) throw new Error('Нет доступа к созданию клиентов.');
  // 🔹 Проверка доступа
  if (!checkAccess('WRITE')) {
    showUpgradeAlert("Срок подписки истек.");
    throw new Error('Срок подписки истёк. Клиент не добавлен.');
  }

  if (!user) throw new Error("No user");

  const ownerId = isEmployee && user.managerId ? user.managerId : user.id;

  // 🔹 Создаём нового клиента с паспортными данными.
  // Тип берём из модели, а не переписываем поля списком: прежний ручной список
  // уже разошёлся с Customer, и каждое новое поле пришлось бы дописывать дважды.
  const newCustomer: Customer = {
    id: crypto.randomUUID(),
    userId: ownerId,
    createdByUserId: user.id,

    // Обязательные поля
    name: data.name.trim(),
    phone: data.phone.trim(),
    extraPhones: cleanExtraPhones(data.extraPhones, data.phone),

    // Опциональные поля
    email: '',
    photo: data.photo?.trim() || undefined,
    address: data.address?.trim() || undefined,
    notes: '',

    // 🔹 Паспортные данные (только если заполнены)
    passportSeries: data.passportSeries?.trim() || undefined,
    passportNumber: data.passportNumber?.trim() || undefined,
    passportIssuedBy: data.passportIssuedBy?.trim() || undefined,
    birthDate: data.birthDate || undefined,

    // Поля по умолчанию
    trustScore: 50,
    allowWhatsappNotification: true,
    documents: data.documents || [],
    createdAt: new Date().toISOString(),
  };

  // 🔹 Сохраняем в базу
  const saved = await api.saveItem('customers', newCustomer);

  // 🔹 Обновляем список в стейте
  updateList(setCustomers, saved);

  return saved;
};
const handleSaveSaleGuarantor = async (saleId: string, fields: import('./src/saleGuarantor').SaleGuarantorData) => {
    if (!user || !checkAccess('WRITE') || isInvestor || (!canEmployee(user,'editContract')||!canEmployee(user,'documents'))) throw new Error('Нет доступа к изменению договора.');
    const session = sessionOwnerId();
    if (!session || !sales.some(sale => sale.id === saleId)) throw new Error('Откройте договор заново.');
    const saved = await api.updateSaleGuarantor(saleId, fields);
    if (sessionOwnerId() !== session) throw new Error('Аккаунт изменился. Откройте договор заново.');
    updateList(setSales, saved, undefined, 'sales');
    window.dispatchEvent(new Event('contract-signing-changed'));
};
const canAddCustomerRecord=!!user&&!isInvestor&&checkAccess('WRITE')&&(!isEmployee||!!user.permissions?.canCreate);
const recordOwnerId=isEmployee&&user?.managerId?user.managerId:user?.id;
const visibleCustomerRecords=useMemo(()=>filterCustomerRecords(customerRecords.filter(r=>r.userId===recordOwnerId),customers,sales,isEmployee),[customerRecords,recordOwnerId,customers,sales,isEmployee]);
const handleAddCustomerRecord=(customerId:string,saleId?:string)=>{
    const session=sessionOwnerId();
    if(!canAddCustomerRecord||!session||session!==user?.id||!customers.some(c=>c.id===customerId))return;
    if(saleId&&!sales.some(s=>s.id===saleId&&s.customerId===customerId))return;
    setCustomerRecordDraft({id:crypto.randomUUID(),customerId,saleId,session,createdAt:new Date().toISOString()});
};
const handleSaveCustomerRecord=async(content:CustomerRecordContent,selectedSaleId?:string)=>{
    const draft=customerRecordDraft;
    if(!draft||!canAddCustomerRecord||sessionOwnerId()!==draft.session)throw new Error('Откройте запись заново.');
    const saleId=draft.saleId||selectedSaleId;
    const sale=sales.find(s=>s.id===saleId&&s.customerId===draft.customerId);
    if(content.outcome==='PROMISE'&&(!sale||sale.type!=='INSTALLMENT'||sale.status!=='ACTIVE'||Number(content.amount)>sale.remainingAmount))throw new Error('Проверьте договор и остаток долга.');
    const record:CustomerRecord={id:draft.id,userId:recordOwnerId,customerId:draft.customerId,saleId,saleTitle:sale?.productName,...customerRecordContent(content),createdAt:draft.createdAt,createdByUserId:user.id,createdByName:user.name||'Пользователь'};
    const saved=await api.saveItem('customerRecords',record);
    if(sessionOwnerId()!==draft.session)throw new Error('Аккаунт изменился. Откройте запись заново.');
    updateList(setCustomerRecords,saved);
    toast.success(saved?._isOffline?'Запись сохранена на устройстве':'Запись добавлена');
};
const handleDeleteCustomerRecord=async(id:string)=>{
    const record=visibleCustomerRecords.find(r=>r.id===id),session=sessionOwnerId();
    if(!user||!session||session!==user.id||!record||isInvestor||!checkAccess('WRITE')||(isEmployee&&(!user.permissions?.canDelete||record.createdByUserId!==user.id)))throw new Error('Нет прав на удаление записи.');
    await api.deleteItem('customerRecords',id);
    if(sessionOwnerId()!==session)throw new Error('Аккаунт изменился.');
    removeFromList(setCustomerRecords,id);
};
const handleChangeCustomerReminders = async (customerId: string, enabled: boolean) => {
    if (!user || !checkAccess('WRITE') || isInvestor || !canEmployee(user,'editCustomer')) {
        throw new Error('Нет доступа к изменению клиента.');
    }
    const current = customers.find(c => c.id === customerId);
    const session = sessionOwnerId();
    if (!current || !session) throw new Error('Откройте карточку клиента заново.');
    const updated = { ...current, allowWhatsappNotification: enabled };
    // saveItem сохраняет запись в очередь при отсутствии связи. При отказе
    // сервера (например, 403) флажок на экране остаётся в прежнем состоянии.
    const saved = await api.saveItem('customers', updated);
    if (sessionOwnerId() !== session) return;
    updateList(setCustomers, saved?.id === updated.id ? saved : updated, undefined, 'customers');
};
const handleUpdateCustomer = async (updated: Customer) => {
    if(isEmployee){
        if(!canEmployee(user,'editCustomer')) throw new Error('Нет доступа к изменению клиентов.');
        const saved=await api.saveItem('customers',updated);
        updateList(setCustomers,saved,undefined,'customers');
        return;
    }
    try {
        // 🔹 1. Оптимистичное обновление локального стейта (сразу видим изменения)
        updateList(setCustomers, updated, undefined, 'customers');

        // 🔹 2. Если онлайн — пробуем сохранить на сервер
        if (navigator.onLine) {
            const saved = await api.saveItem('customers', updated);

            // 🔹 3. Если сервер вернул обновлённый объект — синхронизируем стейт
            // (например, добавил серверные поля: createdAt, updatedAt, _id и т.д.)
            if (saved && saved.id === updated.id) {
                updateList(setCustomers, saved, undefined, 'customers');
            }
        }
        // 🔹 4. Если офлайн — данные уже сохранены локально через updateList,
        // и попадут в очередь синхронизации внутри api.saveItem
    } catch (error) {
        console.error('❌ Failed to update customer:', error);
        // 🔹 Опционально: откат изменений при ошибке
        // Но для офлайн-режима лучше оставить оптимистичное обновление
    }
};
const handleAddAccount = async (name:string,type:Account['type']='CUSTOM',partners?:string[],id?:string) => {
  if (!checkAccess('WRITE')) {
    showUpgradeAlert('Срок подписки истёк.');
    throw new Error('Создание счёта недоступно. Проверьте подписку.');
  }
  if (!user || !isManager) throw new Error('Нет доступа к созданию счёта.');
  const newAcc:Account={id:id || 'acc_'+crypto.randomUUID(),userId:user.id,name:name.trim(),type,partners};
  const saved=await api.saveItem('accounts',newAcc);
  updateList(setAccounts,saved);
  return saved;
};
  const handleSetMainAccount = async (accountId: string) => {
    if (!user || !isManager) return;
    // 🔒 Раньше выбранному счёту принудительно ставился type: 'MAIN', что затирало его
    // реальный тип (INVESTOR/POOL/SHARED) — для пула это ломало распределение прибыли
    // и делало его "невидимым" для инвесторов (getAccountShares/getInvestorAccount
    // проверяют именно type). Теперь "основной" — отдельный флаг isMain, type не трогаем.
    const updatedAccounts = accounts.map(acc => {
      // 🔒 Настоящий вид счёта восстанавливаем всем и всегда. Старая версия
      // писала выбранному счёту type: 'MAIN', затирая его настоящий вид, а
      // снимала «основной» уже вслепую — в 'CUSTOM'. Так счёт инвестора
      // становился «Дополнительным», а на сервере ещё и считался общим, то есть
      // попадал в доступ сотрудника к основному счёту. Вид виден по ownerId,
      // poolMemberIds и partners — их никто не затирал.
      const kind = realAccountType(acc);

      if (acc.id === accountId) {
        return { ...acc, type: kind, isMain: true };
      }
      // Основной теперь ровно один, и он выбран выше: у остальных снимаем и флаг,
      // и исторический type: 'MAIN' — иначе счёт остаётся «основным» на сервере.
      return { ...acc, type: kind === 'MAIN' ? 'CUSTOM' as const : kind, isMain: false };
    });
    // Здесь переписываются ВСЕ счета разом, поэтому отмечаем каждый: иначе
    // фоновое обновление, начатое до нажатия, вернуло бы прежние виды и флаги.
    updatedAccounts.forEach(acc => recentLocalWritesRef.current.set(acc.id, Date.now()));
    setAccounts(updatedAccounts);
    for (const acc of updatedAccounts) await api.saveItem('accounts', acc);
  };

  const handleUpdateAccount = async (updatedAccount: Account) => { if (user && isManager) { const saved = await api.saveItem('accounts', updatedAccount); updateList(setAccounts, saved); } };

  // Задачи. Список локальный для менеджера, поэтому обновляем состояние сразу,
  // а сохранение уходит следом — иначе галочка «выполнено» ставилась бы с задержкой сети.
  const handleSaveTask = async (task: Task) => {
    if (!user) return;
    if(isEmployee){
      if(!canEmployee(user,'canEdit')) return;
      try { updateList(setTasks,await api.saveItem('tasks',task)); }
      catch { alert('Не удалось изменить поручение.'); }
      return;
    }
    // Через updateList: он же отмечает запись как «только что изменена», и
    // фоновое обновление, начатое до правки, не откатит её на экране.
    updateList(setTasks, task);
    try {
      await api.saveItem('tasks', task);
    } catch (e) {
      console.error('Не удалось сохранить задачу:', e);
    }
  };

  // Открыть страницу задач с заполненной заготовкой (из договора / карточки клиента)
  const handleCreateTaskFor = (draft: Partial<Task>) => {
    setTaskDraft(draft);
    setPreviousView(currentView);
    setCurrentView('TASKS');
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!user) return;
    removeFromList(setTasks, taskId);
    try {
      await api.deleteItem('tasks', taskId);
    } catch (e) {
      console.error('Не удалось удалить задачу:', e);
    }
  };
  const handleUndoPayment = async (saleId: string, paymentId: string) => {
    if (!canEmployee(user,'reverse')) {
        alert("Нет прав на удаление");
        return;
    }

    const sale = sales.find(s => s.id === saleId);
    if(sale) {
        const payment = sale.paymentPlan.find(p => p.id === paymentId);
        if (payment) {
            // 🆕 Получаем сумму скидки (если была) — только для текста уведомления ниже.
            const discountAmount = (payment as any).discountAmount || 0;
            const amountToRestore = payment.amount + discountAmount;

            if(isEmployee){
                const reason=await askReason('Отмена платежа',!!user?.permissions?.approveReverse);
                if(!reason?.trim()) return;
                try {
                  const result=await api.teamActions({kind:'reverse',id:saleId,paymentId,reason});
                  if(result.pending) alert('Запрос отправлен владельцу. Платёж пока учтён.');
                  else await loadData();
                }catch(e){alert(e instanceof Error?e.message:'Платёж не отменён.');}
                return;
            }
            const monthlyPool = accounts.find(a => a.poolAccounting?.version === 1
                && (a.id === sale.accountId || sale.funding?.some(f => f.accountId === a.id)));
            if (monthlyPool && !isEmployee) {
                try {
                    const result = await undoPoolPayment(monthlyPool.id, saleId, paymentId);
                    if (result) handlePoolChanged(result.changed);
                } catch (error: any) {
                    alert(`Не удалось отменить платёж: ${friendlyError(error, 'неизвестная ошибка')}`);
                }
                return;
            }

            const planWithoutPayment: Payment[] = sale.paymentPlan.filter((p: Payment) => p.id !== paymentId);

            // 🔒 remainingAmount и isPaid плановых платежей пересчитываются единой функцией
            // (reconcileSalePaymentPlan) от факта оставшихся реальных платежей — а не вручную
            // прибавлением суммы. Раньше плановый платёж, однажды помеченный isPaid: true
            // (например, при импорте из Excel — DataImport.tsx), навсегда оставался "закрытым"
            // в графике, даже если реальный платёж, который его закрыл, был удалён — деньги
            // возвращались в remainingAmount, а в "Графике платежей" эта сумма нигде не появлялась.
            const updatedSale = {
                ...reconcileSalePaymentPlan({ ...sale, paymentPlan: planWithoutPayment }),
                status: 'ACTIVE' as const
            };

            try {
                const saved = await api.saveItem('sales', updatedSale, {
                  intent: { kind: 'paymentUndo', label: sale.productName },
                });
                updateList(setSales, saved);

                //  Показываем уведомление о восстановленной сумме
                if (discountAmount > 0) {
                    alert(`✅ Платёж отменён!\nВосстановлено: ${payment.amount} ₽ + скидка ${discountAmount} ₽ = ${amountToRestore} ₽`);
                }
            } catch (error: any) {
                // 🔒 Раньше ошибка сохранения (не сетевая — те api.saveItem сама ставит в
                // офлайн-очередь и не бросает) проходила молча: пользователь видел, что платёж
                // как будто отменился, а на самом деле ничего не сохранилось.
                console.error('❌ Ошибка отмены платежа:', error);
                alert(`Не удалось отменить платёж: ${friendlyError(error, 'неизвестная ошибка')}`);
            }
        }
    }
};
  const handleEditPayment = async (saleId: string, paymentId: string, newDate: string) => {
    if (isEmployee) { alert("Дату платежа может изменить владелец."); return; }
    const sale = sales.find((s: Sale) => s.id === saleId);
    if (sale) {
        const updatedSale = reconcileSalePaymentPlan({ ...sale, paymentPlan: sale.paymentPlan.map((p: Payment) => p.id === paymentId ? { ...p, date: newDate } : p) });
        try {
            const saved = await api.saveItem('sales', updatedSale);
            updateList(setSales, saved);
        } catch (error: any) {
            // 🔒 Раньше ошибка сохранения (не сетевая) проходила молча — правка даты
            // как будто применилась на экране, а на сервер не попала.
            console.error('❌ Ошибка сохранения даты платежа:', error);
            alert(`Не удалось изменить дату платежа: ${friendlyError(error, 'неизвестная ошибка')}`);
        }
    }
  };
  const handleInitiateDashboardPayment = (sale: Sale, amount: number) => { if(!canEmployee(user,'collect'))return alert('Нет права принимать платежи.'); if (!checkAccess('WRITE')) { showUpgradeAlert("Срок подписки истек."); return; } setDraftSaleData({ type: 'CUSTOMER_PAYMENT', customerId: sale.customerId, saleId: sale.id, amount }); rememberFormReturn(); setCurrentView('CREATE_INCOME'); };
  const handleInitiateCustomerPayment = (sale: Sale, payment: Payment) => { if(!canEmployee(user,'collect'))return alert('Нет права принимать платежи.'); if (!checkAccess('WRITE')) { showUpgradeAlert("Срок подписки истек."); return; } setDraftSaleData({ type: 'CUSTOMER_PAYMENT', customerId: sale.customerId, saleId: sale.id, amount: payment.amount }); rememberFormReturn(); setCurrentView('CREATE_INCOME'); };
  // 🔒 При открытии выбора (клиента и т.п.) форма <NewSale> размонтируется, а её initialData —
  // editingSale || draftSaleData. Если не синхронизировать editingSale тоже, все несохранённые
  // правки (и сам выбор) при возврате в форму терялись бы, т.к. editingSale имеет приоритет.
  const openSelection = (view: ViewState, currentData: any) => { setDraftSaleData(currentData); if (editingSale) setEditingSale(currentData); setPreviousView(currentView); setCurrentView(view); };
  const handleSelection = (key: 'customerId', id: string) => { setDraftSaleData({ ...draftSaleData, [key]: id }); if (editingSale) setEditingSale({ ...editingSale, [key]: id }); setCurrentView(previousView === 'CREATE_INCOME' ? 'CREATE_INCOME' : 'CREATE_SALE'); };
/**
 * Создание клиента «на лету» без перехода куда-либо.
 *
 * Выбор клиента нужен из двух мест — договора и чека магазина, — и оба
 * заканчиваются по-разному: договор возвращается в свою форму, чек остаётся на
 * месте с уже набранной корзиной. Поэтому запись отделена от навигации: кто
 * позвал, тот и решает, куда идти дальше.
 */
const createCustomerQuick = async (data: NewCustomerData & {segment?: 'INSTALLMENT' | 'RETAIL'}) => {
  if(!canEmployee(user,'createCustomer')) throw new Error('Нет доступа к созданию клиентов.');
  if (!user) throw new Error('Войдите в аккаунт заново.');
  if (!checkAccess('WRITE')) {
    showUpgradeAlert("Срок подписки истек.");
    throw new Error('Срок подписки истёк. Клиент не добавлен.');
  }
  const ownerId = isEmployee && user.managerId ? user.managerId : user.id;
  const newCustomer: any = {
    id: crypto.randomUUID(),
    userId: ownerId,
    name: data.name.trim(),
    phone: data.phone.trim(),
    email: '',
    trustScore: 50,
    notes: '',
    photo: data.photo || '',
    address: data.address?.trim() || undefined,
    passportSeries: data.passportSeries?.trim() || undefined,
    passportNumber: data.passportNumber?.trim() || undefined,
    passportIssuedBy: data.passportIssuedBy?.trim() || undefined,
    birthDate: data.birthDate || undefined,
    allowWhatsappNotification: true,
    documents: data.documents || [],
    createdAt: new Date().toISOString(),
    ...(data.segment ? { segment: data.segment } : {}),
  };
  const saved = await api.saveItem('customers', newCustomer);
  updateList(setCustomers, saved);
  return saved;
};

const handleQuickAddCustomer = async (data: NewCustomerData) => {
  // 🔹 Проверка пользователя
  if (!user) throw new Error('Войдите в аккаунт заново.');

  // 🔹 Проверка доступа
  if (!checkAccess('WRITE')) {
    showUpgradeAlert("Срок подписки истек.");
    throw new Error('Срок подписки истёк. Клиент не добавлен.');
  }

  const saved = await createCustomerQuick(data);
  if (!saved) return;

  // 🔹 Автоматически выбираем созданного клиента в форме договора
  handleSelection('customerId', saved.id);
  return saved;
};  const handleSelectAccountForOperations = (accountId: string) => { if (currentView !== 'OPERATIONS') setPreviousView(currentView); setOperationsAccountId(accountId); setCurrentView('OPERATIONS'); };
  // Карточка клиента открывается сверху, с «Информации». Договор, открытый до
  // этого из поиска или со списка договоров, иначе развернулся бы сам собой:
  // просьбу «открой договор» нужно снять, как только она выполнена.
  const handleSelectCustomer = (id: string) => { setSelectedCustomerId(id); setInitialSaleIdForDetails(null); setPreviousView(currentView); setCurrentView('CUSTOMER_DETAILS'); };

  // Что ищем и куда переходим. Данные передаём те же, что уже на руках у этого
  // пользователя: у сотрудника они урезаны по его правам, значит и поиск урезан.
  // ── ИИ-агент: владельцу аккаунта, кнопка в шапке и в боковом меню ─────
  // Пока агент открыт не всем (AI_AGENT_PUBLIC на сервере), кнопку показываем,
  // только если сервер говорит, что этому пользователю можно; админу — сразу
  const [aiOpenForUser, setAiOpenForUser] = useState(false);
  useEffect(() => {
    setAiOpenForUser(false);
    // Открыли по ссылке ?open=ai, а агент этому пользователю недоступен — на Главную
    const leaveAi = () => setCurrentView(v => v === 'AI_ASSISTANT' ? 'DASHBOARD' : v);
    if (user && user.role !== 'manager' && user.role !== 'admin') leaveAi();
    if (user?.role !== 'manager') return;
    let alive = true;
    api.aiAssistant.status().then(s => { if (!alive) return; setAiOpenForUser(!!s?.allowedRole); if (!s?.allowedRole) leaveAi(); }).catch(() => {});
    return () => { alive = false; };
  }, [user?.id, user?.role]);
  const aiAvailable = !!user && (user.role === 'admin' || (user.role === 'manager' && aiOpenForUser));
  // Откуда открыли агента: «назад» возвращает туда, а не в тарифы ИИ,
  // открытые из него же
  const [accountingAuditRequest, setAccountingAuditRequest] = useState<AccountingAuditRequest | null>(null);
  const [agentScreen,setAgentScreen]=useState<AgentScreen>();
  const openAssistant = () => {
    const investor=currentView==='INVESTOR_DETAILS' && investors.find(i=>i.id===selectedInvestorId);
    const reportAccount=reportFilters.accountId==='ALL'?undefined:reportFilters.accountId;
    setAgentScreen(investor?{kind:'investors',id:investor.id,label:investor.name}:
      currentView==='REPORTS'?{kind:'reports',id:reportAccount,from:reportFilters.period.start,to:reportFilters.period.end,
        label:'Отчёты · '+(reportAccount?accounts.find(a=>a.id===reportAccount)?.name||'Счёт':'Все счета')}:
      currentAgentScreen(currentView));
    if (currentView !== 'AI_ASSISTANT' && currentView !== 'AI_TARIFFS') aiBackRef.current = currentView;
    setPreviousView(currentView);
    setCurrentView('AI_ASSISTANT');
  };
  const openAccountingAudit = (accountIds: string[] | null) => {
    setAccountingAuditRequest({requestId: crypto.randomUUID(), accountIds});
    openAssistant();
    setAgentScreen(undefined);
  };
  // Нажали пуш сводки, а приложение уже открыто: сервис-воркер просит перейти (public/push-sw.js)
  const openAssistantRef = useRef(openAssistant);
  openAssistantRef.current = openAssistant;
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'finuchet-open' && /[?&]open=ai\b/.test(String(e.data.url || ''))) openAssistantRef.current();
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, []);
  // Черновик договора от агента → форма договора. Новый клиент (например,
  // с фото паспорта) заводится сразу, чтобы форма открылась уже с ним.
  // ── FinUchetGPT: договор и документы ─────────────────────────────────────
  // Клиент черновика: из базы, тот же по паспорту/ФИО или новый (заводим)
  // Черновик → клиент, которого уже завели по нему: повторное «Открыть форму»,
  // двойное нажатие или «Авто» после формы не заводят того же человека снова.
  // Ключ — паспорт, иначе ФИО и телефон; в памяти до перезапуска приложения
  const draftCustomerMemo = useRef(new Map<string, Promise<string>>());
  // Заведённые по черновикам: в списке клиентов они появляются со следующей отрисовкой
  const draftCreated = useRef(new Map<string, number>());
  const resolveDraftCustomer = (draft: any): Promise<string> => {
    const nc = draft.newCustomer || {};
    const key = draft.customerId ? '' : (`${nc.passportSeries || ''}${nc.passportNumber || ''}`.replace(/\D/g, '')
      || `${String(nc.name || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim()}|${String(nc.phone || '').replace(/\D/g, '').slice(-10)}`);
    if (key && draftCustomerMemo.current.has(key)) {
      // Клиента с тех пор удалили — подбираем заново
      return draftCustomerMemo.current.get(key)!.then(id => id && (aiDataRef.current.customers.some((c: Customer) => c.id === id)
        || Date.now() - (draftCreated.current.get(id) || 0) < 60_000)
        ? id : (draftCustomerMemo.current.delete(key), resolveDraftCustomer(draft)));
    }
    const job = resolveDraftCustomerNow(draft).then(id => { if (!id && key) draftCustomerMemo.current.delete(key); return id; });
    if (key) draftCustomerMemo.current.set(key, job);
    return job;
  };
  const resolveDraftCustomerNow = async (draft: any): Promise<string> => {
    // Свежий список, а не тот, что был при отрисовке: клиент, заведённый
    // по прошлому черновику, в замыкании ещё мог не появиться
    const list: Customer[] = aiDataRef.current.customers;
    let customerId = draft.customerId && list.some((c: Customer) => c.id === draft.customerId) ? draft.customerId : '';
    if (!customerId && draft.newCustomer?.name) customerId = findSameCustomer(list, draft.newCustomer)?.id || '';
    if(customerId&&draft.newCustomer){
      const existing=list.find(c=>c.id===customerId);
      if(existing){
        const patch=passportPatchForDraft(existing,draft.newCustomer);
        if(Object.keys(patch).length){
          const saved=await api.saveItem('customers',{...existing,...patch});
          updateList(setCustomers,saved,undefined,'customers');
        }
      }
    }
    if (!customerId && draft.newCustomer?.name) {
      const nc = draft.newCustomer;
      const issued = [nc.passportIssuedBy, nc.passportIssueDate ? `дата выдачи ${nc.passportIssueDate}` : '', nc.passportDivisionCode ? `код ${nc.passportDivisionCode}` : ''].filter(Boolean).join(', ');
      const saved = await handleAddCustomer({
        name: nc.name, phone: nc.phone || '', address: nc.address,
        passportSeries: nc.passportSeries, passportNumber: nc.passportNumber,
        passportIssuedBy: issued || undefined, birthDate: nc.birthDate,
      });
      if (saved?.id) { customerId = saved.id; draftCreated.current.set(saved.id, Date.now()); }
    }
    return customerId;
  };
  const draftAccountId = (draft: any) => {
    const active = accounts.filter(a=>!a.isArchived);
    if (draft.funding?.length && (!draft.funding[0]?.accountId ||
      draft.accountId && draft.accountId!==draft.funding[0]?.accountId)) return '';
    const specified = draft.accountId || draft.funding?.[0]?.accountId;
    if (specified) return active.find(a=>a.id===specified)?.id || '';
    return (active.find(a=>a.isMain || a.type==='MAIN') || active[0])?.id || '';
  };
  const reviewContract = (draft:any) => !draft || !draftAccountId(draft) || isContractSigningEnabled(appSettings)
    || draft.requiresForm || draft.productId || draft.funding?.length || draft.secondGuarantorName
    || draft.guarantorPassportNumber || (shopAvailable && products.some(p=>p.name?.trim().toLowerCase()===draft.productName?.trim().toLowerCase()));

  // Свежие договоры и клиенты для PDF: отправка может идти сразу за платежом,
  // проведённым на сервере, когда в замыкании данные ещё прежние
  const aiDataRef = useRef({ sales, customers });
  aiDataRef.current = { sales, customers };

  /**
   * Режим «Авто»: договор оформляется сразу, без формы — тем же расчётом
   * (src/saleMath.ts) и тем же сохранением, что из формы (handleSaveSale:
   * закуп со счёта, лимит тарифа, офлайн-очередь). Не всё ясно — не сохраняем,
   * а говорим, что не так: тогда человек откроет форму.
   */
  // Фото паспорта поручителя из черновика агента — в документы клиента (на сервере),
  // как только клиент известен; не ждём — договор от этого не зависит
  const attachGuarantorPhoto = (customerId: string | undefined, draft: any) => {
    if (!customerId || !draft?._guarantorPhoto) return;
    api.aiAssistant.guarantorPhoto(customerId, draft._guarantorPhoto, draft.guarantorName)
      .then(ok => { if (ok) loadData(); })
      .catch(() => {});
  };
  const createContractFromAssistant = async (draft: any): Promise<{ ok: boolean; text: string; saleId?: string; customerId?: string; number?: string; monthly?: number; total?: number; offline?: boolean }> => {
    try {
      if (reviewContract(draft)) return {ok:false,text:'Проверьте счёт и сохраните договор в форме.'};
      const customerId = await resolveDraftCustomer(draft);
      attachGuarantorPhoto(customerId, draft);
      const accountId = draftAccountId(draft);
      const problem = assistantSaleProblem({ draft, customerId, accountId, sales, fromNetBuyPrice: appSettings.markupFromNetBuyPrice });
      if (problem) return { ok: false, text: problem, customerId };
      const sale = buildAssistantSale({ draft, customerId, accountId, fromNetBuyPrice: appSettings.markupFromNetBuyPrice });
      const saved = await handleSaveSale(sale);
      if (!saved?.id) return { ok: false, text: 'Договор не сохранён — откройте форму и сохраните вручную.', customerId };
      const all = [...aiDataRef.current.sales.filter(s => s.id !== saved.id), saved];
      return {
        ok: true, text: 'Договор оформлен', saleId: saved.id, customerId, offline: !!saved._isOffline,
        number: contractNumberFor(all, saved, [...aiDataRef.current.customers, {id:customerId}]), total: saved.totalAmount,
        monthly: (saved.paymentPlan || []).find((p: Payment) => p.isRealPayment !== true)?.amount,
      };
    } catch (e: any) {
      return { ok: false, text: e?.message && e.message !== 'LIMIT_EXCEEDED' ? e.message : 'Договор не сохранён — откройте форму договора.' };
    }
  };

  // Подключение WhatsApp — в первую очередь то, что хранит сервер у пользователя
  // (им же пользуются рассылка и проверка агента): в общих настройках оно
  // может отстать, если подключение меняли не с экрана настроек
  const assistantWhatsApp = (user?.whatsapp_settings?.enabled ? user.whatsapp_settings : appSettings.whatsapp) || undefined;

  /** PDF договора или чека клиенту в WhatsApp — тот же лист, что печать */
  const sendDocumentFromAssistant = async (saleId: string, kind: 'contract' | 'receipt', opts: { fresh?: boolean; actionId?:string; document?:{sale:Sale;customer:Customer} } = {}): Promise<{ ok: boolean; text: string; queued?: boolean; recorded?:boolean; uncertain?:boolean }> => {
    if (!opts.actionId && !assistantWhatsApp?.enabled) return { ok: false, text: 'WhatsApp не подключён — Настройки → WhatsApp.' };
    try {
      await api.aiAssistant.ensureSynced();
      // Чек сразу после платежа: сначала подтянуть сам платёж
      if (opts.fresh) {
        for (let i = 0; i < 4; i++) {
          await handleSync();
          await new Promise(r => setTimeout(r, 80));
          if (!isSyncingRef.current) break;
          await new Promise(r => setTimeout(r, 700));
        }
      }
      // Только что оформленный договор попадает в данные со следующей отрисовкой
      for (let i = 0; i < 15 && !aiDataRef.current.sales.some(s => s.id === saleId); i++) await new Promise(r => setTimeout(r, 100));
      const { sales: allSales, customers: allCustomers } = aiDataRef.current;
      const checked=opts.document;
      if(opts.actionId && (!checked || checked.sale.id!==saleId || checked.customer.id!==checked.sale.customerId))
        return {ok:false,text:'Документ не отправлен. Проверьте получателя.'};
      const sale = checked?.sale || allSales.find(s => s.id === saleId);
      if (!sale || checked && (!allSales.some(s=>s.id===saleId) || !allCustomers.some(c=>c.id===sale.customerId)))
        return { ok: false, text: 'Договор не найден — обновите данные и попробуйте ещё раз.' };
      const { blob, fileName, customer } = await contractPdfFile({
        sale, sales: checked ? allSales.map(s=>s.id===saleId?sale:s) : allSales,
        customers: checked ? allCustomers.map(c=>c.id===sale.customerId?checked.customer:c) : allCustomers,
        appSettings, user, contractTemplatesAllowed: checkAccess('CONTRACT_TEMPLATES'),
      }, kind);
      if(opts.actionId)return await api.aiAssistant.sendContractDocument(opts.actionId,fileName,blob);
      // Номер с учётом страны, как при оформлении договора: иностранный не получает «7» спереди
      const digits = String(customer?.phone || '').replace(/\D/g, '');
      if (digits.length < 10) return { ok: false, text: 'У клиента нет телефона — добавьте его в карточке клиента.' };
      const phone = normalizePhoneForWhatsApp(customer?.phone) || digits;
      const sent = await sendWhatsAppDocument(assistantWhatsApp, phone, blob, fileName);
      return sent
        ? { ok: true, queued:sent==='queued', text: `${sent === 'queued' ? 'Документ в очереди WhatsApp' : 'Отправлено в WhatsApp'}: ${fileName.replace(/\.pdf$/i, '')}` }
        : { ok: false, text: 'WhatsApp не принял файл — проверьте подключение в настройках.' };
    } catch (e: any) {
      if (isStaleBundleError(e)) { reloadForNewBuild(); return { ok: false, text: 'Приложение обновилось — повторите.' }; }
      return { ok: false, text: e?.message ? `Не удалось отправить: ${e.message}` : 'Не удалось отправить документ.' };
    }
  };

  /**
   * Отчёт Excel по просьбе агента — тот же, что на экране «Экспорт»
   * (shared/excelReport.js), собирается на устройстве и сохраняется/отправляется
   * системным «Поделиться». Вызывается из нажатия «Скачать» — иначе телефон
   * «Поделиться» не покажет.
   */
  const exportReportFromAssistant = async (opts: { from: string | null; to: string | null; onlyActive?: boolean; accountIds?: string[]; scopeLabel?: string }): Promise<{ ok: boolean; text: string }> => {
    try {
      const [xlsxModule, { buildExcelReport }, { saveFile }] = await Promise.all([
        import('xlsx'), import('./shared/excelReport.js'), import('./src/contractPdf'),
      ]);
      const XLSX = (xlsxModule as any).default || xlsxModule;
      const data = await api.fetchAllData();
      const { base64, salesCount } = buildExcelReport(XLSX, data, {
        startDate: opts.from || undefined, endDate: opts.to || undefined, onlyActive: !!opts.onlyActive, includePlanned: false,
        accountIds: opts.accountIds,
      });
      if (!base64) return { ok: false, text: opts.accountIds?.length ? 'По этому инвестору или счёту за период договоров нет.' : 'За этот период данных нет.' };
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      const today = new Date().toISOString().slice(0, 10);
      // «инвестор Иван Петров», «счёт «Касса»» — в имя файла, без кавычек и слэшей
      const scope = opts.scopeLabel ? ` — ${opts.scopeLabel.replace(/[«»"/\\:*?<>|]/g, '').trim()}` : '';
      const fileName = opts.from ? `Отчёт ${opts.from} — ${opts.to || today}${scope}.xlsx` : `Отчёт за всё время ${today}${scope}.xlsx`;
      await saveFile(new Blob([bytes], { type: mime }), fileName, mime);
      return { ok: true, text: `Отчёт готов: договоров — ${salesCount}` };
    } catch (e: any) {
      if (isStaleBundleError(e)) { reloadForNewBuild(); return { ok: false, text: 'Приложение обновилось — повторите.' }; }
      return { ok: false, text: e?.message ? `Не удалось собрать отчёт: ${e.message}` : 'Не удалось собрать отчёт.' };
    }
  };

  /** База клиентов Excel по карточке агента — строка на клиента (shared/excelReport.js buildCustomersExcel) */
  const exportCustomersFromAssistant = async (opts: { onlyActive?: boolean; onlyOverdue?: boolean }): Promise<{ ok: boolean; text: string }> => {
    try {
      const [xlsxModule, { buildCustomersExcel }, { saveFile }] = await Promise.all([
        import('xlsx'), import('./shared/excelReport.js'), import('./src/contractPdf'),
      ]);
      const XLSX = (xlsxModule as any).default || xlsxModule;
      const data = await api.fetchAllData();
      const { base64, count } = buildCustomersExcel(XLSX, data, { onlyActive: !!opts.onlyActive, onlyOverdue: !!opts.onlyOverdue });
      if (!base64) return { ok: false, text: 'Таких клиентов нет.' };
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      const what = opts.onlyOverdue ? ' — с просрочкой' : opts.onlyActive ? ' — действующие' : '';
      await saveFile(new Blob([bytes], { type: mime }), `База клиентов${what} ${new Date().toISOString().slice(0, 10)}.xlsx`, mime);
      return { ok: true, text: `Файл готов: клиентов — ${count}` };
    } catch (e: any) {
      if (isStaleBundleError(e)) { reloadForNewBuild(); return { ok: false, text: 'Приложение обновилось — повторите.' }; }
      return { ok: false, text: e?.message ? `Не удалось собрать файл: ${e.message}` : 'Не удалось собрать файл.' };
    }
  };

  /**
   * Перенос даты первого платежа по просьбе агенту — тот же пересчёт графика, что
   * при смене даты в форме договора (regeneratePaymentPlan): полученные платежи
   * сохраняются, будущие строки строятся заново от новой даты
   */
  const rescheduleFromAssistant = async (saleId: string, date: string): Promise<{ ok: boolean; text: string }> => {
    const sale = aiDataRef.current.sales.find((s: Sale) => s.id === saleId);
    if (!sale) return { ok: false, text: 'Договор не найден — обновите данные.' };
    if (!checkAccess('WRITE')) return { ok: false, text: 'Срок подписки истёк — изменения недоступны.' };
    try {
      const first = parseInputDate(date);
      const plan = regeneratePaymentPlan({ ...sale }, first.toISOString(), sale.paymentPlan);
      const updated = reconcileSalePaymentPlan({ ...sale, paymentPlan: plan, paymentDay: first.getDate(), paymentDate: date });
      const saved = await api.saveItem('sales', updated, { intent: { kind: 'contract', label: sale.productName } });
      updateList(setSales, saved);
      return { ok: true, text: `График перенесён: первый платёж ${first.toLocaleDateString('ru-RU')}` };
    } catch (e: any) {
      return { ok: false, text: e?.message || 'Не удалось перенести график.' };
    }
  };

  /** «Отменить» у договора, оформленного агентом: обычное удаление договора */
  const deleteContractFromAssistant = async (saleId: string): Promise<{ ok: boolean; text: string }> => {
    try { await handleDeleteSale(saleId); return { ok: true, text: 'Договор отменён и удалён.' }; }
    catch (e: any) { return { ok: false, text: e?.message || 'Не удалось удалить договор.' }; }
  };

  const openContractById = (saleId: string, customerId?: string) => {
    const cid = customerId || aiDataRef.current.sales.find(s => s.id === saleId)?.customerId;
    if (!cid) return;
    setSelectedCustomerId(cid);
    setInitialSaleIdForDetails(saleId);
    setInitialSaleDirect(true);
    setPreviousView(currentView);
    setCurrentView('CUSTOMER_DETAILS');
  };

  // Перед открытием источника сверки проверяем актуальную запись и сохраняем
  // локальные несинхронизированные изменения обычным механизмом слияния.
  const openAuditContract = async (saleId: string) => {
    const fresh = await api.fetchAllData();
    if (fresh.__fromCache) throw new Error('Нужен интернет, чтобы открыть текущую запись проверки.');
    const sale = fresh.sales?.find((s: Sale) => s.id === saleId);
    const customer = sale && fresh.customers?.find((c: Customer) => c.id === sale.customerId);
    if (!sale || !customer) throw new Error('Договор или клиент больше недоступен. Обновите проверку.');
    setSales(prev => mergeServerData(prev, fresh.sales, 'sales', false));
    setCustomers(prev => mergeServerData(prev, fresh.customers, 'customers', false));
    openContractById(saleId, customer.id);
  };

  // Шаблон договора, собранный агентом по фото: открываем в конструкторе поверх чата
  const [assistantTemplate, setAssistantTemplate] = useState<{ template: any; warnings: string[] } | null>(null);
  const saveAssistantTemplate = async (template: CustomContractTemplate) => {
    const list = [...(appSettings.customContractTemplates || []), template];
    await handleUpdateSettings({ ...appSettings, customContractTemplates: list,
      legacyContractTemplate: appSettings.contractTemplate === 'CLASSIC' ? 'CLASSIC' : appSettings.contractTemplate === 'MODERN' ? 'MODERN' : appSettings.legacyContractTemplate || 'MODERN' }, true);
  };

  const openContractFromAssistant = async (draft: any) => {
    await api.aiAssistant.ensureSynced();
    const accountId = draftAccountId(draft);
    const funding = Array.isArray(draft.funding) ? draft.funding.slice(1).map((row:any)=>({
      accountId:accounts.find(a=>!a.isArchived && a.id===row?.accountId)?.id || '',
      amount:String(Number(row?.amount)||'')
    })) : [];
    const product = shopAvailable && products.find(p=>p.id===draft.productId && p.name===draft.productName && Number(p.price)===Number(draft.buyPrice));
    const customerId = accountId ? await resolveDraftCustomer(draft) : draft.customerId && customers.find(c=>c.id===draft.customerId)?.id;
    if (customerId) attachGuarantorPhoto(customerId, draft);
    const totalPrice = Number(draft.totalPrice) || 0;
    const buy = Number(draft.buyPrice) || 0;
    const down = Number(draft.downPayment) || 0;
    setEditingSale(null);
    setDraftSaleData({
      customerId: customerId || undefined,
      productName: draft.productName || '',
      buyPrice: buy || undefined,
      // Названа цена, а не наценка: форма считает цену из наценки — подбираем
      // наценку, дающую ровно эту цену (с учётом «наценки от закупа минус взнос»)
      interestRate: draft.markupPercent != null ? Number(draft.markupPercent) : (totalPrice && buy ? rateForPrice(buy, down, totalPrice, appSettings.markupFromNetBuyPrice) : undefined),
      installments: Number(draft.months) || undefined,
      downPayment: Number(draft.downPayment) || 0,
      // «Оплата 12 числа» — дата первого платежа из черновика (иначе форма ставит через месяц)
      ...(/^\d{4}-\d{2}-\d{2}$/.test(String(draft.firstPaymentDate || '')) ? { paymentDate: draft.firstPaymentDate } : {}),
      ...(draft.guarantorName ? { guarantorName: String(draft.guarantorName).trim() } : {}),
      ...(draft.guarantorPhone ? { guarantorPhone: String(draft.guarantorPhone).trim() } : {}),
      ...(totalPrice ? { totalAmount: totalPrice } : {}),
      accountId,
      ...Object.fromEntries(['guarantorPhone2', 'guarantorPassportSeries', 'guarantorPassportNumber', 'guarantorPassportIssuedBy', 'guarantorAddress', 'secondGuarantorName', 'secondGuarantorPhone', 'secondGuarantorPhone2', 'secondGuarantorPassportSeries', 'secondGuarantorPassportNumber', 'secondGuarantorPassportIssuedBy', 'secondGuarantorAddress'].filter(k=>typeof draft[k]==='string').map(k=>[k,draft[k].trim().slice(0,500)])),
      ...(funding.length ? {fundingExtra:funding} : {}),
      ...(product && !funding.length ? {stockItems:[{productId:product.id,name:product.name,quantity:1,price:product.price,unit:product.unit}]} : {}),
      type: 'INSTALLMENT',
      agentDraft: true,
      agentReview: !accountId ? 'Выберите доступный счёт и проверьте клиента.' :
        funding.length ? 'Проверьте распределение закупа между счетами.' :
        !product && reviewContract(draft) && shopAvailable ? 'Проверьте состав и выберите складской товар при необходимости.' : '',
    });
    setFormReturnView('AI_ASSISTANT');
    setCurrentView('CREATE_SALE');
  };

  const globalSearchProps = {
    watchlistUserId: watchlistCheck?.userId,
    data: { customers, sales, products, expenses },
    // Поиск откладывается под найденное: «назад» с клиента, договора, товара или
    // операции возвращает в него (searchOrigin — экран, откуда искали). Если
    // найденное открывается на том же экране, откладывать нечего.
    onLeave: (kind: string) => {
      const target: ViewState = kind === 'customer' || kind === 'contract' ? 'CUSTOMER_DETAILS'
        : kind === 'product' ? (shopAvailable ? 'WAREHOUSE' : 'MANAGE_PRODUCTS') : 'OPERATIONS';
      if (target === currentView) return false;
      setSearchOrigin(currentView);
      return true;
    },
    parked: searchOrigin !== null && currentView !== searchOrigin,
    keepAlive: searchOrigin !== null,
    onClosed: () => setSearchOrigin(null),
    onOpenCustomer: handleSelectCustomer,
    // Договор открываем сразу его карточкой у клиента — тем же путём, что и
    // «График платежей» с экрана договоров.
    onOpenContract: (saleId: string, customerId: string) => {
      setSelectedCustomerId(customerId);
      setInitialSaleIdForDetails(saleId);
      setInitialSaleDirect(true);
      setPreviousView(currentView);
      setCurrentView('CUSTOMER_DETAILS');
    },
    // Товар: при магазине — его карточка на складе, иначе строка в списке товаров
    onOpenProducts: (productId?: string) => {
      setProductsFocusId(productId || null);
      if (shopAvailable) {
        if (currentView !== 'WAREHOUSE') setPreviousView(currentView);
        setCurrentView('WAREHOUSE');
      } else {
        setCurrentView('MANAGE_PRODUCTS');
      }
    },
    // Операцию — в ленте операций, сразу с её карточкой (Operations, focusOperationId)
    onOpenOperations: (operationId?: string) => {
      setOperationsAccountId(null);
      setOperationsFocusId(operationId || null);
      // Уже в операциях — «назад» должен вести туда же, куда вёл, а не на них же
      if (currentView !== 'OPERATIONS') setPreviousView(currentView);
      setCurrentView('OPERATIONS');
    },
  };
  // Resume into the customer's details if one was left open when the user tapped away to
  // another tab; tapping "Клиенты" while already in this section resets to the list.
  const handleGoToCustomersTab = () => {
    if (currentView === 'CUSTOMERS' || currentView === 'CUSTOMER_DETAILS') {
      setCurrentView('CUSTOMERS');
      return;
    }
    if (customersSubView === 'DETAILS' && selectedCustomerId && customers.some((c: Customer) => c.id === selectedCustomerId)) {
      setPreviousView('CUSTOMERS');
      setCurrentView('CUSTOMER_DETAILS');
    } else {
      setCurrentView('CUSTOMERS');
    }
  };
  useEffect(() => {
    if (currentView === 'CUSTOMER_DETAILS' && previousView === 'CUSTOMERS') {
      setCustomersSubView('DETAILS');
    } else if (currentView === 'CUSTOMERS') {
      setCustomersSubView('LIST');
    }
  }, [currentView, previousView]);
  const handleSelectInvestor = (investor: Investor) => { setInvestorPoolOrigin(null); setSelectedInvestorId(investor.id); setCurrentView('INVESTOR_DETAILS'); };
  const handleSelectEmployeeActivity = (id: string) => { setSelectedEmployeeId(id); setCurrentView('EMPLOYEE_ACTIVITY'); };
  const handleAddPartnership = async (name: string, members: string[]) => { if (!user) return; const newAccountId = `acc_part_${Date.now()}`; const newAccount: Account = { id: newAccountId, userId: user.id, name: `Счет: ${name}`, type: 'CUSTOM' }; const newPartnership: Partnership = { id: `part_${Date.now()}`, userId: user.id, name, accountId: newAccountId, partnerIds: members, createdAt: new Date().toISOString() }; const savedAcc = await api.saveItem('accounts', newAccount); updateList(setAccounts, savedAcc); const savedPart = await api.saveItem('partnerships', newPartnership); updateList(setPartnerships, savedPart); };
  const handleSelectSupplier = (supplier: Supplier) => { setSelectedSupplierId(supplier.id); setCurrentView('SUPPLIER_DETAILS'); };
  const handleViewSupplierContract = (sale: Sale) => { setSelectedCustomerId(sale.customerId); setInitialSaleIdForDetails(sale.id); setInitialSaleDirect(true); setPreviousView('SUPPLIER_DETAILS'); setCurrentView('CUSTOMER_DETAILS'); };
  const handleAddSupplier = async (data: { name: string; phone?: string; email?: string; notes?: string }) => {
    if (!user) return;
    if (!checkAccess('SUPPLIERS')) { showUpgradeAlert("Модуль «Партнеры» доступен только на тарифе Бизнес Pro."); return; }
    const ownerId = isEmployee && user.managerId ? user.managerId : user.id;
    const newSupplier: Supplier = { id: crypto.randomUUID(), userId: ownerId, createdByUserId: user.id, name: data.name, phone: data.phone, email: data.email, notes: data.notes, createdAt: new Date().toISOString() };
    const saved = await api.saveItem('suppliers', newSupplier);
    updateList(setSuppliers, saved);
  };
  const handleUpdateSupplier = async (supplier: Supplier) => {
    const saved = await api.saveItem('suppliers', supplier);
    updateList(setSuppliers, saved);
  };
  const handleDeleteSupplier = async (id: string) => {
    try {
      await api.deleteItem('suppliers', id);
      removeFromList(setSuppliers, id);
    } catch (error: any) {
      console.error('❌ Ошибка удаления поставщика:', error);
      showNotificationModal('❌ Ошибка удаления', error.message || 'Не удалось удалить поставщика.', 'error');
    }
  };
  const handlePaySupplier = (sale: Sale) => {
    const remaining = sale.buyPrice - (sale.partnerDebtPaidAmount || 0);
    setDraftExpenseData({
      accountId: sale.accountId,
      supplierId: sale.supplierId,
      saleId: sale.id,
      category: 'Оплата партнёру',
      title: `Оплата поставщику: ${sale.productName}`,
      amount: remaining,
      maxAmount: remaining,
    });
    setCurrentView('CREATE_EXPENSE');
  };
  // Отдать долг поставщику со страницы партнёров: форма расхода сразу с этим
  // поставщиком. Без привязки к договору — долг бывает и за поставки на склад.
  // Поставка в карточке партнёра открывает свой приход в журнале. Журнал — раздел
  // магазина, поэтому без доступа к нему переход не предлагается вовсе.
  const handleOpenSupplyDoc = (supplyDocId: string) => {
    if (!shopAvailable) return;
    setJournalDocId(`doc_${supplyDocId}`);
    setPreviousView('SUPPLIER_DETAILS');
    setCurrentView('JOURNAL');
  };
  // Чек со страницы счёта открывается в журнале; «назад» возвращает на тот же счёт.
  const handleOpenJournalDoc = (docId: string) => {
    if (!shopAvailable) return;
    setJournalDocId(docId);
    setPreviousView(currentView);
    setCurrentView('JOURNAL');
  };
  const handlePaySupplierDebt = (supplier: Supplier, debt: number) => {
    setDraftExpenseData({ category: 'Оплата партнёру', supplierId: supplier.id, supplierDebt: debt });
    rememberFormReturn();
    setCurrentView('CREATE_EXPENSE');
  };
const handleUpdateProfile = async (data: { name: string; phone: string }) => {
    if (!user) throw new Error('Войдите в аккаунт заново.');
    const session = sessionOwnerId();
    const response = await api.updateOwnProfile(data);
    if (sessionOwnerId() !== session || response.id !== user.id) throw new Error('Аккаунт изменился. Откройте профиль заново.');
    const updatedUser = { ...user, ...response };
    await offlineStorage.setCache('user_me', updatedUser);
    if (sessionOwnerId() !== session) throw new Error('Аккаунт изменился. Откройте профиль заново.');
    setUser(updatedUser);
    localStorage.setItem('user', JSON.stringify(updatedUser));
};
const contractSales = useMemo(() => {
  if (!isInvestor) return sales;
  const accountId = accounts.find(a => a.ownerId === user?.id)?.id || '';
  return sales.filter(s => saleTouchesAccount(s, accountId));
}, [sales, accounts, isInvestor, user?.id]);

const contractCounts = useMemo(() => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  let active = 0, overdue = 0, archive = 0;
  const customerIdSet = new Set(customers.map(c => c.id));
  const actualSales = sales.filter(sale => customerIdSet.has(sale.customerId));

  actualSales.forEach(sale => {
    if (sale.status === 'COMPLETED' || sale.remainingAmount === 0) {
      archive++;
      return;
    }
    // ✅ ПРОВЕРКА: реальная сумма просрочки > 0
    const overdueAmount = calculateSaleOverdue(sale, today);
    if (overdueAmount > 0) {
      overdue++;
    } else {
      active++;
    }
  });
  return { all: actualSales.length, active, overdue, archive };
}, [sales, customers]);  const toggleMoreSection = (section: string) => { setMoreExpandedSection(moreExpandedSection === section ? null : section); };

  const handleDeleteOperation = async (op: any) => {
      if (!user) return;
      if(isEmployee){
          if(op.type==='INCOME' && canEmployee(user,'reverse') && op.raw?.paymentPlan?.some((p:Payment)=>p.id===op.id && p.isPaid && p.isRealPayment!==false))
            return handleUndoPayment(op.raw.id,op.id);
          alert("Нет прав на удаление");
          return;
      }

      try {
        if (op.type === 'EXPENSE') {
            const expense: Expense | undefined = op.raw;
            await api.deleteItem('expenses', op.id);
            removeFromList(setExpenses, op.id);

            // 🔙 Откатываем побочные эффекты, которые были сделаны при создании расхода
            // (см. handleExpenseSubmit). Без этого отмена возвращала деньги на счёт,
            // но оставляла испорченными связанные записи: у инвестора навсегда
            // оставался уменьшенный капитал, а долг поставщику — помеченным оплаченным.
            // Остаток счёта и прибыль пересчитываются из списка расходов сами,
            // поэтому отдельно их восстанавливать не нужно.
            if (expense?.payoutType === 'INVESTMENT' && expense.investorId) {
                const inv = investors.find(i => i.id === expense.investorId);
                if (inv) {
                    // Отменяем ровно то изменение, что сделал этот расход; у старых
                    // записей (до журнала) — так же, как они списывались
                    const restored = revertCapitalChange(inv, expense.id)
                      ?? legacyShiftCapital(inv, Number(expense.amount), expense.date);
                    const savedInv = await api.saveItem('investors', restored);
                    updateList(setInvestors, savedInv);
                }
            }

            if (expense?.category === 'Оплата партнёру' && expense.saleId) {
                const sale = sales.find(s => s.id === expense.saleId);
                if (sale) {
                    const newPaid = Math.max(0, (sale.partnerDebtPaidAmount || 0) - Number(expense.amount));
                    const updatedSale = {
                        ...sale,
                        partnerDebtPaidAmount: newPaid,
                        isPartnerDebtPaid: newPaid >= sale.buyPrice,
                    };
                    const savedSale = await api.saveItem('sales', updatedSale);
                    updateList(setSales, savedSale);
                }
            }
        } else if (op.type === 'INCOME' && op.manualIncome) {
            // Отмена ручного прихода: пополнение от инвестора или прочий приход.
            // Подтверждение с последствиями уже показал экран операций.
            if (isInvestor) throw new Error('Нет прав на отмену прихода');
            const sale: Sale = sales.find(s => s.id === op.raw.id) || op.raw;
            if (!manualIncomeKind(sale, investors)) throw new Error('Этот приход здесь не отменяется');
            const restored = investorAfterIncomeCancel(sale, investors, op.reduceCapital !== false);

            await api.deleteItem('sales', sale.id);
            removeFromList(setSales, sale.id);

            if (restored) {
                try {
                    const savedInv = await api.saveItem('investors', restored);
                    updateList(setInvestors, savedInv || restored, undefined, 'investors');
                } catch (invErr: any) {
                    console.error('❌ Приход отменён, но капитал инвестора не обновлён:', invErr);
                    throw new Error(`Приход отменён, но капитал инвестора не изменился: ${invErr?.message || 'ошибка сохранения'}. Проверьте сумму «Вложено» в карточке инвестора.`);
                }
            }
        } else if (op.type === 'INCOME') {
            if (!await appConfirm("Вы уверены, что хотите удалить эту операцию?")) return;
            const sale = sales.find(s => s.id === op.raw.id);
            if (!sale) return;

            if (op.id === sale.id) {
               // CASH Sale
               await api.deleteItem('sales', sale.id);
               removeFromList(setSales, sale.id);
               // Пополнение от инвестора: деньги ушли из кассы — уходят и из его доли.
               // Раньше приход удалялся, а капитал инвестора оставался увеличенным.
               const depositor = investors.find(i => i.id === sale.customerId);
               if (depositor) {
                   // Старое пополнение (до журнала) меняло только верхнее поле — так и откатываем
                   const restored = revertCapitalChange(depositor, sale.id)
                     ?? { ...depositor, initialAmount: Math.max(0, (depositor.initialAmount || 0) - Number(sale.downPayment || 0)) };
                   const savedInv = await api.saveItem('investors', restored);
                   updateList(setInvestors, savedInv || restored);
               }
               // Also delete associated expense if any
               await api.deleteItem('expenses', `exp_sale_${sale.id}`);
               removeFromList(setExpenses, `exp_sale_${sale.id}`);
               for (const e of expenses.filter(x => isCoFundExpenseOf(x.id, sale.id))) {
                   await api.deleteItem('expenses', e.id);
                   removeFromList(setExpenses, e.id);
               }
               // Restore stock
               if (sale.productId) {
                   const prod = products.find(p => p.id === sale.productId);
                   if(prod) {
                       const updatedProd = { ...prod, stock: prod.stock + 1 };
                       const savedProd = await api.saveItem('products', updatedProd);
                       updateList(setProducts, savedProd);
                   }
               }
            } else if (op.id.endsWith('_dp')) {
                // Down Payment
                const updatedSale = {
                    ...sale,
                    downPayment: 0,
                    remainingAmount: sale.remainingAmount + op.amount,
                    status: 'ACTIVE' as const
                };
                const saved = await api.saveItem('sales', updatedSale);
                updateList(setSales, saved);
            } else {
                // Installment Payment
                const payment = sale.paymentPlan.find(p => p.id === op.id);
                if (payment) {
                    const updatedSale = {
                        ...sale,
                        remainingAmount: sale.remainingAmount + payment.amount,
                        paymentPlan: sale.paymentPlan.filter(p => p.id !== op.id),
                        status: 'ACTIVE' as const
                    };
                    const saved = await api.saveItem('sales', updatedSale);
                    updateList(setSales, saved);
                }
            }
        }
      } catch (error: any) {
        console.error('❌ Ошибка удаления операции:', error);
        showNotificationModal('❌ Ошибка удаления', error.message || 'Не удалось удалить операцию.', 'error');
      }
  };




// Своя категория операции. Живёт в настройках, а не в записи: её выбирают
// и в приходе, и в расходе, и список должен быть один.
const handleAddCategory = async (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    const existing = appSettings.customCategories || [];
    if (existing.some(c => c.toLowerCase() === clean.toLowerCase())) return;
    await handleUpdateSettings({ ...appSettings, customCategories: [...existing, clean] });
};

const handleSellerSignatureSaved = (result: {signature: AppSettings['sellerSignature'];revision:number;ownerId:string}) => {
    if(result.ownerId!==user?.id)return;
    recentLocalWritesRef.current.set(`settings_${user.id}`,Date.now());
    setAppSettings(prev=>{
        if(prev.sellerSignatureOwnerId===result.ownerId&&(prev.sellerSignatureRevision||0)>result.revision)return prev;
        const updated={...prev,sellerSignature:result.signature,sellerSignatureRevision:result.revision,sellerSignatureOwnerId:result.ownerId};
        saveAppSettings(updated);return updated;
    });
};

const handleUpdateSettings = async (newSettings: AppSettings, persistFirst = false) => {
    if(isEmployee){setAppSettings(newSettings);return;}
    // Редактор шаблона закрывается только после успешного сохранения или постановки в офлайн-очередь.
    if (persistFirst) {
        if (!user) throw new Error('Войдите в аккаунт, чтобы сохранить шаблон.');
        await api.saveItem('settings', {id:`settings_${user.id}`, ...newSettings, _updated:Date.now()});
        recentLocalWritesRef.current.set(`settings_${user.id}`, Date.now());
    }


    // 🔹 1. Обновляем appSettings с НОВЫМИ ссылками на объекты (для триггера re-render)
    setAppSettings(prev => {
        const updated = {
            ...prev,
            ...newSettings,
            sellerSignature:prev.sellerSignature,
            sellerSignatureRevision:prev.sellerSignatureRevision,
            sellerSignatureOwnerId:prev.sellerSignatureOwnerId,
            // 🔹 Гарантируем, что whatsapp — новый объект с новыми templates
            whatsapp: newSettings.whatsapp
                ? {
                    ...newSettings.whatsapp,
                    templates: newSettings.whatsapp.templates
                        ? { ...newSettings.whatsapp.templates }
                        : prev.whatsapp?.templates
                }
                : prev.whatsapp
        };
        saveAppSettings(updated);
        return updated;
    });

    // 🔹 2. Сохраняем в localStorage (локальный кэш)

    if (persistFirst) return;

    if (user) {
        // Отмечаем до отправки: ответ, собранный сервером до неё, не должен
        // вернуть переключатель в прежнее положение.
        recentLocalWritesRef.current.set(`settings_${user.id}`, Date.now());
        try {
            // 🔹 3. Сохраняем общие настройки в БД
            const settingsId = `settings_${user.id}`;
            await api.saveItem('settings', {
                id: settingsId,
                ...newSettings,
                // 🔹 Добавляем метку времени для invalidation кэша
                _updated: Date.now()
            });

            // 🔹 4. Если есть WhatsApp-настройки — сохраняем их отдельно
            if (newSettings.whatsapp) {
                await api.saveWhatsAppSettings({
                    ...newSettings.whatsapp,
                    // 🔹 Копируем templates для гарантии новой ссылки
                    templates: newSettings.whatsapp.templates
                        ? { ...newSettings.whatsapp.templates }
                        : undefined
                });

                // 🔹 5. Обновляем user state с новыми ссылками
                setUser(prev => {
                    if (!prev) return null;
                    return {
                        ...prev,
                        whatsapp_settings: newSettings.whatsapp
                            ? {
                                ...newSettings.whatsapp,
                                templates: newSettings.whatsapp.templates
                                    ? { ...newSettings.whatsapp.templates }
                                    : prev.whatsapp_settings?.templates
                            }
                            : prev.whatsapp_settings
                    };
                });
            }



        } catch (e) {
            console.error("❌ Failed to save settings to API", e);
            alert("Ошибка сохранения настроек. Проверьте подключение к интернету.");
        }
    }

    // 🔹 6. Триггер для компонентов, которые зависят от настроек WhatsApp
    // (например, список шаблонов, отправка сообщений)
    setWhatsAppRefreshKey(prev => prev + 1);

};



if (isPublicMode) {
    return (
        <Suspense fallback={<LazyFallback  contractTemplatesAllowed={checkAccess('CONTRACT_TEMPLATES')}
                             />}>
            <Calculator
                isPublic={true}
                appSettings={appSettings}
                userPhone={user?.phone}
            />
        </Suspense>
    );
}

// 2. Загрузка (проверка сессии, подгрузка данных)
if (showSplash || isLoading) {
  return <SplashScreen />
}
// 🔹 ПРОВЕРКА АВТОРИЗАЦИИ (перед Layout!)
if (!user && !showSplash) {
  if (lostSession) {
    return <Auth onLogin={handleAuthSuccess} sessionEmail={lostSession.email} />;
  }
  const isPWA = window.matchMedia('(display-mode: standalone)').matches;

  // В PWA или нативном приложении — сразу Auth
  if (isNative || isPWA) {
    return <Auth onLogin={handleAuthSuccess} />;
  }

  // На вебе — показываем лендинг на главной
  if (isLanding) {
    return <Landing />;
  }

  if (isApiDocs) {
    return <Suspense fallback={null}><ApiDocs /></Suspense>;
  }

  // На остальных страницах — Auth
  return <Auth onLogin={handleAuthSuccess} />;
}

  return (

       <Layout
    showWatchlist={showWatchlist}
    // Сквозной поиск собираем здесь: только App знает все данные и умеет
    // переходить к найденному. Шапка получает готовый элемент.
    search={<>
      {/* В чате шар в шапке лишний — он уже на экране; на тарифах ИИ это и есть путь в чат */}
      {aiAvailable && currentView !== 'AI_ASSISTANT' && (
        <button onClick={openAssistant} aria-label="FinUchetGPT"
                className="pointer-events-auto shrink-0 rounded-full active:scale-95 transition-transform">
          <AIOrb size={44} />
        </button>
      )}
      <GlobalSearch variant="topbar" {...globalSearchProps} />
    </>}
    searchSidebar={<>
      <GlobalSearch variant="sidebar" {...globalSearchProps} />
      {aiAvailable && (
        <button onClick={openAssistant}
                className={`mt-2 w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-sm font-semibold transition-colors ${currentView === 'AI_ASSISTANT' ? 'bg-violet-600/20 text-white' : 'text-slate-200 hover:bg-slate-800'}`}>
          <AIOrb size={26} />
          FinUchetGPT
        </button>
      )}
    </>}
    currentView={currentView}
    setView={setCurrentView}
    onAction={handleAction}
    onContractTabChange={setActiveContractTab}
    sales={sales}
    appSettings={appSettings}
    customers={customers}
    user={user}
    activeInvestor={activeInvestor}
    onNavigateToProfile={() => setCurrentView('PROFILE')}
    onGoToCustomers={handleGoToCustomersTab}
    isOnline={isOnline}
    isSyncing={isSyncing}
    syncStatus={syncStatus}
    onRetrySync={handleRetrySync}
    onDiscardSyncItem={handleDiscardQueueItem}
    supportUnreadCount={supportUnreadCount}
    unreadNotifCount={unreadNotifCount}
    onOpenNotifications={() => setShowNotificationsPanel(true)}
    showNotificationsBell={checkAccess('NOTIFICATIONS')}
    showTasks={checkAccess('TASKS')}
    showEmployees={checkAccess('EMPLOYEES')}
    showSuppliers={checkAccess('SUPPLIERS')}
    showShop={shopAvailable}
    showShopTab={shopAvailable && !!appSettings.shopDashboardTab}
    // 🔹 Кнопка поддержки для десктопа (плавающая) — админа ведём в панель
    // управления обращениями, а не в чат "как у обычного пользователя"
    // Тянем вниз — тот же путь, что при возврате сети: отправляем очередь и
    // забираем свежие данные. Отдельная «перезагрузка страницы» не нужна,
    // приложение и так живёт на локальных данных.
    onPullRefresh={handleSync}
    lastSyncedAt={lastSyncedAt}
    supportButton={
      <SupportButton
        unreadCount={supportUnreadCount}
        onClick={() => {
          if (user?.role === 'admin') { setPreviousView(currentView); setCurrentView('ADMIN_SUPPORT'); }
          else setShowSupportChat(true);
        }}
      />
    }

  >



              {/* ... (Layout Children remain exactly the same) ... */}
              {/* Под карточкой клиента и формой платежа, открытыми с Главной, Главная
                  остаётся: открытое на ней окно (платежи, прибыль), вкладка «Платежи» и
                  прокрутка при возврате на месте */}
              {inViewChain('DASHBOARD') && !isInvestor &&
                  <Dashboard parked={currentView !== 'DASHBOARD'} sales={sales} customers={customers} stats={dashboardStats} workingCapital={workingCapital}
                             accountBalances={accountBalances} onAction={handleAction}
                             onSelectCustomer={handleSelectCustomer}  onViewSchedule={handleViewSaleSchedule} onInitiatePayment={handleInitiateDashboardPayment}
                             accounts={accounts} appSettings={appSettings} investors={investors} user={user} retailSales={scopedRetailSales} products={products} suppliers={suppliers}
                  onAccountingAudit={aiAvailable ? openAccountingAudit : undefined}
                  showShopTab={shopAvailable && !!appSettings.shopDashboardTab}
                   stockMovements={scopedMovements} expenses={expenses}
                   onUpdateSettings={isManager ? handleUpdateSettings : undefined}
                   onRecordZakat={({ accountId, amount, investorId }) => {
                     // Каждый платит со своего: свой закят — из своей прибыли, закят
                     // инвестора — выплатой ему из его прибыли с пометкой «Закят»
                     setDraftExpenseData(investorId
                       ? { ...(accountId ? { accountId } : {}), investorId, payoutType: 'PROFIT', amount: amount > 0 ? amount : undefined, description: 'Закят' }
                       : { ...(accountId ? { accountId } : {}), title: 'Закят', category: 'Закят', amount: amount > 0 ? amount : undefined, fromProfit: true });
                     rememberFormReturn();
                     setCurrentView('CREATE_EXPENSE');
                   }}
                             />}
              {/* 🔹 Дашборд инвестора — с фильтрацией и выходом */}
{/* 🔹 Дашборд инвестора — с проверкой на загрузку данных */}
{currentView === 'DASHBOARD' && isInvestor && activeInvestor && (
  (() => {
    // 🔹 Если данных ещё нет — показываем загрузку
    if (accounts.length === 0 && sales.length === 0) {
      return (
        <div className="flex items-center justify-center min-h-[60vh]">
          <div className="text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600 mx-auto mb-4"></div>
            <p className="text-slate-500 dark:text-slate-400">Загрузка данных...</p>
          </div>
        </div>
      );
    }

    // 🔹 Счета, где этот инвестор участвует — свой отдельный или как участник общего пула
    const filteredAccounts = accounts.filter(a => isAccountForInvestor(a, activeInvestor.id));


    return (
      <InvestorDashboard
        sales={moneySales.filter(s => {
          const acc = accounts.find(a => a.id === s.accountId);
          return !!acc && isAccountForInvestor(acc, activeInvestor.id);
        })}
        expenses={expenses.filter(e => {
          const acc = accounts.find(a => a.id === e.accountId);
          return !!acc && isAccountForInvestor(acc, activeInvestor.id);
        })}
        accounts={filteredAccounts}
        customers={customers}
        investor={activeInvestor}
        investors={investors}
        appSettings={appSettings}
        onLogout={() => afterPushForgotten(() => {
          localStorage.removeItem('token');
          window.dispatchEvent(new Event('finuchet-session-cleared'));
          localStorage.removeItem('user');
          localStorage.removeItem(SESSION_USER_KEY);
          setUser(null);
          setCurrentView('DASHBOARD');
        })}
      />
    );
  })()
)}
              {/* Под журналом, открытым со страницы счёта, касса остаётся смонтированной:
                  иначе «назад» из чека вернул бы к списку счетов, а не на сам счёт. */}
              {isEmployee && currentView==='CASH_REGISTER' && <EmployeeCash user={user} accounts={accounts} onAction={handleAction} history={handleSelectAccountForOperations}/>}
              {!isEmployee && inViewChain('CASH_REGISTER') && (
  <ModalParkContext.Provider value={currentView !== 'CASH_REGISTER'}>
  <CashRegister
    partnershipAccountIds={partnerships.map(p => p.accountId)}
    onInvestorProfile={(id, poolId) => {
      if (!isManager || lockedInvestorIds.includes(id) || lockedAccountIds.includes(poolId)) return;
      setInvestorPoolOrigin(poolId);
      setSelectedInvestorId(id);
      setCurrentView('INVESTOR_DETAILS');
    }}
    lockedInvestorIds={lockedInvestorIds}
    accountUsage={accountUsage}
    onDeleteAccount={handleDeleteAccount}
    accounts={isInvestor && user
      ? accounts.filter(a => isAccountForInvestor(a, user.id))
      : accounts}
    sales={isInvestor && user
      ? moneySales.filter(s => {
          const acc = accounts.find(a => a.id === s.accountId);
          return !!acc && isAccountForInvestor(acc, user.id);
        })
      : moneySales}
    expenses={isInvestor && user
      ? expenses.filter(e => {
          const acc = accounts.find(a => a.id === e.accountId);
          return !!acc && isAccountForInvestor(acc, user.id);
        })
      : expenses}
    investors={investors}
    customers={customers}
    retailSales={isInvestor ? [] : retailSales}
    onSelectCustomer={handleSelectCustomer}
    onOpenContract={saleId => {
      const sale = sales.find(s => s.id === saleId);
      if (sale) handleViewSaleSchedule(sale);
    }}
    onAddAccount={handleAddAccount}
    onAction={handleAction}
    onSelectAccount={handleSelectAccountForOperations}
    onSetMainAccount={handleSetMainAccount}
    onUpdateAccount={handleUpdateAccount}
    onPoolChanged={handlePoolChanged}
    lockedAccountIds={lockedAccountIds}
    isManager={isManager}

    // 🔹 Новые пропсы для внутренней фильтрации
    isInvestor={isInvestor}
    currentInvestorId={isInvestor ? user?.id : undefined}

    totalExpectedProfit={totalExpectedProfit}
    realizedPeriodProfit={realizedPeriodProfit}
    myProfitPeriod={myProfitPeriod}
    setMyProfitPeriod={setMyProfitPeriod}
    appSettings={appSettings}
    // Вкладка «Наличные» у счёта со складом — только когда магазин доступен
    warehouses={shopAvailable && !isInvestor ? scopedWarehouses : []}
    stockMovements={stockMovements}
    products={products}
    suppliers={suppliers}
    onOpenJournalDoc={handleOpenJournalDoc}
  />
  </ModalParkContext.Provider>
)}
              {/* Под карточкой клиента, открытой из «Договоров» (график), раздел
                  остаётся: поиск, фильтры, прокрутка и открытые окна при возврате на
                  месте, а «назад» из него ведёт туда, откуда его открыли */}
              {inViewChain('CONTRACTS') && (
                  <ModalParkContext.Provider value={currentView !== 'CONTRACTS'}>
                  <PagePush onClose={() => setCurrentView(backOf('CONTRACTS'))} showBackButton scrollKey="CONTRACTS">
                  <Contracts
                      sales={contractSales}
                      customers={customers}
                      accounts={accounts}
                      activeTab={activeContractTab}
                      onTabChange={setActiveContractTab}
                      onViewSchedule={handleViewSaleSchedule}
                      onSelectCustomer={handleSelectCustomer}
                      onEditSale={handleStartEditSale}
                      onDeleteSale={handleDeleteSale}
                      onAddCustomerRecord={canAddCustomerRecord?handleAddCustomerRecord:undefined}
                      readOnly={isInvestor}
                      user={user}
                      watchlistStatus={watchlistStatus}
                      employees={employees}
                      appSettings={appSettings}
                      onCreateTask={!isEmployee&&checkAccess("TASKS") ? handleCreateTaskFor : undefined}
                   contractTemplatesAllowed={checkAccess('CONTRACT_TEMPLATES')}
                             />
                  </PagePush>
                  </ModalParkContext.Provider>
              )}
              {(currentView === 'INVESTORS' || (currentView === 'INVESTOR_DETAILS' && !investorPoolOrigin)) && (
                <PagePush onClose={() => setCurrentView(previousView)} showBackButton scrollKey="INVESTORS">
                  <Investors investors={investors} accounts={accounts}
                                                         showPools={checkAccess('INVESTOR_POOLS')}
                                                         onAddInvestor={handleAddInvestor}
                                                         onUpdateInvestor={handleUpdateInvestor}
                                                         onDeleteInvestor={handleDeleteInvestor}
                                                         onViewDetails={handleSelectInvestor}
                                                         lockedInvestorIds={lockedInvestorIds}
                                                         appSettings={appSettings}/>
                </PagePush>
              )}
              {currentView === 'INVESTOR_DETAILS' && selectedInvestorId && (
                  <PagePush onClose={() => setCurrentView(investorPoolOrigin ? 'CASH_REGISTER' : 'INVESTORS')} scrollKey={`INVESTOR_DETAILS:${selectedInvestorId}`}>
                    {(requestClose: () => void) => {
                      // Удаление инвестора обновляет `investors` асинхронно (после ответа сервера),
                      // а PagePush ещё какое-то время держит этот экран смонтированным для анимации
                      // закрытия. Если стейт обновился раньше, чем анимация успела закрыться,
                      // .find() вернёт undefined — без этой проверки `!` ниже не спасает от падения
                      // в рантайме (только заглушает TypeScript) и роняет всё приложение в белый экран.
                      const selectedInvestor = investors.find((i: Investor) => i.id === selectedInvestorId);
                      if (!selectedInvestor) return null;
                      const profileAccount = investorPoolOrigin
                        ? accounts.find(a => a.id === investorPoolOrigin && a.poolMemberIds?.includes(selectedInvestorId))
                        : getInvestorProfileAccount(selectedInvestorId, accounts);
                      return (
                        <InvestorDetails investor={selectedInvestor}
                                     onPoolChanged={isManager ? handlePoolChanged : undefined}
                                     onMoneyAction={isManager ? handleAction : undefined}
                                     investors={investors}
                                     account={profileAccount} sales={moneySales}
                                     accountBalance={accountBalances[profileAccount?.id || '']}
                                     expenses={expenses} customers={customers} onBack={requestClose}
                                     appSettings={appSettings}
                                     onUpdateInvestor={handleUpdateInvestor}
                                     onDeleteInvestor={(id: string) => { handleDeleteInvestor(id); requestClose(); }}
                                     onUpdateAccount={handleUpdateAccount}
                                     onInvestorReentry={handleInvestorReentry}
                                     onPoolLoss={handlePoolLoss}
                                     onDeletePoolLoss={handleDeletePoolLoss}/>
                      );
                    }}
                  </PagePush>
              )}
              {currentView === 'PARTNERS' && (
                  <Partners
                      partnerships={partnerships}
                      investors={investors}
                      accounts={accounts}
                      sales={moneySales}
                      expenses={expenses}
                      onAddPartnership={handleAddPartnership}
                      onSelectAccount={handleSelectAccountForOperations}
                      appSettings={appSettings}
                  />
              )}
              {currentView === 'TASKS' && (
                  <PagePush onClose={() => setCurrentView(previousView)} showBackButton scrollKey="TASKS">
                  <Tasks
                      tasks={tasks}
                      onSaveTask={handleSaveTask}
                      onDeleteTask={handleDeleteTask}
                      userId={user.id}
                      employees={employees}
                      isEmployee={isEmployee}
                      canComplete={canEmployee(user,'canEdit')}
                      draft={isEmployee?null:taskDraft}
                      onDraftConsumed={() => setTaskDraft(null)}
                      onOpenCustomer={handleSelectCustomer}
                  />
                  </PagePush>
              )}
              {currentView === 'SUPPLIERS' && (
                  <PagePush onClose={() => setCurrentView(previousView)} showBackButton scrollKey="SUPPLIERS">
                  <Suppliers
                      suppliers={suppliers}
                      sales={sales}
                      showCents={appSettings.showCents}
                      onAddSupplier={handleAddSupplier}
                      onUpdateSupplier={handleUpdateSupplier}
                      onDeleteSupplier={handleDeleteSupplier}
                      onViewDetails={handleSelectSupplier}
                      onPayDebt={handlePaySupplierDebt}
                   movements={stockMovements} products={products} expenses={expenses}
                             />
                  </PagePush>
              )}
              {currentView === 'SUPPLIER_DETAILS' && selectedSupplierId && (
                  <PagePush onClose={() => setCurrentView('SUPPLIERS')} scrollKey={`SUPPLIER_DETAILS:${selectedSupplierId}`}>
                    {(requestClose: () => void) => (
                      <SupplierDetails
                      supplier={suppliers.find((s: Supplier) => s.id === selectedSupplierId)!}
                      sales={sales}
                      expenses={expenses}
                      customers={customers}
                      showCents={appSettings.showCents}
                      appSettings={appSettings}
                      onBack={requestClose}
                      onPaySupplier={handlePaySupplier}
                      onViewContract={handleViewSupplierContract}
                      onOpenSupplyDoc={shopAvailable ? handleOpenSupplyDoc : undefined}
                       movements={stockMovements} products={products}
                             />
                    )}
                  </PagePush>
              )}
              {(currentView === 'CUSTOMERS' || (currentView === 'CUSTOMER_DETAILS' && previousView === 'CUSTOMERS')) && (
                  <Customers
                      watchlistCheck={watchlistCheck}
                      customers={customers}
                      sales={sales}
                      segmentOf={shopAvailable ? customerSegments.of : undefined}
                      canScanPassport={checkAccess('PASSPORT_SCAN')&&canEmployee(user,'documents')}
                      canCreateCustomer={canEmployee(user,'createCustomer')} canSeeDocuments={canEmployee(user,'documents')}
                      onAddCustomer={handleAddCustomer}
                      onAddCustomerRecord={canAddCustomerRecord?handleAddCustomerRecord:undefined}
                      onSelectCustomer={handleSelectCustomer}
                      isActive={currentView === 'CUSTOMERS'}
                  />
              )}
              {(currentView === 'CUSTOMER_DETAILS'||currentView==='TARIFFS'&&customerTariffsOpen.current) && selectedCustomerId && customers.some(c=>c.id===selectedCustomerId) &&
                  <ModalParkContext.Provider value={currentView!=='CUSTOMER_DETAILS'}><PagePush onClose={() => setCurrentView(previousView)} scrollKey={`CUSTOMER_DETAILS:${selectedCustomerId}`}>
                    {(requestClose: () => void) => (
                      <CustomerDetails customer={customers.find((c: Customer) => c.id === selectedCustomerId)!} customers={customers} sales={sales}
                                       accounts={accounts} investors={investors} onBack={requestClose}
                                       onInitiatePayment={handleInitiateCustomerPayment} onUndoPayment={handleUndoPayment}
                                       onEditPayment={handleEditPayment} onUpdateCustomer={handleUpdateCustomer} onChangeReminders={handleChangeCustomerReminders} onSaveGuarantor={handleSaveSaleGuarantor}
                                       customerRecords={visibleCustomerRecords} onAddCustomerRecord={canAddCustomerRecord?handleAddCustomerRecord:undefined} onDeleteCustomerRecord={handleDeleteCustomerRecord}
                                       onDeleteCustomer={handleDeleteCustomer}
                                       suppliers={suppliers} onPaySupplier={handlePaySupplier}
                                       initialSaleId={initialSaleIdForDetails} initialSaleDirect={initialSaleDirect} appSettings={appSettings} user={user}
                                       watchlistStatus={watchlistStatus}
                                       onDeleteSale={handleDeleteSale}
                                       onEditSale={handleStartEditSale}
                                       contractTemplatesAllowed={checkAccess('CONTRACT_TEMPLATES')}
                                       onOpenTariffs={isIOSApp()?undefined:()=>{customerTariffsOpen.current=true;setCurrentView('TARIFFS');}}
                                       retailSales={retailSales} onInitiateRetailPayment={handleInitiateRetailPayment}
                                       onCreateTask={!isEmployee&&checkAccess("TASKS") ? handleCreateTaskFor : undefined}/>
                    )}
                  </PagePush></ModalParkContext.Provider>}
              {currentView === 'MANAGE_PRODUCTS' &&
                  <Products products={products} onAddProduct={handleAddProduct} onUpdateProduct={handleUpdateProduct}
                            onDeleteProduct={handleDeleteProduct} appSettings={appSettings}
                            focusProductId={productsFocusId} onFocusHandled={() => setProductsFocusId(null)}/>}
              {inViewChain('OPERATIONS') && (() => {
                  // Свойства истории денег — одни для отдельного экрана и для общей истории
                  const moneyProps = {
                    retailSales,
                    sales: isInvestor ? moneySales.filter(s => s.accountId === accounts.find(a => a.ownerId === user.id)?.id) : moneySales,
                    expenses: isInvestor ? expenses.filter(e => e.accountId === accounts.find(a => a.ownerId === user.id)?.id) : expenses,
                    accounts,
                    customers,
                    initialAccountId: operationsAccountId,
                    focusOperationId: operationsFocusId,
                    onFocusHandled: () => setOperationsFocusId(null),
                    onDelete: isEmployee ? undefined : handleDeleteOperation,
                    canCancelIncome: !isInvestor && canEmployee(user,'reverse'),
                    investors,
                    employees: isInvestor ? [] : employees,
                    canFilterByEmployee: isManager && !isEmployee && !isInvestor,
                    accountBalances,
                    appSettings,
                  };
                  return (
                  <ModalParkContext.Provider value={currentView !== 'OPERATIONS'}>
                  <PagePush onClose={() => setCurrentView(backOf('OPERATIONS'))} scrollKey="OPERATIONS">
                    {/* С магазином деньги и товар — один экран (History.tsx): раньше это были
                        «История операций» в Кассе и «Журнал» в Складе, и за картиной дня ходили в оба. */}
                    {shopAvailable && !isInvestor ? (
                      <History
                        money={moneyProps}
                        goods={{
                          retailSales: scopedRetailSales,
                          movements: scopedMovements,
                          products,
                          customers,
                          warehouses: scopedWarehouses,
                          suppliers,
                          accounts,
                          employees,
                          contracts: sales,
                          appSettings,
                          user,
                          onBack: () => setCurrentView(backOf('OPERATIONS')),
                          onSelectCustomer: handleSelectCustomer,
                          onAcceptPayment: handleInitiateRetailPayment,
                          onUpdateSale: handleUpdateRetailSale,
                          onReturnSale: handleRetailReturn,
                          onUpdateStockDoc: handleUpdateStockDoc,
                          onAddDocLines: handleAddDocLines,
                          onDeleteSale: handleDeleteRetailSale,
                          onDeleteStockDoc: handleDeleteStockDoc,
                          expenses,
                          allowNegativeStock: !!appSettings.shopAllowNegativeStock,
                        }}
                      />
                    ) : (
                      <Operations {...moneyProps} />
                    )}
                  </PagePush>
                  </ModalParkContext.Provider>
                  );
              })()}
              {currentView === 'REPORTS' && (isManager || isEmployee&&canEmployee(user,'reports')) && (
                  <PagePush onClose={() => setCurrentView(previousView)} showBackButton>
                    <Reports canExport={canEmployee(user,'exportData')} investors={investors} filters={reportFilters} onFiltersChange={setReportFilters}
                           employees={employees} appSettings={appSettings} sales={moneySales} expenses={expenses} accounts={accounts} customers={customers}
                           retailSales={scopedRetailSales} products={products} stockMovements={scopedMovements} showShop={shopAvailable}/>
                  </PagePush>
              )}

              {currentView === 'CREATE_INCOME' && (
                  <PagePush onClose={() => setCurrentView(formReturnView)}>
                    {(requestClose: () => void) => (
                      <NewIncome initialData={draftSaleData} customers={customers} investors={investors} accounts={accounts}
                             sales={sales} retailSales={retailSales} onClose={requestClose} onSubmit={handleIncomeSubmit} categories={appSettings.customCategories || []} onAddCategory={handleAddCategory}
                             onSelectCustomer={() => openSelection('SELECT_CUSTOMER', draftSaleData)}
                             appSettings={appSettings} user={user} contractTemplatesAllowed={checkAccess('CONTRACT_TEMPLATES')}
                             />
                    )}
                  </PagePush>
              )}
              {currentView === 'CREATE_EXPENSE' && (
                  <PagePush onClose={() => { setCurrentView(formReturnView); setDraftExpenseData(null); }}>
                    {(requestClose: () => void) => (
                      <NewExpense employee={isEmployee} investors={isEmployee?[]:investors} accounts={accounts} expenses={expenses} suppliers={suppliers} sales={moneySales} retailSales={retailSales} userId={user?.id}
                              movements={stockMovements} products={products}
                              showSupplierCategory={!isEmployee&&checkAccess('SUPPLIERS')} categories={appSettings.customCategories || []} initialData={draftExpenseData} onClose={requestClose}
                              onSubmit={handleExpenseSubmit} onPoolChanged={handlePoolChanged} appSettings={appSettings} employees={employees} />
                    )}
                  </PagePush>
              )}
              {currentView === 'CREATE_SALE' && (
                  <PagePush onClose={() => { setCurrentView(formReturnView); setEditingSale(null); }}>
                    {(requestClose: () => void) => (
                      <NewSale watchlistCheck={watchlistCheck} initialData={editingSale || draftSaleData} customers={customers} products={products}
                           accounts={accounts} suppliers={suppliers} showSupplierField={supplierFieldAllowed || !!(editingSale || draftSaleData)?.supplierId} onClose={requestClose}
                           onSelectCustomer={(data: any) => openSelection('SELECT_CUSTOMER', data)} onSubmit={handleSaveSale} onShowNotification={showNotificationModal}
                           onOpenRetail={shopAvailable && canEmployee(user,'shopWrite') ? () => { setPreviousView('DASHBOARD'); setCurrentView('RETAIL_SALE'); } : undefined}
                           showShop={shopAvailable} warehouseId={saleWarehouse?.id || DEFAULT_WAREHOUSE_ID}
                           warehouses={scopedWarehouses}
                           sales={sales} user={user} contractTemplatesAllowed={checkAccess('CONTRACT_TEMPLATES')}
                           accountBalances={accountBalances} coFundingAllowed={checkAccess('COFUND') && !!appSettings.coFundingEnabled}
                           coFundingPlanAllowed={checkAccess('COFUND')}
                           appSettings={appSettings} />
                    )}
                  </PagePush>
              )}
              {currentView === 'SELECT_CUSTOMER' && <SelectionList title="Выберите клиента"  canCreateCustomer={canEmployee(user,'createCustomer')} canSeeDocuments={canEmployee(user,'documents')} watchlistCheck={watchlistCheck} items={customers.map(c => ({
                  id: c.id,
                  title: c.name,
                  subtitle: c.phone,
                  phone: c.phone
              }))} canScanPassport={checkAccess('PASSPORT_SCAN')&&canEmployee(user,'documents')} onSelect={(id) => handleSelection('customerId', id)}
                                                                   secondaryIds={notInstallmentIds} secondaryLabel="Покупатели розницы"
                                                                   onCancel={() => setCurrentView(previousView === 'CREATE_INCOME' ? 'CREATE_INCOME' : 'CREATE_SALE')}
                                                                   onAddNew={handleQuickAddCustomer}/>}
              {(currentView === 'EMPLOYEES' || currentView === 'EMPLOYEE_ACTIVITY') && (
                  <PagePush onClose={() => setCurrentView(previousView)} showBackButton={currentView !== 'EMPLOYEE_ACTIVITY'} scrollKey="EMPLOYEES">
                    <Employees accounts={accounts} customers={customers} sales={sales} onRefresh={()=>loadData()} employees={employees} investors={investors} onAddEmployee={handleAddEmployee}
                             onUpdateEmployee={handleUpdateEmployee} onDeleteEmployee={handleDeleteEmployee}
                             onSelectActivity={handleSelectEmployeeActivity}
                             showShop={checkAccess('SHOP') && !!appSettings.shopEnabled}
                             warehouses={shopWarehouses}
                             appSettings={appSettings}/>
                  </PagePush>
              )}
              {currentView === 'EMPLOYEE_ACTIVITY' && selectedEmployeeId && (() => {
                  const emp = employees.find((e: User) => e.id === selectedEmployeeId);
                  return emp ? (
                      <PagePush onClose={() => setCurrentView('EMPLOYEES')} scrollKey={`EMPLOYEE_ACTIVITY:${selectedEmployeeId}`}>
                        {(requestClose: () => void) => (
                          <EmployeeActivity profitFromPaymentsOnly={profitFromPaymentsOnly} employee={emp} sales={sales} expenses={expenses} customers={customers} accounts={accounts} investors={investors} onBack={requestClose}/>
                        )}
                      </PagePush>
                  ) : null;
              })()}
              {currentView === 'AI_ASSISTANT' && (
                <PagePush onClose={() => setCurrentView(aiBackRef.current)} showBackButton backOnDesktop>
                  {(requestClose: () => void) => (
                    <Suspense fallback={null}>
                      <AIAssistant
                        onHelpPage={page=>{
                          if(user.role!=='manager' && user.role!=='admin')return;
                          if(page!=='SUPPLIERS' && page!=='SETTINGS' && page!=='CONTRACT_SETTINGS' && page!=='INTEGRATIONS' && page!=='REPORTS')return;
                          if(page==='SUPPLIERS' && user.role!=='admin' && !checkAccess('SUPPLIERS')){
                            showUpgradeAlert('Раздел «Партнеры» недоступен на текущем тарифе.');return;
                          }
                          if(page==='CONTRACT_SETTINGS'||page==='INTEGRATIONS')settingsParents.current[page]='SETTINGS';
                          setPreviousView('AI_ASSISTANT');setCurrentView(page);
                        }}
                        dayActions={{onPayment:(id,customerId)=>{
                          const sale=sales.find(s=>s.id===id&&s.customerId===customerId&&s.status==='ACTIVE'&&s.remainingAmount>0);
                          if(!sale || !checkAccess('WRITE')){showUpgradeAlert('Договор или запись платежа недоступны. Обновите данные.');return;}
                          setDraftSaleData({type:'CUSTOMER_PAYMENT',customerId,saleId:id});
                          rememberFormReturn();setCurrentView('CREATE_INCOME');
                        },recordsVersion:visibleCustomerRecords.length,onAddRecord:canAddCustomerRecord?handleAddCustomerRecord:undefined}}
                        key={user.id}
                        userId={user.id}
                        onBack={requestClose}
                        onDataChanged={() => { handleSync(); }}
                        onOpenTariffs={() => { setPreviousView('AI_ASSISTANT'); setCurrentView('AI_TARIFFS'); }}
                        onOpenWhatsApp={() => { settingsParents.current.INTEGRATIONS='SETTINGS';setPreviousView('AI_ASSISTANT'); setCurrentView('INTEGRATIONS'); }}
                        cashSource={{accounts,accountBalances,sales:moneySales,expenses,investors,retailSales,profitFromPaymentsOnly}}
                        onOpenContract={openContractFromAssistant}
                        onOpenTemplate={(template: any, warnings?: string[]) => setAssistantTemplate({ template, warnings: warnings || [] })}
                        screen={agentScreen} onClearScreen={()=>setAgentScreen(undefined)}
                        reviewContract={reviewContract}
                        onCreateContract={createContractFromAssistant}
                        onSendDocument={sendDocumentFromAssistant}
                        onDeleteContract={deleteContractFromAssistant}
                        onReschedule={rescheduleFromAssistant}
                        onShowContract={openContractById}
                        auditRequest={accountingAuditRequest}
                        onAuditConsumed={() => setAccountingAuditRequest(null)}
                        onShowAuditContract={openAuditContract}
                        onExportReport={exportReportFromAssistant}
                        onExportCustomers={exportCustomersFromAssistant}
                        whatsappEnabled={!!assistantWhatsApp?.enabled}
                        contractAccountName={(draft: any) => accounts.find((x: Account) => x.id === draftAccountId(draft))?.name || ''}
                      />
                    </Suspense>
                  )}
                </PagePush>
              )}
              {assistantTemplate && (
                <Suspense fallback={null}>
                  <CustomContractTemplateEditor
                    initial={assistantTemplate.template}
                    initialWarnings={assistantTemplate.warnings}
                    companyName={appSettings.companyName || ''}
                    sellerPhone={formatRuPhone(getSellerPhone(user, appSettings))}
                    sellerSignature={appSettings.sellerSignature}
                    onClose={() => setAssistantTemplate(null)}
                    onSave={saveAssistantTemplate}
                  />
                </Suspense>
              )}
              {currentView === 'AI_TARIFFS' && (
                <PagePush onClose={() => setCurrentView(previousView === 'AI_TARIFFS' ? 'AI_ASSISTANT' : previousView)} showBackButton>
                  <Suspense fallback={null}>
                    <AITariffs />
                  </Suspense>
                </PagePush>
              )}

              {currentView === 'HELP' && (
                <PagePush onClose={() => setCurrentView(previousView)} showBackButton>
                  <Help onSupport={user?.role === 'manager' ? () => { loadSupportUnreadCount(user); setShowSupportChat(true); } : undefined} />
                </PagePush>
              )}

              {currentView === 'TARIFFS' && (
                <PagePush onClose={() => {if(customerTariffsOpen.current){customerTariffsOpen.current=false;setCurrentView('CUSTOMER_DETAILS');}else setCurrentView(previousView);}} showBackButton>
                  {/* Счётчики нужны, чтобы при понижении тарифа показать не абстрактное
                      «лимит станет меньше», а конкретное «4 из 5 инвесторов заблокируются» */}
                  <Tariffs
                    user={user}
                    investorsCount={investors.length}
                    contractsCount={sales.filter(s => !s.customerId.startsWith('system_')).length}
                    employeesCount={employees.length}
                  />
                </PagePush>
              )}

              {inViewChain('SETTINGS') && (
                <ModalParkContext.Provider value={currentView!=='SETTINGS'}><PagePush onClose={() => setCurrentView(settingsBack.current)} showBackButton scrollKey="SETTINGS">
                  <Settings appSettings={appSettings} shopAllowed={checkAccess('SHOP')}
                            contractTemplatesAllowed={checkAccess('CONTRACT_TEMPLATES')} coFundingAllowed={checkAccess('COFUND')} onUpdateSettings={handleUpdateSettings}
                                                       onNavigate={(v: ViewState) => { if(v==='CONTRACT_SETTINGS'||v==='INTEGRATIONS')settingsParents.current[v]='SETTINGS';setPreviousView('SETTINGS'); setCurrentView(v); }} currentUserId={user.id} user={user}/>
                </PagePush></ModalParkContext.Provider>
              )}

              {currentView === 'RETAIL_SALE' && (
                <PagePush onClose={() => setCurrentView(previousView)} scrollKey="RETAIL_SALE">
                  {(requestClose: () => void) => (
                    <RetailSale
                      canCreateCustomer={canEmployee(user,'createCustomer')} canSeeDocuments={canEmployee(user,'documents')}
                      products={products}
                      customers={customers}
                      accounts={accounts}
                      defaultAccountId={saleWarehouse?.accountId}
                      warehouseId={saleWarehouse?.id || DEFAULT_WAREHOUSE_ID}
                      warehouses={scopedWarehouses}
                      existingSales={retailSales}
                      showCents={appSettings.showCents}
                      receipt={{ company: appSettings.companyName || 'Магазин', phone: appSettings.sellerPhone, cashier: user?.name }}
                      onSubmit={handleRetailSale}
                      allowNegativeStock={!!appSettings.shopAllowNegativeStock}
                      canScanPassport={checkAccess('PASSPORT_SCAN')&&canEmployee(user,'documents')}
                      // Заведённый в кассе — покупатель розницы, пока у него нет договоров
                      onQuickAddCustomer={data => createCustomerQuick({ ...data, segment: 'RETAIL' })}
                      customerSecondaryIds={notRetailIds}
                      onBack={requestClose}
                    />
                  )}
                </PagePush>
              )}

              {inViewChain('JOURNAL') && (
                <ModalParkContext.Provider value={currentView !== 'JOURNAL'}>
                <PagePush onClose={() => { setCurrentView(backOf('JOURNAL')); setJournalDocId(null); }} scrollKey="JOURNAL">
                  {(requestClose: () => void) => (
                    <Journal
                      initialDocId={journalDocId}
                      retailSales={scopedRetailSales}
                      movements={scopedMovements}
                      products={products}
                      customers={customers}
                      warehouses={scopedWarehouses}
                      suppliers={suppliers}
                      accounts={accounts}
                      employees={employees}
                      contracts={sales}
                      appSettings={appSettings}
                      user={user}
                      onBack={requestClose}
                      onSelectCustomer={handleSelectCustomer}
                      onAcceptPayment={handleInitiateRetailPayment}
                      onUpdateSale={handleUpdateRetailSale}
                      onReturnSale={handleRetailReturn}
                      onUpdateStockDoc={handleUpdateStockDoc}
                      onAddDocLines={handleAddDocLines}
                      onDeleteSale={handleDeleteRetailSale}
                      onDeleteStockDoc={handleDeleteStockDoc}
                      expenses={expenses}
                      allowNegativeStock={!!appSettings.shopAllowNegativeStock}
                    />
                  )}
                </PagePush>
                </ModalParkContext.Provider>
              )}

              {inViewChain('WAREHOUSE') && (
                <ModalParkContext.Provider value={currentView !== 'WAREHOUSE'}>
                <PagePush onClose={() => setCurrentView(backOf('WAREHOUSE'))} scrollKey="WAREHOUSE">
                  {(requestClose: () => void) => (
                    <Warehouse
                      products={products}
                      // Движения полные: по ним выдаются номера накладных. Для показа
                      // склад сам отбирает их по warehouseScope.
                      movements={stockMovements}
                      warehouses={scopedWarehouses}
                      warehouseScope={warehouseScope}
                      suppliers={suppliers}
                      accounts={accounts}
                      retailSales={scopedRetailSales}
                      customers={customers}
                      employees={employees}
                      contracts={sales}
                      appSettings={appSettings}
                      user={user}
                      onSelectCustomer={handleSelectCustomer}
                      onAcceptPayment={handleInitiateRetailPayment}
                      onUpdateSale={handleUpdateRetailSale}
                      onReturnSale={handleRetailReturn}
                      onUpdateStockDoc={handleUpdateStockDoc}
                      onAddDocLines={handleAddDocLines}
                      onPostBatch={handlePostStockBatch}
                      onSaveWarehouse={handleSaveWarehouse}
                      onDeleteWarehouse={handleDeleteWarehouse}
                      onSaveProduct={handleSaveProduct}
                      onDeleteProduct={handleDeleteProductFull}
                      onAddMovement={handleAddStockMovement}
                      onBack={requestClose}
                      focusProductId={productsFocusId}
                      onFocusHandled={() => setProductsFocusId(null)}
                    />
                  )}
                </PagePush>
                </ModalParkContext.Provider>
              )}

              {currentView === 'PARTNER' && (
                <PagePush onClose={() => setCurrentView(previousView)} scrollKey="PARTNER">
                  {(requestClose: () => void) => <PartnerPage onBack={requestClose} />}
                </PagePush>
              )}

              {currentView === 'REFERRAL' && (
                <PagePush onClose={() => setCurrentView('MORE')} scrollKey="REFERRAL">
                  {(requestClose: () => void) => (
                    <Suspense fallback={<LazyFallback />}>
                      <Referral onBack={requestClose} />
                    </Suspense>
                  )}
                </PagePush>
              )}

              {inViewChain('CONTRACT_SETTINGS') && (
                <ModalParkContext.Provider value={currentView!=='CONTRACT_SETTINGS'}><PagePush scrollKey="CONTRACT_SETTINGS" onClose={()=>setCurrentView(settingsParents.current.CONTRACT_SETTINGS)}>
                  {(requestClose:()=>void)=><Suspense fallback={<LazyFallback/>}><ContractSettings onSellerSignatureSaved={handleSellerSignatureSaved} appSettings={appSettings} user={user} contractTemplatesAllowed={checkAccess('CONTRACT_TEMPLATES')} whatsappAllowed={checkAccess('WHATSAPP')||user?.role==='admin'} onUpdateSettings={handleUpdateSettings} onBack={requestClose} onOpenIntegrations={()=>{if(settingsParents.current.CONTRACT_SETTINGS!=='INTEGRATIONS')settingsParents.current.INTEGRATIONS='CONTRACT_SETTINGS';setPreviousView('CONTRACT_SETTINGS');setCurrentView('INTEGRATIONS');}}/></Suspense>}
                </PagePush></ModalParkContext.Provider>
              )}
              {inViewChain('INTEGRATIONS') && (
                <ModalParkContext.Provider value={currentView!=='INTEGRATIONS'}><PagePush scrollKey="INTEGRATIONS" onClose={() => setCurrentView(settingsParents.current.INTEGRATIONS)}>
                  {(requestClose: () => void) => (
                    <Suspense fallback={<LazyFallback />}>
                      <Integrations onOpenContractSettings={()=>{if(settingsParents.current.INTEGRATIONS!=='CONTRACT_SETTINGS')settingsParents.current.CONTRACT_SETTINGS='INTEGRATIONS';setPreviousView('INTEGRATIONS');setCurrentView('CONTRACT_SETTINGS');}} appSettings={appSettings} onUpdateSettings={handleUpdateSettings}
                                    onBack={requestClose}
                                    // Ключи выдаются владельцу аккаунта: сотруднику и инвестору
                                    // сервер их не даст, поэтому и раздел им не показываем.
                                    apiAllowed={checkAccess('API') && (user?.role === 'manager' || user?.role === 'admin')}
                                    onOpenTariffs={() => setCurrentView('TARIFFS')}
                                    builtinAllowed={checkAccess('WHATSAPP') || user?.role === 'admin'}
                                    greenAllowed={checkAccess('WHATSAPP_GREEN') || user?.role === 'admin'}
                                    whatsappRefreshKey={whatsappRefreshKey}  // ← Обязательно!
                                    onSettingsChanged={() => {

                                    }}/>
                    </Suspense>
                  )}
                </PagePush></ModalParkContext.Provider>
              )}
              {currentView === 'CALCULATOR' && (
                <PagePush onClose={() => setCurrentView('SETTINGS')}>
                  {(requestClose: () => void) => (
                    <Suspense fallback={<LazyFallback />}>
                      <Calculator
                          appSettings={appSettings}
                          userPhone={user?.phone}
                          onBack={requestClose}
                          onSaveSettings={handleUpdateSettings}
                      />
                    </Suspense>
                  )}
                </PagePush>
              )}

             {currentView === 'PROFILE' && user && (
      <PagePush onClose={() => setCurrentView(isInvestor ? 'DASHBOARD' : 'MORE')}>
        {(requestClose: () => void) => (
          isInvestor && activeInvestor ? (
            <InvestorDetails
              investor={activeInvestor}
              investors={investors}
              account={getInvestorAccount(user.id, accounts)}
              sales={moneySales.filter((s: Sale) => s.accountId === getInvestorAccount(user.id, accounts)?.id)}
              expenses={expenses.filter((e: Expense) => e.accountId === getInvestorAccount(user.id, accounts)?.id)}
              customers={customers}
              onBack={requestClose}
              appSettings={appSettings}
            />
          ) : (
            <Profile
              key={user.id}
              user={user}
              onUpdateProfile={handleUpdateProfile}
              onBack={requestClose}
              onLogout={() => {
                const doLogout = () => afterPushForgotten(() => {
                  localStorage.removeItem('user');
                  localStorage.removeItem('token');
                  window.dispatchEvent(new Event('finuchet-session-cleared'));
                  localStorage.removeItem(SESSION_USER_KEY);
                  setUser(null);
                });
                // Очередь живёт в хранилище браузера и привязана к устройству, а
                // не к учётной записи. Выйти с неотправленными записями — законное
                // право, но человек должен знать цену. Спрашиваем своим окном, а не
                // системным confirm: тот выглядит чужим и его проматывают не читая.
                const stuck = syncStatus.pending + syncStatus.failed;
                if (stuck > 0) {
                  showNotificationModal(
                    'Есть неотправленные записи',
                    `${stuck} ${stuck === 1 ? 'запись ещё не отправлена' : 'записей ещё не отправлено'} на сервер. ` +
                    'Они хранятся на этом устройстве и уедут при первой связи. ' +
                    'Если выйти сейчас, добраться до них будет нельзя.',
                    'warning',
                    'Всё равно выйти',
                    doLogout,
                    'Остаться'
                  );
                  return;
                }
                doLogout();
              }}

            />
          )
        )}
      </PagePush>
    )}

    {currentView === 'CLIENT_WATCHLIST' && user && showWatchlist && (
      <PagePush onClose={() => setCurrentView(previousView)} showBackButton>
        <Suspense fallback={<LazyFallback />}>
          {watchlistCanRequestAccess(user) ? <ClientWatchlist key={user.id} userId={user.id} customers={customers} />
            : <section className="mx-auto max-w-3xl space-y-2 p-4 text-slate-900 dark:text-white">
              <h1 className="text-xl font-bold sm:text-2xl">Чёрный список</h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">Доступ к проверкам запрашивает владелец аккаунта.</p>
            </section>}
        </Suspense>
      </PagePush>
    )}

    {currentView === 'ADMIN_PANEL' && user && (
      <PagePush onClose={() => setCurrentView(previousView)} showBackButton>
        <Suspense fallback={<LazyFallback />}>
          <AdminPanel userId={user.id} />
        </Suspense>
      </PagePush>
    )}

    {/* 🔹 АДМИН ПАНЕЛЬ ПОДДЕРЖКИ */}
    {currentView === 'ADMIN_SUPPORT' && user?.role === 'admin' && (
      <PagePush onClose={() => setCurrentView(previousView)}>
        {(requestClose: () => void) => (
          <Suspense fallback={<LazyFallback />}>
            <AdminSupportPanel onBack={requestClose} />
          </Suspense>
        )}
      </PagePush>
    )}

    {/* 🔹 МОДАЛЬНОЕ ОКНО ЧАТА ПОДДЕРЖКИ */}
    {showSupportChat && user && (
      <SupportChat
        user={user}
        onClose={() => setShowSupportChat(false)}
        onUnreadChange={setSupportUnreadCount}
      />
    )}

    {/* 🔔 ПАНЕЛЬ УВЕДОМЛЕНИЙ */}
    {showNotificationsPanel && user && (
      <NotificationsPanel
        onClose={() => setShowNotificationsPanel(false)}
        onUnreadChange={setUnreadNotifCount}
        onOpenSettings={() => { setShowNotificationsPanel(false); setCurrentView('SETTINGS'); }}
        onOpenAll={() => { setShowNotificationsPanel(false); setPreviousView(currentView); setCurrentView('NOTIFICATIONS'); }}
      />
    )}

    {/* 🔔 СТРАНИЦА "ВСЕ УВЕДОМЛЕНИЯ" */}
    {currentView === 'NOTIFICATIONS' && user && (
      <PagePush onClose={() => setCurrentView(previousView)} showBackButton>
        {(requestClose: () => void) => (
          <NotificationsPage onBack={requestClose} onUnreadChange={setUnreadNotifCount} />
        )}
      </PagePush>
    )}

    {/* ==================== МОБИЛЬНОЕ МЕНЮ "ЕЩЁ" ==================== */}
    {(currentView === 'MORE' || (inViewChain('MORE') || previousView === 'MORE' && MORE_PUSH_VIEWS.has(currentView))) && !isInvestor && (
      <div className="space-y-4 animate-fade-in pb-20">

   {/* Профиль */}
<button
  onClick={() => { setPreviousView('MORE'); setCurrentView('PROFILE'); }}
  className="group w-full bg-white/80 dark:bg-slate-800/80 backdrop-blur-sm hover:bg-white/90 dark:hover:bg-slate-800/90
             text-slate-800 dark:text-white p-6 rounded-2xl flex items-center gap-4
             transition-all duration-300 hover:shadow-xl
             border border-slate-200/80 dark:border-slate-700/80 hover:border-[var(--color-primary-400)]
             shadow-sm relative overflow-hidden"
>
  {/* 🔹 Декоративная полоска статуса (сверху) */}
  {!isInvestor && (
    <div className={`absolute top-0 left-0 right-0 h-1 ${
      subStatus.expired 
        ? 'bg-gradient-to-r from-red-400 to-red-600' 
        : subStatus.isWarning 
          ? 'bg-gradient-to-r from-amber-400 to-amber-600' 
          : 'bg-gradient-to-r from-[var(--color-primary-400)] to-[var(--color-primary-600)]'
    }`} />
  )}

  {/* 🔹 Аватар — использует цвета темы */}
  <div
    className="w-16 h-16 rounded-2xl flex items-center justify-center text-2xl font-bold text-white
               shadow-md group-hover:scale-105 transition-transform duration-300 relative z-10"
    style={{
      background: `linear-gradient(135deg, var(--color-primary-500), var(--color-secondary-500))`
    }}
  >
    {user.name.charAt(0).toUpperCase()}
  </div>

  <div className="flex-1 min-w-0 relative z-10">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-xl font-bold text-left text-slate-800 dark:text-white truncate">{user.name}</h2>

      {/* 🔹 Бейдж подписки — использует цвета темы */}
      {!isInvestor && (
        <div
          className={`flex-shrink-0 px-2.5 py-1.5 rounded-xl font-bold text-[10px] flex flex-col items-end leading-tight cursor-pointer transition-all hover:scale-105
            ${subStatus.expired
              ? 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900/50'
              : subStatus.isWarning
                ? 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-900/50'
                : 'bg-[var(--color-primary-100)] text-[var(--color-primary-700)] border border-[var(--color-primary-200)]'
            }`}
          onClick={(e) => { e.stopPropagation(); setPreviousView('MORE'); setCurrentView('TARIFFS'); }}
          title="Управление подпиской"
        >
          <span className="font-semibold">{subStatus.planName}</span>
          <span className="text-[9px] opacity-75 mt-0.5">
            {subStatus.expired ? '❌ Истек' : `⏰ ${subStatus.daysLeft} дн.`}
          </span>
        </div>
      )}
    </div>

    <p className="text-slate-500 dark:text-slate-400 text-xs mt-2 text-left flex items-center gap-1">
      <svg className="w-3 h-3 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
      </svg>
      <span className="truncate">{user.email}</span>
    </p>

    {/* 🔹 Прогресс-бар дней — использует цвета темы */}
    {!isInvestor && !subStatus.expired && (
      <div className="mt-3 h-1.5 bg-slate-100 dark:bg-slate-700 rounded-full overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${Math.min(100, (subStatus.daysLeft / 30) * 100)}%`,
            background: subStatus.isWarning
              ? `linear-gradient(90deg, var(--color-amber-400), var(--color-amber-600))`
              : `linear-gradient(90deg, var(--color-primary-400), var(--color-primary-600))`
          }}
        />
      </div>
    )}
  </div>

  {/* 🔹 Стрелка навигации — использует цвет темы */}
  <div
    className="text-slate-300 dark:text-slate-600 group-hover:text-[var(--color-primary-500)] transition-colors relative z-10"
  >
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <polyline points="9 18 15 12 9 6"/>
    </svg>
  </div>
</button>

        <div className="space-y-2 pt-4">
          {/* Задачи — тарифы Бизнес и Бизнес Pro. Сотруднику видны поручения от менеджера */}
          {(user.role === 'manager' || isEmployee) && checkAccess('TASKS') && (
            <button onClick={() => { setPreviousView('MORE'); setCurrentView('TASKS'); }}
                    className="w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 p-4 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-700">
              <div className="flex items-center gap-3">
                <div className="bg-indigo-100 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 p-2 rounded-lg">{ICONS.Tasks}</div>
                <span className="font-semibold text-slate-800 dark:text-white">Задачи</span>
              </div>
              <div className="flex items-center gap-2">
                {tasks.filter(t => !t.isDone).length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300">
                    {tasks.filter(t => !t.isDone).length}
                  </span>
                )}
                <span className="text-slate-400 dark:text-slate-500">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="9 18 15 12 9 6"/>
                  </svg>
                </span>
              </div>
            </button>
          )}

          {/* Касса (аккордеон) */}
          <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 overflow-hidden">
            <button onClick={() => toggleMoreSection('CASH')}
                    className="w-full flex items-center justify-between p-4 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
              <div className="flex items-center gap-3">
                <div className="bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 p-2 rounded-lg">{ICONS.Wallet}</div>
                <span className="font-semibold text-slate-800 dark:text-white">Касса</span>
              </div>
              <span className={`text-slate-400 dark:text-slate-500 transition-transform ${moreExpandedSection === 'CASH' ? 'rotate-90' : ''}`}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="9 18 15 12 9 6"/>
                </svg>
              </span>
            </button>
            {moreExpandedSection === 'CASH' && (
              <div className="bg-slate-50 dark:bg-slate-700/50 border-t border-slate-100 dark:border-slate-700 p-2 space-y-1">
                <button onClick={() => setCurrentView('CASH_REGISTER')}
                        className="w-full text-left px-4 py-3 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-sm text-slate-600 dark:text-slate-300 flex items-center gap-2">
                  <span className="opacity-70">{ICONS.Wallet}</span> Счета
                </button>
                <button onClick={() => handleAction('INCOME')}
                        className="w-full text-left px-4 py-3 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-sm text-slate-600 dark:text-slate-300 flex items-center gap-2">
                  <span className="opacity-70">{ICONS.Income}</span> Приход
                </button>
                <button onClick={() => handleAction('EXPENSE')}
                        className="w-full text-left px-4 py-3 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-sm text-slate-600 dark:text-slate-300 flex items-center gap-2">
                  <span className="opacity-70">{ICONS.Expense}</span> Расход
                </button>
                <button onClick={() => handleAction('OPERATIONS')}
                        className="w-full text-left px-4 py-3 rounded-lg hover:bg-white dark:hover:bg-slate-700 text-sm text-slate-600 dark:text-slate-300 flex items-center gap-2">
                  <span className="opacity-70">{ICONS.List}</span> История
                </button>
              </div>
            )}
          </div>

          {/* Договоры — одной кнопкой: статус выбирают в заголовке страницы,
              а оформить можно кнопкой «+» внизу */}
          <button onClick={() => { setPreviousView('MORE'); setCurrentView('CONTRACTS'); setActiveContractTab('ALL'); }}
                  className="w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 flex items-center justify-between p-4 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
            <div className="flex items-center gap-3">
              <div className="bg-indigo-100 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 p-2 rounded-lg">{ICONS.File}</div>
              <span className="font-semibold text-slate-800 dark:text-white">Договоры</span>
            </div>
            <span className="flex items-center gap-2">
              {contractCounts.overdue > 0 && (
                <span className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-red-500 text-white text-[11px] font-bold flex items-center justify-center">{contractCounts.overdue}</span>
              )}
              <span className="text-slate-400 dark:text-slate-500">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6"/></svg>
              </span>
            </span>
          </button>

          {/* Отчеты */}
          {canEmployee(user,'reports')&&<button onClick={() => { setPreviousView('MORE'); setCurrentView('REPORTS'); }}
                  className="w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 p-4 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-700">
            <div className="flex items-center gap-3">
              <div className="bg-sky-100 dark:bg-sky-900/30 text-sky-600 dark:text-sky-400 p-2 rounded-lg">{ICONS.Dashboard}</div>
              <span className="font-semibold text-slate-800 dark:text-white">Отчеты</span>
            </div>
            <span className="text-slate-400 dark:text-slate-500">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="9 18 15 12 9 6"/>
              </svg>
            </span>
          </button>}


          {showWatchlist && <button onClick={() => { setPreviousView('MORE'); setCurrentView('CLIENT_WATCHLIST'); }}
            className="w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 p-4 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-700">
            <div className="flex items-center gap-3"><div className="bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 p-2 rounded-lg">{ICONS.ShieldAlert}</div><span className="font-semibold text-slate-800 dark:text-white">Чёрный список</span></div>
            <span className="text-slate-400" aria-hidden>›</span>
          </button>}

          {/* Инвесторы — только менеджер, сотруднику раздел не нужен */}
          {!isEmployee && (
          <button onClick={() => { setPreviousView('MORE'); setCurrentView('INVESTORS'); }}
                  className="w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 p-4 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-700">
            <div className="flex items-center gap-3">
              <div className="bg-purple-100 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400 p-2 rounded-lg">{ICONS.Users}</div>
              <span className="font-semibold text-slate-800 dark:text-white">Инвесторы</span>
            </div>
            <span className="text-slate-400 dark:text-slate-500">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="9 18 15 12 9 6"/>
              </svg>
            </span>
          </button>
          )}

          {/* Сотрудники — менеджер на тарифе Бизнес и выше */}
          {user.role === 'manager' && checkAccess('EMPLOYEES') && (
            <button onClick={() => { setPreviousView('MORE'); setCurrentView('EMPLOYEES'); }}
                    className="w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 p-4 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-700">
              <div className="flex items-center gap-3">
                <div className="bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 p-2 rounded-lg">{ICONS.Employees}</div>
                <span className="font-semibold text-slate-800 dark:text-white">Сотрудники</span>
              </div>
              <span className="text-slate-400 dark:text-slate-500">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="9 18 15 12 9 6"/>
                </svg>
              </span>
            </button>
          )}


          {/* Партнеры (поставщики) — только тариф Бизнес Pro */}
          {user.role === 'manager' && checkAccess('SUPPLIERS') && (
            <button onClick={() => { setPreviousView('MORE'); setCurrentView('SUPPLIERS'); }}
                    className="w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 p-4 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-700">
              <div className="flex items-center gap-3">
                <div className="bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 p-2 rounded-lg">{ICONS.Suppliers}</div>
                <span className="font-semibold text-slate-800 dark:text-white">Партнеры</span>
              </div>
              <span className="text-slate-400 dark:text-slate-500">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="9 18 15 12 9 6"/>
                </svg>
              </span>
            </button>
          )}

          {/* Тарифы */}
          <button onClick={() => { setPreviousView('MORE'); setCurrentView('TARIFFS'); }}
                  className="w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 p-4 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-700">
            <div className="flex items-center gap-3">
              <div className="bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 p-2 rounded-lg">{ICONS.Tariffs}</div>
              <span className="font-semibold text-slate-800 dark:text-white">Тарифы</span>
            </div>
            <span className="text-slate-400 dark:text-slate-500">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="9 18 15 12 9 6"/>
              </svg>
            </span>
          </button>

          {/* Админ панель (только админ) */}
          {user.role === 'admin' && (
            <button onClick={() => { setPreviousView('MORE'); setCurrentView('ADMIN_PANEL'); }}
                    className="w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 p-4 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-700">
              <div className="flex items-center gap-3">
                <div className="bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 p-2 rounded-lg">{ICONS.Crown}</div>
                <span className="font-semibold text-slate-800 dark:text-white">Админ панель</span>
              </div>
              <span className="text-slate-400 dark:text-slate-500">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="9 18 15 12 9 6"/>
                </svg>
              </span>
            </button>
          )}

            {/* 🔹 НОВАЯ КНОПКА: Техподдержка (только для админов) */}
{user.role === 'admin' && (
  <button onClick={() => { setPreviousView('MORE'); setCurrentView('ADMIN_SUPPORT'); }}
          className="w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 p-4 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-700">
      <div className="flex items-center gap-3">
          <div className="bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 p-2 rounded-lg">{ICONS.Chat}</div>
          <span className="font-semibold text-slate-800 dark:text-white">Техподдержка</span>
      </div>
      <div className="flex items-center gap-2">
          {supportUnreadCount > 0 && (
              <span className="bg-red-500 text-white text-xs font-bold rounded-full min-w-[20px] h-5 px-1.5 flex items-center justify-center">
                  {supportUnreadCount > 9 ? '9+' : supportUnreadCount}
              </span>
          )}
          <span className="text-slate-400 dark:text-slate-500">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="9 18 15 12 9 6"/>
              </svg>
          </span>
      </div>
  </button>
)}
{/* Кнопка Техподдержка */}
{user.role === 'manager' && (
<button
  onClick={() => {
    loadSupportUnreadCount(user); // Принудительное обновление
    setShowSupportChat(true);
  }}
  className="w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 p-4 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-700 relative"
>
  <div className="flex items-center gap-3">
    <div className="bg-indigo-100 dark:bg-indigo-900/30 p-2 rounded-full text-indigo-600 dark:text-indigo-400">
      {ICONS.Chat}
    </div>
    <span className="font-semibold text-slate-700 dark:text-slate-300">Техподдержка</span>
  </div>

  {/* 🔴 Счётчик непрочитанных */}
  {supportUnreadCount > 0 && (
    <span className="bg-red-500 text-white text-xs font-bold rounded-full min-w-[20px] h-5 px-1.5 flex items-center justify-center">
      {supportUnreadCount > 9 ? '9+' : supportUnreadCount}
    </span>
  )}
</button>)}

          {/* 🎁 Пригласить друга — только владельцам аккаунта: сотрудники и инвесторы
              приглашать не могут, у них нет своей подписки */}
          {user?.role === 'manager' && (
          <button onClick={() => { setPreviousView('MORE'); setCurrentView('REFERRAL'); }}
                  className="w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 p-4 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-700">
            <div className="flex items-center gap-3">
              <div className="bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 p-2 rounded-lg">{ICONS.Star}</div>
              <div className="text-left">
                <span className="font-semibold text-slate-800 dark:text-white block">Пригласить друга</span>
                <span className="text-xs text-slate-500 dark:text-slate-400">+10 дней подписки за каждого</span>
              </div>
            </div>
            <span className="text-slate-400 dark:text-slate-500">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="9 18 15 12 9 6"/>
              </svg>
            </span>
          </button>)}

          {/* Настройки */}
          <button onClick={() => { setPreviousView('MORE'); setCurrentView('SETTINGS'); }}
                  className="w-full bg-white dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 p-4 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-700">
            <div className="flex items-center gap-3">
              <div className="bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 p-2 rounded-lg">{ICONS.Settings}</div>
              <span className="font-semibold text-slate-800 dark:text-white">Настройки</span>
            </div>
            <span className="text-slate-400 dark:text-slate-500">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="9 18 15 12 9 6"/>
              </svg>
            </span>
          </button>
        </div>


      </div>
    )}

           {/* === МОДАЛЬНОЕ ОКНО: ПОДТВЕРЖДЕНИЕ УДАЛЕНИЯ КЛИЕНТА === */}
{showDeleteConfirm && (
  <div
    className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-fade-in"
    onClick={() => setShowDeleteConfirm(null)}
  >
    <div
      className="bg-white dark:bg-slate-800 w-full max-w-sm p-6 rounded-2xl shadow-2xl animate-scale-in"
      onClick={e => e.stopPropagation()}
    >
      {/* 🔴 Иконка предупреждения */}
      <div className="w-16 h-16 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-full flex items-center justify-center mx-auto mb-4 shadow-sm">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
          <line x1="12" y1="9" x2="12" y2="13"/>
          <line x1="12" y1="17" x2="12.01" y2="17"/>
        </svg>
      </div>

      {/* 🔹 Заголовок */}
      <h3 className="text-lg font-bold text-slate-800 dark:text-white text-center mb-2">
        Удалить клиента?
      </h3>

      {/* 🔹 Текст предупреждения */}
      <p className="text-center text-slate-500 dark:text-slate-400 mb-6 text-sm leading-relaxed">
        Это действие <strong className="text-slate-700 dark:text-slate-300">нельзя отменить</strong>.<br/>
        Все данные клиента будут удалены безвозвратно.
      </p>

      {/* 🔹 Кнопки действий */}
      <div className="flex gap-3">
        <button
          onClick={() => setShowDeleteConfirm(null)}
          className="flex-1 py-3 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-bold hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors focus:outline-none focus:ring-2 focus:ring-slate-300"
        >
          Отмена
        </button>
        <button
          onClick={confirmDeleteCustomer}
          className="flex-1 py-3 bg-red-600 text-white rounded-xl font-bold hover:bg-red-700 transition-colors shadow-lg shadow-red-200 dark:shadow-red-900/30 focus:outline-none focus:ring-2 focus:ring-red-300"
        >
          Да, удалить
        </button>
      </div>
    </div>
  </div>
)}

{/* 🎁 Поздравление с реферальной наградой */}
{referralBonus && (
  <div className="fixed inset-0 z-[300] flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm animate-fade-in">
    <div className="bg-white dark:bg-slate-800 w-full max-w-sm rounded-3xl shadow-2xl p-7 text-center space-y-5 animate-dialog-in">
      <SuccessCheck size={84} />

      <div className="animate-stage-in" style={{ animationDelay: '0.55s' }}>
        <h3 className="text-2xl font-bold text-slate-800 dark:text-white">Спасибо за приглашение!</h3>
        <p className="text-slate-500 dark:text-slate-400 text-sm mt-1">
          {referralBonus.count === 1
            ? 'Приглашённый вами пользователь оплатил подписку'
            : `Приглашённые вами пользователи (${referralBonus.count}) оплатили подписку`}
        </p>

        <div className="mt-5 bg-gradient-to-br from-emerald-500 to-green-500 rounded-2xl py-5 text-white">
          <p className="text-4xl font-bold">+{referralBonus.days}</p>
          <p className="text-emerald-50 text-sm mt-0.5">
            {referralBonus.days % 10 === 1 && referralBonus.days % 100 !== 11 ? 'день' :
             [2,3,4].includes(referralBonus.days % 10) && ![12,13,14].includes(referralBonus.days % 100) ? 'дня' : 'дней'}
            {' '}подписки уже начислено
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-2 animate-stage-in" style={{ animationDelay: '0.7s' }}>
        <button
          onClick={async () => {
            setReferralBonus(null);
            try { await api.markReferralPendingSeen(); } catch { /* повторим при следующем входе */ }
            setPreviousView('MORE');
            setCurrentView('REFERRAL');
          }}
          className="btn-press w-full py-3.5 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700"
        >
          Пригласить ещё
        </button>
        <button
          onClick={async () => {
            setReferralBonus(null);
            try { await api.markReferralPendingSeen(); } catch { /* повторим при следующем входе */ }
          }}
          className="w-full py-2.5 text-slate-400 dark:text-slate-500 text-sm font-medium hover:text-slate-600 dark:hover:text-slate-300"
        >
          Закрыть
        </button>
      </div>
    </div>
  </div>
)}

{paymentReturnStatus && (
  <div
    className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in"
    onClick={() => paymentReturnStatus !== 'checking' && setPaymentReturnStatus(null)}
  >
    <div
      className="bg-white dark:bg-slate-800 w-full max-w-md rounded-2xl shadow-2xl p-6 space-y-5 animate-scale-in text-center"
      onClick={e => e.stopPropagation()}
    >
      {paymentReturnStatus === 'checking' && (
        <>
          <div className="w-16 h-16 bg-indigo-100 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 rounded-full flex items-center justify-center mx-auto">
            <svg className="animate-spin h-8 w-8" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none"/>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
            </svg>
          </div>
          <div className="space-y-2">
            <h3 className="text-xl font-bold text-slate-800 dark:text-white">Проверяем оплату…</h3>
            <p className="text-slate-500 dark:text-slate-400 text-sm">
              Платёжная система подтверждает операцию — это займёт до минуты.
            </p>
          </div>
        </>
      )}

      {paymentReturnStatus === 'success' && (
        <>
          <div className="w-16 h-16 bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 rounded-full flex items-center justify-center mx-auto text-3xl">
            🎉
          </div>
          <div className="space-y-2">
            <h3 className="text-xl font-bold text-slate-800 dark:text-white">Оплата прошла успешно!</h3>
            <p className="text-slate-500 dark:text-slate-400 text-sm">
              {user?.subscription
                ? `Тариф "${{ TRIAL: 'Пробный', START: 'Старт', STANDARD: 'Стандарт', BUSINESS: 'Бизнес', BUSINESS_PRO: 'Бизнес Pro' }[user.subscription.plan] || user.subscription.plan}" активирован до ${new Date(user.subscription.expiresAt).toLocaleDateString('ru-RU')}.`
                : 'Ваш тариф обновлён.'}
            </p>
          </div>
          <button
            onClick={() => setPaymentReturnStatus(null)}
            className="w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-semibold shadow-lg shadow-indigo-200 dark:shadow-indigo-900/30 transition-all hover:scale-105 active:scale-95"
          >
            Отлично
          </button>
        </>
      )}

      {paymentReturnStatus === 'timeout' && (
        <>
          <div className="w-16 h-16 bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 rounded-full flex items-center justify-center mx-auto text-3xl">
            ⏳
          </div>
          <div className="space-y-2">
            <h3 className="text-xl font-bold text-slate-800 dark:text-white">Платёж обрабатывается</h3>
            <p className="text-slate-500 dark:text-slate-400 text-sm">
              Оплата принята, но подтверждение от платёжной системы ещё не пришло. Обычно это занимает пару минут —
              тариф обновится автоматически, либо проверьте ещё раз.
            </p>
          </div>
          <div className="flex gap-3 pt-1">
            <button
              onClick={() => setPaymentReturnStatus(null)}
              className="flex-1 py-3 bg-slate-100 dark:bg-slate-700 rounded-xl font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors"
            >
              Закрыть
            </button>
            <button
              onClick={checkPaymentReturn}
              className="flex-1 py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-semibold shadow-lg shadow-indigo-200 dark:shadow-indigo-900/30 transition-all"
            >
              Проверить снова
            </button>
          </div>
        </>
      )}
    </div>
  </div>
)}


           {/* === МОДАЛЬНОЕ ОКНО: НЕЛЬЗЯ УДАЛИТЬ (ЕСТЬ ДОГОВОРЫ) === */}
           {showBlockedDeleteModal && (
               <div
                   className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-fade-in"
                   onClick={() => setShowBlockedDeleteModal(null)}
               >
                   <div
                       className="bg-white dark:bg-slate-800 w-full max-w-sm p-6 rounded-2xl shadow-2xl animate-scale-in"
      onClick={e => e.stopPropagation()}
    >
      {/* 🔴 Иконка предупреждения */}
      <div className="w-16 h-16 bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 rounded-full flex items-center justify-center mx-auto mb-4 shadow-sm">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10"/>
          <line x1="12" y1="8" x2="12" y2="12"/>
          <line x1="12" y1="16" x2="12.01" y2="16"/>
        </svg>
      </div>

      {/* 🔹 Заголовок */}
      <h3 className="text-lg font-bold text-slate-800 dark:text-white text-center mb-1">
        Невозможно удалить
      </h3>
      <p className="text-center text-slate-500 dark:text-slate-400 mb-4 text-sm">
        У клиента <strong>{showBlockedDeleteModal.customerName}</strong> есть активные договоры
      </p>

      {/* 🔹 Список договоров */}
      <div className="bg-slate-50 dark:bg-slate-700/50 rounded-xl p-4 mb-6 max-h-48 overflow-y-auto">
        <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2 uppercase">
          Привязанные договоры ({showBlockedDeleteModal.contracts.length})
        </p>
        <ul className="space-y-2">
          {showBlockedDeleteModal.contracts.map(contract => (
            <li
              key={contract.id}
              className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 px-3 py-2 rounded-lg border border-slate-100 dark:border-slate-700"
            >
              <span className="text-slate-400 dark:text-slate-500 flex-shrink-0">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                  <polyline points="14 2 14 8 20 8"/>
                </svg>
              </span>
              <span className="truncate">{contract.productName}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* 🔹 Текст инструкции */}
      <p className="text-center text-slate-500 dark:text-slate-400 text-sm mb-6">
        Сначала удалите привязанные договоры.
      </p>

      {/* 🔹 Кнопки действий */}
      <div className="flex gap-3">
        <button
          onClick={() => {
            setShowBlockedDeleteModal(null);
            // 🔹 Переход к клиенту → вкладка рассрочек
            setSelectedCustomerId(showBlockedDeleteModal.customerId);
            setCurrentView('CUSTOMER_DETAILS');
          }}
          className="flex-1 py-3 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl font-bold hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors"
        >
          Перейти к договорам
        </button>
        <button
          onClick={() => setShowBlockedDeleteModal(null)}
          className="flex-1 py-3 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-colors shadow-lg shadow-indigo-200 dark:shadow-indigo-900/30"
        >
          Понятно
        </button>
      </div>
    </div>
  </div>
)}

{/* 🔹 Модал уведомлений */}
{showNotification && notificationData && (
  <NotificationModal
    isOpen={showNotification}
    onClose={() => setShowNotification(false)}
    title={notificationData.title}
    message={notificationData.message}
    type={notificationData.type}
    actionLabel={notificationData.actionLabel}
    onAction={notificationData.onAction}
    cancelLabel={notificationData.cancelLabel}
  />
)}











{showReleaseNotes && <ReleaseNotesSheet onClose={dismissReleaseNotes} onOpenCustomers={()=>{setCustomersSubView('LIST');setCurrentView('CUSTOMERS');}} />}










    {reasonRequest&&<ReasonSheet request={reasonRequest} onClose={()=>setReasonRequest(null)}/>}
    {customerRecordDraft&&customerRecordDraft.session===sessionOwnerId()&&customers.some(c=>c.id===customerRecordDraft.customerId)&&<Suspense fallback={null}><CustomerRecordSheet contracts={sales.filter(s=>s.customerId===customerRecordDraft.customerId&&s.type==='INSTALLMENT'&&s.status==='ACTIVE'&&s.remainingAmount>0)} key={customerRecordDraft.id} customer={customers.find(c=>c.id===customerRecordDraft.customerId)!} sale={sales.find(s=>s.id===customerRecordDraft.saleId)} onClose={()=>setCustomerRecordDraft(null)} onSave={handleSaveCustomerRecord}/></Suspense>}
  </Layout>
);


};

// Привязка аккаунта должна работать и при уже выполненном входе. Не запускаем
// здесь загрузку и синхронизацию приложения: они могут подменить экран согласия.
const App: React.FC = () => {
  const pathname = window.location.pathname;
  if (/^\/oauth\/authorize\/?$/.test(pathname)) {
    return <Suspense fallback={null}><OAuthConsent /></Suspense>;
  }
  // Документы открываются и для вошедших пользователей, без загрузки их учёта.
  const publicDoc = PUBLIC_LEGAL_ROUTES[pathname.replace(/\/+$/, '') || '/'];
  if (publicDoc) return <Suspense fallback={null}><LegalPublic doc={publicDoc} /></Suspense>;
  return <MainApp />;
};

export default App;
