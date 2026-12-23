import {canEmployee} from '../shared/employeeAccess';

import { haptics } from '../src/haptics';
import Sheet from './Sheet';
import { rootScroller, rootScrollTop } from '../src/rootScroll';
import React, { useState, useMemo, useEffect, useRef, useLayoutEffect, useCallback } from 'react';
import ModalPortal from './ModalPortal';
import NavIcon from './NavIcons';
import PullToRefresh from './PullToRefresh';
import SyncStatus, { type SyncStatusData } from './SyncStatus';
import { ViewState, Sale, AppSettings, Customer, User, Investor, SubscriptionPlan } from '../types';
import { ICONS, APP_NAME, THEMES } from '../constants';
import { DEFAULT_APP_SETTINGS } from '../src/appSettings';
import { calculateSaleOverdue } from '../src/utils';
import { scrollFrontToTop } from '../src/scrollToTop';

interface LayoutProps {
  children: React.ReactNode;
  /** Обновление потягиванием вниз. Без него жест просто не появится. */
  onPullRefresh?: () => Promise<void> | void;
  currentView: ViewState;
  setView: (view: ViewState) => void;
  onAction: (action: string) => void;
  onContractTabChange?: (tab: 'ALL' | 'ACTIVE' | 'OVERDUE' | 'ARCHIVE') => void;
  sales?: Sale[];
  appSettings: AppSettings;
  customers: Customer[];
  user: User | null;
  activeInvestor?: Investor | null;
  onNavigateToProfile: () => void;
  onGoToCustomers?: () => void;
  isOnline?: boolean;
  isSyncing?: boolean;
  /** Что ещё не уехало на сервер. Пусто — значка нет. */
  syncStatus?: SyncStatusData;
  onRetrySync?: () => Promise<void> | void;
  /** Когда данные последний раз доехали с сервера — для подсказки кнопки */
  lastSyncedAt?: number | null;
  onDiscardSyncItem?: (id: string) => Promise<void> | void;
  supportButton?: React.ReactNode;
  supportUnreadCount?: number;
  unreadNotifCount?: number;
  onOpenNotifications?: () => void;
  showNotificationsBell?: boolean;
  /** Сквозной поиск: приходит готовым из App, чтобы шапка не знала о данных */
  search?: React.ReactNode;
  searchSidebar?: React.ReactNode;
  showTasks?: boolean;
  showWatchlist?: boolean;
  showEmployees?: boolean;
  showSuppliers?: boolean;
  /** Магазин включён в настройках И разрешён тарифом. Решение принимает App. */
  showShop?: boolean;
  /** Касса вынесена на главный экран — в меню действий она уже лишняя */
  showShopTab?: boolean;
}

const PLAN_NAMES: Record<SubscriptionPlan, string> = {
    'TRIAL': 'Пробный',
    'START': 'Старт',
    'STANDARD': 'Стандарт',
    'BUSINESS': 'Бизнес',
    'BUSINESS_PRO': 'Бизнес Pro'
};

// Длительность переезда капли к новой вкладке — совпадает с nav-pill-travel в index.css
const TRAVEL_MS = 910;

const Layout: React.FC<LayoutProps> = ({
  children,
  currentView,
  setView,
  onAction,
  onContractTabChange,
  sales = [],
  appSettings,
  customers,
  user,
  activeInvestor,
  onNavigateToProfile,
  onGoToCustomers,
  isOnline = true,
  isSyncing = false,
  syncStatus,
  onRetrySync,
  lastSyncedAt,
  onDiscardSyncItem,
  supportButton, // 🔹 Добавили сюда
  onPullRefresh,
  supportUnreadCount = 0,
  unreadNotifCount = 0,
  onOpenNotifications,
  showNotificationsBell = false,
  search,
  searchSidebar,
  showTasks = false,
  showWatchlist = false,
  showEmployees = false,
  showSuppliers = false,
  showShop = false,
  showShopTab = false,
}) => {
  /**
   * Обновление по кнопке — десктопная замена жеста «потянуть вниз».
   *
   * На широком экране тянуть нечем: жест построен на касаниях. Без кнопки
   * человек тянется к F5, а это полная перезагрузка — заново качается бандл,
   * приложение переинициализируется, теряется место прокрутки. Здесь тот же
   * путь, что у жеста: очередь уходит, свежие данные приезжают, страница
   * остаётся на месте.
   */
  const [manualRefreshing, setManualRefreshing] = useState(false);
  // iPhone: касание строки состояния (часы) — в начало экрана. Событие шлёт
  // @capacitor/status-bar; в браузере и на Android его просто нет.
  useEffect(() => {
    window.addEventListener('statusTap', scrollFrontToTop);
    return () => window.removeEventListener('statusTap', scrollFrontToTop);
  }, []);
  const refreshing = manualRefreshing || isSyncing;
  const refreshTitle = refreshing ? 'Обновление данных…' : lastSyncedAt
    ? `Обновить данные. Последнее обновление: ${new Date(lastSyncedAt).toLocaleString('ru-RU', {
        day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
      })}`
    : 'Обновить данные';

  const runManualRefresh = async () => {
    if (!onPullRefresh || manualRefreshing) return;
    setManualRefreshing(true);
    try {
      await onPullRefresh();
    } finally {
      setManualRefreshing(false);
    }
  };

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isMenuClosing, setIsMenuClosing] = useState(false);
  const [expandedMenu, setExpandedMenu] = useState<string | null>(null);

  const isInvestor = user?.role === 'investor';

  // 🫧 Стеклянная капсула активного раздела в нижней навигации.
  // Положение считаем по реальным размерам кнопок: разделы разной ширины,
  // между группами стоит круглая кнопка «+», и захардкодить координаты нельзя.
  const navRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [pill, setPill] = useState<{ x: number; w: number; h: number; y: number } | null>(null);
  const [pillMoving, setPillMoving] = useState(false);
  // Видимость отдельно от геометрии: на экранах вне навигации (операции, отчёты,
  // создание договора) активного раздела нет. Если в этот момент убрать капсулу
  // из разметки, при возврате она появится рывком в новом месте. Поэтому она
  // остаётся на последней позиции и просто гаснет — возвращаясь, доезжает плавно.
  const [pillVisible, setPillVisible] = useState(false);

  // Какой раздел считать активным — те же условия, что подсвечивают иконки
  const activeTab = useMemo(() => {
    if (currentView === 'DASHBOARD') return 'dashboard';
    if (currentView === 'CASH_REGISTER') return 'cash';
    if (currentView === 'CUSTOMERS' || currentView === 'CUSTOMER_DETAILS') return 'customers';
    if (['MORE', 'PROFILE', 'CONTRACTS', 'INVESTORS', 'EMPLOYEES', 'SETTINGS', 'CONTRACT_SETTINGS', 'INTEGRATIONS',
         'SUPPLIERS', 'SUPPLIER_DETAILS', 'TARIFFS', 'ADMIN_PANEL', 'CLIENT_WATCHLIST', 'HELP'].includes(currentView)) return 'more';
    return null;
  }, [currentView]);

  // Геометрия капсулы для конкретного раздела. Вынесено из эффекта: то же самое
  // нужно посчитать в момент, когда палец отпускает капсулу, — там ждать
  // перерисовки нельзя, иначе она уедет домой и только потом к цели.
  const measureTab = useCallback((id: string | null) => {
    const nav = navRef.current;
    const btn = id ? tabRefs.current[id] : null;
    if (!nav || !btn) return null;
    const n = nav.getBoundingClientRect();
    const b = btn.getBoundingClientRect();
    // Небольшой отступ по вертикали: без него капсула упирается в края острова
    // и выглядит втиснутой. По горизонтали, наоборот, чуть шире кнопки —
    // так она читается как отдельный элемент, а не обводка текста.
    const padY = 0;
    const padX = 7;
    return {
      x: b.left - n.left - padX,
      y: b.top - n.top + padY,
      w: b.width + padX * 2,
      h: b.height - padY * 2,
    };
  }, []);

  // useLayoutEffect, а не useEffect: считаем до отрисовки, иначе капсула
  // на мгновение появляется в старом месте и дёргается.
  useLayoutEffect(() => {
    const measure = () => {
      const nav = navRef.current;
      const geom = measureTab(activeTab);
      if (!nav || !geom) { setPillVisible(false); return; }
      // На первом кадре подписи ещё набраны запасным шрифтом, а иконки не
      // разложены — кнопка тогда шире и выше настоящей, и капсула застревала
      // раскоряченной поверх острова до самой перезагрузки. Отбрасываем такие
      // замеры: настоящий придёт с ResizeObserver, как только вёрстка устоится.
      const navW = nav.getBoundingClientRect().width;
      const plausible = navW > 0 && geom.h > 16 && geom.w > 24 && geom.w < navW * 0.6;
      if (!plausible) { setPillVisible(false); return; }
      setPill(geom);
      setPillVisible(true);
    };
    measure();

    // Кнопка меняет размер, когда подгружается шрифт подписи и раскладываются
    // иконки — событий об этом нет, поэтому следим за размерами напрямую.
    const nav = navRef.current;
    const btn = activeTab ? tabRefs.current[activeTab] : null;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro && nav) ro.observe(nav);
    if (ro && btn) ro.observe(btn);

    const raf = requestAnimationFrame(measure);
    // Подстраховка для браузеров без ResizeObserver и на случай позднего swap шрифта
    document.fonts?.ready.then(measure).catch(() => {});

    // Пересчёт при повороте экрана и смене размеров панели
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
    };
  }, [activeTab, isInvestor, measureTab]);

  // Переезд капли к новой вкладке (nav-glass-pill--travel): раздувается в
  // линзу, плывёт, вытягиваясь по ходу, и оседает на месте. Раньше она
  // перескакивала за полсекунды твёрдой плашкой — переход читался рывком.
  // После перетаскивания переезда нет: капля уже под пальцем, она просто
  // оседает (nav-glass-pill--settle).
  const justDragged = useRef(false);
  const travelTimer = useRef<number | undefined>(undefined);
  const startTravel = useCallback(() => {
    window.clearTimeout(travelTimer.current);
    setPillMoving(true);
    travelTimer.current = window.setTimeout(() => setPillMoving(false), TRAVEL_MS);
  }, []);
  const prevTab = useRef(activeTab);
  useEffect(() => {
    const from = prevTab.current;
    prevTab.current = activeTab;
    if (!activeTab || !from || from === activeTab) return;
    if (justDragged.current) return;
    startTravel();
  }, [activeTab, startTravel]);
  useEffect(() => () => window.clearTimeout(travelTimer.current), []);

  const investorPermissions = activeInvestor?.permissions;
  const [showInvestorMobileMenu, setShowInvestorMobileMenu] = useState(false);

  // ─── Перетаскивание капсулы ────────────────────────────────────────────────
  // Капсулу можно зажать и вести пальцем: она следует за ним, по пути
  // подсвечивая раздел, над которым находится, а на отпускании доезжает до
  // ближайшего и открывает его.
  const [dragPos, setDragPos] = useState<number | null>(null);   // абсолютный x во время перетаскивания
  // Отдельно от dragging: капсула отзывается на само касание, ещё до того как
  // палец сдвинулся дальше порога и жест стал перетаскиванием.
  const [pressed, setPressed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dragTab, setDragTab] = useState<string | null>(null);
  const dragTabRef = useRef<string | null>(null);
  // active=false, пока палец не сдвинулся дальше порога: до этого жест ещё
  // может оказаться обычным нажатием, и перехватывать его нельзя.
  // pressTab — вкладка, на которую нажали мимо капли: капля перепрыгивает под палец
  const dragRef = useRef<{ id: number; startX: number; startY: number; baseX: number; active: boolean; pressTab: string | null } | null>(null);
  // Растяжение капли от скорости пальца (px/мс со знаком), как у жидкости: чем
  // быстрее ведут, тем сильнее она вытягивается по ходу и сплющивается.
  const [stretch, setStretch] = useState(0);
  const velRef = useRef({ x: 0, t: 0 });
  const relaxTimer = useRef<number | undefined>(undefined);
  // Плавное оседание после отпускания (nav-glass-pill--settle)
  const [settling, setSettling] = useState(false);
  // После перетаскивания браузер всё равно шлёт click по кнопке под пальцем —
  // его надо проглотить, иначе переход случится дважды.
  const suppressClick = useRef(false);

  const TAB_ORDER = ['dashboard', 'cash', 'customers', 'more'];
  const visibleTabs = () => TAB_ORDER.filter(id => tabRefs.current[id]);

  // Нажатие на уже открытую вкладку — как в iOS: страница плавно уезжает наверх.
  // Уже наверху — событие finuchet:tab-reselect (страница может сбросить поиск).
  const ROOT_VIEW: Record<string, ViewState> = { dashboard: 'DASHBOARD', cash: 'CASH_REGISTER', customers: 'CUSTOMERS', more: 'MORE' };
  const tapTab = (id: string, go: () => void) => {
    haptics.selection();
    if (currentView !== ROOT_VIEW[id]) { go(); return; }
    if (rootScrollTop() > 4) {
      const el = rootScroller();
      (el || window).scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      window.dispatchEvent(new CustomEvent('finuchet:tab-reselect', { detail: id }));
    }
  };

  const goToTab = (id: string) => {
    if (id === 'dashboard') return setView('DASHBOARD');
    if (id === 'cash') return setView('CASH_REGISTER');
    if (id === 'customers') return onGoToCustomers ? onGoToCustomers() : setView('CUSTOMERS');
    if (id === 'more') return isInvestor ? setShowInvestorMobileMenu(true) : setView('MORE');
  };

  // Раздел, чей центр ближе всего к центру капсулы
  const nearestTab = (x: number, w: number) => {
    const center = x + w / 2;
    let best: string | null = null;
    let bestDist = Infinity;
    for (const id of visibleTabs()) {
      const g = measureTab(id);
      if (!g) continue;
      const d = Math.abs(center - (g.x + g.w / 2));
      if (d < bestDist) { bestDist = d; best = id; }
    }
    return best;
  };

  // Слушаем на окне, а не на панели: палец нередко отпускают, уже уведя его с
  // острова, и события panel'ю не достаётся — капсула так и осталась бы крупной.
  useEffect(() => {
    if (!pressed) return;
    const release = () => setPressed(false);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, [pressed]);

  const handleNavPointerDown = (e: React.PointerEvent) => {
    if (!pill || !pillVisible || e.pointerType === 'mouse' && e.button !== 0) return;
    const nav = navRef.current;
    if (!nav) return;
    const n = nav.getBoundingClientRect();
    const lx = e.clientX - n.left;
    const ly = e.clientY - n.top;
    // Зона захвата чуть шире самой капсулы — в неё труднее не попасть пальцем
    const grab = 10;
    const inPill = lx >= pill.x - grab && lx <= pill.x + pill.w + grab
                && ly >= pill.y - grab && ly <= pill.y + pill.h + grab;
    let baseX = pill.x;
    let pressTab: string | null = null;
    if (!inPill) {
      // Нажали на другую вкладку. Капля пока стоит — подсвечиваем только
      // иконку, куда перейдём; сам переезд начнётся на отпускании и пойдёт
      // плавно (startTravel). Если палец поведут, капля встанет под него.
      pressTab = visibleTabs().find(id => {
        const g = measureTab(id);
        return !!g && lx >= g.x && lx <= g.x + g.w && ly >= g.y - grab && ly <= g.y + g.h + grab;
      }) || null;
      if (!pressTab) return;
      baseX = lx - pill.w / 2;
      dragTabRef.current = pressTab;
      setDragTab(pressTab);
    } else {
      setPressed(true);
    }
    velRef.current = { x: e.clientX, t: performance.now() };
    dragRef.current = { id: e.pointerId, startX: e.clientX, startY: e.clientY, baseX, active: false, pressTab };
    // Захват пальца здесь не ставим: с ним click уходил бы панели, а не кнопке
    // вкладки, и нажатие не переключало бы раздел. Касание пальцем браузер и
    // так закрепляет за элементом, где оно началось; явный захват — с началом
    // перетаскивания, ниже.
  };

  // Жест оказался не нашим (повели вверх — это прокрутка): капля возвращается домой
  const cancelPress = () => {
    dragRef.current = null;
    setPressed(false);
    setDragPos(null);
    setDragTab(null);
    dragTabRef.current = null;
    setStretch(0);
  };

  const handleNavPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId || !pill) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.active) {
      // Ещё не тянут — это обычное нажатие. Вертикаль не считаем: раньше
      // небольшой сдвиг пальца вверх-вниз обрывал жест, и капля «слетала из рук».
      if (Math.abs(dx) < 6) return;
      void dy;
      d.active = true;
      setDragging(true);
      setPressed(true);
      try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* палец уже отпущен */ }
    }
    const tabs = visibleTabs();
    const first = measureTab(tabs[0]);
    const last = measureTab(tabs[tabs.length - 1]);
    let x = d.baseX + dx;
    // За крайними разделами капсула не останавливается намертво, а идёт с
    // сопротивлением — так понятно, что дальше двигать некуда.
    if (first && x < first.x) x = first.x - (first.x - x) * 0.3;
    if (last && x > last.x) x = last.x + (x - last.x) * 0.3;
    setDragPos(x);

    // Скорость пальца → растяжение. Сглаживаем, чтобы капля не дрожала от
    // неровных событий, и отпускаем к нулю, как только палец замер.
    const now = performance.now();
    const v = (e.clientX - velRef.current.x) / Math.max(1, now - velRef.current.t);
    velRef.current = { x: e.clientX, t: now };
    setStretch(prev => prev * 0.55 + Math.max(-2.5, Math.min(2.5, v)) * 0.45);
    window.clearTimeout(relaxTimer.current);
    relaxTimer.current = window.setTimeout(() => setStretch(0), 90);

    const near = nearestTab(x, pill.w);
    if (near !== dragTabRef.current) {
      dragTabRef.current = near;
      setDragTab(near);
      // Короткий отклик на пересечении раздела — как у нативных переключателей
      haptics.selection();
    }
  };

  const endDrag = (commit: boolean) => {
    const d = dragRef.current;
    const target = commit ? dragTabRef.current : null;   // читаем до сброса
    dragRef.current = null;
    const wasActive = !!d?.active;
    window.clearTimeout(relaxTimer.current);
    setStretch(0);
    if (!wasActive && commit && d?.pressTab && d.pressTab !== activeTab && !(isInvestor && d.pressTab === 'more')) {
      // Простое нажатие на другую вкладку: капля плывёт к ней сразу, на
      // отпускании, — переход раздела сделает сама кнопка.
      const geom = measureTab(d.pressTab);
      if (geom) { setPill(geom); startTravel(); }
    }
    if (wasActive) {
      justDragged.current = true;
      window.setTimeout(() => { justDragged.current = false; }, 300);
    }
    setDragPos(null);
    setDragging(false);
    setDragTab(null);
    dragTabRef.current = null;
    if (!wasActive) return;                 // палец не сдвинулся — обычное нажатие, кнопка отработает сама
    suppressClick.current = true;
    window.setTimeout(() => { suppressClick.current = false; }, 400);
    if (!target || target === activeTab) return;
    // Инвестору «Профиль» открывает лист, а не раздел: активная вкладка не
    // меняется, поэтому капсулу оставляем ехать домой.
    const willActivate = !(isInvestor && target === 'more');
    if (willActivate) {
      const geom = measureTab(target);
      if (geom) setPill(geom);              // ставим цель сразу, иначе капсула сначала вернётся к старой
    }
    goToTab(target);
  };

  const handleNavPointerUp = (e: React.PointerEvent) => {
    if (dragRef.current && dragRef.current.id !== e.pointerId) return;
    endDrag(true);
  };

  const handleNavPointerCancel = () => endDrag(false);

  const handleNavClickCapture = (e: React.MouseEvent) => {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  // Во время перетаскивания подсвечен раздел под капсулой, а не открытый
  const tabActive = (id: string) => (dragTab ?? activeTab) === id;

  // Пока палец на капле, вкладка под ней увеличена — как под линзой. При
  // переезде иконка идёт по тому же расписанию, что капля (nav-tab-travel):
  // иначе она оставалась крупной весь переезд и не успевала осесть вместе с ней.
  const lensHeld = pressed || dragging;
  const tabLens = (id: string) =>
    `nav-tab ${
      !tabActive(id) ? '' : lensHeld ? 'scale-[1.12]' : pillMoving ? 'nav-tab-travel' : ''
    }`;

  // Отпустили — капля плавно сдувается (nav-glass-pill--settle)
  const wasHeld = useRef(false);
  useEffect(() => {
    if (lensHeld) { wasHeld.current = true; setSettling(false); return; }
    if (!wasHeld.current) return;
    wasHeld.current = false;
    setSettling(true);
    const timer = window.setTimeout(() => setSettling(false), 620);
    return () => window.clearTimeout(timer);
  }, [lensHeld]);

  // Размер капли: на касании она раздувается и выходит за края острова, в
  // движении вытягивается по ходу пальца и сплющивается по высоте.
  const pull = Math.min(Math.abs(stretch) * 0.22, 0.32);
  const pillScale = lensHeld
    ? `scale(${(1.3 * (1 + pull)).toFixed(3)}, ${(1.42 * (1 - pull * 0.45)).toFixed(3)})`
    : 'scale(1, 1)';


  // Apply Theme
  useEffect(() => {
      const themeKey = appSettings.theme ?? DEFAULT_APP_SETTINGS.theme;
      const theme = THEMES[themeKey];

      if (theme) {
          const root = document.documentElement;
          // Apply Primary Colors
          Object.entries(theme.primary).forEach(([shade, value]) => {
              root.style.setProperty(`--color-primary-${shade}`, value);
          });
          // Apply Secondary Colors
          Object.entries(theme.secondary).forEach(([shade, value]) => {
              root.style.setProperty(`--color-secondary-${shade}`, value);
          });
      }
  }, [appSettings.theme]);

  // Subscription Calc
  const subStatus = useMemo(() => {
      if (!user?.subscription) return { daysLeft: 0, planName: 'Пробный', expired: true, isWarning: true };

      const now = new Date();
      const expires = new Date(user.subscription.expiresAt);
      const diffTime = expires.getTime() - now.getTime();
      const daysLeft = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      return {
          daysLeft,
          planName: PLAN_NAMES[user.subscription.plan] || user.subscription.plan,
          expired: diffTime < 0,
          isWarning: daysLeft <= 3 && daysLeft >= 0
      };
  }, [user]);

  // Calculate counts for badges
  // В компоненте Layout замени counts на эту версию:
const counts = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let active = 0;
    let overdue = 0;
    let archive = 0;

    const customerIdSet = new Set(customers.map(c => c.id));
    const actualSales = sales.filter(sale => customerIdSet.has(sale.customerId));

    actualSales.forEach(sale => {
      // Архив: завершенные или полностью оплаченные
      if (sale.status === 'COMPLETED' || sale.remainingAmount === 0) {
        archive++;
        return;
      }

      if (calculateSaleOverdue(sale, today) > 0) {
        overdue++;
      } else {
        active++;
      }
    });

    return { all: actualSales.length, active, overdue, archive };
}, [sales, customers]);

  // Desktop Sidebar Items
  const allSidebarItems = [
    { id: 'TASKS' as const, label: 'Задачи', icon: ICONS.Tasks, visible: showTasks && !isInvestor },
    // На десктопе меню «+» нет, поэтому партнёрство живёт в боковом меню —
    // единственной постоянной навигации на широком экране.
    // Главная — самый частый переход, и держать её ниже разделов, куда заходят
    // раз в неделю, значило бы каждый раз искать её глазами.
    { id: 'DASHBOARD' as const, label: 'Главная', icon: ICONS.Dashboard, visible: true },
    // «Оформить» — не раздел, а действие, и самое частое из всех. Внутри
    // «Договоров», за раскрытием списка, до него было два клика — на то, ради
    // чего программу открывают.
    { id: 'CREATE_SALE' as const, label: 'Оформить', icon: ICONS.AddSmall, action: 'CREATE_SALE', visible: !isInvestor&&canEmployee(user,'createContract') },
    { id: 'PARTNER' as const, label: 'Бизнес-партнёр', icon: ICONS.Star, visible: !!user?.partnerPercent },
    // Склад — одним пунктом. Его журнал документов теперь внутри общей
    // «Истории» (Касса → История): деньги и товар на одном экране.
    { id: 'WAREHOUSE' as const, label: 'Склад', icon: ICONS.Archive, visible: showShop },
    {
      id: 'CASH_REGISTER' as const,
      label: 'Касса',
      icon: ICONS.Wallet,
      visible: !isInvestor,
      subItems: [
        { label: 'Счета', action: 'GOTO_CASH_REGISTER', icon: ICONS.Wallet },
        { label: 'Приход', action: 'INCOME', icon: ICONS.Income, visible:canEmployee(user,'collect') },
        { label: 'Расход', action: 'EXPENSE', icon: ICONS.Expense, visible:canEmployee(user,'expense') },
        // С магазином история — отдельный пункт «Журнал» (деньги и товар вместе), см. ниже
        { label: 'История', action: 'OPERATIONS', icon: ICONS.List, visible: !showShop },
      ]
    },
    {
      id: 'CONTRACTS' as const,
      label: 'Договоры',
      icon: ICONS.File,
      visible: !isInvestor || (isInvestor && !!investorPermissions?.canViewContracts),
      // Одним пунктом: внутри страницы выбор «все / активные / просроченные / архив».
      // Красное число — просроченные, чтобы сигнал не потерялся вместе с подпунктом.
      badge: counts.overdue,
      contractTab: 'ALL' as const,
    },
    // С магазином — один журнал: деньги и товар одной лентой (History.tsx).
    // Сразу после договоров: туда заглядывают так же часто, как в них.
    { id: 'OPERATIONS' as const, label: 'Журнал', icon: ICONS.List, visible: showShop && !isInvestor },
    {
        id: 'OPERATIONS' as const,
        label: 'История',
        icon: ICONS.List,
        visible: isInvestor && !!investorPermissions?.canViewHistory
    },
    { id: 'REPORTS' as const, label: 'Отчеты', icon: ICONS.Dashboard, visible: !isInvestor && canEmployee(user,'reports') },
    { id: 'CUSTOMERS' as const, label: 'Клиенты', icon: ICONS.Customers, visible: !isInvestor },
    { id: 'CLIENT_WATCHLIST' as const, label: 'Чёрный список', icon: ICONS.ShieldAlert, visible: showWatchlist },
    // Инвесторы — дело менеджера: сотруднику этот раздел не нужен
    { id: 'INVESTORS' as const, label: 'Инвесторы', icon: ICONS.Users, visible: !isInvestor && user?.role !== 'employee' },
    { id: 'EMPLOYEES' as const, label: 'Сотрудники', icon: ICONS.Employees, visible: !isInvestor && (user?.role === 'admin' || (user?.role === 'manager' && showEmployees)) },
    { id: 'SUPPLIERS' as const, label: 'Партнеры', icon: ICONS.Suppliers, visible: !isInvestor && (user?.role === 'admin' || (user?.role === 'manager' && showSuppliers)) },
    { id: 'TARIFFS' as const, label: 'Тарифы', icon: ICONS.Tariffs, visible: !isInvestor },
    { id: 'SETTINGS' as const, label: 'Настройки', icon: ICONS.Settings, visible: !isInvestor },
    { id: 'ADMIN_PANEL' as const, label: 'Админ панель', icon: ICONS.Crown, visible: user?.role === 'admin' },
  ];

  const sidebarItems = useMemo(() => {
      return allSidebarItems.filter(item => item.visible);
  }, [user, counts, isInvestor, investorPermissions]);

  const closeMenu = () => {
    setIsMenuClosing(true);
    setTimeout(() => {
      setIsMenuOpen(false);
      setIsMenuClosing(false);
    }, 260);
  };

  const handleFabClick = () => {
    if (isMenuOpen) closeMenu();
    else { setIsMenuOpen(true); setIsMenuClosing(false); }
  };


  const toggleMenu = (id: string) => {
    if (expandedMenu === id) {
      setExpandedMenu(null);
    } else {
      setExpandedMenu(id);
    }
  };

  const handleSubItemClick = (parentView: ViewState, subItem: any) => {
     if (subItem.action) {
         if (subItem.action === 'GOTO_CASH_REGISTER') {
             setView('CASH_REGISTER');
         } else if (subItem.action === 'GOTO_WAREHOUSE') {
             setView('WAREHOUSE');
         } else {
             onAction(subItem.action);
         }
     } else if (subItem.tab && onContractTabChange) {
         setView(parentView);
         onContractTabChange(subItem.tab);
     } else {
         setView(parentView);
     }
  };

  const handleMainItemClick = (item: any) => {
      // Пункт-действие открывает форму, а не раздел: раскрывать у него нечего,
      // и переход должен идти тем же путём, что из подпунктов.
      if (item.action) {
          onAction(item.action);
      } else if ('subItems' in item) {
          toggleMenu(item.id);
      } else {
          if (item.contractTab) onContractTabChange?.(item.contractTab);
          setView(item.id);
      }
  }

  // Render Sidebar Menu Item (Desktop Only)
  const renderMenuItem = (item: any) => {
    const hasSubItems = 'subItems' in item;
    const isExpanded = expandedMenu === item.id;
    const isActive = currentView === item.id || item.id==='SETTINGS'&&['CONTRACT_SETTINGS','INTEGRATIONS'].includes(currentView);

    // Filter subitems if visibility logic exists
    const visibleSubItems = hasSubItems ? item.subItems.filter((sub: any) => sub.visible !== false) : [];

    return (
        <div key={item.id} className="w-full">
            <button
                onClick={() => handleMainItemClick(item)}
                className={`w-full flex items-center justify-between px-4 py-3 rounded-xl transition-all ${
                isActive && !hasSubItems
                    ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-900/50' 
                    : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                }`}
            >
                <div className="flex items-center gap-3">
                    <span>{item.icon}</span>
                    <span className="font-medium">{item.label}</span>
                </div>
                {!hasSubItems && item.badge > 0 && (
                    <span className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-red-500 text-white text-[11px] font-bold flex items-center justify-center" title="Просрочено">
                        {item.badge}
                    </span>
                )}
                {hasSubItems && (
                    <span className={`transition-transform duration-200 ${isExpanded ? 'rotate-90' : ''}`}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                    </span>
                )}
            </button>

            {/* Submenu */}
            {hasSubItems && isExpanded && (
                <div className="mt-1 ml-4 space-y-1 border-l border-slate-700 pl-3">
                {visibleSubItems.map((sub: any, idx: number) => (
                    <button
                    key={idx}
                    onClick={() => handleSubItemClick(item.id, sub)}
                    className="w-full flex items-center justify-between gap-3 px-4 py-2 rounded-lg text-sm transition-colors text-slate-400 hover:text-white hover:bg-slate-800"
                    >
                        <div className="flex items-center gap-2">
                            <span className="opacity-70 scale-75">{sub.icon}</span>
                            <span>{sub.label}</span>
                        </div>
                        {sub.count !== undefined && sub.count > 0 && (
                            <span className={`text-[10px] px-2 py-0.5 rounded-full ${
                                sub.label === 'Просроченные' ? 'bg-red-500 text-white' : 
                                sub.label === 'Активные' ? 'bg-indigo-500 text-white' : 'bg-slate-500 text-white'
                            }`}>
                                {sub.count}
                            </span>
                        )}
                    </button>
                ))}
                </div>
            )}
        </div>
    );
  };

  const handleActionClick = (action: string) => {
    closeMenu();
    setTimeout(() => onAction(action), 260);
  };

  return (
    <div className="shell-root min-h-screen bg-slate-50 dark:bg-slate-900 flex flex-col md:flex-row font-sans">
      {/* Приложение для Mac: за полосу над панелями окно перетаскивается (заголовка у окна нет) */}
      <div aria-hidden className="shell-drag" />
      {/* Верх экрана: сплошной шапки нет. Над контентом висят два отдельных
          пузыря — название компании и уведомления, — а между ними страница
          просматривается насквозь и уходит под чёлку.
          pointer-events-none на слое: пустое место не должно перехватывать
          нажатия по контенту под ним; пузыри возвращают себе события сами. */}
      <header className="md:hidden fixed top-0 left-0 right-0 z-40 safe-area-top pointer-events-none">
        {/* Растушёвка под системной полосой: часы и значки рисует система, и над
            светлой карточкой они теряются. Градиент почти не виден, но контраст
            вытягивает. */}
        <div aria-hidden className="topbar-scrim" />

        <div className="h-16 flex items-center justify-between gap-3 px-4">
          <div className="flex items-center gap-2 min-w-0">
            {/* Сюда порталом из PagePush приходит стрелка «назад» толкнутой
                страницы и встаёт отдельным пузырём перед названием.
                display: contents — пустой слот не создаёт ни коробки, ни зазора,
                поэтому без стрелки название прижато к краю как раньше. */}
            <div id="topbar-back-slot" className="contents" />
            <div className="glass-surface rounded-full pointer-events-auto flex items-center gap-2 min-w-0 pl-4 pr-4 py-2">
            {/* Касание названия — в начало экрана, как касание заголовка в iOS */}
            <h1 onClick={scrollFrontToTop} title="В начало"
                className="text-lg font-bold tracking-tight text-indigo-600 dark:text-indigo-400 truncate cursor-pointer select-none">
              {appSettings.companyName}
            </h1>
            {syncStatus && onRetrySync && (
              <SyncStatus status={syncStatus} isOnline={isOnline} isSyncing={isSyncing} onRetry={onRetrySync} onDiscard={onDiscardSyncItem} />
            )}
            {isOnline && isSyncing && (
              <span
                className="shrink-0 text-indigo-500 dark:text-indigo-300 topbar-sync"
                title="Синхронизация..."
                aria-label="Синхронизация"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                     strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                  <polyline points="21 3 21 9 15 9" />
                </svg>
              </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
          {/* Кнопки действий страницы приходят сюда порталом (как стрелка «назад»):
              например, меню «⋯» чата агента — так оно не уезжает при прокрутке */}
          <div id="topbar-actions-slot" className="contents" />
          {search}
          {showNotificationsBell && (
            <button
              onClick={onOpenNotifications}
              className="glass-surface rounded-full pointer-events-auto relative shrink-0 w-11 h-11 flex items-center justify-center text-slate-600 dark:text-slate-200 active:scale-95 transition-transform"
              aria-label="Уведомления"
            >
              {ICONS.Bell}
              {unreadNotifCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 bg-red-500 text-white text-[10px] font-bold rounded-full min-w-[18px] h-[18px] px-1 flex items-center justify-center ring-2 ring-white dark:ring-slate-800">
                  {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                </span>
              )}
            </button>
          )}
          </div>
        </div>
      </header>

      {/* Desktop Sidebar */}
      <aside className="shell-sidebar hidden md:flex flex-col w-64 bg-slate-900 text-white h-screen fixed left-0 top-0 overflow-y-auto z-20">
        {/* Приложение для Mac: здесь кнопки окна, и за эту полосу окно перетаскивается */}
        <div aria-hidden className="shell-sidebar-grip" />
        <div className="shell-sidebar-head px-6 pt-6 pb-3">
          <div className="flex items-center justify-between gap-2">
            <h1 className="min-w-0 line-clamp-2 break-words text-[22px] leading-[1.15] font-bold tracking-tight bg-gradient-to-r from-indigo-400 to-purple-400 bg-clip-text text-transparent">
              {appSettings.companyName}
            </h1>
            <div className="flex items-center gap-1 shrink-0">
            {onPullRefresh && (
              <button
                type="button"
                onClick={runManualRefresh}
                disabled={refreshing}
                title={refreshTitle}
                aria-label="Обновить данные"
                aria-busy={refreshing}
                className="flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-800 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:cursor-default disabled:opacity-50 transition-colors"
              >
                <span aria-hidden="true" className={`inline-flex ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`}>
                  {ICONS.Refresh}
                </span>
              </button>
            )}
            {showNotificationsBell && (
              <button
                onClick={onOpenNotifications}
                className="relative p-2 rounded-full text-slate-400 hover:bg-slate-800 hover:text-white shrink-0"
                aria-label="Уведомления"
              >
                {ICONS.Bell}
                {unreadNotifCount > 0 && (
                  <span className="absolute top-0.5 right-0.5 bg-red-500 text-white text-[10px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center">
                    {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                  </span>
                )}
              </button>
            )}
            </div>
          </div>
          {/* Поиск сразу под названием: за ним приходят чаще, чем за любым
              пунктом меню, и на компьютере он всегда на виду. */}
          {searchSidebar && <div className="mt-4">{searchSidebar}</div>}

          {syncStatus && onRetrySync && syncStatus.pending + syncStatus.failed > 0 && (
            <div className="mt-2 flex items-center gap-2">
              <SyncStatus status={syncStatus} isOnline={isOnline} isSyncing={isSyncing} onRetry={onRetrySync} onDiscard={onDiscardSyncItem} />
            </div>
          )}

        </div>
        <nav className="flex-1 p-4 space-y-2">
          {sidebarItems.map(item => renderMenuItem(item))}
        </nav>

        {user && (
             <div className="shell-sidebar-foot p-4 border-t border-slate-800">
                <button onClick={onNavigateToProfile} className="w-full flex items-center gap-3 p-3 rounded-xl hover:bg-slate-800 transition-colors">
                    <div className="w-10 h-10 bg-indigo-500 rounded-full flex items-center justify-center font-bold">
                        {user.name.charAt(0).toUpperCase()}
                    </div>
                    <div>
                        <p className="font-semibold text-sm text-left">{user.name}</p>
                        <p className="text-xs text-slate-400 text-left">{user.email}</p>
                    </div>
                </button>
             </div>
        )}
      </aside>

      {/* Обновление потягиванием вниз. Индикатор — отдельный слой рядом с
          контентом, а сам контент (data-ptr-content) PullToRefresh сдвигает
          через top, не transform: transform превратил бы его в точку отсчёта
          для position: fixed внутри — та ловушка, из-за которой появился
          ModalPortal. */}
      {onPullRefresh && <PullToRefresh onRefresh={onPullRefresh} />}

      {/* Main Content Area - Updated margins and centering */}
      <main className="shell-main flex-1 md:ml-64 p-4 md:p-10 mx-auto w-full mb-20 md:mb-0 mt-16 md:mt-0 flex flex-col h-full bg-slate-50 dark:bg-slate-900 mobile-main-offset">
        <div data-ptr-content className="shell-content relative w-full max-w-7xl mx-auto flex-1 min-h-0">
            {children}
        </div>
      </main>

      {/* Mobile Quick Actions Menu (Triggered by FAB) - ONLY FOR MANAGER/EMPLOYEE */}
      {!isInvestor && isMenuOpen && (
        <div
          // Размытие держит слой затемнения, а не сама панель: элемент с
          // backdrop-filter становится «корнем подложки», и вложенное стекло
          // страницу под собой уже не видит. Раз панель стала полупрозрачной,
          // размытие фона усилено с blur-sm — иначе сквозь меню читался бы текст
          // карточек. В светлой теме меню белое (.quick-menu), и затемнение
          // легче: тёмное под белой карточкой выглядело тяжело.
          className={`fixed inset-0 bg-slate-900/35 dark:bg-slate-900/60 backdrop-blur-md dark:backdrop-blur-xl z-40 md:hidden flex flex-col justify-end pb-32 px-4 ${isMenuClosing ? 'animate-fade-out' : 'animate-modal-fade-in'}`}
          onClick={closeMenu}
        >
          <div
            // max-h + прокрутка: на невысоком экране список действий (а с
            // магазином их полтора десятка) не помещался, и нижние пункты
            // просто уезжали за край без возможности до них добраться.
            // overscroll-contain — чтобы докрутив до конца, не тянуть за собой
            // страницу под меню.
            className={`quick-menu rounded-[26px] overflow-hidden flex flex-col max-h-[calc(100dvh-13rem)] ${isMenuClosing ? 'animate-slide-down-sheet' : 'animate-slide-up-sheet'}`}
            onClick={e => e.stopPropagation()}
          >
            <div className="shrink-0 px-5 pt-4 pb-2.5 border-b border-slate-100 dark:border-slate-700">
              <h3 className="text-slate-400 dark:text-slate-400 font-semibold text-[12px] uppercase tracking-[0.08em]">Быстрые действия</h3>
            </div>
            <div className="p-2 overflow-y-auto overscroll-contain">
              <button onClick={() => handleActionClick('CALCULATOR')} className="w-full flex items-center gap-3 p-3.5 active:bg-slate-100 dark:active:bg-slate-700 rounded-2xl text-slate-800 dark:text-slate-200 transition-colors">
                <div className="bg-violet-100 dark:bg-violet-900/30 w-10 h-10 flex items-center justify-center rounded-xl text-violet-600 dark:text-violet-400">{ICONS.Calculator}</div>
                <span className="font-semibold text-[15px]">Калькулятор</span>
              </button>
              {showTasks && (
                <button onClick={() => handleActionClick('TASKS')} className="w-full flex items-center gap-3 p-3.5 active:bg-slate-100 dark:active:bg-slate-700 rounded-2xl text-slate-800 dark:text-slate-200 transition-colors">
                  <div className="bg-sky-100 dark:bg-sky-900/30 w-10 h-10 flex items-center justify-center rounded-xl text-sky-600 dark:text-sky-400">{ICONS.Tasks}</div>
                  <span className="font-semibold text-[15px]">Задачи</span>
                </button>
              )}
{canEmployee(user,'createContract')&&<>              <button onClick={() => handleActionClick('CREATE_SALE')} className="w-full flex items-center gap-3 p-3.5 active:bg-slate-100 dark:active:bg-slate-700 rounded-2xl text-slate-800 dark:text-slate-200 transition-colors">
                <div className="bg-indigo-100 dark:bg-indigo-900/30 w-10 h-10 flex items-center justify-center rounded-xl text-indigo-600 dark:text-indigo-400">{ICONS.Sales}</div>
                <span className="font-semibold text-[15px]">Оформить продажу</span>
              </button></>}
{canEmployee(user,'collect')&&<>              <button onClick={() => handleActionClick('INCOME')} className="w-full flex items-center gap-3 p-3.5 active:bg-slate-100 dark:active:bg-slate-700 rounded-2xl text-slate-800 dark:text-slate-200 transition-colors">
                <div className="bg-emerald-100 dark:bg-emerald-900/30 w-10 h-10 flex items-center justify-center rounded-xl text-emerald-600 dark:text-emerald-400">{ICONS.Income}</div>
                <span className="font-semibold text-[15px]">Приход (Внести)</span>
              </button></>}
{canEmployee(user,'expense')&&<>              <button onClick={() => handleActionClick('EXPENSE')} className="w-full flex items-center gap-3 p-3.5 active:bg-slate-100 dark:active:bg-slate-700 rounded-2xl text-slate-800 dark:text-slate-200 transition-colors">
                <div className="bg-red-100 dark:bg-red-900/30 w-10 h-10 flex items-center justify-center rounded-xl text-red-600 dark:text-red-400">{ICONS.Expense}</div>
                <span className="font-semibold text-[15px]">Расход (Изъять)</span>
              </button></>}
              {/* Склад — одним переходом. Раньше пункт раскрывался в «Товары и
                  операции» плюс «Журнал», но склад и так открывается на товарах,
                  а журнал теперь живёт в истории операций — рядом с кассовой. */}
              {showShop && (
                <button onClick={() => handleActionClick('WAREHOUSE')} className="w-full flex items-center gap-3 p-3.5 active:bg-slate-100 dark:active:bg-slate-700 rounded-2xl text-slate-800 dark:text-slate-200 transition-colors">
                  <div className="bg-indigo-100 dark:bg-indigo-900/30 w-10 h-10 flex items-center justify-center rounded-xl text-indigo-600 dark:text-indigo-400">{ICONS.Archive}</div>
                  <span className="font-semibold text-[15px]">Склад</span>
                </button>
              )}
              {/* Одна история на всё: с магазином в ней и деньги, и товар (History.tsx) */}
              <button onClick={() => handleActionClick('OPERATIONS')} className="w-full flex items-center gap-3 p-3.5 active:bg-slate-100 dark:active:bg-slate-700 rounded-2xl text-slate-800 dark:text-slate-200 transition-colors">
                <div className="bg-slate-100 dark:bg-slate-700 w-10 h-10 flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300">{ICONS.List}</div>
                <span className="font-semibold text-[15px]">Все операции</span>
              </button>
              {/* Только у партнёров: остальным пункт не нужен и только путал бы.
                  Процент приходит вместе с профилем, сами суммы — уже на странице. */}
              {/* Пока касса не вынесена на главный экран, отсюда она —
                  единственный быстрый путь к ней; когда вынесена, дублировать
                  её в меню незачем. */}
              {showShop && !showShopTab && (
                <button onClick={() => handleActionClick('RETAIL_SALE')} className="w-full flex items-center gap-3 p-3.5 active:bg-slate-100 dark:active:bg-slate-700 rounded-2xl text-slate-800 dark:text-slate-200 transition-colors">
                  <div className="bg-emerald-100 dark:bg-emerald-900/30 w-10 h-10 flex items-center justify-center rounded-xl text-emerald-600 dark:text-emerald-400">{ICONS.Wallet}</div>
                  <span className="font-semibold text-[15px]">Продажа за наличные</span>
                </button>
              )}
              {!!user?.partnerPercent && (
                <button onClick={() => handleActionClick('PARTNER')} className="w-full flex items-center gap-3 p-3.5 active:bg-slate-100 dark:active:bg-slate-700 rounded-2xl text-slate-800 dark:text-slate-200 transition-colors">
                  <div className="bg-emerald-100 dark:bg-emerald-900/30 w-10 h-10 flex items-center justify-center rounded-xl text-emerald-600 dark:text-emerald-400">{ICONS.Star}</div>
                  <span className="font-semibold text-[15px]">Бизнес-партнёр</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation */}
      {/* Обёртка держит отступы от краёв и безопасную зону, сам остров — внутри.
          pointer-events-none, чтобы прозрачные поля по бокам не перехватывали нажатия
          по контенту под ними. */}
      {/* На странице ИИ-агента панель уезжает вниз: внизу там поле ввода,
          и чату нужен весь экран, как в мессенджерах */}
      <div
        className={`md:hidden fixed bottom-0 left-0 right-0 z-50 px-5 pointer-events-none vv-anchor kb-hide transition-[transform,opacity] duration-300 ease-out ${
          currentView === 'AI_ASSISTANT' ? 'translate-y-[130%] opacity-0' : ''}`}
        style={{ paddingBottom: 'max(0.25rem, env(safe-area-inset-bottom, 0px))' }}
        aria-hidden={currentView === 'AI_ASSISTANT' || undefined}
      >
      <nav
        ref={navRef}
        // touch-none: касание панели целиком наше, как у системной панели вкладок.
        // Раньше здесь был touch-pan-y — браузер забирал жест на прокрутку при
        // малейшем движении пальца по вертикали, отменял касание, и капля
        // «слетала из рук» обратно на место.
        className={`nav-glass nav-island pointer-events-auto px-2 pt-0 pb-1.5 flex justify-between items-end relative touch-none select-none ${
          // Только пока палец на острове. Раньше сюда входил и pillMoving — остров
          // держался увеличенным все 520 мс переезда капсулы и оседал сильно
          // позже, чем отпускали палец. Само движение показывает капсула, острову
          // достаточно откликнуться на касание и сразу вернуться.
          pressed || dragging ? 'nav-island--held' : ''
        }`}
        onPointerDown={handleNavPointerDown}
        onPointerMove={handleNavPointerMove}
        onPointerUp={handleNavPointerUp}
        onPointerCancel={handleNavPointerCancel}
        onClickCapture={handleNavClickCapture}
        // Долгое нажатие на iPhone открывает системное меню и отменяет касание
        onContextMenu={e => e.preventDefault()}
      >
        {/* Стеклянная капсула активного раздела. Лежит под кнопками (z-0) и
            переезжает к активной — координаты считает useLayoutEffect выше. */}
        {pill && (
          <div
            aria-hidden
            className={`nav-glass-track ${dragging ? 'nav-glass-track--dragging' : pillMoving ? 'nav-glass-track--travel' : ''}`}
            style={{
              transform: `translate3d(${dragPos ?? pill.x}px, ${pill.y}px, 0)`,
              width: pill.w,
              height: pill.h,
              left: 0,
              top: 0,
              opacity: pillVisible ? 1 : 0,
            }}
          >
            <div
              className={`nav-glass-pill ${
                lensHeld ? 'nav-glass-pill--held' : settling ? 'nav-glass-pill--settle' : pillMoving ? 'nav-glass-pill--travel' : ''
              } ${dragging ? 'nav-glass-pill--following' : ''}`}
              style={{ transform: pillScale }}
            />
          </div>
        )}

        <div className={`flex ${isInvestor ? 'w-full justify-around' : 'w-2/5 justify-around'}`}>
            <button ref={el => { tabRefs.current['dashboard'] = el; }} onClick={() => tapTab('dashboard', () => setView('DASHBOARD'))} className={`relative z-10 flex flex-col items-center p-2 ${tabLens('dashboard')} ${tabActive('dashboard') ? 'text-indigo-600 dark:text-indigo-300' : 'text-slate-400'}`}>
                <NavIcon name="home" active={tabActive('dashboard')} />
                <span className="text-[10px] mt-1 font-medium">Главная</span>
            </button>
            {!isInvestor && (
              <button ref={el => { tabRefs.current['cash'] = el; }} onClick={() => tapTab('cash', () => setView('CASH_REGISTER'))} className={`relative z-10 flex flex-col items-center p-2 ${tabLens('cash')} ${tabActive('cash') ? 'text-indigo-600 dark:text-indigo-300' : 'text-slate-400'}`}>
                  <NavIcon name="cash" active={tabActive('cash')} />
                  <span className="text-[10px] mt-1 font-medium">Касса</span>
              </button>
            )}
        </div>

        {!isInvestor && (
          <div className="relative -top-5 z-10">
              <button
                  onClick={handleFabClick}
                  className={`w-14 h-14 rounded-full flex items-center justify-center text-white transition-transform active:scale-95 ${isMenuOpen ? 'bg-slate-800 rotate-45' : 'bg-indigo-600'}`}
              >
                  {ICONS.Add}
              </button>
          </div>
        )}

        <div className={`flex ${isInvestor ? 'w-full justify-around' : 'w-2/5 justify-around'}`}>
            {!isInvestor && (
              <button ref={el => { tabRefs.current['customers'] = el; }} onClick={() => tapTab('customers', () => (onGoToCustomers ? onGoToCustomers() : setView('CUSTOMERS')))} className={`relative z-10 flex flex-col items-center p-2 ${tabLens('customers')} ${tabActive('customers') ? 'text-indigo-600 dark:text-indigo-300' : 'text-slate-400'}`}>
                  <NavIcon name="customers" active={tabActive('customers')} />
                  <span className="text-[10px] mt-1 font-medium">Клиенты</span>
              </button>
            )}
            <button
                onClick={() => {
                    if (isInvestor) {
                        // Показываем меню с доступными разделами
                        setShowInvestorMobileMenu(true);
                    } else {
                        tapTab('more', () => setView('MORE'));
                    }
                }}
                ref={el => { tabRefs.current['more'] = el; }}
                className={`relative z-10 flex flex-col items-center p-2 ${tabLens('more')} ${
                    tabActive('more') ? 'text-indigo-600 dark:text-indigo-300' : 'text-slate-400'
                }`}
            >
                <NavIcon name="more" active={tabActive('more')} />
                <span className="text-[10px] mt-1 font-medium">{isInvestor ? 'Профиль' : 'Еще'}</span>
            </button>

            {/* 📱 Мобильное меню для инвестора (показывает доступные разделы) */}
{showInvestorMobileMenu && (
  // Порталом в body: остров теперь масштабируется при нажатии, а элемент с
  // transform становится точкой отсчёта для position: fixed внутри себя —
  // меню схлопнулось бы до размеров острова. См. ModalPortal.
  <Sheet onClose={() => setShowInvestorMobileMenu(false)} className="max-w-sm p-5 pb-8">
      <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-100 dark:border-slate-700">
        <h3 className="font-bold text-slate-800 dark:text-white">Доступные разделы</h3>
        <button
          onClick={() => setShowInvestorMobileMenu(false)}
          className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>

      <div className="space-y-2">
        {/* Договоры */}
        {(investorPermissions?.canViewContracts) && (
          <button
            onClick={() => {
              setShowInvestorMobileMenu(false);
              setView('CONTRACTS');
              onContractTabChange?.('ALL');
            }}
            className="w-full flex items-center gap-3 p-4 bg-slate-50 dark:bg-slate-700 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-xl text-left transition-colors"
          >
            <span className="text-indigo-600 dark:text-indigo-400">{ICONS.File}</span>
            <div>
              <p className="font-semibold text-slate-800 dark:text-white">Договоры</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">Просмотр активных сделок</p>
            </div>
          </button>
        )}

        {/* История */}
        {(investorPermissions?.canViewHistory) && (
          <button
            onClick={() => {
              setShowInvestorMobileMenu(false);
              setView('OPERATIONS');
            }}
            className="w-full flex items-center gap-3 p-4 bg-slate-50 dark:bg-slate-700 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-xl text-left transition-colors"
          >
            <span className="text-indigo-600 dark:text-indigo-400">{ICONS.List}</span>
            <div>
              <p className="font-semibold text-slate-800 dark:text-white">История операций</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">Все платежи и движения</p>
            </div>
          </button>
        )}

        {/* Профиль (заглушка, если нет других разрешений) */}
        {!investorPermissions?.canViewContracts && !investorPermissions?.canViewHistory && (
          <div className="text-center py-6 text-slate-400 text-sm">
            Нет доступных разделов
          </div>
        )}
      </div>

      {/* Кнопка закрытия */}
      <button
        onClick={() => setShowInvestorMobileMenu(false)}
        className="w-full mt-4 py-3 bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 font-medium rounded-xl hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors"
      >
        Закрыть
      </button>
    </Sheet>
)}

        </div>

      </nav>
      </div>
         {/* 🔹 Плавающая кнопка техподдержки (только десктоп) */}
{supportButton && (
  <div className="hidden md:block">
    {supportButton}
  </div>
)}
    </div>
  );
};

export default Layout;
