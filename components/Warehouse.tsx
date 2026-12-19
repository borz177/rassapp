import {useAgentScreen} from '../src/agentScreen';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { friendlyError } from '../src/friendlyError';
import { haptics } from '../src/haptics';
import PriceListSheet from './PriceListSheet';
import UnitPicker from './UnitPicker';
import { DEFAULT_UNIT, isPackUnit, packLabel, parseLegacyUnit, unitOf } from '../src/units';
import { nextSku, skuOwner } from '../src/sku';
import type { Account, AppSettings, Customer, Product, RetailSale, Sale, StockLocation, StockMovement, Supplier, User } from '../types';
import { DEFAULT_WAREHOUSE_ID } from '../types';
import { getSellerPhone, applyStockDelta, listedWarehouses, productOnWarehouse, stockOnWarehouse, stockInScope, scopeStockMovements } from '../src/utils';
import { api } from '../services/api';
import { compressImageFile } from '../src/imageCompress';
import TopBarBack from './TopBarBack';
import Sheet from './Sheet';
import { ICONS } from '../constants';
import TabPill from './TabPill';
import WarehouseOps from './WarehouseOps';
import ProductDetails from './ProductDetails';
import SubPage from './transitions/SubPage';
import BarcodeScanner, { ScanButton, type ScanOutcome } from './BarcodeScanner';
import LabelPrintSheet from './LabelPrintSheet';
import { barcodeOwner, extractProductCode, findProductByCode, generateInternalBarcodes, normalizeBarcode, productMatchesQuery } from '../src/barcode';
import { useBarcodeScanInput } from '../src/barcodeWedge';
import { scanBeep } from '../src/scanFeedback';
import ProductImage from './ProductImage';
import { appConfirm } from '../src/dialogs';
import VariantGroupSheet, { type VariantSaveRow } from './VariantGroupSheet';
import { groupCatalog, priceRange, variantLabel, type CatalogEntry } from '../src/variants';

interface WarehouseProps {
  products: Product[];
  movements: StockMovement[];
  warehouses: StockLocation[];
  suppliers: Supplier[];
  accounts: Account[];
  /** Для карточки товара: его история — это чеки и накладные */
  retailSales?: RetailSale[];
  customers?: Customer[];
  employees?: User[];
  /** Договоры рассрочки — карточке товара, чтобы показать отгрузку по договору */
  contracts?: Sale[];
  appSettings?: AppSettings;
  user?: User | null;
  onSelectCustomer?: (id: string) => void;
  onAcceptPayment?: (sale: RetailSale) => void;
  onUpdateSale?: (sale: RetailSale) => Promise<void> | void;
  onReturnSale?: (sale: RetailSale, lines: { productId: string; quantity: number }[], meta: { accountId: string; date: string; note?: string }) => Promise<boolean>;
  onUpdateStockDoc?: (movements: StockMovement[]) => Promise<void> | void;
  /** Проведение складского документа: движения и обновлённые остатки разом */
  onPostBatch: (movements: StockMovement[], products: Product[]) => Promise<void> | void;
  onSaveWarehouse: (w: StockLocation) => Promise<void> | void;
  onDeleteWarehouse: (id: string) => Promise<void> | void;
  onSaveProduct: (product: Product) => Promise<void> | void;
  onDeleteProduct: (id: string) => Promise<void> | void;
  onAddMovement: (movement: StockMovement) => Promise<void> | void;
  onBack: () => void;
  currency?: string;
  /**
   * Склады сотрудника. null — без ограничений. Остатки и история показываются
   * только по ним; список warehouses приходит уже отобранным.
   */
  warehouseScope?: string[] | null;
  /** Товар, открытый из поиска: склад сразу показывает его карточку */
  focusProductId?: string | null;
  /** Просьба выполнена — родитель её снимает, чтобы не повторилась при возврате */
  onFocusHandled?: () => void;
}

/**
 * Вложение для формы: своё, если его уже указали полем, иначе — разобранное из
 * единицы, куда его вписывали руками («5 комплект»).
 */
const packSizeOf = (p: Product, legacy: { packSize?: number }): string => {
  if (p.packSize !== undefined && p.packSize !== null) return String(p.packSize);
  return legacy.packSize ? String(legacy.packSize) : '';
};

const emptyForm = {
  name: '', sku: '', price: '', buyPrice: '', category: '', unit: DEFAULT_UNIT,
  /** Сколько внутри упаковки и чего именно — пусто у штучных единиц */
  packSize: '', packUnit: DEFAULT_UNIT,
  minStock: '', description: '', images: [] as string[],
  /** Куда положить товар: склад начального остатка */
  warehouseId: '',
  /** Начальный остаток — только у нового товара, дальше остаток правят движения */
  stock: '',
  /** Дополнительные штрихкоды — второй и дальше. Основной стоит в поле barcodeDraft */
  barcodes: [] as string[],
  /** Основной штрихкод — то, что видно в поле «Штрихкод» */
  barcodeDraft: '',
};

const num = (v: string) => {
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

const money = (v: number) => v.toLocaleString('ru-RU', { maximumFractionDigits: 2 });

const PRINT_ICON = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 9V3h12v6" /><rect x="3" y="9" width="18" height="8" rx="2" /><path d="M7 14h10v7H7z" />
  </svg>
);
const ACTION_TONES = {
  indigo: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300',
  emerald: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300',
  sky: 'bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300',
  violet: 'bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300',
  amber: 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300',
  rose: 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300',
};

/** Строка меню действий: иконка в цветной плашке и подпись — как в настройках iOS */
const ActionRow: React.FC<{ icon: React.ReactNode; label: string; tone: keyof typeof ACTION_TONES; onClick: () => void }> = ({ icon, label, tone, onClick }) => (
  <button type="button" onClick={onClick}
          className="w-full flex items-center gap-3 px-3 py-2.5 text-left active:bg-slate-100 dark:active:bg-slate-700/60 transition-colors">
    <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${ACTION_TONES[tone]}`}>{icon}</span>
    <span className={`text-[15px] font-semibold ${tone === 'rose' ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-100'}`}>{label}</span>
  </button>
);
const ActionGroup: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/50 ring-1 ring-slate-100 dark:ring-slate-700/60 divide-y divide-slate-100 dark:divide-slate-700/60 overflow-hidden">
    {children}
  </div>
);
const CANCEL_CLS = 'w-full h-12 rounded-2xl bg-slate-100 dark:bg-slate-700/60 text-[15px] font-semibold text-slate-600 dark:text-slate-200 active:opacity-70 transition-opacity';

const MOVEMENT_LABELS: Record<StockMovement['type'], string> = {
  IN: 'Приход',
  SALE: 'Продажа',
  WRITE_OFF: 'Списание',
  RETURN: 'Возврат',
  CORRECTION: 'Корректировка',
  TRANSFER: 'Перемещение',
};

/**
 * Склад.
 *
 * Остаток здесь — не просто число в карточке товара, а следствие движений:
 * приход, продажа, списание, возврат, корректировка. Поле Product.stock
 * остаётся быстрым снимком для списков, но каждое его изменение сопровождается
 * записью движения. Без истории остаток невозможно объяснить, а именно на нём
 * сходятся все споры о недостаче.
 */
const Warehouse: React.FC<WarehouseProps> = ({
  products, movements, warehouses, suppliers, accounts,
  retailSales = [], customers = [], employees = [], contracts = [], appSettings, user,
  onSelectCustomer, onAcceptPayment, onUpdateSale, onUpdateStockDoc, onAddDocLines, onReturnSale,
  onSaveProduct, onDeleteProduct, onAddMovement, onPostBatch,
  onSaveWarehouse, onDeleteWarehouse, onBack, warehouseScope = null,
  focusProductId = null, onFocusHandled,
}) => {
  // Три разных занятия под одной крышей: каталог (что у нас за товар),
  // операции (движение) и сами склады (где лежит). Их разделение — не
  // украшение: в каталоге правят описание и картинки, в операциях считают
  // количество, и смешанные в одном списке они мешали бы друг другу.
  const [section, setSection] = useState<'catalog' | 'ops' | 'places'>('catalog');
  const [whForm, setWhForm] = useState<Partial<StockLocation> | null>(null);
  // Карточка товара и меню его действий — два разных состояния: меню
  // открывается по троеточию и не должно уводить с экрана.
  const [openProductId, setOpenProductId] = useState<string | null>(null);
  useAgentScreen('WAREHOUSE',openProductId ? {kind:'products',id:openProductId,label:products.find(p=>p.id===openProductId)?.name || 'Товар'} : null);
  // Карточку товара из меню «История» открываем сразу на истории движений
  const [openProductTab, setOpenProductTab] = useState<'INFO' | 'HISTORY'>('INFO');
  const [menuProduct, setMenuProduct] = useState<Product | null>(null);
  // 🔎 Из поиска — сразу в карточку товара, а не в начало каталога
  useEffect(() => {
    if (!focusProductId) return;
    onFocusHandled?.();
    if (products.some(p => p.id === focusProductId)) {
      setSection('catalog');
      setOpenProductId(focusProductId);
    }
  }, [focusProductId]);
  // Выбор нескольких товаров. Пустой набор — обычный режим: пока ничего не
  // выбрано, каталог ведёт себя как всегда, и лишнего состояния у экрана нет.
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkCategory, setBulkCategory] = useState<string | null>(null);
  // Перетаскивание — отдельный режим, а не жест поверх списка: длинное нажатие
  // уже занято выбором, а таскать строки во время обычной прокрутки нельзя.
  const [reorder, setReorder] = useState(false);
  const [order, setOrder] = useState<string[]>([]);
  const [dragId, setDragId] = useState<string | null>(null);
  const rowRects = useRef<Record<string, DOMRect>>({});
  const longPress = useRef<{ timer: number; x: number; y: number; id: string } | null>(null);

  const selection = selectedIds.length > 0;

  // Выбор и перетаскивание принадлежат каталогу: уходя на операции или склады,
  // человек оставляет их позади, и вернуться в наполовину выбранный список —
  // неприятная неожиданность.
  useEffect(() => {
    if (section !== 'catalog') { setSelectedIds([]); setReorder(false); setDragId(null); }
  }, [section]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('ALL');
  // Склад, на который смотрим. 'ALL' — весь магазин: остатки складываются,
  // как и раньше. Выбранный склад меняет и цифры, и состав списка — иначе
  // «на складе 12» значило бы одно в каталоге и другое на самом складе.
  const [warehouseFilter, setWarehouseFilter] = useState<string>('ALL');
  const [showArchived, setShowArchived] = useState(false);
  const [onlyLow, setOnlyLow] = useState(false);
  /** Порядок каталога: по названию, по остатку (сначала пустые) или по стоимости запаса */
  const [sort, setSort] = useState<'NAME' | 'STOCK' | 'VALUE'>('NAME');

  const [editing, setEditing] = useState<Product | null>(null);
  // Видимость карточки держим отдельным флагом: сравнивать состояние формы
  // с пустым образцом нельзя — «новый товар» ставит ровно ту же ссылку,
  // и окно не открывалось бы.
  const [showForm, setShowForm] = useState(false);
  // Модель с вариантами: новая (seed — поля из формы товара) или правка группы
  const [variantSheet, setVariantSheet] = useState<{ groupId?: string; seed?: Partial<Product>; adopt?: Product } | null>(null);
  const [groupMenu, setGroupMenu] = useState<Extract<CatalogEntry, { kind: 'group' }> | null>(null);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const [form, setForm] = useState(emptyForm);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Камера открыта ради одного из двух: найти товар в каталоге или вписать код в карточку.
  const [scanFor, setScanFor] = useState<'catalog' | 'form' | null>(null);
  // Отсканировали код, которого в каталоге нет, — предлагаем завести товар с ним.
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [labelIds, setLabelIds] = useState<string[] | null>(null);
  const [showPriceList, setShowPriceList] = useState(false);
  // Товар заводят прямо из прихода по отсканированному коду: после сохранения
  // он должен сам встать в документ, ради которого его и заводили.
  const [opsPending, setOpsPending] = useState<string | null>(null);
  const [opsAdded, setOpsAdded] = useState<{ productId: string; at: number } | null>(null);

  // Лист выбора склада: складов бывает много, и в строку чипсами они не влезали.
  const [whPickerOpen, setWhPickerOpen] = useState(false);
  const [movementFor, setMovementFor] = useState<Product | null>(null);
  const [movementWh, setMovementWh] = useState<string>(DEFAULT_WAREHOUSE_ID);
  const [movementType, setMovementType] = useState<StockMovement['type']>('IN');
  const [movementQty, setMovementQty] = useState('');
  const [movementPrice, setMovementPrice] = useState('');
  const [movementNote, setMovementNote] = useState('');


  const categories = useMemo(
    () => Array.from(new Set(products.map(p => p.category).filter(Boolean))).sort(),
    [products]
  );

  // Основной склад показываем карточкой всегда, даже если ничего не заводили:
  // товары до появления складов лежат именно на нём, и без карточки к нему
  // нельзя было бы привязать счёт. Список общий для всего приложения —
  // операции, права сотрудника и журнал должны видеть ровно эти склады.
  const shownWarehouses = useMemo(
    () => listedWarehouses(warehouses, warehouseScope),
    [warehouses, warehouseScope]
  );

  // Основной склад заводим по-настоящему, как любой другой: подставная карточка
  // существовала только на экране и не давала ни переименовать его, ни привязать
  // счёт, ни выбрать в чужих списках. Пишем один раз, с постоянным id, — повтор
  // с другого устройства перезапишет ту же запись, а не создаст вторую.
  // Сотрудник склады не заводит: запись ему всё равно запретит сервер.
  const canManageWarehouses = !warehouseScope && user?.role !== 'employee' && user?.role !== 'investor';
  useEffect(() => {
    if (!canManageWarehouses) return;
    // Архивный основной не воскрешаем: его убрали намеренно.
    if (warehouses.some(w => w.id === DEFAULT_WAREHOUSE_ID)) return;
    if (warehouses.some(w => w.isMain && !w.isArchived)) return;
    void onSaveWarehouse({
      id: DEFAULT_WAREHOUSE_ID,
      userId: '',
      name: 'Основной склад',
      isMain: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [warehouses, canManageWarehouses]);

  // Куда по умолчанию кладут товар: основной склад, а если его нет — первый
  // доступный. Сотруднику подставляем его склад, чужой ему всё равно закрыт.
  const defaultWarehouseId = useMemo(
    () => shownWarehouses.find(w => w.isMain)?.id || shownWarehouses[0]?.id || DEFAULT_WAREHOUSE_ID,
    [shownWarehouses]
  );

  // Товары, заведённые до складов, лежат в ячейке «main»: если основным назначен
  // свой склад, это его остатки — иначе товар пропал бы из разрезов по складам.
  const stockAt = (p: Product, warehouseId: string) => stockOnWarehouse(p, warehouseId, shownWarehouses);

  const onWarehouse = (p: Product, warehouseId: string) =>
    productOnWarehouse(p, warehouseId, shownWarehouses);

  // Пометку «основной» не вешаем на склад, который так и называется: «Основной
  // склад · основной» — подпись ни о чём.
  const whLabel = (w: StockLocation) =>
    w.isMain && !/основн/i.test(w.name) ? `${w.name} · основной` : w.name;

  // Остаток в пределах складов сотрудника: продавцу одной точки общий остаток по
  // всем складам ничего не говорит — продать он может только то, что у него.
  // Выбран конкретный склад — считаем по нему одному.
  const stockOf = (p: Product) =>
    warehouseFilter === 'ALL' ? stockInScope(p, warehouseScope) : stockAt(p, warehouseFilter);

  const isLow = (p: Product) =>
    p.minStock !== undefined && p.minStock !== null && stockOf(p) <= p.minStock;

  const visible = useMemo(() => {
    return products
      .filter(p => (showArchived ? p.isArchived : !p.isArchived))
      .filter(p => category === 'ALL' || p.category === category)
      .filter(p => !onlyLow || isLow(p))
      // На складе показываем то, что на нём числится: чужой товар в списке только
      // мешает искать, а свой с нулём остатка — по-прежнему свой.
      .filter(p => warehouseFilter === 'ALL' || onWarehouse(p, warehouseFilter))
      .filter(p => productMatchesQuery(p, search))
      // Расставленные вручную идут первыми и в своём порядке, остальные —
      // по алфавиту следом. Так один переставленный товар не выбрасывает
      // остальные в случайный порядок.
      .sort((a, b) => {
        const ao = a.sortOrder, bo = b.sortOrder;
        if (ao !== undefined && bo !== undefined) return ao - bo;
        if (ao !== undefined) return -1;
        if (bo !== undefined) return 1;
        return a.name.localeCompare(b.name, 'ru');
      });
  }, [products, search, category, showArchived, onlyLow, warehouseFilter, warehouseScope]);

  // В режиме перетаскивания порядок держим локально: строки должны следовать за
  // пальцем сразу, не дожидаясь ответа сервера на каждое движение.
  const listed = useMemo(() => {
    if (!reorder || order.length === 0) {
      // Свой порядок — только когда его задали перетаскиванием; в остальном
      // каталог сортируется так, как удобно смотреть прямо сейчас: по алфавиту —
      // чтобы найти, по остатку — чтобы увидеть, чего мало, по стоимости — чтобы
      // понять, где лежат деньги.
      const rows = [...visible];
      if (sort === 'STOCK') rows.sort((a, b) => stockOf(a) - stockOf(b));
      if (sort === 'VALUE') rows.sort((a, b) => stockOf(b) * (b.buyPrice || 0) - stockOf(a) * (a.buyPrice || 0));
      return rows;
    }
    const byId = new Map(visible.map(p => [p.id, p]));
    const ordered = order.map(id => byId.get(id)).filter(Boolean) as Product[];
    const rest = visible.filter(p => !order.includes(p.id));
    return [...ordered, ...rest];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, reorder, order, sort, warehouseFilter]);

  const totals = useMemo(() => {
    const live = products.filter(p => !p.isArchived);
    const cost = live.reduce((s, p) => s + stockOf(p) * (p.buyPrice || 0), 0);
    // Во что склад обойдётся и во что он превратится: по закупу видно, сколько
    // денег заморожено, по цене продажи — сколько он принесёт, если продать всё.
    const retail = live.reduce((s, p) => s + stockOf(p) * (p.price || 0), 0);
    return {
      items: live.length,
      units: live.reduce((s, p) => s + stockOf(p), 0),
      cost,
      retail,
      margin: retail - cost,
      low: live.filter(isLow).length,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, warehouseScope, warehouseFilter]);

  const warehouseStats = (warehouseId: string) => {
    const live = products.filter(p => !p.isArchived);
    const onIt = live.filter(p => stockAt(p, warehouseId) !== 0);
    return {
      items: onIt.length,
      units: onIt.reduce((s, p) => s + stockAt(p, warehouseId), 0),
      cost: onIt.reduce((s, p) => s + stockAt(p, warehouseId) * (p.buyPrice || 0), 0),
    };
  };

  const toggleSelected = (id: string) =>
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

  const startLongPress = (id: string, x: number, y: number) => {
    cancelLongPress();
    longPress.current = {
      id, x, y,
      timer: window.setTimeout(() => {
        longPress.current = null;
        // Отклик телефона на удержание: без него непонятно, сработало ли.
        haptics.medium();
        setSelectedIds(prev => prev.includes(id) ? prev : [...prev, id]);
      }, 450),
    };
  };

  const cancelLongPress = () => {
    if (longPress.current) window.clearTimeout(longPress.current.timer);
    longPress.current = null;
  };

  // Палец, поехавший вбок или вниз, — это прокрутка, а не удержание.
  const moveLongPress = (x: number, y: number) => {
    const s2 = longPress.current;
    if (!s2) return;
    if (Math.abs(x - s2.x) > 10 || Math.abs(y - s2.y) > 10) cancelLongPress();
  };

  /** Массовое действие. Ошибку показываем, но остальные товары всё равно
      дообрабатываем: половина применённого лучше, чем откат всего из-за одного. */
  const runBulk = async (fn: (p: Product) => Promise<void> | void) => {
    setBulkBusy(true);
    let failed = 0;
    for (const id of selectedIds) {
      const p2 = products.find(x => x.id === id);
      if (!p2) continue;
      try { await fn(p2); } catch { failed++; }
    }
    setBulkBusy(false);
    setSelectedIds([]);
    if (failed) setError(`Не удалось обработать ${failed} товар(ов)`);
  };

  const enterReorder = () => {
    setSelectedIds([]);
    setOrder(visible.map(p => p.id));
    setReorder(true);
  };

  /**
   * Сохраняем порядок. Пишем только те карточки, у которых номер действительно
   * изменился: переставили один товар — уходит одна запись, а не весь каталог.
   */
  const saveOrder = async () => {
    setBulkBusy(true);
    try {
      for (let i = 0; i < listed.length; i++) {
        const p2 = listed[i];
        const next = i * 1000;
        if (p2.sortOrder === next) continue;
        await onSaveProduct({ ...p2, sortOrder: next, updatedAt: new Date().toISOString() });
      }
    } finally {
      setBulkBusy(false);
      setReorder(false);
      setOrder([]);
    }
  };

  // Перетаскивание: меряем строки один раз в начале жеста. Мерить на каждом
  // движении — значит просить браузер о layout по сорок раз в секунду.
  const startDrag = (id: string) => {
    const rects: Record<string, DOMRect> = {};
    listed.forEach(p2 => {
      const el = document.getElementById(`prow_${p2.id}`);
      if (el) rects[p2.id] = el.getBoundingClientRect();
    });
    rowRects.current = rects;
    setOrder(listed.map(p2 => p2.id));
    setDragId(id);
  };

  const dragOver = (y: number) => {
    if (!dragId) return;
    const ids = order.length ? order : listed.map(p2 => p2.id);
    const from = ids.indexOf(dragId);
    if (from < 0) return;
    // Целевую позицию ищем по исходным серединам строк: список под пальцем
    // уже переставлен, и мерить его заново — гоняться за собственным хвостом.
    const centers = ids.map(id => {
      const r = rowRects.current[id];
      return r ? r.top + r.height / 2 : Number.MAX_SAFE_INTEGER;
    });
    let to = centers.findIndex(c => y < c);
    if (to < 0) to = ids.length - 1;
    if (to === from) return;
    const next = [...ids];
    next.splice(to, 0, next.splice(from, 1)[0]);
    setOrder(next);
  };

  // Следующий свободный артикул без учёта самого редактируемого товара
  const autoSku = useMemo(
    () => nextSku(products.filter(p => p.id !== editing?.id)),
    [products, editing]
  );
  const skuTakenBy = showForm ? skuOwner(products, form.sku, editing?.id) : undefined;

  const openNew = (barcode?: string) => {
    setEditing(null);
    // Склад берём тот, на который сейчас смотрят, иначе основной: товар заводят
    // там, где он лежит перед глазами.
    setForm({
      ...emptyForm,
      // Артикул — сразу следующий по порядку (src/sku.ts); его можно поменять
      sku: nextSku(products),
      barcodeDraft: barcode || '',
      warehouseId: warehouseFilter === 'ALL' ? defaultWarehouseId : warehouseFilter,
    });
    setError(null);
    setShowForm(true);
  };
  const openEdit = (p: Product) => {
    setEditing(p);
    const legacy = parseLegacyUnit(p.unit);
    setForm({
      name: p.name, sku: p.sku || '', price: String(p.price ?? ''),
      buyPrice: String(p.buyPrice ?? ''), category: p.category || '',
      // «5 комплект» из старых карточек раскладываем на единицу и вложение —
      // показываем разбор человеку, а не переписываем данные молча.
      unit: legacy.unit, packSize: packSizeOf(p, legacy), packUnit: p.packUnit || DEFAULT_UNIT,
      minStock: p.minStock === undefined ? '' : String(p.minStock),
      description: p.description || '', images: p.images || [],
      barcodes: (p.barcodes || []).slice(1), barcodeDraft: p.barcodes?.[0] || '',
      warehouseId: warehouseFilter === 'ALL' ? defaultWarehouseId : warehouseFilter,
      stock: '',
    });
    setError(null);
    setShowForm(true);
  };

  /**
   * Код в карточку товара. Код другого товара не принимаем и называем, чей он:
   * один код на два товара — и касса пробьёт не тот.
   * @returns текст ошибки или null
   */
  const addFormBarcode = (raw: string): string | null => {
    if (!normalizeBarcode(raw)) return null;
    // Ссылку в поле штрихкода не пускаем и при ручном вводе — это не код товара.
    const extracted = extractProductCode(raw);
    if ('error' in extracted) return extracted.error;
    const { code } = extracted;
    const owner = barcodeOwner(products, code, editing?.id);
    if (owner) return `Штрихкод ${code} уже у товара «${owner.name}»`;
    // Код встаёт прямо в поле «Штрихкод» — туда, куда человек смотрит после скана.
    // Раньше он уходил строкой под поле, а само поле оставалось пустым, и казалось,
    // что скан не сработал.
    setForm(f => ({ ...f, barcodeDraft: code, barcodes: f.barcodes.filter(c => c !== code) }));
    return null;
  };

  // Внутренний код для товара без заводского штрихкода: развес, своё производство.
  const generateFormBarcode = () => {
    const [code] = generateInternalBarcodes(
      [...products, { ...(editing || {}), id: '__form__', barcodes: [form.barcodeDraft, ...form.barcodes].filter(Boolean) } as Product], 1);
    setForm(f => ({ ...f, barcodeDraft: code }));
  };

  /** Код из каталога: известный товар открываем, неизвестный предлагаем завести. */
  const handleCatalogCode = (code: string): ScanOutcome => {
    const match = findProductByCode(products, code);
    if (match) {
      setUnknownCode(null);
      if (match.product.isArchived) setShowArchived(true);
      setOpenProductId(match.product.id);
      return { tone: 'ok', title: match.product.name };
    }
    setUnknownCode(code);
    return { tone: 'warn', title: 'Товара с таким кодом нет', subtitle: code, close: true };
  };

  // Ручной сканер. В открытую карточку он вписывает код, в каталоге ищет товар.
  // На вкладке операций коды принимает сама операция — у неё свой обработчик.
  useBarcodeScanInput(code => {
    if (showForm) { setError(addFormBarcode(code)); return; }
    scanBeep(handleCatalogCode(code).tone);
  }, (section === 'catalog' || showForm) && !labelIds && !scanFor && !variantSheet);

  const addImages = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      const urls: string[] = [];
      for (const file of Array.from(files).slice(0, 5)) {
        const { file: compressed } = await compressImageFile(file);
        urls.push(await api.uploadProductImage(compressed));
      }
      setForm(f => ({ ...f, images: [...f.images, ...urls].slice(0, 5) }));
      setError(null);
    } catch (e: any) {
      setError(friendlyError(e, 'Не удалось загрузить картинку'));
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    if (!form.name.trim()) { setError('Название обязательно'); return; }
    // Минус в начальном остатке взялся бы из ниоткуда: движения под него нет,
    // и объяснить такой остаток потом нечем. Недостачу оформляют инвентаризацией.
    if (!editing && num(form.stock) < 0) {
      setError('Остаток не может быть отрицательным. Недостачу проводят инвентаризацией.');
      return;
    }
    // Основной код — из поля «Штрихкод», дополнительные — из списка под ним.
    let draftCode = '';
    if (normalizeBarcode(form.barcodeDraft)) {
      const extracted = extractProductCode(form.barcodeDraft);
      if ('error' in extracted) { setError(extracted.error); return; }
      draftCode = extracted.code;
    }
    // Ссылка, сохранённая раньше, пока камера принимала QR, тоже не проходит:
    // человек увидит ошибку и уберёт её из списка кодов.
    const badSaved = form.barcodes.find(c => 'error' in extractProductCode(c));
    if (badSaved) { setError(`«${badSaved}» — ссылка, а не штрихкод. Уберите её из списка кодов.`); return; }
    const codes = Array.from(new Set([draftCode, ...form.barcodes].filter(Boolean)));
    for (const code of codes) {
      const owner = barcodeOwner(products, code, editing?.id);
      if (owner) { setError(`Штрихкод ${code} уже у товара «${owner.name}»`); return; }
    }
    setSaving(true);
    try {
      const product: Product = {
        id: editing?.id || crypto.randomUUID(),
        userId: editing?.userId || '',
        name: form.name.trim(),
        price: num(form.price),
        category: form.category.trim() || 'Общее',
        // Остаток правится только движениями — здесь берём текущий, чтобы
        // редактирование карточки не превращалось в тихую корректировку склада.
        stock: editing?.stock ?? 0,
        // Раскладку по складам переносим как есть: карточку пересобирают заново,
        // и без этой строки правка названия стирала принадлежность складам —
        // остаток схлопывался в общий и «переезжал» на основной склад.
        warehouseStocks: editing?.warehouseStocks,
        sku: form.sku.trim() || undefined,
        barcodes: codes.length ? codes : undefined,
        buyPrice: form.buyPrice === '' ? undefined : num(form.buyPrice),
        unit: form.unit.trim() || DEFAULT_UNIT,
        // Вложение есть только у упаковок: у килограмма его спрашивать незачем,
        // а оставшееся от прошлой единицы число вводило бы в заблуждение.
        packSize: isPackUnit(form.unit) && form.packSize !== '' ? num(form.packSize) : undefined,
        packUnit: isPackUnit(form.unit) && form.packSize !== '' ? (form.packUnit || DEFAULT_UNIT) : undefined,
        images: form.images.length ? form.images : undefined,
        minStock: form.minStock === '' ? undefined : num(form.minStock),
        description: form.description.trim() || undefined,
        isArchived: editing?.isArchived,
        // Карточку собираем заново — поля варианта переносим явно, иначе правка
        // одного размера отцепляла бы его от модели
        variantGroupId: editing?.variantGroupId,
        variantBase: editing?.variantBase,
        variantAttrs: editing?.variantAttrs,
        variantOptions: editing?.variantOptions,
        variantPhoto: editing?.variantPhoto,
        variantPhotoBy: editing?.variantPhotoBy,
        sortOrder: editing?.sortOrder,
        updatedAt: new Date().toISOString(),
      };
      // Начальный остаток нового товара — это приход, а не тихая правка числа:
      // без движения остаток нечем объяснить, и склад перестаёт сходиться.
      const startQty = editing ? 0 : num(form.stock);
      const warehouseId = form.warehouseId || defaultWarehouseId;
      // Ячейку выбранного склада заводим всегда, даже с нулём: выбранный склад —
      // это «где товар живёт», а не только «сколько привезли». Без ячейки товар
      // не принадлежал никакому складу и был виден лишь при «Всех складах».
      await onSaveProduct(editing ? product : applyStockDelta(product, warehouseId, startQty));
      if (startQty > 0) {
        await onAddMovement({
          id: crypto.randomUUID(),
          userId: product.userId,
          productId: product.id,
          type: 'IN',
          quantity: startQty,
          unitPrice: product.buyPrice,
          warehouseId,
          note: 'Начальный остаток',
          date: new Date().toISOString(),
        });
      }
      // Только что заведённый товар должен быть виден: если смотрят на другой склад,
      // переводим взгляд на тот, куда его положили. Иначе сохранение выглядит как
      // «товар не сохранился».
      if (!editing) {
        setWarehouseFilter(prev => (prev === 'ALL' ? prev : warehouseId));
      }
      if (opsPending && codes.includes(opsPending)) setOpsAdded({ productId: product.id, at: Date.now() });
      setOpsPending(null);
      setShowForm(false);
      setEditing(null);
      setForm(emptyForm);
      setError(null);
    } catch (e: any) {
      setError(friendlyError(e, 'Не удалось сохранить товар'));
    } finally {
      setSaving(false);
    }
  };

  /**
   * Сохранение модели с вариантами. Каждый вариант — обычный товар; начальный
   * остаток нового варианта — приходом, как у одиночного товара (см. save).
   */
  const saveVariants = async (rows: VariantSaveRow[], warehouseId: string) => {
    for (const { product, startQty } of rows) {
      const isNew = !products.some(p2 => p2.id === product.id);
      await onSaveProduct(isNew ? applyStockDelta(product, warehouseId || defaultWarehouseId, startQty) : product);
      if (isNew && startQty > 0) {
        await onAddMovement({
          id: crypto.randomUUID(),
          userId: product.userId,
          productId: product.id,
          type: 'IN',
          quantity: startQty,
          unitPrice: product.buyPrice,
          warehouseId: warehouseId || defaultWarehouseId,
          note: 'Начальный остаток',
          date: new Date().toISOString(),
        });
      }
    }
  };

  const submitMovement = async () => {
    if (!movementFor) return;
    const qty = num(movementQty);
    if (qty <= 0) { setError('Количество должно быть больше нуля'); return; }
    // Приход и возврат увеличивают остаток, списание и продажа уменьшают.
    const sign = movementType === 'IN' || movementType === 'RETURN' ? 1 : -1;
    // Корректировку считаем от остатка выбранного склада, а не от общего по
    // магазину: иначе пересчёт одной точки увёл бы в минус остальные.
    const warehouseId = movementWh || defaultWarehouseId;
    const delta = movementType === 'CORRECTION' ? qty - stockAt(movementFor, warehouseId) : sign * qty;

    setSaving(true);
    try {
      await onAddMovement({
        id: crypto.randomUUID(),
        userId: movementFor.userId,
        productId: movementFor.id,
        type: movementType,
        quantity: delta,
        unitPrice: movementPrice === '' ? undefined : num(movementPrice),
        note: movementNote.trim() || undefined,
        warehouseId,
        date: new Date().toISOString(),
      });
      await onSaveProduct(applyStockDelta(movementFor, warehouseId, delta));
      setMovementFor(null); setMovementQty(''); setMovementPrice(''); setMovementNote('');
      setError(null);
    } catch (e: any) {
      setError(friendlyError(e, 'Не удалось записать движение'));
    } finally {
      setSaving(false);
    }
  };

  const inputCls = 'w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-sm text-slate-700 dark:text-slate-200 outline-none focus:border-indigo-400';
  // Подпись над полем карточки товара. Название внутри поля пропадало, как только
  // в нём появлялось значение, — и в заполненной карточке было не понять, где
  // цена закупа, а где продажи.
  const labelCls = 'block text-[11px] font-bold text-slate-500 dark:text-slate-400 px-0.5';

  // Каким станет остаток, если записать движение. По нему предупреждаем о минусе:
  // склад в минусе — это недостача, и человек должен увидеть её до записи, а не
  // обнаружить в каталоге.
  const movementOutcome = (() => {
    if (!movementFor || !movementQty.trim()) return null;
    const warehouseId = movementWh || defaultWarehouseId;
    const qty = num(movementQty);
    if (qty <= 0) return null;
    const before = stockAt(movementFor, warehouseId);
    const after = movementType === 'CORRECTION'
      ? qty
      : before + (movementType === 'IN' || movementType === 'RETURN' ? qty : -qty);
    return { before, after };
  })();
  const movementIntoMinus = !!movementOutcome && movementOutcome.after < 0;

  const openProduct = products.find(p => p.id === openProductId) || null;

  // Каталог с моделями: варианты одной модели — одной карточкой. В режиме
  // выбора и перестановки — плоским списком: там действуют над отдельными товарами.
  const catalogEntries: CatalogEntry[] = reorder || selection
    ? listed.map(p2 => ({ kind: 'single' as const, product: p2 }))
    : groupCatalog(listed);

  const renderGroup = (g: Extract<CatalogEntry, { kind: 'group' }>) => {
    const open = openGroups.has(g.groupId);
    const total = g.items.reduce((n, p2) => n + stockOf(p2), 0);
    const low = g.items.filter(isLow).length;
    const range = priceRange(g.items);
    const cover = g.items.find(p2 => p2.images?.length)?.images?.[0];
    const toggle = () => setOpenGroups(prev => {
      const next = new Set(prev);
      if (next.has(g.groupId)) next.delete(g.groupId); else next.add(g.groupId);
      return next;
    });
    return (
      <div key={`g_${g.groupId}`} className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-100 dark:border-slate-700 overflow-hidden">
        <div onClick={toggle} className="p-3 flex items-center gap-3 cursor-pointer active:bg-slate-50 dark:active:bg-slate-700/50">
          <div className="relative w-16 h-16 shrink-0">
            {/* Стопка карточек — сразу видно, что внутри несколько товаров */}
            <span className="absolute inset-0 translate-x-1 -translate-y-1 rounded-xl bg-slate-200 dark:bg-slate-600" />
            <div className="relative w-16 h-16 rounded-xl bg-slate-100 dark:bg-slate-700 overflow-hidden flex items-center justify-center ring-2 ring-white dark:ring-slate-800">
              <ProductImage src={cover} className="w-full h-full object-cover" loading="lazy" draggable={false}
                            fallback={<span className="text-slate-400 text-xl">📦</span>} />
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-bold text-slate-800 dark:text-white truncate">{g.base}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              <span className="font-semibold text-indigo-600 dark:text-indigo-300">{g.items.length} вар.</span>
              {' · '}{range.min === range.max ? `${money(range.min)} ₽` : `${money(range.min)}–${money(range.max)} ₽`}
            </p>
            <p className={`text-xs font-bold mt-0.5 ${low ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'}`}>
              {money(total)} {unitOf(g.items[0].unit)}{low ? ` · мало у ${low}` : ''}
            </p>
          </div>
          <button onClick={e => { e.stopPropagation(); setGroupMenu(g); }}
                  aria-label="Действия с моделью"
                  className="shrink-0 w-9 h-9 rounded-lg text-slate-400 text-lg leading-none active:bg-slate-100 dark:active:bg-slate-700">
            ⋮
          </button>
          <span className={`shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
          </span>
        </div>
        {open && (
          <div className="border-t border-slate-100 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-700 bg-slate-50/60 dark:bg-slate-900/30">
            {g.items.map(p2 => (
              <button key={p2.id} type="button" onClick={() => setOpenProductId(p2.id)}
                      className="w-full pl-4 pr-3 py-2.5 flex items-center gap-3 text-left active:bg-slate-100 dark:active:bg-slate-700/50">
                <span className="w-9 h-9 shrink-0 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-700 flex items-center justify-center">
                  <ProductImage src={p2.images?.[0]} className="w-full h-full object-cover" loading="lazy" draggable={false}
                                fallback={<span className="text-xs text-slate-400">📦</span>} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-slate-800 dark:text-white truncate">{variantLabel(p2)}</span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">{p2.sku || 'без артикула'}{p2.barcodes?.[0] ? ` · ${p2.barcodes[0]}` : ''}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-sm font-bold text-slate-800 dark:text-white tabular-nums">{money(p2.price)} ₽</span>
                  <span className={`block text-[11px] font-bold tabular-nums ${isLow(p2) ? 'text-amber-600 dark:text-amber-400' : stockOf(p2) > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`}>
                    {money(stockOf(p2))} {unitOf(p2.unit)}
                  </span>
                </span>
                <span role="button" tabIndex={0} aria-label="Действия с вариантом"
                      onClick={e => { e.stopPropagation(); setMenuProduct(p2); }}
                      className="shrink-0 w-8 h-8 -mr-1 rounded-lg flex items-center justify-center text-slate-400 text-lg leading-none active:bg-slate-200 dark:active:bg-slate-700">⋮</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
    <div className="space-y-4 pb-10">
      <div className="flex items-center gap-3">
        {/* На десктопе стрелка не нужна: раздел виден в сайдбаре, и уходить
            из него некуда — это не подстраница, а сам раздел. */}
        <TopBarBack onClick={onBack} hideOnDesktop />
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-bold text-slate-800 dark:text-white">Склад</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {totals.items} позиций · {money(totals.units)} ед.
          </p>
        </div>
        {/* Действие принадлежит вкладке: на операциях добавлять нечего, а
            «+ Склад» на своей вкладке живёт там же, где «+ Товар» на своей —
            рука ищет кнопку в одном месте. */}
        {section === 'catalog' && (
          <button onClick={() => setShowPriceList(true)}
                  title="Прайс-лист в PDF с фото товаров"
                  className="px-4 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm active:scale-95 transition-transform shrink-0 flex items-center gap-1.5">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" />
            </svg>
            <span className="hidden sm:inline">Прайс-лист</span>
          </button>
        )}
        {section === 'catalog' && (
          <button onClick={() => openNew()}
                  className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-bold text-sm active:scale-95 transition-transform shrink-0">
            + Товар
          </button>
        )}
        {section === 'places' && (
          <button onClick={() => setWhForm({ name: '', address: '' })}
                  className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-bold text-sm active:scale-95 transition-transform shrink-0">
            + Склад
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-900/20 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="relative flex p-1 rounded-[26px] bg-white/60 dark:bg-slate-800/60 border border-white/70 dark:border-slate-700 shadow-sm">
        <TabPill index={section === 'catalog' ? 0 : section === 'ops' ? 1 : 2} count={3} pad={4} />
        {([['catalog', 'Товары'], ['ops', 'Операции'], ['places', 'Склады']] as const).map(([id, label]) => (
          <button key={id} onClick={() => setSection(id)}
                  className={`relative z-10 flex-1 min-w-0 py-2.5 text-sm font-bold rounded-xl transition-colors ${
                    section === id ? 'text-indigo-600 dark:text-indigo-300' : 'text-slate-500'
                  }`}>{label}</button>
        ))}
      </div>

      {section === 'ops' && (
        <WarehouseOps
          products={products}
          movements={movements}
          warehouses={shownWarehouses}
          warehouseId={warehouseFilter === 'ALL' ? undefined : warehouseFilter}
          onWarehouseChange={setWarehouseFilter}
          suppliers={suppliers}
          onPost={onPostBatch}
          showCents={appSettings?.showCents}
          onCreateProduct={code => { setOpsPending(code); openNew(code); }}
          addedProduct={opsAdded}
          paused={showForm || !!scanFor}
        />
      )}

      {section === 'places' && (
        <div className="space-y-3">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Операции идут на выбранный склад, а выручка магазина — на привязанный к нему счёт.
          </p>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {shownWarehouses.map(w => {
              const account = accounts.find(a => a.id === w.accountId);
              const stat = warehouseStats(w.id);
              return (
                <div key={w.id}
                     className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-100 dark:border-slate-700 p-3.5 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold text-slate-800 dark:text-white truncate">{w.name}</p>
                    {w.isMain && (
                      <span className="shrink-0 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400 text-[10px] font-bold uppercase tracking-wide">
                        Основной
                      </span>
                    )}
                  </div>

                  {/* Цифры в строку: их три, и каждая в своей коробке растягивала
                      карточку в высоту, ничего не добавляя к пониманию. */}
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {stat.items} поз. · {money(stat.units)} ед. · {money(stat.cost)} ₽ в закупе
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {w.address || 'Адрес не указан'}
                  </p>
                  <p className="text-xs truncate">
                    <span className="text-slate-400">Счёт: </span>
                    <span className={account ? 'font-semibold text-slate-700 dark:text-slate-200' : 'text-slate-400'}>
                      {account ? account.name : 'не привязан'}
                    </span>
                  </p>

                  <div className="flex gap-2 pt-0.5">
                    <button onClick={() => setWhForm(w)}
                            className="flex-1 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold">
                      Изменить
                    </button>
                    {!w.isMain && (
                      <button onClick={async () => {
                                if (!await appConfirm(`Удалить склад «${w.name}»? Остатки на нём останутся в истории движений.`)) return;
                                await onDeleteWarehouse(w.id);
                              }}
                              className="px-3 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-900/20 text-rose-600 dark:text-rose-400 text-xs font-bold">
                        Удалить
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {section === 'catalog' && (<>
      {/* Склад — первым делом: он задаёт, про какие остатки вообще весь экран.
          Отдельной карточкой, а не рядом чипсов: складов бывает десяток, и
          строка чипсов превращалась в ленту, где текущий склад ещё поискать. */}
      {!selection && !reorder && shownWarehouses.length > 1 && (
        <button type="button" onClick={() => setWhPickerOpen(true)}
                className="app-card w-full flex items-center gap-3 p-3 pr-5 rounded-[28px] border border-indigo-100 dark:border-indigo-900/40 bg-white/70 dark:bg-slate-800/60 text-left active:scale-[0.99] transition-transform">
          <span className="shrink-0 w-14 h-14 rounded-2xl bg-indigo-50 dark:bg-slate-900 flex items-center justify-center text-indigo-500 dark:text-indigo-300">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 10.5 12 4l9 6.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
              <path d="M7 12h10M7 15.5h10M7 19h10" />
            </svg>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-indigo-500 dark:text-indigo-300">
              Текущий склад
            </span>
            <span className="block text-lg font-bold text-slate-800 dark:text-white truncate">
              {warehouseFilter === 'ALL'
                ? 'Все склады'
                : shownWarehouses.find(w => w.id === warehouseFilter)?.name || 'Все склады'}
            </span>
          </span>
          <svg className="shrink-0 text-slate-400" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="8 9 12 5 16 9" />
            <polyline points="16 15 12 19 8 15" />
          </svg>
        </button>
      )}

      {/* Панель выбора заменяет фильтры целиком: пока идёт выбор, человек
          занят другим делом, и поиск с категориями ему только мешают. */}
      {selection ? (
        <div className="sticky top-0 z-20 bg-white dark:bg-slate-800 rounded-2xl border border-indigo-200 dark:border-indigo-900/50 shadow-sm p-3 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <p className="font-bold text-slate-800 dark:text-white">Выбрано {selectedIds.length}</p>
            <div className="flex gap-2">
              <button onClick={() => setSelectedIds(listed.map(p => p.id))}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold">
                Все
              </button>
              <button onClick={() => setSelectedIds([])}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold">
                Снять
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button disabled={bulkBusy} onClick={() => setLabelIds(selectedIds)}
                    className="py-2 rounded-xl bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-300 text-xs font-bold disabled:opacity-50">
              Этикетки
            </button>
            <button disabled={bulkBusy} onClick={() => setBulkCategory('')}
                    className="py-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold disabled:opacity-50">
              Категория
            </button>
            <button disabled={bulkBusy}
                    onClick={() => runBulk(p => onSaveProduct({ ...p, isArchived: !showArchived, updatedAt: new Date().toISOString() }))}
                    className="py-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold disabled:opacity-50">
              {showArchived ? 'Вернуть' : 'В архив'}
            </button>
            <button disabled={bulkBusy}
                    onClick={async () => {
                      if (!await appConfirm(`Удалить ${selectedIds.length} товар(ов) без возможности восстановления?`)) return;
                      runBulk(p => onDeleteProduct(p.id));
                    }}
                    className="py-2 rounded-xl bg-rose-50 dark:bg-rose-900/20 text-rose-600 dark:text-rose-400 text-xs font-bold disabled:opacity-50">
              Удалить
            </button>
          </div>
        </div>
      ) : reorder ? (
        <div className="sticky top-0 z-20 bg-white dark:bg-slate-800 rounded-2xl border border-indigo-200 dark:border-indigo-900/50 shadow-sm p-3 flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Тяните за ручку слева, чтобы поменять порядок
          </p>
          <button disabled={bulkBusy} onClick={saveOrder}
                  className="shrink-0 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold disabled:opacity-50">
            {bulkBusy ? 'Сохраняем…' : 'Готово'}
          </button>
        </div>
      ) : null}

      {!selection && !reorder && (
      <div className="flex gap-2">
        <input value={search} onChange={e => setSearch(e.target.value)}
               placeholder="Название, артикул или штрихкод" className={inputCls} />
        <ScanButton onClick={() => setScanFor('catalog')} />
        <button onClick={enterReorder} aria-label="Порядок"
                className="shrink-0 px-3 rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-500 dark:text-slate-300 text-lg">
          ⇅
        </button>
      </div>
      )}

      {unknownCode && !selection && !reorder && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 px-4 py-3 flex items-center gap-3">
          <p className="flex-1 min-w-0 text-sm text-amber-800 dark:text-amber-300">
            Товара со штрихкодом <span className="font-bold break-all">{unknownCode}</span> нет в каталоге
          </p>
          <button onClick={() => { const code = unknownCode; setUnknownCode(null); openNew(code); }}
                  className="shrink-0 px-3 py-1.5 rounded-lg bg-amber-500 text-white text-xs font-bold">
            Создать
          </button>
          <button onClick={() => setUnknownCode(null)} aria-label="Скрыть"
                  className="shrink-0 font-bold text-amber-700 dark:text-amber-300 opacity-60">✕</button>
        </div>
      )}

      {/* Сколько денег лежит на складе. Раньше в шапке была одна цифра закупа —
          по ней не понять ни сколько склад принесёт, ни сколько в нём наценки.
          Остаток в штуках здесь не повторяем — он уже показан в шапке. */}
      {!selection && !reorder && totals.items > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:gap-3">
          {[
            { label: 'Закуп', value: `${money(totals.cost)} ₽`, hint: 'вложено в товар' },
            { label: 'Продажа', value: `${money(totals.retail)} ₽`, hint: `наценка ${money(totals.margin)} ₽`,
              tone: 'text-emerald-600 dark:text-emerald-400' },
          ].map(s => (
            <div key={s.label} className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-100 dark:border-slate-700 p-3">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide leading-tight">{s.label}</p>
              <p className={`text-base sm:text-lg font-bold truncate ${s.tone || 'text-slate-800 dark:text-white'}`}>{s.value}</p>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 truncate">{s.hint}</p>
            </div>
          ))}
        </div>
      )}

      {!selection && !reorder && (
      <div className="flex flex-wrap gap-2">
        <button onClick={() => setCategory('ALL')}
                className={`px-3.5 py-2 rounded-full text-xs font-bold ${category === 'ALL' ? 'glass-surface text-indigo-600 dark:text-indigo-300' : 'bg-white/60 dark:bg-slate-800/60 border border-white/70 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}>
          Все
        </button>
        {categories.map(c => (
          <button key={c} onClick={() => setCategory(c)}
                  className={`px-3.5 py-2 rounded-full text-xs font-bold ${category === c ? 'glass-surface text-indigo-600 dark:text-indigo-300' : 'bg-white/60 dark:bg-slate-800/60 border border-white/70 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}>
            {c}
          </button>
        ))}
        {totals.low > 0 && (
          <button onClick={() => setOnlyLow(v => !v)}
                  className={`px-3.5 py-2 rounded-full text-xs font-bold ${onlyLow ? 'bg-amber-500 text-white' : 'bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800'}`}>
            Мало на складе · {totals.low}
          </button>
        )}
        <button onClick={() => setShowArchived(v => !v)}
                className={`px-3.5 py-2 rounded-full text-xs font-bold ${showArchived ? 'bg-slate-700 text-white' : 'bg-white/60 dark:bg-slate-800/60 border border-white/70 dark:border-slate-700 text-slate-500 dark:text-slate-400'}`}>
          Архив
        </button>

        {/* Порядок каталога. Пока список короткий, сортировка не нужна — она
            появляется там, где глазами уже не пересчитать. */}
        {!reorder && totals.items > 5 && (
          <div className="flex items-center rounded-full bg-slate-100 dark:bg-slate-800 p-0.5 ml-auto">
            {([
              { id: 'NAME', label: 'А–Я' },
              { id: 'STOCK', label: 'По остатку' },
              { id: 'VALUE', label: 'По стоимости' },
            ] as const).map(s => (
              <button key={s.id} onClick={() => setSort(s.id)}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-bold transition-colors ${
                        sort === s.id
                          ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-white shadow-sm'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}>
                {s.label}
              </button>
            ))}
          </div>
        )}
      </div>
      )}

      {listed.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400 py-8 text-center">
          {products.length === 0
            ? 'Товаров пока нет. Добавьте первый.'
            : warehouseFilter !== 'ALL' && !search && category === 'ALL' && !onlyLow
            ? `На складе «${shownWarehouses.find(w => w.id === warehouseFilter)?.name || ''}» пока пусто — оприходуйте товар в операциях.`
            : 'Ничего не найдено.'}
        </p>
      ) : (
        <div className="grid gap-3"
             onPointerMove={e => { if (dragId) dragOver(e.clientY); }}
             onPointerUp={() => setDragId(null)}
             onPointerCancel={() => setDragId(null)}>
          {catalogEntries.map(entry => {
            if (entry.kind === 'group') return renderGroup(entry);
            const p = entry.product;
            const checked = selectedIds.includes(p.id);
            return (
            <div key={p.id} id={`prow_${p.id}`}
                 onPointerDown={e => { if (!reorder && e.pointerType !== 'mouse') startLongPress(p.id, e.clientX, e.clientY); }}
                 onPointerMove={e => moveLongPress(e.clientX, e.clientY)}
                 onPointerUp={cancelLongPress}
                 onPointerCancel={cancelLongPress}
                 onContextMenu={e => { if (!reorder) { e.preventDefault(); toggleSelected(p.id); } }}
                 onClick={() => {
                   if (reorder) return;
                   if (selection) { toggleSelected(p.id); return; }
                   setOpenProductId(p.id);
                 }}
                 className={`bg-white dark:bg-slate-800 rounded-2xl border p-3 flex items-center gap-3 cursor-pointer transition-colors ${
                   dragId === p.id
                     ? 'border-indigo-500 shadow-lg opacity-90'
                     : checked
                     ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/30'
                     : 'border-slate-100 dark:border-slate-700 active:bg-slate-50 dark:active:bg-slate-700/50'
                 }`}>
              {reorder && (
                // Тянуть можно только за ручку: строка целиком осталась бы
                // конфликтовать с прокруткой списка.
                <span
                  onPointerDown={e => {
                    e.preventDefault(); e.stopPropagation();
                    // Захват указателя: палец может уехать за пределы ручки, а
                    // события должны продолжать приходить сюда — иначе строка
                    // «отцепляется» на первом же резком движении.
                    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                    startDrag(p.id);
                  }}
                  onPointerMove={e => { if (dragId) dragOver(e.clientY); }}
                  onPointerUp={() => setDragId(null)}
                  onPointerCancel={() => setDragId(null)}
                  className="shrink-0 w-8 h-10 flex items-center justify-center text-slate-400 text-lg cursor-grab touch-none select-none"
                  aria-label="Перетащить">⣿</span>
              )}

              {selection && (
                <span className={`shrink-0 w-6 h-6 rounded-full border-2 flex items-center justify-center text-xs font-bold ${
                  checked ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-300 dark:border-slate-600 text-transparent'
                }`}>✓</span>
              )}

              <div className="w-16 h-16 rounded-xl bg-slate-100 dark:bg-slate-700 overflow-hidden shrink-0 flex items-center justify-center">
                <ProductImage src={p.images?.[0]} className="w-full h-full object-cover" loading="lazy" draggable={false}
                              fallback={<span className="text-slate-400 text-xl">📦</span>} />
              </div>

              <div className="min-w-0 flex-1">
                <p className="font-bold text-slate-800 dark:text-white truncate">{p.name}</p>
                {/* Цена закупа из строки убрана: список открывают, чтобы найти
                    товар и вспомнить, почём он продаётся, — а закуп виден
                    посторонним через плечо. Он остался в карточке товара. */}
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {p.sku ? `${p.sku} · ` : ''}{money(p.price)} ₽
                </p>
                <p className={`text-xs font-bold mt-0.5 ${isLow(p) ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'}`}>
                  {money(stockOf(p))} {unitOf(p.unit)}
                  {/* Вложение в списке — обычным начертанием: это про товар, а
                      не про остаток, и спорить с числом слева оно не должно. */}
                  {packLabel(p) && <span className="font-normal"> · {packLabel(p)}</span>}
                  {isLow(p) ? ' · мало' : ''}
                </p>
              </div>

              {/* Три кнопки в строке съедали место у названия и цены — ради
                  действий, которые нужны не в каждой строке. Само нажатие на
                  товар теперь открывает карточку, а действия ушли под
                  троеточие. */}
              {!reorder && !selection && (
                <button onClick={e => { e.stopPropagation(); setMenuProduct(p); }}
                        aria-label="Действия"
                        className="shrink-0 w-9 h-9 rounded-lg text-slate-400 text-lg leading-none active:bg-slate-100 dark:active:bg-slate-700">
                  ⋮
                </button>
              )}
            </div>
            );
          })}
        </div>
      )}

      </>)}

      {/* Действия с моделью целиком: варианты, этикетки, архив, удаление */}
      <Sheet open={!!groupMenu} onClose={() => setGroupMenu(null)} className="sm:max-w-sm p-4 pt-7 space-y-3">
        {groupMenu && (
          <>
            <div className="flex items-center gap-3 px-1">
              <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-700 overflow-hidden shrink-0 flex items-center justify-center">
                <ProductImage src={groupMenu.items.find(p2 => p2.images?.[0])?.images?.[0]} className="w-full h-full object-cover" draggable={false}
                              fallback={<span className="text-slate-400 text-lg">📦</span>} />
              </div>
              <div className="min-w-0">
                <p className="font-bold text-slate-900 dark:text-white truncate">{groupMenu.base}</p>
                <p className="text-[13px] text-slate-500 dark:text-slate-400">{groupMenu.items.length} вар. · {money(groupMenu.items.reduce((sum, p2) => sum + stockOf(p2), 0))} {unitOf(groupMenu.items[0].unit)}</p>
              </div>
            </div>
            <ActionGroup>
              <ActionRow icon={ICONS.Edit} label="Изменить модель и варианты" tone="indigo"
                         onClick={() => { const g = groupMenu; setGroupMenu(null); setVariantSheet({ groupId: g.groupId }); }} />
              <ActionRow icon={PRINT_ICON} label="Этикетки для всех вариантов" tone="sky"
                         onClick={() => { const g = groupMenu; setGroupMenu(null); setLabelIds(g.items.map(p2 => p2.id)); }} />
            </ActionGroup>
            <ActionGroup>
              <ActionRow icon={groupMenu.items[0].isArchived ? ICONS.Unarchive : ICONS.Archive}
                         label={groupMenu.items[0].isArchived ? 'Вернуть модель из архива' : 'Модель в архив'} tone="amber"
                         onClick={async () => {
                           const g = groupMenu;
                           setGroupMenu(null);
                           const archive = !g.items[0].isArchived;
                           for (const p2 of g.items) await onSaveProduct({ ...p2, isArchived: archive, updatedAt: new Date().toISOString() });
                         }} />
              <ActionRow icon={ICONS.Delete} label="Удалить модель" tone="rose"
                         onClick={async () => {
                           const g = groupMenu;
                           if (!await appConfirm({
                             title: `Удалить модель «${g.base}»?`,
                             message: `Удалятся все ${g.items.length} вар. без возможности восстановления. Продажи и движения склада в журнале останутся.`,
                             confirmLabel: 'Удалить', destructive: true,
                           })) return;
                           setGroupMenu(null);
                           for (const p2 of g.items) await onDeleteProduct(p2.id);
                         }} />
            </ActionGroup>
            <button onClick={() => setGroupMenu(null)} className={CANCEL_CLS}>Отмена</button>
          </>
        )}
      </Sheet>

      {/* Действия над товаром. Отдельным листом, а не рядом кнопок в строке:
          так строка остаётся про товар, а не про то, что с ним можно сделать. */}
      <Sheet open={!!menuProduct} onClose={() => setMenuProduct(null)} className="sm:max-w-sm p-4 pt-7 space-y-3">
        {menuProduct && (
          <>
            <div className="flex items-center gap-3 px-1">
              <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-700 overflow-hidden shrink-0 flex items-center justify-center">
                <ProductImage src={menuProduct.images?.[0]} className="w-full h-full object-cover" draggable={false}
                              fallback={<span className="text-slate-400 text-lg">📦</span>} />
              </div>
              <div className="min-w-0">
                <p className="font-bold text-slate-900 dark:text-white truncate">{menuProduct.name}</p>
                <p className="text-[13px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {money(stockOf(menuProduct))} {unitOf(menuProduct.unit)} · {money(menuProduct.price || 0)} ₽
                </p>
              </div>
            </div>
            <ActionGroup>
              <ActionRow icon={ICONS.Edit} label="Редактировать" tone="indigo"
                         onClick={() => { const p2 = menuProduct; setMenuProduct(null); openEdit(p2); }} />
              <ActionRow icon={ICONS.File} label="Добавить в документ" tone="emerald"
                         onClick={() => { const p2 = menuProduct; setMenuProduct(null); setMovementFor(p2); setMovementType('IN');
                           setMovementWh(warehouseFilter === 'ALL' ? defaultWarehouseId : warehouseFilter); setError(null); }} />
              <ActionRow icon={PRINT_ICON} label="Печать этикетки" tone="sky"
                         onClick={() => { const p2 = menuProduct; setMenuProduct(null); setLabelIds([p2.id]); }} />
              <ActionRow icon={ICONS.History} label="История" tone="violet"
                         onClick={() => { const p2 = menuProduct; setMenuProduct(null); setOpenProductTab('HISTORY'); setOpenProductId(p2.id); }} />
            </ActionGroup>
            {/* Архив и удаление — соседи по смыслу: и то и другое убирает товар
                из работы, разница лишь в том, можно ли вернуть. В форме правки
                им было не место: там правят карточку, а не судьбу товара. */}
            <ActionGroup>
              <ActionRow icon={menuProduct.isArchived ? ICONS.Unarchive : ICONS.Archive}
                         label={menuProduct.isArchived ? 'Вернуть из архива' : 'В архив'} tone="amber"
                         onClick={async () => {
                           const p2 = menuProduct;
                           setMenuProduct(null);
                           await onSaveProduct({ ...p2, isArchived: !p2.isArchived, updatedAt: new Date().toISOString() });
                         }} />
              <ActionRow icon={ICONS.Delete} label="Удалить" tone="rose"
                         onClick={async () => {
                           const p2 = menuProduct;
                           if (!await appConfirm(`Удалить «${p2.name}» без возможности восстановления?`)) return;
                           setMenuProduct(null);
                           await onDeleteProduct(p2.id);
                         }} />
            </ActionGroup>
            <button onClick={() => setMenuProduct(null)} className={CANCEL_CLS}>Отмена</button>
          </>
        )}
      </Sheet>

      {/* Категория для выбранных. Существующие списком, плюс поле для новой:
          заводить категорию отдельным экраном ради одного слова — лишний шаг. */}
      <Sheet open={bulkCategory !== null} onClose={() => setBulkCategory(null)} className="sm:max-w-sm max-h-[75vh] flex flex-col">
        {bulkCategory !== null && (
          <>
            <div className="p-4 border-b border-slate-100 dark:border-slate-700 shrink-0">
              <h3 className="font-bold text-slate-800 dark:text-white mb-2">
                Категория для {selectedIds.length} товар(ов)
              </h3>
              <input value={bulkCategory} onChange={e => setBulkCategory(e.target.value)}
                     placeholder="Новая категория" className={inputCls} />
            </div>
            <div className="overflow-y-auto p-2">
              {categories.map(c => (
                <button key={c} onClick={() => setBulkCategory(c)}
                        className={`w-full text-left px-4 py-3 rounded-xl font-semibold active:bg-slate-50 dark:active:bg-slate-700 ${
                          bulkCategory === c ? 'text-indigo-600 dark:text-indigo-300' : 'text-slate-700 dark:text-slate-200'
                        }`}>
                  {c}
                </button>
              ))}
            </div>
            <div className="p-4 border-t border-slate-100 dark:border-slate-700 flex gap-2">
              <button onClick={() => setBulkCategory(null)}
                      className="flex-1 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-bold text-sm">
                Отмена
              </button>
              <button
                disabled={bulkBusy || !bulkCategory.trim()}
                onClick={async () => {
                  const value = bulkCategory.trim();
                  setBulkCategory(null);
                  await runBulk(p => onSaveProduct({ ...p, category: value, updatedAt: new Date().toISOString() }));
                }}
                className="flex-1 py-2.5 rounded-xl bg-indigo-600 text-white font-bold text-sm disabled:opacity-50">
                Перенести
              </button>
            </div>
          </>
        )}
      </Sheet>

      {/* Форма склада */}
      <Sheet open={!!whForm} onClose={() => setWhForm(null)} className="sm:max-w-sm p-5 space-y-3">
        {whForm && (
          <>
            <h3 className="font-bold text-slate-800 dark:text-white">
              {whForm.id ? 'Склад' : 'Новый склад'}
            </h3>
            <input value={whForm.name || ''} onChange={e => setWhForm(prev => ({ ...prev, name: e.target.value }))}
                   placeholder="Название" className={inputCls} />
            <input value={whForm.address || ''} onChange={e => setWhForm(prev => ({ ...prev, address: e.target.value }))}
                   placeholder="Адрес" className={inputCls} />
            <div>
              <select value={whForm.accountId || ''} onChange={e => setWhForm(prev => ({ ...prev, accountId: e.target.value }))}
                      className={inputCls}>
                <option value="">Счёт выручки не выбран</option>
                {accounts.filter(a => !a.isArchived).map(a => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                Продажи с этого склада будут по умолчанию попадать на выбранный счёт.
              </p>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={!!whForm.isMain}
                     onChange={e => setWhForm(prev => ({ ...prev, isMain: e.target.checked }))} />
              Основной склад
            </label>
            <div className="flex gap-2 pt-1">
              <button onClick={() => setWhForm(null)}
                      className="flex-1 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-bold text-sm">
                Отмена
              </button>
              <button
                onClick={async () => {
                  if (!whForm.name?.trim()) { setError('Название склада обязательно'); return; }
                  await onSaveWarehouse({
                    id: whForm.id || crypto.randomUUID(),
                    userId: whForm.userId || '',
                    name: whForm.name.trim(),
                    address: whForm.address?.trim() || undefined,
                    accountId: whForm.accountId || undefined,
                    isMain: !!whForm.isMain,
                  });
                  setWhForm(null);
                }}
                className="flex-1 py-2.5 rounded-xl bg-indigo-600 text-white font-bold text-sm">
                Сохранить
              </button>
            </div>
          </>
        )}
      </Sheet>

      {/* Модальное окно карточки */}
      {variantSheet && (
        <VariantGroupSheet
          products={products}
          groupId={variantSheet.groupId}
          seed={variantSheet.seed}
          adopt={variantSheet.adopt}
          categories={categories}
          warehouses={shownWarehouses}
          defaultWarehouseId={warehouseFilter === 'ALL' ? defaultWarehouseId : warehouseFilter}
          onClose={() => setVariantSheet(null)}
          onSave={saveVariants}
          onDeleteGroup={async ids => { for (const id of ids) await onDeleteProduct(id); }}
        />
      )}

      <Sheet open={showForm} onClose={() => { setShowForm(false); setEditing(null); setForm(emptyForm); }} className="sm:max-w-lg max-h-[88vh] overflow-y-auto p-5 space-y-3">
        {showForm && (
          <>
            <h3 className="font-bold text-slate-800 dark:text-white">
              {editing ? 'Товар' : 'Новый товар'}
            </h3>

            {/* Одежда, обувь, телефоны: одна модель — много размеров и цветов */}
            {!editing && (
              <button type="button"
                      onClick={() => {
                        const seed: Partial<Product> = {
                          name: form.name.trim(), category: form.category.trim(),
                          price: form.price === '' ? undefined : num(form.price),
                          buyPrice: form.buyPrice === '' ? undefined : num(form.buyPrice),
                          images: form.images, unit: form.unit || DEFAULT_UNIT,
                          description: form.description.trim() || undefined,
                        };
                        setShowForm(false); setForm(emptyForm);
                        setVariantSheet({ seed });
                      }}
                      className="w-full flex items-center gap-3 p-3 rounded-2xl bg-indigo-50 dark:bg-indigo-500/10 ring-1 ring-indigo-100 dark:ring-indigo-500/20 text-left active:scale-[0.99] transition">
                <span className="w-9 h-9 shrink-0 rounded-xl bg-indigo-600 text-white flex items-center justify-center">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-indigo-700 dark:text-indigo-200">Товар с вариантами</span>
                  <span className="block text-[11px] text-indigo-600/80 dark:text-indigo-300/80">Размер, цвет, память — одна карточка, у каждого варианта свой остаток</span>
                </span>
              </button>
            )}
            {editing && !editing.variantGroupId && (
              <button type="button"
                      onClick={() => { const p2 = editing; setShowForm(false); setEditing(null); setForm(emptyForm); setVariantSheet({ adopt: p2 }); }}
                      className="w-full flex items-center justify-between gap-3 p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 text-left">
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-slate-800 dark:text-white">Добавить варианты</span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">Размер, цвет, память — этот товар станет первым вариантом, остаток и история сохранятся</span>
                </span>
                <span className="shrink-0 text-indigo-600 dark:text-indigo-300 text-lg">›</span>
              </button>
            )}
            {editing?.variantGroupId && (
              <button type="button"
                      onClick={() => { const gid = editing.variantGroupId!; setShowForm(false); setEditing(null); setForm(emptyForm); setVariantSheet({ groupId: gid }); }}
                      className="w-full flex items-center justify-between gap-3 p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 text-left">
                <span className="min-w-0">
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">Вариант модели «{editing.variantBase}»</span>
                  <span className="block text-sm font-bold text-slate-800 dark:text-white truncate">{variantLabel(editing)}</span>
                </span>
                <span className="shrink-0 text-xs font-bold text-indigo-600 dark:text-indigo-300">Все варианты ›</span>
              </button>
            )}

            <div className="flex gap-2 flex-wrap">
              {form.images.map((src, i) => (
                <div key={src} className="relative w-20 h-20 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-600">
                  <ProductImage src={src} className="w-full h-full object-cover"
                                fallback={<span className="flex h-full w-full items-center justify-center bg-slate-100 dark:bg-slate-700 text-slate-400">📦</span>} />
                  <button
                    onClick={() => setForm(f => ({ ...f, images: f.images.filter((_, n) => n !== i) }))}
                    className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-slate-900/70 text-white text-xs leading-none">×</button>
                </div>
              ))}
              {form.images.length < 5 && (
                <label className="w-20 h-20 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-600 flex items-center justify-center text-slate-400 cursor-pointer">
                  {uploading ? '…' : '+'}
                  <input type="file" accept="image/*" multiple className="hidden"
                         onChange={e => addImages(e.target.files)} />
                </label>
              )}
            </div>

            <label className="block">
              <span className={`${labelCls} mb-1`}>Название</span>
              <input value={form.name} onChange={e => setForm(prev => ({ ...prev, name: e.target.value }))} placeholder="Например, вода 0,5 л" className={inputCls} />
            </label>
            <div className="grid grid-cols-2 gap-x-2 gap-y-3">
              <label className="block min-w-0">
                <span className={`${labelCls} mb-1`}>Артикул</span>
                <span className="relative block">
                  <input value={form.sku} onChange={e => setForm(prev => ({ ...prev, sku: e.target.value }))}
                         placeholder="Необязательно" className={`${inputCls} pr-16`} />
                  {/* Следующий номер по порядку — и для нового товара, и для старого без артикула */}
                  {form.sku.trim() !== autoSku && (
                    <button type="button" onClick={() => setForm(prev => ({ ...prev, sku: autoSku }))}
                            title={`Подставить ${autoSku}`}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2 py-1 rounded-lg text-[11px] font-bold bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 active:scale-95">
                      Авто
                    </button>
                  )}
                </span>
                {skuTakenBy && (
                  <span className="block mt-1 text-[11px] font-medium text-amber-600 dark:text-amber-400 truncate">
                    Уже у «{skuTakenBy.name}»
                  </span>
                )}
              </label>
              <label className="block min-w-0">
                <span className={`${labelCls} mb-1`}>Категория</span>
                <input value={form.category} onChange={e => setForm(prev => ({ ...prev, category: e.target.value }))} placeholder="Общее" className={inputCls} list="warehouse-categories" />
              </label>
              {/* Закуп первым: товар заводят с накладной поставщика, и цену продажи
                  считают от закупа, а не наоборот. */}
              <label className="block min-w-0">
                <span className={`${labelCls} mb-1`}>Цена закупа</span>
                <input value={form.buyPrice} onChange={e => setForm(prev => ({ ...prev, buyPrice: e.target.value }))} placeholder="0" inputMode="decimal" className={inputCls} />
              </label>
              <label className="block min-w-0">
                <span className={`${labelCls} mb-1`}>Цена продажи</span>
                <input value={form.price} onChange={e => setForm(prev => ({ ...prev, price: e.target.value }))} placeholder="0" inputMode="decimal" className={inputCls} />
              </label>
              <UnitPicker
                unit={form.unit}
                packSize={form.packSize}
                packUnit={form.packUnit}
                onChange={next => setForm(prev => ({ ...prev, ...next }))}
                labelClassName={labelCls}
                inputClassName={inputCls}
              />
              <label className="block min-w-0">
                <span className={`${labelCls} mb-1`}>Мин. остаток</span>
                <input value={form.minStock} onChange={e => setForm(prev => ({ ...prev, minStock: e.target.value }))} placeholder="Не следить" inputMode="decimal" className={inputCls} />
              </label>
              {/* Новый товар сразу кладут на склад: указывать его отдельным
                  приходом после каждой карточки — лишний шаг, который все
                  забывают, и товар остаётся числиться нулём. */}
              {/* Склад спрашиваем, только когда их несколько: с одним складом
                  выбор из одного пункта — лишний вопрос. */}
              {!editing && shownWarehouses.length > 1 && (
                <label className="block min-w-0">
                  <span className={`${labelCls} mb-1`}>Склад</span>
                  <select value={form.warehouseId || defaultWarehouseId}
                          onChange={e => setForm(prev => ({ ...prev, warehouseId: e.target.value }))}
                          className={inputCls}>
                    {shownWarehouses.map(w => (
                      <option key={w.id} value={w.id}>{whLabel(w)}</option>
                    ))}
                  </select>
                </label>
              )}
              {!editing && (
                <label className="block min-w-0">
                  <span className={`${labelCls} mb-1`}>Остаток</span>
                  <input value={form.stock} onChange={e => setForm(prev => ({ ...prev, stock: e.target.value }))}
                         placeholder="0" inputMode="decimal" className={inputCls} />
                </label>
              )}
            </div>

            {/* Штрихкоды отдельно от артикула: артикул — внутреннее имя товара,
                а штрихкодов у него бывает несколько, и по ним товар находят
                касса и приход. */}
            <div className="space-y-2">
              {/* Не <label>: в строке ещё две кнопки, и нажатие на подпись не должно их задевать */}
              <span className={`${labelCls} mb-1`}>Штрихкод</span>
              <div className="flex gap-2">
                <input value={form.barcodeDraft}
                       onChange={e => setForm(prev => ({ ...prev, barcodeDraft: e.target.value }))}
                       onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setError(addFormBarcode(form.barcodeDraft)); } }}
                       onBlur={() => { if (form.barcodeDraft.trim()) setError(addFormBarcode(form.barcodeDraft)); }}
                       placeholder="Отсканируйте или введите" enterKeyHint="done" className={`${inputCls} tabular-nums`} />
                <ScanButton onClick={() => setScanFor('form')} />
                <button type="button" onClick={generateFormBarcode} title="Создать внутренний штрихкод"
                        className="shrink-0 px-3 rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-xs font-bold text-slate-600 dark:text-slate-300 active:scale-95 transition-transform">
                  Создать
                </button>
              </div>
              {/* Второй и следующие коды — у разных поставщиков или на групповой упаковке */}
              {form.barcodes.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="w-full text-[11px] text-slate-400 dark:text-slate-500">Дополнительные коды</span>
                  {form.barcodes.map(code => (
                    <span key={code}
                          className="inline-flex items-center gap-1 pl-3 pr-1 py-1 rounded-full bg-slate-100 dark:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 tabular-nums">
                      {code}
                      <button type="button" aria-label={`Убрать ${code}`}
                              onClick={() => setForm(f => ({ ...f, barcodes: f.barcodes.filter(c => c !== code) }))}
                              className="w-5 h-5 rounded-full text-slate-400 hover:text-rose-500 leading-none">×</button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Уже заведённые категории — нажатием. Набирать их заново значит
                рано или поздно завести «Телефоны» и «телефоны» двумя разными
                разделами каталога; новую по-прежнему можно просто напечатать. */}
            {categories.length > 0 && (
              <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-0.5 px-0.5">
                <datalist id="warehouse-categories">
                  {categories.map(c => <option key={c} value={c} />)}
                </datalist>
                {categories.map(c => (
                  <button key={c} type="button"
                          onClick={() => setForm(prev => ({ ...prev, category: prev.category === c ? '' : c }))}
                          className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-colors ${
                            form.category === c
                              ? 'bg-indigo-600 text-white'
                              : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                          }`}>
                    {c}
                  </button>
                ))}
              </div>
            )}
            <label className="block">
              <span className={`${labelCls} mb-1`}>Описание</span>
              <textarea value={form.description} onChange={e => setForm(prev => ({ ...prev, description: e.target.value }))}
                        placeholder="Необязательно" rows={2} className={inputCls} />
            </label>

            {/* Ошибка — прямо в карточке: строка ошибки экрана склада лежит под
                окном, и человек не видел бы, почему «Сохранить» не сработало. */}
            {error && (
              <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>
            )}

            {editing && (
              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                Остаток здесь не меняется — только через движения, иначе история склада не сойдётся.
              </p>
            )}

            <div className="flex gap-2 pt-1">
              <button onClick={() => { setShowForm(false); setEditing(null); setForm(emptyForm); }}
                      className="flex-1 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-bold text-sm">
                Отмена
              </button>
              <button disabled={saving} onClick={save}
                      className="flex-1 py-2.5 rounded-xl bg-indigo-600 text-white font-bold text-sm disabled:opacity-50">
                Сохранить
              </button>
            </div>
          </>
        )}
      </Sheet>

      {/* Движение по складу */}
      {/* Выбор склада листом: имя склада целиком, с остатком — по нему и узнают
          нужный, а не по обрезанному чипу. */}
      {whPickerOpen && (
        <Sheet onClose={() => setWhPickerOpen(false)} className="w-full sm:max-w-md p-2">
          {(requestClose: () => void) => (
            <>
              <p className="px-4 pt-3 pb-2 text-sm font-bold text-slate-500 dark:text-slate-400">Склад</p>
              {[{ id: 'ALL', name: 'Все склады' } as StockLocation, ...shownWarehouses].map(w => {
                const active = warehouseFilter === w.id;
                const stat = w.id === 'ALL' ? null : warehouseStats(w.id);
                return (
                  <button key={w.id} type="button"
                          onClick={() => { setWarehouseFilter(w.id); requestClose(); }}
                          className={`w-full text-left px-4 py-3 rounded-xl flex items-center gap-3 ${
                            active ? 'bg-indigo-50 dark:bg-indigo-900/20' : 'active:bg-slate-50 dark:active:bg-slate-700'
                          }`}>
                    <span className="min-w-0 flex-1">
                      <span className={`block font-semibold truncate ${active ? 'text-indigo-600 dark:text-indigo-300' : 'text-slate-700 dark:text-slate-200'}`}>
                        {whLabel(w)}
                      </span>
                      <span className="block text-xs text-slate-400">
                        {stat ? `${stat.items} поз. · ${money(stat.units)} ед.` : 'Остатки всех складов вместе'}
                      </span>
                    </span>
                    {active && <span className="shrink-0 text-indigo-600 dark:text-indigo-300 font-bold">✓</span>}
                  </button>
                );
              })}
            </>
          )}
        </Sheet>
      )}

      <Sheet open={!!movementFor} onClose={() => setMovementFor(null)} className="sm:max-w-md p-5 space-y-3">
        {movementFor && (
          <>
            <h3 className="font-bold text-slate-800 dark:text-white">{movementFor.name}</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Сейчас на складе: {money(stockAt(movementFor, movementWh || defaultWarehouseId))} {movementFor.unit || 'шт'}
            </p>

            {/* Склад движения выбирают до количества: одно и то же число
                означает разное на разных точках. */}
            {shownWarehouses.length > 1 && (
              <label className="block">
                <span className={`${labelCls} mb-1`}>Склад</span>
                <select value={movementWh || defaultWarehouseId} onChange={e => setMovementWh(e.target.value)} className={inputCls}>
                  {shownWarehouses.map(w => (
                    <option key={w.id} value={w.id}>{whLabel(w)}</option>
                  ))}
                </select>
              </label>
            )}

            <div className="grid grid-cols-2 gap-2">
              {(['IN', 'WRITE_OFF', 'RETURN', 'CORRECTION'] as const).map(t => (
                <button key={t} onClick={() => setMovementType(t)}
                        className={`py-2 rounded-xl text-xs font-bold ${movementType === t ? 'bg-indigo-600 text-white' : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300'}`}>
                  {MOVEMENT_LABELS[t]}
                </button>
              ))}
            </div>

            <input value={movementQty} onChange={e => setMovementQty(e.target.value)} inputMode="decimal"
                   placeholder={movementType === 'CORRECTION' ? 'Фактический остаток' : 'Количество'} className={inputCls} />
            {movementType === 'IN' && (
              <input value={movementPrice} onChange={e => setMovementPrice(e.target.value)} inputMode="decimal"
                     placeholder="Цена закупа за единицу" className={inputCls} />
            )}
            <input value={movementNote} onChange={e => setMovementNote(e.target.value)}
                   placeholder="Комментарий" className={inputCls} />

            {movementIntoMinus && movementOutcome && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 px-3 py-2.5">
                <p className="text-xs font-bold text-amber-700 dark:text-amber-400">Остаток уйдёт в минус</p>
                <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                  {movementFor.name}: {money(movementOutcome.before)} → <b>{money(movementOutcome.after)}</b>
                  {' '}{movementFor.unit || 'шт'} на «{shownWarehouses.find(w => w.id === (movementWh || defaultWarehouseId))?.name || 'складе'}»
                </p>
                <p className="text-[11px] text-amber-600/80 dark:text-amber-300/80 mt-1">
                  Так бывает при недостаче. Если товар просто не оприходован, сначала проведите приход.
                </p>
              </div>
            )}

            {/* Сообщение — внутри окна: строка ошибки экрана лежит под ним,
                и отказ записать движение оставался невидимым. */}
            {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}

            <div className="flex gap-2 pt-1">
              <button onClick={() => setMovementFor(null)}
                      className="flex-1 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-bold text-sm">
                Отмена
              </button>
              <button disabled={saving} onClick={submitMovement}
                      className={`flex-1 py-2.5 rounded-xl text-white font-bold text-sm disabled:opacity-50 ${
                        movementIntoMinus ? 'bg-amber-600' : 'bg-emerald-600'
                      }`}>
                {movementIntoMinus ? 'Записать в минус' : 'Записать'}
              </button>
            </div>
          </>
        )}
      </Sheet>

    </div>

    {/* Карточка товара выезжает справа, как остальные страницы, и держит
        список смонтированным под собой — при возврате каталог остаётся на том
        же месте прокрутки. */}
    {openProduct && appSettings && (
      <SubPage onClose={() => { setOpenProductId(null); setOpenProductTab('INFO'); }}>
        {(close: () => void) => (
          <ProductDetails
            product={openProduct}
            initialTab={openProductTab}
            movements={scopeStockMovements(movements, warehouseScope)}
            warehouseScope={warehouseScope}
            retailSales={retailSales}
            products={products}
            customers={customers}
            warehouses={shownWarehouses}
            suppliers={suppliers}
            accounts={accounts}
            employees={employees}
            contracts={contracts}
            appSettings={appSettings}
            user={user}
            onBack={close}
            // Форма правки — портал в body, поэтому ложится поверх карточки
            // товара. Закрывать карточку перед ней не нужно: человек правил
            // товар, а не уходил из него, и после сохранения должен остаться
            // там же.
            onEdit={p2 => openEdit(p2)}
            onSelectCustomer={onSelectCustomer}
            onAcceptPayment={onAcceptPayment}
            onUpdateSale={onUpdateSale}
            onReturnSale={onReturnSale}
            onUpdateStockDoc={onUpdateStockDoc}
            onAddDocLines={onAddDocLines}
            onPrintLabels={p2 => setLabelIds([p2.id])}
          />
        )}
      </SubPage>
    )}

    {scanFor && (
      <BarcodeScanner
        title={scanFor === 'form' ? 'Штрихкод товара' : 'Найти товар'}
        onClose={() => setScanFor(null)}
        onCode={code => {
          if (scanFor !== 'form') return handleCatalogCode(code);
          const problem = addFormBarcode(code);
          return problem
            ? { tone: 'error', title: problem }
            : { tone: 'ok', title: `Штрихкод ${normalizeBarcode(code)} добавлен` };
        }}
      />
    )}

    {showPriceList && (
      <PriceListSheet
        products={products.filter(p => !p.isArchived)}
        selectedIds={selectedIds}
        stockOf={stockOf}
        companyName={appSettings?.companyName}
        phone={getSellerPhone(user, appSettings) || undefined}
        onClose={() => setShowPriceList(false)}
      />
    )}
    {labelIds && (
      <LabelPrintSheet
        products={products.filter(p => labelIds.includes(p.id))}
        allProducts={products}
        onSaveProduct={onSaveProduct}
        showCents={appSettings?.showCents}
        onClose={() => { setLabelIds(null); setSelectedIds([]); }}
      />
    )}
    </>
  );
};

export default Warehouse;
