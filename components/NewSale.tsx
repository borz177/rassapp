import CopyablePhone from './CopyablePhone';
import React, {useState, useMemo, useEffect, useRef} from 'react';
import { useModeOrder } from '../src/modeOrder';
import { Customer, Product, Account, AppSettings, Sale, SaleStockItem, Payment, Supplier, StockLocation } from '../types';
import { DEFAULT_WAREHOUSE_ID } from '../types';
import { ICONS } from '../constants';
import TabPill from './TabPill';
import ProductPickerPage from './ProductPickerPage';
import SubPage from './transitions/SubPage';
import TopBarBack from './TopBarBack';
import { getAppSettings } from '../services/storage';
import { sendWhatsAppDocument } from '../services/whatsapp';
import { api } from '../services/api';
import { getSellerPhone, formatRuPhone, contractNumberFor, escapeHtml, formatDate, addMonthsClamped, stockOnWarehouse, formatCurrency, normalizePhoneForWhatsApp } from '../src/utils';
import { contractScheduleRows } from '../src/contractSchedule';
import { checkDuplicateSale, isLegacyPaidSlot, regeneratePaymentPlan, markupPrice, parseInputDate, toInputDate, dateFromInput, inputDateOf } from '../src/saleMath';
import { buildContractHtml, resolveContractTemplate, type ContractData } from '../src/contractTemplates';
import { contractDocumentTitle, contractFileName, contractPdfBlob } from '../src/contractPdf';
import { templateForSale, TEMPLATE_FIELDS, layoutOf, layoutTokens } from '../shared/contractTemplate.js';
import type { ContractTemplateId } from '../src/contractTemplates';
import { isStaleBundleError, reloadForNewBuild } from '../src/staleBundle';
import { SuccessCheck, SendStageView, hapticSuccess, haptic, type SendStage } from './feedback';
import { openPrintPreview, openPdfPrintPreview } from './PrintPreview';
import { isIOSApp } from '../src/platform';
import { appConfirm } from '../src/dialogs';
import { useKeyboardAvoidance } from '../src/keyboard';

import CustomerWatchlistHint, { type WatchlistCheckAccess } from './CustomerWatchlistHint';
import { shouldAutoSendSigningLink, isContractSigningEnabled, signingSendMode } from '../shared/contractSigning.js';
import ContractSigningPanel from './ContractSigningPanel';
const ContractSigningSheet = React.lazy(() => import('./ContractSigningSheet'));

interface NewSaleProps {
  initialData: any;
  watchlistCheck?: WatchlistCheckAccess;
  customers: Customer[];
  products: Product[];
  accounts: Account[];
  sales: Sale[];
  suppliers?: Supplier[];
  showSupplierField?: boolean;
  onClose: () => void;
  /**
   * Открыть розничную продажу вместо режима «Наличные».
   * Передаётся только при включённом магазине: тогда наличные оформляются
   * корзиной со списанием со склада, а не договором с нулевым сроком.
   */
  onOpenRetail?: () => void;
  onSelectCustomer: (currentData: any) => void;
  onSubmit: (data: any) => Promise<any>;
  onUpdateSale?: (sale: Sale) => Promise<void>; // 🔹 Новый пропс для редактирования
  onShowNotification?: (
    title: string,
    message: string,
    type: 'success' | 'error' | 'warning',
    actionLabel?: string,
    onAction?: () => void
  ) => void;
  user?: any;
  appSettings?: AppSettings; 
  /** Вторая печатная форма доступна со «Стандарта» и выше */
  contractTemplatesAllowed?: boolean;
  /** Магазин включён: товар можно взять со склада, а не набирать строкой */
  showShop?: boolean;
  /** Склад, с которого отгружают. Тот же, с которого торгует касса. */
  warehouseId?: string;
  /** Склады магазина: остаток основного включает товар, заведённый до складов */
  warehouses?: StockLocation[];
  /** Остатки на счетах — подсказать, хватает ли денег на закуп */
  accountBalances?: Record<string, number>;
  /** Совместное финансирование с нескольких счетов — тарифы «Бизнес» и «Бизнес Pro» */
  coFundingAllowed?: boolean;
  /** Тариф позволяет, но «Закуп с нескольких счетов» выключен в настройках */
  coFundingPlanAllowed?: boolean;
}

// Форматирует любой российский номер в вид +7 (XXX) XXX-XX-XX
const formatPhone = (raw: string | undefined): string => {
    if (!raw) return '+7 (___) ___-__-__';
    const digits = raw.replace(/\D/g, '');
    if (digits.length === 11 && (digits[0] === '8' || digits[0] === '7')) {
        const clean = digits[0] === '8' ? '7' + digits.slice(1) : digits;
        return `+${clean[0]} (${clean.slice(1, 4)}) ${clean.slice(4, 7)}-${clean.slice(7, 9)}-${clean.slice(9)}`;
    }
    return raw;
};





const NewSale: React.FC<NewSaleProps> = ({
  initialData, customers, products, accounts, sales, suppliers, showSupplierField, watchlistCheck,
  onClose, onSelectCustomer, onSubmit, onUpdateSale, onShowNotification, user, appSettings: propAppSettings,
  onOpenRetail, contractTemplatesAllowed = true, showShop = false, warehouseId = DEFAULT_WAREHOUSE_ID,
  warehouses = [], accountBalances = {}, coFundingAllowed = false, coFundingPlanAllowed = false,
}) => {
  const supplierList: Supplier[] = suppliers || [];
  // Порядок вкладок — общий; менять его здесь незачем, это делают на Главной и в Отчётах
  const [modeOrder] = useModeOrder();
  // Новая продажа без магазина открывается на том, что стоит первым. С магазином
  // «Наличные» уводят в розничную продажу — туда сами не переходим, только порядок.
  const [mode, setMode] = useState<'INSTALLMENT' | 'CASH'>(
    initialData.type || (!initialData.id && !onOpenRetail && modeOrder[0] === 'cash' ? 'CASH' : 'INSTALLMENT'));
  const [roundingMode, setRoundingMode] = useState<'NONE' | 'DOWN' | 'UP'>(
    initialData.roundingMode || 'NONE'
  );
  // Шаг округления. 100 — прежнее поведение: у договоров, оформленных до появления
  // выбора, шаг не сохранён, и подставлять надо именно его.
  const [roundingStep, setRoundingStep] = useState<number>(initialData.roundingStep || 100);

  // Modals State
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  // Подсказка «Что такое первый платеж» — по значку «?», закрывается нажатием мимо
  const [payDateHint, setPayDateHint] = useState(false);
  const payDateHintRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!payDateHint) return;
    const close = (e: PointerEvent) => { if (!payDateHintRef.current?.contains(e.target as Node)) setPayDateHint(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [payDateHint]);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [showSigningSheet, setShowSigningSheet] = useState(false);
  const [automaticSignature, setAutomaticSignature] = useState(false);
  const [openManualSignature, setOpenManualSignature] = useState(false);
  const [showWhatsAppConfirmModal, setShowWhatsAppConfirmModal] = useState(false);
  const [isSendingWhatsApp, setIsSendingWhatsApp] = useState(false);
  const [sendStage, setSendStage] = useState<SendStage>('idle');
  const [createdSale, setCreatedSale] = useState<any>(null);
  const [isPriceManual, setIsPriceManual] = useState(false);

  const mainAccount = accounts.find(a => a.isMain || a.type === 'MAIN');
   const appSettings = propAppSettings || getAppSettings();
   const defaultContractTemplate = initialData.id
     ? templateForSale(initialData, appSettings, contractTemplatesAllowed).id
     : resolveContractTemplate(appSettings?.contractTemplate, contractTemplatesAllowed);

  const isSubscriptionExpired = useMemo(() => {
    if (!user?.subscription) return false;
    const { expiresAt } = user.subscription;
    return new Date() > new Date(expiresAt);
  }, [user?.subscription]);

  // 🔥 Инициализация formData
  // Дата первого платежа у сохранённого договора: поле paymentDate есть только у договоров
  // из этой формы (у импортированных, из API и части старых его нет) — пустое обязательное
  // поле молча не давало сохранить правку такого договора. Тогда берём её из графика.
  // planPaymentDateRef — первая строка графика: она в поле и с ней сравниваем, менял ли
  // человек дату (сохранённая paymentDate после переноса графика агентом устаревала).
  const planPaymentDateRef = useRef<string | null>(null);
  if (planPaymentDateRef.current === null) {
    const first = initialData.id && Array.isArray(initialData.paymentPlan)
      ? initialData.paymentPlan.filter((p: Payment) => p.isRealPayment !== true && p.date)
          .sort((a: Payment, b: Payment) => new Date(a.date).getTime() - new Date(b.date).getTime())[0]
      : null;
    planPaymentDateRef.current = first ? inputDateOf(first.date) : '';
  }

  const [formData, setFormData] = useState<any>(() => {
    const defaultData = {
      id: null,
      customerId: '',
      productId: '',
      productName: '',
      buyPrice: 0,
      price: 0,
      accountId: mainAccount ? mainAccount.id : (accounts.length > 0 ? accounts[0].id : ''),
      startDate: toInputDate(new Date()),
      paymentDate: '',
      paymentDay: '',
      downPayment: 0,
      installments: 3,
      interestRate: 30,
      guarantorName: '',
      guarantorPhone: '',
      roundingMode: 'NONE' as 'NONE' | 'DOWN' | 'UP',
      supplierId: '',
      partnerDebtPaidAmount: 0,
      isPartnerDebtPaid: false,
      stockItems: [] as SaleStockItem[],
    };

    const merged = { ...defaultData, ...initialData };

    return {
      ...merged,
      price: initialData.id
        ? (initialData.price || initialData.totalAmount || 0)
        : (initialData.totalAmount || initialData.price || 0),
      buyPrice: initialData.buyPrice || 0,
      downPayment: initialData.downPayment || 0,
      installments: initialData.installments || 3,
      interestRate: initialData.interestRate || 30,
      stockItems: initialData.stockItems || [],
      startDate: initialData.startDate
        ? inputDateOf(initialData.startDate)
        : toInputDate(new Date()),
      // Вернулись из выбора клиента (данные формы с mode) — дата, какую человек уже поставил
      paymentDate: (initialData.mode || !planPaymentDateRef.current) && initialData.paymentDate
        ? inputDateOf(initialData.paymentDate) : planPaymentDateRef.current,
      roundingMode: initialData.roundingMode || 'NONE',
    };
  });

  const [stockPickerOpen, setStockPickerOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<Product[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const productSearchRef = useRef<HTMLDivElement>(null);
  const suggestionsId = React.useId();
  const suggestionsVisible = showSuggestions && suggestions.length > 0;
  useEffect(() => {
    if (!suggestionsVisible) return;
    const dismissOutside = (event: PointerEvent) => {
      if (!productSearchRef.current?.contains(event.target as Node)) setShowSuggestions(false);
    };
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => document.removeEventListener('pointerdown', dismissOutside, true);
  }, [suggestionsVisible]);
  useEffect(() => {
    if (suggestionsVisible && activeSuggestion >= 0) {
      document.getElementById(`${suggestionsId}-${activeSuggestion}`)?.scrollIntoView({ block: 'nearest' });
    }
  }, [suggestionsVisible, activeSuggestion, suggestionsId]);
  const [downPaymentFromMarkup, setDownPaymentFromMarkup] = useState(false);

  // 🔥 НОВЫЕ СТЕЙТЫ для защиты от дублей и двойных кликов
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Номер нового договора — один на всё заполнение формы. Раньше «Повторить»
  // после ошибки давал договору новый номер, и если первая попытка всё же дошла
  // до сервера, у клиента оказывалось два одинаковых договора. С тем же номером
  // повтор просто перезаписывает ту же запись.
  const newSaleIdRef = useRef<string | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);

// 🔹 Сводка по уже зафиксированным (оплаченным/реальным) платежам —
// используется и для пересчёта графика, и для валидации перед сохранением.
const preservedPaymentsInfo = useMemo(() => {
  const existing: Payment[] = initialData.paymentPlan || [];
  const real = existing.filter((p: Payment) => p.isRealPayment === true);
  const legacyPaid = existing.filter(isLegacyPaidSlot);
  const preserved = [...real, ...legacyPaid];
  return {
    count: preserved.length,
    amount: preserved.reduce((sum: number, p: Payment) => sum + p.amount, 0)
  };
}, [initialData.paymentPlan]);

// 🔒 Если по договору уже есть хотя бы один платёж от клиента — блокируем поля,
// от которых зависит расчёт суммы/графика (закуп, наценка, цена, срок, первый взнос).
// Остальное (товар, касса, поручитель, клиент, даты) остаётся редактируемым всегда.
const isFinancialLocked = !!formData.id && (preservedPaymentsInfo.count > 0 || (formData.partnerDebtPaidAmount || 0) > 0);

// ── Совместное финансирование (Sale.funding, shared/funding.js) ────────────
// Закуп оплачивают несколько счетов: основной (выбран выше) и добавленные.
// Только для товара, купленного за свои деньги: со склада он уже оплачен, у
// поставщика — это долг. После первых платежей доли не меняются — иначе деньги
// задним числом перетекли бы между счетами.
type FundRow = { accountId: string; amount: string };
const fundingExtra: FundRow[] = formData.fundingExtra
  ?? (Array.isArray(formData.funding) ? formData.funding.slice(1).map((f: any) => ({ accountId: f.accountId, amount: String(f.amount) })) : []);
const setFundingExtra = (rows: FundRow[]) => setFormData((prev: any) => ({ ...prev, fundingExtra: rows }));
// Уже совместный договор после перехода на тариф ниже: доли сохраняются как есть
// (иначе любая правка — дата, клиент — молча сняла бы их), но менять их нельзя.
const hadFunding = !!initialData?.id && Array.isArray(initialData.funding) && initialData.funding.length > 1;
const fundingLocked = isFinancialLocked || !coFundingAllowed;
const coFundPossible = (coFundingAllowed || hadFunding) && mode === 'INSTALLMENT' && !formData.supplierId
  && !(formData.stockItems && formData.stockItems.length) && !formData.productId;
const buyTotal = Number(formData.buyPrice) || 0;
const extraSum = fundingExtra.reduce((n, r) => n + (Number(r.amount) || 0), 0);
const primaryPart = Math.round((buyTotal - extraSum) * 100) / 100;
const fundingError = !coFundPossible || fundingExtra.length === 0 ? null
  : fundingExtra.some(r => !r.accountId) ? 'Выберите счёт'
  : fundingExtra.some(r => !(Number(r.amount) > 0)) ? 'Укажите сумму с каждого счёта'
  : new Set([formData.accountId, ...fundingExtra.map(r => r.accountId)]).size !== fundingExtra.length + 1 ? 'Счета не должны повторяться'
  : !(primaryPart > 0) ? 'С основного счёта должна остаться часть закупа'
  : null;
const buildFunding = () => {
  if (!coFundPossible || fundingExtra.length === 0 || fundingError) return undefined;
  return [
    { accountId: formData.accountId, amount: primaryPart },
    ...fundingExtra.map(r => ({ accountId: r.accountId, amount: Math.round((Number(r.amount) || 0) * 100) / 100 })),
  ];
};
const sharePct = (amount: number) => buyTotal > 0 ? Math.round(amount / buyTotal * 100) : 0;

// 🔹 Sale не хранит paymentDate как поле — только paymentDay. Чтобы понять, действительно
// ли пользователь поменял дату первого платежа (а не просто открыл форму редактирования),
// сравниваем с датой, которая была бы посчитана автоматически из исходных paymentDay/startDate
// (та же формула, что и в эффекте автозаполнения выше).
const impliedOriginalPaymentDate = useMemo(() => {
  if (!initialData.paymentDay || !initialData.startDate) return '';
  // Формула обязана совпадать с эффектом автозаполнения выше, иначе сравнение
  // «менял ли пользователь дату вручную» начнёт врать. Обе используют addMonthsClamped.
  const base = addMonthsClamped(dateFromInput(initialData.startDate), 1);
  const lastDay = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
  base.setDate(Math.min(Number(initialData.paymentDay), lastDay));
  return toInputDate(base);
}, [initialData.paymentDay, initialData.startDate]);

  const selectedCustomer = customers.find(c => c.id === formData.customerId);
  const selectedAccount = accounts.find(a => a.id === formData.accountId);


  // Авто-расчёт цены при вводе закупа (только для новых записей!)
  useEffect(() => {
    // 🔥 НЕ пересчитываем при редактировании — сохраняем оригинальные значения
    if (initialData.id) return;

    if (mode === 'INSTALLMENT' && Number(formData.buyPrice) > 0) {
      if (isPriceManual) return;

      const calculatedPrice = markupPrice(formData.buyPrice, formData.downPayment, formData.interestRate, appSettings.markupFromNetBuyPrice);

      setFormData(prev => ({ ...prev, price: calculatedPrice }));
    }
  }, [formData.buyPrice, formData.downPayment, formData.interestRate, mode, initialData.id, isPriceManual, appSettings.markupFromNetBuyPrice]);

  useEffect(() => {
    if (mode === 'INSTALLMENT' && downPaymentFromMarkup && Number(formData.buyPrice) > 0) {
      const markupAmount = Math.round(Number(formData.buyPrice) * Number(formData.interestRate) / 100);
      setFormData(prev => ({ ...prev, downPayment: markupAmount }));
    }
  }, [downPaymentFromMarkup, formData.buyPrice, formData.interestRate, mode]);

  // Пользователь сам выбрал дату первого платежа — тогда смена даты договора её не трогает.
  // Иначе выбранную вручную дату затирало бы при любой правке даты оформления.
  // Дата из черновика агента («оплата 12 числа») — как выбранная вручную: месяц от оформления её не затирает
  const paymentDateTouched = useRef(!initialData.id && !!initialData.paymentDate);

  // Авто-расчёт даты первого платежа: ровно месяц от даты оформления.
  useEffect(() => {
    // При редактировании существующего договора дату не пересчитываем:
    // график уже построен, и сдвиг задним числом сломал бы историю платежей.
    if (initialData.id) return;
    if (paymentDateTouched.current) return;
    if (!formData.startDate) return;

    // Раньше здесь стояло условие `if (!formData.paymentDate)`, то есть пересчёт
    // срабатывал только пока поле пустое. Заполнялось оно при первой же отрисовке,
    // поэтому дальше смена даты оформления на дату первого платежа не влияла вовсе.
    //
    // addMonthsClamped вместо setMonth(+1): обычное прибавление месяца на 29-31 числе
    // «переливается» в следующий месяц (31 января + 1 мес = 3 марта, потому что
    // 31 февраля не существует). Хелпер прижимает день к последнему числу месяца.
    const next = toInputDate(addMonthsClamped(parseInputDate(formData.startDate), 1));
    setFormData(prev => (prev.paymentDate === next ? prev : { ...prev, paymentDate: next, paymentDay: String(parseInputDate(next).getDate()) }));
  }, [formData.startDate, initialData.id]);

  // 🔹 1. Базовая цена (Закуп + Наценка)
  const baseCalculatedPrice = useMemo(() => {
    // Та же формула, что у договора, оформленного ассистентом (src/saleMath.ts)
    return markupPrice(formData.buyPrice, formData.downPayment, formData.interestRate, appSettings.markupFromNetBuyPrice);
  }, [formData.buyPrice, formData.downPayment, formData.interestRate, appSettings.markupFromNetBuyPrice]);

  // 🔹 1.5. Наценка по цене, вписанной руками: обратная формула от той же базы,
  // что и прямой расчёт выше, до сотых. Её пишем прямо в поле «Наценка», чтобы
  // процент в форме и в договоре был настоящим, а не прежним. null — считать не от чего
  const markupForPrice = (buyPrice: any, downPayment: any, price: number): number | null => {
    const bp = Number(buyPrice) || 0;
    const dp = Number(downPayment) || 0;
    if (bp <= 0 || !(price > 0)) return null;
    const markupBase = appSettings.markupFromNetBuyPrice ? Math.max(0, bp - dp) : bp;
    if (markupBase <= 0) return null; // взнос покрыл весь закуп — процент считать не от чего
    return Math.round((price - bp) / markupBase * 10000) / 100;
  };

  // Цена «Вручную», а наценка считается от закупа за вычетом взноса: поменяли взнос —
  // процент в поле пересчитываем (сама цена остаётся той, что вписали)
  useEffect(() => {
    if (!isPriceManual || !appSettings.markupFromNetBuyPrice) return;
    const rate = markupForPrice(formData.buyPrice, formData.downPayment, Number(formData.price));
    if (rate !== null && rate !== Number(formData.interestRate)) setFormData(prev => ({ ...prev, interestRate: rate }));
  }, [formData.downPayment]);

  // 🔹 2. Расчёт итоговых значений с учётом округления
  // Клавиатура телефона: поле встаёт над ней плавно, без рывка iPhone (src/keyboard.ts)
  const formRootRef = useRef<HTMLDivElement>(null);
  useKeyboardAvoidance(formRootRef);

  const calculatedValues = useMemo(() => {
    const downPayment = Number(formData.downPayment) || 0;
    const installments = Number(formData.installments) || 1;

    if (mode === 'CASH') {
      return {
        totalAmount: Number(formData.price) || 0,
        remainingAmount: 0,
        monthlyPayment: 0
      };
    }

    // 🔥 При редактировании считаем от актуального значения поля "Цена" (formData.price),
    // а не от замороженной исходной суммы — иначе редактирование цены не имело бы эффекта.
    let totalAmount: number;
    if (initialData.id) {
      totalAmount = Number(formData.price) || initialData.totalAmount || 0;
    } else if (roundingMode !== 'NONE' && !isPriceManual && baseCalculatedPrice > 0) {
      // Округляем всегда от исходной цены (закуп + наценка), а не от той, что уже
      // подтянулась под прошлое округление. Иначе после «Вверх» база становится
      // кратной шагу, и переключение на «Вниз» ничего не меняет — направление
      // «залипало» на первом выбранном.
      totalAmount = baseCalculatedPrice;
    } else {
      totalAmount = Number(formData.price) || baseCalculatedPrice;
    }

    // 🔥 ВАЖНО: при редактировании вычитаем уже фактически полученные платежи по графику
    // (preservedPaymentsInfo.amount), иначе remainingAmount ("долг клиента") будет пересчитан
    // так, как будто эти платежи никогда не приходили — именно так терялась информация
    // об уже принятых оплатах при сохранении любого редактирования договора.
    let remainingAmount = totalAmount - downPayment - (initialData.id ? preservedPaymentsInfo.amount : 0);
    let monthlyPayment = installments > 0 ? remainingAmount / installments : 0;

    // 🔹 Применяем округление к ежемесячному платежу
    if (!initialData.id && roundingMode !== 'NONE' && monthlyPayment > 0) {
      // Округление вниз на маленьких суммах могло бы обнулить платёж (500 / 12 при шаге
      // 1000 → 0) и создать договор, по которому клиент ничего не платит. Держим минимум
      // в один шаг.
      const roundedMonthly = roundingMode === 'DOWN'
        ? Math.max(Math.floor(monthlyPayment / roundingStep) * roundingStep, roundingStep)
        : Math.ceil(monthlyPayment / roundingStep) * roundingStep;

      monthlyPayment = roundedMonthly;
      remainingAmount = monthlyPayment * installments;
      totalAmount = remainingAmount + downPayment;
    }

    return { totalAmount, remainingAmount, monthlyPayment };
  }, [
    formData.price,
    formData.downPayment,
    formData.installments,
    roundingMode,
    roundingStep,
    isPriceManual,
    mode,
    baseCalculatedPrice,
    initialData.id,
    initialData.totalAmount,
    preservedPaymentsInfo.amount
  ]);
  // Закуп больше цены — убыток; чаще всего опечатка в закупе (см. handleFormSubmit)
  const buyOverPrice = Number(formData.buyPrice) > 0 && Number(formData.buyPrice) > calculatedValues.totalAmount + 0.5;

  useEffect(() => {
    if (mode !== 'INSTALLMENT' || initialData.id) return;
    if (!isPriceManual) return;
    if (roundingMode === 'NONE') return;

    if (calculatedValues.totalAmount !== Number(formData.price)) {
      setFormData(prev => ({ ...prev, price: calculatedValues.totalAmount }));
    }
  }, [roundingMode, calculatedValues.totalAmount, formData.price, mode, initialData.id, isPriceManual]);

  useEffect(() => {
    if (roundingMode === 'NONE') {
      setIsPriceManual(false);
    }
  }, [roundingMode]);

  // 🔹 3. Синхронизация поля "Цена" с режимом округления (только для новых!)
  useEffect(() => {
    if (mode !== 'INSTALLMENT' || initialData.id || isPriceManual) return;

    if (roundingMode !== 'NONE') {
      if (calculatedValues.totalAmount !== Number(formData.price)) {
        setFormData(prev => ({ ...prev, price: calculatedValues.totalAmount }));
      }
    } else {
      if (baseCalculatedPrice > 0 && Number(formData.price) !== baseCalculatedPrice) {
        setFormData(prev => ({ ...prev, price: baseCalculatedPrice }));
      }
    }
  }, [roundingMode, calculatedValues.totalAmount, baseCalculatedPrice, mode, initialData.id, isPriceManual]);

  const handleProductChange = (val: string) => {
    setFormData(prev => ({ ...prev, productName: val, productId: '' }));
    setActiveSuggestion(-1);
    if (val.length > 0) {
      const matched = products.filter(p => p.name.toLowerCase().includes(val.toLowerCase()));
      setSuggestions(matched);
      setShowSuggestions(true);
    } else {
      setSuggestions([]);
      setShowSuggestions(false);
    }
  };

  /**
   * Товар взят со склада: сумма продажи выбранного становится закупом договора.
   *
   * Название собираем из позиций только если человек ещё ничего не написал сам —
   * набранное вручную название договора важнее автоматического, его пишут для
   * печатной формы. При нескольких позициях складываем суммы: договор один, и
   * себестоимость у него одна.
   */
  const applyStockItems = (items: SaleStockItem[]) => {
    const sum = items.reduce((n, i) => n + i.price * i.quantity, 0);
    setFormData(prev => {
      const wasAuto = !prev.productName
        || prev.productName === (prev.stockItems || [])
             .map((i: SaleStockItem) => i.quantity > 1 ? `${i.name} ×${i.quantity}` : i.name).join(', ');
      const autoName = items
        .map(i => i.quantity > 1 ? `${i.name} ×${i.quantity}` : i.name).join(', ');
      return {
        ...prev,
        stockItems: items,
        productName: wasAuto ? autoName : prev.productName,
        // Ссылку на одиночный товар каталога снимаем: состав теперь описан
        // позициями, и старое поле только путало бы списание.
        productId: '',
        buyPrice: items.length > 0 ? sum : prev.buyPrice,
      };
    });
    setIsPriceManual(false);
  };

  const handleSuggestionClick = (product: Product) => {
    // При включённом магазине подсказка — это тот же склад, только другим путём:
    // выбрали товар — он попал в состав договора, его цена продажи встала в
    // закуп и он спишется при оформлении. Разное поведение у кнопки «+» и у
    // подсказки означало бы, что один и тот же выбор даёт разный результат.
    if (showShop) {
      const already = (formData.stockItems || []) as SaleStockItem[];
      // Повторный выбор того же товара количество не удваивает: чтобы взять две
      // штуки, есть счётчик в окне склада.
      const items = already.some(i => i.productId === product.id)
        ? already
        : [...already, {
            productId: product.id,
            name: product.name,
            quantity: 1,
            price: product.price,
            unit: product.unit,
          }];
      applyStockItems(items);
      setShowSuggestions(false);
      return;
    }

    setFormData(prev => ({
      ...prev,
      productName: product.name,
      productId: product.id,
      price: product.price,
      buyPrice: 0
    }));
    setShowSuggestions(false);
  };

  const handleProductKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Tab') { setShowSuggestions(false); return; }
    if (event.key === 'Escape' && suggestionsVisible) {
      event.preventDefault();
      event.stopPropagation();
      setShowSuggestions(false);
    } else if (['ArrowDown', 'ArrowUp'].includes(event.key) && suggestions.length > 0) {
      event.preventDefault();
      setShowSuggestions(true);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveSuggestion(index => !suggestionsVisible || index < 0
        ? (step > 0 ? 0 : suggestions.length - 1)
        : (index + step + suggestions.length) % suggestions.length);
    } else if (event.key === 'Enter' && suggestionsVisible) {
      // Enter без выбранной строки оставляет своё название и не отправляет форму.
      event.preventDefault();
      if (activeSuggestion >= 0) handleSuggestionClick(suggestions[activeSuggestion]);
      else setShowSuggestions(false);
    }
  };

  const handlePaymentDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const dateVal = e.target.value;
    // Дальше дата первого платежа за датой оформления не тянется — выбор пользователя главнее
    paymentDateTouched.current = true;

    setFormData(prev => ({
      ...prev,
      paymentDate: dateVal,
      paymentDay: dateVal ? parseInputDate(dateVal).getDate().toString() : ''
    }));
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (isSubscriptionExpired) {
      if (onShowNotification) {
        onShowNotification(
          '⛔ Подписка истекла',
          // iOS: без призыва оформить подписку (см. src/platform.ts)
          isIOSApp()
            ? 'Срок подписки истёк. Создание и редактирование договоров недоступно.'
            : 'Срок подписки истёк. Оформите или продлите подписку для создания и редактирования договоров.',
          'error',
          isIOSApp() ? undefined : 'Перейти к тарифам',
          isIOSApp() ? undefined : () => { /* можно добавить переход к тарифам */ }
        );
      } else {
        alert(isIOSApp()
          ? "⛔ Срок подписки истёк. Операции недоступны."
          : "⛔ Срок подписки истёк. Оформите подписку для совершения операций.");
      }
      return;
    }

    if (isSubmitting) return;

    if (!formData.customerId || !formData.productName || !formData.accountId) {
      alert("Заполните все обязательные поля");
      return;
    }

    // 🔒 Закуп обязателен: все расчёты прибыли пропускают договоры с buyPrice <= 0.
    // Без него договор попадает в кассу и в список, деньги по нему приходят,
    // но в прибыли он не участвует вообще — ни у менеджера, ни у инвесторов.
    // Исключение — редактирование договора, по которому уже есть платежи: там поле
    // закупа заблокировано, и требование его заполнить сделало бы договор
    // нередактируемым навсегда.
    // Доли проверяем и при заблокированных суммах: сменили основной счёт на один из
    // вторых — без этой проверки доли молча пропали бы
    if (fundingError) {
      onShowNotification?.('Финансирование', fundingError, 'warning');
      return;
    }
    if (!isFinancialLocked && !(Number(formData.buyPrice) > 0)) {
      alert("Укажите цену закупа.\n\nБез неё договор не будет учитываться в прибыли — ни в вашей, ни в доле инвесторов.");
      return;
    }

    // Закуп больше цены — почти всегда опечатка (лишний ноль: 1 700 000 вместо
    // 170 000), а закуп сразу уходит расходом со счёта. В убыток продают и
    // намеренно — поэтому вопрос, а не запрет. У старого договора спрашиваем,
    // только если закуп или цену сейчас меняли
    if (!isFinancialLocked && (mode === 'INSTALLMENT' || mode === 'CASH') && buyOverPrice
        && (!formData.id || Number(formData.buyPrice) !== Number(initialData.buyPrice) || calculatedValues.totalAmount !== Number(initialData.totalAmount))) {
      const ok = await appConfirm({
        title: 'Закуп больше цены',
        message: `Закуп ${Number(formData.buyPrice).toLocaleString('ru-RU')} ₽ больше цены ${mode === 'INSTALLMENT' ? 'договора' : 'продажи'} ${calculatedValues.totalAmount.toLocaleString('ru-RU')} ₽ — убыток ${(Number(formData.buyPrice) - calculatedValues.totalAmount).toLocaleString('ru-RU')} ₽. Закуп сразу спишется со счёта. Проверьте, нет ли лишнего нуля.`,
        confirmLabel: 'Сохранить так',
        cancelLabel: 'Исправить',
      });
      if (!ok) return;
    }

    // 🔍 ПРОВЕРКА НА ДУБЛИКАТ (только для новых договоров)
    if (!formData.id && mode === 'INSTALLMENT') {
      const duplicate = checkDuplicateSale(
        sales,
        formData.customerId,
        formData.productName,
        formData.startDate,
        calculatedValues.totalAmount,
        formData.id // 🔥 Передаём ID текущего договора для исключения
      );

      if (duplicate) {
        setDuplicateWarning(
          `⚠️ Похожий договор уже существует от ${new Date(duplicate.startDate).toLocaleDateString('ru-RU')}. ` +
          `Проверьте, не создаёте ли вы дубликат.`
        );
      } else {
        setDuplicateWarning(null);
      }
    }

    // 🔒 ЗАЩИТА ИСТОРИИ ПЛАТЕЖЕЙ (только при редактировании рассрочки с уже оплаченными платежами)
    if (formData.id && mode === 'INSTALLMENT' && preservedPaymentsInfo.count > 0) {
      const newInstallments = Number(formData.installments);
      if (newInstallments < preservedPaymentsInfo.count) {
        alert(
          `Нельзя установить срок меньше ${preservedPaymentsInfo.count} мес. — столько платежей по этому договору уже зафиксировано как оплаченные.`
        );
        return;
      }

      const newDownPayment = Number(formData.downPayment);
      const newRemaining = calculatedValues.totalAmount - newDownPayment - preservedPaymentsInfo.amount;
      if (newRemaining < 0) {
        alert(
          `Новая цена слишком мала: по договору уже получено ${preservedPaymentsInfo.amount.toLocaleString('ru-RU')} ₽ платежами` +
          (newDownPayment > 0 ? ` + первый взнос ${newDownPayment.toLocaleString('ru-RU')} ₽` : '') +
          `. Итоговая цена не может быть меньше этой суммы.`
        );
        return;
      }
    }

    setShowConfirmModal(true);
  };

  const handleConfirm = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);

    let fullSaleObject: any = null;

    try {
      const pDay = formData.paymentDate
        ? dateFromInput(formData.paymentDate).getDate()
        : dateFromInput(formData.startDate).getDate();

      const saleId = formData.id
        || (newSaleIdRef.current ??= `sale_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`);

      let finalStartDate = formData.startDate;
      const now = new Date();
      const selectedDate = dateFromInput(formData.startDate);
      const isToday = selectedDate.getDate() === now.getDate() &&
                      selectedDate.getMonth() === now.getMonth() &&
                      selectedDate.getFullYear() === now.getFullYear();

      if (isToday) {
        finalStartDate = now.toISOString();
      } else if (formData.startDate) {
        // Полдень выбранного дня: «2026-10-12» читается как полночь по Гринвичу и в поясах
        // западнее него показывалось 11-м; полдень — тот же день в любом поясе
        selectedDate.setHours(12, 0, 0, 0);
        finalStartDate = selectedDate.toISOString();
      }

      const submissionData = {
        ...formData,
        // Совместное финансирование: основному счёту — остаток закупа
        funding: buildFunding(),
        fundingExtra: undefined,
        id: saleId,
        startDate: finalStartDate,
        paymentDay: pDay,
        buyPrice: Number(formData.buyPrice),
        price: Number(formData.price),
        downPayment: Number(formData.downPayment),
        installments: Number(formData.installments),
        interestRate: Number(formData.interestRate),
        roundingMode,
        roundingStep,
        // Состав со склада и склад отгрузки — по ним договор спишет товар и
        // вернёт его, если договор удалят.
        stockItems: formData.stockItems || [],
        stockWarehouseId: (formData.stockItems || []).length > 0 ? warehouseId : undefined,
      };

      let finalSaleData;
      if (mode === 'CASH') {
        finalSaleData = {
          ...submissionData,
          type: 'CASH',
          totalAmount: calculatedValues.totalAmount,
          downPayment: calculatedValues.totalAmount,
          remainingAmount: 0,
          installments: 0,
          interestRate: 0,
          roundingMode: 'NONE' as const,
        };
      } else {
        finalSaleData = {
          ...submissionData,
          type: 'INSTALLMENT',
          totalAmount: calculatedValues.totalAmount,
          remainingAmount: calculatedValues.remainingAmount,
        };
      }

      // 🔥 КЛЮЧЕВОЙ МОМЕНТ: Генерация/обновление paymentPlan
     // 🔥 КЛЮЧЕВОЙ МОМЕНТ: Генерация/обновление paymentPlan
let paymentPlan: Payment[] = [];

if (mode === 'CASH') {
  // Наличные — графика платежей нет вообще
  paymentPlan = [];
} else if (initialData.id && initialData.paymentPlan) {
  // 🔹 При редактировании: пересчитываем график, если изменилось хоть одно поле,
  // влияющее на суммы/сроки платежей. Уже оплаченные/реальные платежи (isPaid/isRealPayment)
  // ВСЕГДА сохраняются как есть — regeneratePaymentPlan трогает только будущие записи.
  // Сравниваем с первой строкой графика (planPaymentDateRef), а не с initialData.paymentDate:
  // этого поля у части договоров нет, а после переноса графика оно устаревает.
  const scheduleAffectingFieldsChanged =
    formData.paymentDate !== (planPaymentDateRef.current || impliedOriginalPaymentDate) ||
    Number(formData.installments) !== Number(initialData.installments) ||
    Number(formData.downPayment) !== Number(initialData.downPayment) ||
    calculatedValues.totalAmount !== Number(initialData.totalAmount);

  if (scheduleAffectingFieldsChanged) {
    paymentPlan = regeneratePaymentPlan(
      {
        ...formData,
        totalAmount: calculatedValues.totalAmount,
        installments: Number(formData.installments),
        downPayment: Number(formData.downPayment)
      },
      formData.paymentDate,
      initialData.paymentPlan
    );
  } else {
    // Ничего не изменилось — сохраняем оригинальный план как есть.
    // Клонируем, чтобы избежать мутаций исходного объекта
    paymentPlan = initialData.paymentPlan.map((p: Payment) => ({ ...p }));
  }
} else {
  // Для новых договоров рассрочки — полная генерация
  paymentPlan = regeneratePaymentPlan(
    {
      ...formData,
      totalAmount: calculatedValues.totalAmount,
      installments: Number(formData.installments),
      downPayment: Number(formData.downPayment)
    },
    formData.paymentDate
  );
}

      fullSaleObject = {
        ...finalSaleData,
        paymentPlan,
        updatedAt: new Date().toISOString()
      };

      const chosenForm=templateForSale({...fullSaleObject,contractTemplateId:formData.contractTemplateId || initialData.contractTemplateId || defaultContractTemplate},appSettings,contractTemplatesAllowed);
      fullSaleObject.contractTemplateId=chosenForm.id;
      if(chosenForm.snapshot)fullSaleObject.contractTemplateSnapshot=chosenForm.snapshot;

      // 🔥 ОТПРАВКА НА СЕРВЕР
      const savedSale = await onSubmit(fullSaleObject);

      // Документ собираем по тому, что записано, а не по черновику формы: у нового
      // договора id появляется только при сохранении, а без id не найти его номер
      // в списке договоров. Заодно в PDF уходит уже выверенный график платежей.
      setCreatedSale(savedSale && savedSale.id ? savedSale : fullSaleObject);
      setShowConfirmModal(false);
      const autoSign = shouldAutoSendSigningLink(appSettings, { isNew: !formData.id, kind: mode });
      setAutomaticSignature(autoSign);
      setOpenManualSignature(false);
      setShowSuccessModal(true);
      newSaleIdRef.current = null; // следующий договор — уже новый
      hapticSuccess(); // короткий двойной отклик — операция завершена

    } catch (error: any) {
      console.error('❌ Save error:', error);
      setShowConfirmModal(false);

      if (onShowNotification) {
        onShowNotification(
          'Ошибка сохранения',
          error?.message || 'Не удалось сохранить договор. Проверьте соединение и попробуйте снова.',
          'error',
          'Повторить',
          () => handleConfirm()
        );
      } else {
        alert(`❌ Ошибка: ${error?.message || 'Не удалось сохранить договор'}`);
      }

    } finally {
      setIsSubmitting(false);
    }
  };

  const updateMode = (newMode: 'INSTALLMENT' | 'CASH') => {
    setMode(newMode);
    setFormData(prev => ({ ...prev, mode: newMode }));
  };

  /**
   * Данные договора — одни для PDF в WhatsApp и для печати.
   *
   * Раньше их собирали в двух местах, и копии успели разойтись. Номер — тот же,
   * что у договора в списке: иначе на бумаге пустая графа, а клиент и менеджер
   * называют договор разными номерами. Телефоны — в едином виде, пустой
   * печатается линией под запись, а не маской.
   */
  const contractDataFor = (sale: any): ContractData => ({
    saleId: sale.id,
    customTemplate: templateForSale(sale,appSettings,contractTemplatesAllowed).snapshot,
    customerBirthDate: selectedCustomer?.birthDate,
    customerPhone2: formatRuPhone(sale.customerPhone2),
    guarantorPhone2: formatRuPhone(sale.guarantorPhone2),
    guarantorPassportSeries: sale.guarantorPassportSeries,
    guarantorPassportNumber: sale.guarantorPassportNumber,
    guarantorPassportIssuedBy: sale.guarantorPassportIssuedBy,
    guarantorAddress: sale.guarantorAddress,
    companyName: appSettings?.companyName || 'Компания',
    sellerPhone: formatRuPhone(getSellerPhone(user, appSettings)),
    sellerSignature: appSettings?.sellerSignature,
    contractNumber: contractNumberFor(sales, sale, customers),
    customerName: selectedCustomer?.name,
    customerPhone: formatRuPhone(selectedCustomer?.phone),
    passportSeries: selectedCustomer?.passportSeries,
    passportNumber: selectedCustomer?.passportNumber,
    passportIssuedBy: selectedCustomer?.passportIssuedBy,
    customerAddress: selectedCustomer?.address,
    guarantorName: sale.guarantorName,
    guarantorPhone: formatRuPhone(sale.guarantorPhone),
    productName: sale.productName,
    totalAmount: sale.totalAmount,
    downPayment: sale.downPayment,
    installments: sale.installments,
    monthlyPayment: sale.paymentPlan?.[0]?.amount || 0,
    startDate: sale.startDate,
    rows: contractScheduleRows(sale),
  });

  /** Название документа: «Договор №0042 — Иванов Иван». */
  const contractTitleFor = (sale: any) => contractDocumentTitle({
    number: contractNumberFor(sales, sale, customers),
    customerName: selectedCustomer?.name,
  });


  const generatePDFBlob = async (): Promise<Blob> => {
    if (!createdSale) throw new Error('Сначала сохраните договор.');
    const chosen=templateForSale(createdSale,appSettings,contractTemplatesAllowed);
    return contractPdfBlob(chosen.id as ContractTemplateId,contractDataFor(createdSale),contractTitleFor(createdSale));
  };

  const handleSendContract = async () => {
    setShowWhatsAppConfirmModal(true);
  };

  const handleConfirmSendWhatsApp = async () => {
    if (isSendingWhatsApp) return;

    if (!createdSale || !selectedCustomer || !appSettings.whatsapp?.enabled) {
      setShowWhatsAppConfirmModal(false);
      return;
    }

    setIsSendingWhatsApp(true);
    setSendStage('pdf');
    haptic();

    try {
      const blob = await generatePDFBlob();
      setSendStage('upload');
      // Имя файла клиент видит в WhatsApp раньше самого документа
      const fileName = contractFileName({
        number: contractNumberFor(sales, createdSale, customers),
        customerName: selectedCustomer.name,
      });

      // С учётом страны: раньше к любому номеру не на 7/8 приписывалась «7», и
      // иностранный +49 176… уходил на несуществующий 7 49 176… («no LID found»)
      const whatsappPhone = normalizePhoneForWhatsApp(selectedCustomer.phone) || '';

      const success = await sendWhatsAppDocument(appSettings.whatsapp, whatsappPhone, blob, fileName);

      if (success) {
        // Показываем галочку прямо в окне отправки, даём ей доиграть и только потом закрываем —
        // подтверждение должно быть увидено, а не мелькнуть.
        setSendStage(success === 'queued' ? 'queued' : 'done');
        hapticSuccess();
        await new Promise(resolve => setTimeout(resolve, 1100));
        setShowWhatsAppConfirmModal(false);
        setSendStage('idle');

     
      } else {
        throw new Error('WhatsApp не подтвердил отправку. Проверьте подключение и чат клиента перед повтором.');
      }

    } catch (error: any) {
      // При любой ошибке окно закрываем — дальше сообщение показывает вызывающая сторона
      setShowWhatsAppConfirmModal(false);
      setSendStage('idle');

      // Старая сборка на руках: нужного куска приложения на сервере уже нет.
      // Перезагружаемся сами — выбора у человека всё равно нет, а окно
      // «Требуется обновление» выглядит поломкой и пугает. Договор при этом уже
      // сохранён: сюда попадают только с отправки PDF, после записи на сервер.
      if (isStaleBundleError(error)) {
        if (!reloadForNewBuild() && onShowNotification) {
          onShowNotification(
            'Не удалось отправить',
            'Приложение обновилось. Закройте и откройте его — договор уже сохранён.',
            'warning'
          );
        }
        return;
      }

      console.error("❌ WhatsApp send error:", {
        message: error?.message,
        stack: error?.stack,
        customer: selectedCustomer?.name,
        phone: selectedCustomer?.phone
      });

      const errorMessage = error?.message || 'Неизвестная ошибка';

      if (onShowNotification) {
        onShowNotification(
          '❌ Ошибка отправки',
          `Не удалось отправить договор: ${errorMessage}`,
          'error',
          'Повторить',
          () => setShowWhatsAppConfirmModal(true)
        );
      } else {
        alert(`❌ Ошибка: ${errorMessage}\n\nПроверьте:\n• Статус WhatsApp инстанса\n• Корректность номера телефона\n• Соединение с интернетом`);
      }

    } finally {
      setIsSendingWhatsApp(false);
    }
  };

  const handlePrintContract = async () => {
    if (!createdSale) return;
    // Разметка обеих форм живёт в src/contractTemplates.ts: договор печатают из
    // нескольких мест, и копии вёрстки разошлись бы на первой же правке.
    const template = templateForSale(createdSale,appSettings,contractTemplatesAllowed).id as ContractTemplateId;
    const data = contractDataFor(createdSale);
    const title = contractTitleFor(createdSale);
    const htmlContent = buildContractHtml(template, data);

    // Просмотром поверх приложения, а не новым окном — см. printContract в Contracts.tsx.
    openPrintPreview(htmlContent, { title, preparePdf: () => contractPdfBlob(template, data, title) });
  };

  const selectedPrintTemplate = initialData.contractTemplateSnapshot || appSettings?.customContractTemplates?.find(t=>`CUSTOM:${t.id}` === (formData.contractTemplateId || defaultContractTemplate));
  const extraPrintFields = [
    'customerPhone2', 'guarantorPhone2', 'guarantorPassportSeries',
    'guarantorPassportNumber', 'guarantorPassportIssuedBy', 'guarantorAddress',
  ].filter(key => selectedPrintTemplate && layoutTokens(layoutOf(selectedPrintTemplate)).includes(key));

  return (
    <div ref={formRootRef} className="space-y-4 animate-fade-in pb-20">

      <div className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-700 pb-4 pt-2">
        <TopBarBack onClick={onClose} />
        <h2 className="text-xl font-bold text-slate-800 dark:text-white">
          {formData.id ? (
            <span className="flex items-center gap-2">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
              </svg>
              Редактирование договора
            </span>
          ) : 'Новое оформление'}
        </h2>
      </div>

      {/* 🔹 Индикатор режима редактирования */}
      {formData.id && (
        <div className="bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-900/50 text-amber-800 dark:text-amber-300 px-3 py-2 rounded-xl text-xs font-medium flex items-center gap-2">
          <span>✏️</span>
          {preservedPaymentsInfo.count > 0
            ? `Вы редактируете договор. По нему уже есть платежи (${preservedPaymentsInfo.count}) от клиента, поэтому закуп, наценка, цена, срок и первый взнос заблокированы. Остальное (товар, касса, поручитель, даты) можно менять.`
            : 'Вы редактируете договор. При изменении суммы, срока или даты график платежей будет пересчитан заново.'}
        </div>
      )}

      <div className="relative flex p-1 rounded-[26px] bg-white/60 dark:bg-slate-800/60 border border-white/70 dark:border-slate-700 shadow-sm">
        <TabPill index={modeOrder.indexOf(mode === 'INSTALLMENT' ? 'installments' : 'cash')} count={2} />
        {modeOrder.map(m => m === 'installments' ? (
          <React.Fragment key={m}>
        <button type="button" onClick={() => !formData.id && updateMode('INSTALLMENT')} disabled={!!formData.id}
                className={`relative z-10 flex-1 py-3 text-sm font-bold rounded-lg transition-colors ${mode === 'INSTALLMENT' ? 'text-indigo-600 dark:text-indigo-300' : 'text-slate-500 dark:text-slate-400'} ${formData.id ? 'cursor-not-allowed opacity-70' : ''}`}>Рассрочка</button>
          </React.Fragment>
        ) : (
          <React.Fragment key={m}>
        {/* При включённом магазине наличные ведут в розничную продажу: там корзина,
            количество и списание со склада. Договор с нулевым сроком для этого не
            нужен, а держать две формы для одного и того же — верный путь к тому,
            что данные разъедутся. */}
        <button type="button" onClick={() => { if (formData.id) return; if (onOpenRetail) onOpenRetail(); else updateMode('CASH'); }} disabled={!!formData.id}
                className={`relative z-10 flex-1 py-3 text-sm font-bold rounded-lg transition-colors ${mode === 'CASH' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'} ${formData.id ? 'cursor-not-allowed opacity-70' : ''}`}>Наличные</button>
          </React.Fragment>
        ))}
      </div>
      {formData.id && (
          <p className="text-[10px] text-slate-400 dark:text-slate-500 -mt-2">
            Тип сделки (рассрочка/наличные) нельзя изменить после создания договора
          </p>
      )}

      <form onSubmit={handleFormSubmit} className="space-y-4">
        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
          <div className="flex flex-wrap gap-6">
            <div className="w-40">
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Дата продажи</label>
              <input type="date" required
                     className="w-full p-2 border rounded-lg outline-none bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm border-slate-300 dark:border-slate-600 focus:border-indigo-500"
                     value={formData.startDate}
                     onChange={e => setFormData(prev => ({ ...prev, startDate: e.target.value }))}/>
            </div>
            {mode === 'INSTALLMENT' && (
                <div className="w-40 relative" ref={payDateHintRef}>
                  <div className="flex items-center gap-1.5 mb-1">
                    <label className="text-sm font-medium text-slate-700 dark:text-slate-300">Первый платеж</label>
                    {/* Что такое «Первый платеж», спрашивали чаще всего: путали с первым взносом */}
                    <button type="button" aria-label="Что такое первый платеж" aria-expanded={payDateHint}
                            onClick={() => setPayDateHint(v => !v)}
                            className={`w-[18px] h-[18px] rounded-full text-[11px] font-bold leading-none flex items-center justify-center transition-colors ${payDateHint ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-500 dark:bg-slate-700 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-600'}`}>
                      ?
                    </button>
                  </div>
                  {payDateHint && (
                      <div role="tooltip"
                           className="absolute left-0 top-7 z-30 w-64 p-3 rounded-xl bg-slate-900 text-white dark:bg-slate-700 text-xs leading-snug shadow-xl animate-[modal-fade-in_.15s_ease-out]">
                        Когда клиент внесёт первый ежемесячный платёж. Дальше — в тот же день каждого месяца. Первый взнос при покупке указывается ниже.
                        {formData.id && <span className="block mt-1.5 text-slate-300">Изменение даты пересчитает график ещё не оплаченных платежей.</span>}
                      </div>
                  )}
                  <input type="date" required
                         className="w-full p-2 border rounded-lg outline-none bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm border-slate-300 dark:border-slate-600 focus:border-indigo-500"
                         value={formData.paymentDate}
                         onChange={handlePaymentDateChange}/>
                </div>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Клиент</label>
          <div onClick={() => onSelectCustomer({...formData, mode})}
               className={`w-full p-3 border rounded-lg cursor-pointer flex justify-between items-center ${formData.customerId ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800' : 'bg-slate-50 dark:bg-slate-700/50 border-dashed border-slate-300 dark:border-slate-600'}`}>
            <div className="flex items-center gap-2">
              {formData.customerId && <div className="text-indigo-600 dark:text-indigo-400">{ICONS.Customers}</div>}
              <span
                  className={formData.customerId ? 'text-slate-800 dark:text-white font-bold' : 'text-slate-400 dark:text-slate-500'}>{selectedCustomer ? selectedCustomer.name : 'Выбрать клиента...'}</span>
            </div>
            <span className="text-slate-400 dark:text-slate-500"><svg width="16" height="16" viewBox="0 0 24 24" fill="none"
                                                  stroke="currentColor" strokeWidth="2" strokeLinecap="round"
                                                  strokeLinejoin="round"><polyline
                points="9 18 15 12 9 6"/></svg></span>
          </div>
          {!formData.id && selectedCustomer && watchlistCheck && (
            <CustomerWatchlistHint key={selectedCustomer.id} access={watchlistCheck} name={selectedCustomer.name} birthDate={selectedCustomer.birthDate} />
          )}
        </div>

        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm relative">
          <label htmlFor="sale-product-name" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Товар</label>
          {/* autoComplete/autoCorrect выключены намеренно: у поля своя подсказка
              по каталогу, а системное автозаполнение Android на переходе фокуса
              подставляет собственное значение поверх набранного. */}
          <div ref={productSearchRef} className="relative"
            onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setShowSuggestions(false);
            }}>
          <div className="flex items-stretch gap-2">
            <input id="sale-product-name" type="text"
                   role="combobox" aria-autocomplete="list" aria-expanded={suggestionsVisible}
                   aria-controls={suggestionsVisible ? suggestionsId : undefined}
                   aria-activedescendant={suggestionsVisible && activeSuggestion >= 0 ? `${suggestionsId}-${activeSuggestion}` : undefined}
                   autoComplete="off"
                   autoCorrect="off"
                   autoCapitalize="off"
                   spellCheck={false}
                   className="flex-1 min-w-0 p-3 border rounded-lg outline-none text-slate-900 dark:text-white placeholder:text-slate-400 bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600"
                   placeholder="Введите название товара..."
                   value={formData.productName}
                   onFocus={() => { if (!formData.productId) { setActiveSuggestion(-1); setShowSuggestions(suggestions.length > 0); } }}
                   onKeyDown={handleProductKeyDown}
                   onChange={(e) => handleProductChange(e.target.value)}/>
            {/* Товар со склада. Кнопка только при включённом магазине: без склада
                выбирать не из чего. При уже внесённых платежах состав не трогаем —
                он определяет закуп, а закуп в этот момент заблокирован. */}
            {showShop && !isFinancialLocked && (
              <button type="button" onClick={() => { setShowSuggestions(false); setStockPickerOpen(true); }}
                      title="Выбрать со склада"
                      className="shrink-0 w-12 rounded-lg bg-indigo-600 text-white text-xl font-bold active:scale-95 transition-transform">
                +
              </button>
            )}
          </div>
          {suggestionsVisible && (
            <div className="absolute inset-x-0 top-full mt-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg z-20 overflow-hidden">
              <div className="flex items-center justify-between gap-2 pl-3 pr-1 py-1 border-b border-slate-100 dark:border-slate-700">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Товары из каталога</span>
                <button type="button" tabIndex={-1} aria-label="Закрыть подсказки товаров"
                  onMouseDown={event => event.preventDefault()} onClick={() => setShowSuggestions(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-white">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
                </button>
              </div>
              <div id={suggestionsId} role="listbox" aria-label="Товары из каталога" className="max-h-40 overflow-y-auto overscroll-contain">
                {suggestions.map((product, index) => (
                  <button key={product.id} id={`${suggestionsId}-${index}`} type="button" tabIndex={-1}
                    role="option" aria-selected={activeSuggestion === index}
                    // Сохраняем фокус до click: иначе blur уберёт список раньше выбора.
                    onMouseDown={event => event.preventDefault()} onClick={() => handleSuggestionClick(product)}
                    className={`block w-full p-3 text-left hover:bg-slate-50 dark:hover:bg-slate-700 border-b border-slate-50 dark:border-slate-700 last:border-0 text-slate-800 dark:text-white ${activeSuggestion === index ? 'bg-slate-100 dark:bg-slate-700' : ''}`}>
                    <p className="font-medium text-slate-800 dark:text-white">{product.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Цена: {product.price} ₽
                      {showShop && ` · остаток ${stockOnWarehouse(product, warehouseId, warehouses)} ${product.unit || 'шт'}`}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}
          </div>

          {/* Состав со склада. Показываем строками, а не одной суммой: человек
              должен видеть, что именно спишется, до того как нажмёт «Оформить». */}
          {(formData.stockItems || []).length > 0 && (
            <div className="mt-3 rounded-xl border border-indigo-100 dark:border-indigo-900/40 bg-indigo-50/50 dark:bg-indigo-900/10 divide-y divide-indigo-100 dark:divide-indigo-900/40">
              {(formData.stockItems as SaleStockItem[]).map(item => (
                <div key={item.productId} className="px-3 py-2 flex items-center justify-between gap-3">
                  <p className="text-sm text-slate-700 dark:text-slate-200 truncate">
                    {item.name} <span className="text-slate-400">× {item.quantity}</span>
                  </p>
                  <p className="text-sm font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                    {formatCurrency(item.price * item.quantity, appSettings.showCents)} ₽
                  </p>
                </div>
              ))}
              <div className="px-3 py-2 flex items-center justify-between gap-3">
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                  {isFinancialLocked ? 'Списано со склада' : 'Спишется со склада'}
                </span>
                <span className="text-sm font-bold text-indigo-600 dark:text-indigo-400 shrink-0">
                  {formatCurrency(
                    (formData.stockItems as SaleStockItem[]).reduce((n, i) => n + i.price * i.quantity, 0),
                    appSettings.showCents
                  )} ₽
                </span>
              </div>
            </div>
          )}

          {/* Выбор товара — страницей с витриной, а не списком в окне: товар
              узнают по фотографии, и в половине экрана она не помещалась. */}
          {stockPickerOpen && (
            <SubPage onClose={() => setStockPickerOpen(false)}>
              {(close: () => void) => (
                <ProductPickerPage
                  products={products}
                  warehouseId={warehouseId}
                  warehouses={warehouses}
                  title="Товар со склада"
                  subtitle="Сумма выбранного встанет в «Закуп», товар спишется при оформлении"
                  showCents={appSettings.showCents}
                  initial={formData.stockItems || []}
                  allowNegativeStock={!!appSettings.shopAllowNegativeStock}
                  emptyActionLabel="Убрать товар"
                  onClose={close}
                  onApply={items => { applyStockItems(items); close(); }}
                />
              )}
            </SubPage>
          )}
        </div>

        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
          <label htmlFor="sale-account" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Касса (Приход)</label>
          <div className="flex items-center rounded-lg border border-slate-300 bg-white focus-within:border-indigo-500 dark:border-slate-600 dark:bg-slate-900">
            <select id="sale-account" required
                    className="min-w-0 flex-1 rounded-lg bg-transparent p-3 outline-none text-slate-900 dark:text-white"
                    value={formData.accountId}
                    onChange={e => setFormData(prev => ({ ...prev, accountId: e.target.value }))}>
              {/* Скрытые счета не предлагаем, но уже выбранный оставляем — иначе при
                  редактировании договора со скрытым счётом значение слетело бы на чужой */}
              {accounts.filter(a => !a.isArchived || a.id === formData.accountId)
                       .map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            {coFundPossible && !fundingLocked && (
              <button type="button" aria-label="Добавить счёт" title="Добавить счёт для закупа"
                      onClick={() => setFundingExtra([...fundingExtra, { accountId: '', amount: '' }])}
                      className="mr-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white transition hover:bg-indigo-500 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900">
                {ICONS.Add}
              </button>
            )}
          </div>

          {coFundPossible && !formData.id && fundingExtra.length === 0 && buyTotal > 0 && (accountBalances[formData.accountId] ?? Infinity) < buyTotal && (
            <p className="text-xs text-amber-700 dark:text-amber-400 mt-2">
              На счёте {formatCurrency(Math.max(0, accountBalances[formData.accountId] || 0))} ₽ — не хватает {formatCurrency(buyTotal - Math.max(0, accountBalances[formData.accountId] || 0))} ₽ на закуп. Добавьте ещё счёт.
            </p>
          )}

          {coFundPossible && fundingExtra.length > 0 && (
            <div className="mt-3 space-y-2">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">Финансирование закупа</p>
              <div className="flex items-center justify-between gap-2 text-sm px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900/50">
                <span className="truncate text-slate-700 dark:text-slate-200">{accounts.find(a => a.id === formData.accountId)?.name || 'Основной счёт'}</span>
                <span className="shrink-0 tabular-nums font-semibold text-slate-800 dark:text-white">{formatCurrency(Math.max(0, primaryPart))} ₽ · {sharePct(primaryPart)}%</span>
              </div>
              {fundingExtra.map((r, i) => (
                <div key={i} className="flex items-center gap-2">
                  <select disabled={fundingLocked} value={r.accountId}
                          onChange={e => setFundingExtra(fundingExtra.map((x, j) => j === i ? { ...x, accountId: e.target.value } : x))}
                          className="flex-1 min-w-0 p-2.5 bg-white dark:bg-slate-900 border rounded-lg text-sm text-slate-900 dark:text-white border-slate-300 dark:border-slate-600 disabled:opacity-60">
                    <option value="">Счёт…</option>
                    {accounts.filter(a => (!a.isArchived || a.id === r.accountId) && a.id !== formData.accountId).map(a => (
                      <option key={a.id} value={a.id}>{a.name}{accountBalances[a.id] != null ? ` · ${formatCurrency(accountBalances[a.id])} ₽` : ''}</option>
                    ))}
                  </select>
                  <input type="number" inputMode="decimal" disabled={fundingLocked} value={r.amount} placeholder="Сумма"
                         onChange={e => setFundingExtra(fundingExtra.map((x, j) => j === i ? { ...x, amount: e.target.value } : x))}
                         className="w-28 p-2.5 bg-white dark:bg-slate-900 border rounded-lg text-sm text-slate-900 dark:text-white border-slate-300 dark:border-slate-600 disabled:opacity-60" />
                  <span className="w-10 text-right text-xs tabular-nums text-slate-500">{sharePct(Number(r.amount) || 0)}%</span>
                  {!fundingLocked && (
                    <button type="button" aria-label="Убрать счёт" onClick={() => setFundingExtra(fundingExtra.filter((_, j) => j !== i))}
                            className="p-1.5 text-slate-400 hover:text-rose-500">✕</button>
                  )}
                </div>
              ))}
              {fundingError && <p className="text-xs text-rose-600 dark:text-rose-400">{fundingError}</p>}
              <p className="text-[11px] text-slate-400 dark:text-slate-500 leading-snug">
                Платежи клиента и прибыль делятся между счетами в этих долях.{isFinancialLocked ? ' По договору уже есть платежи — доли не меняются.' : !coFundingAllowed ? (coFundingPlanAllowed ? ' Чтобы изменить доли, включите «Закуп с нескольких счетов» в настройках.' : ' Изменить доли можно на тарифах «Бизнес» и «Бизнес Pro».') : ''}
              </p>
            </div>
          )}
        </div>

        {showSupplierField && (
          <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Поставщик (Партнер)</label>
            <select
                className={`w-full p-3 border rounded-lg outline-none bg-white dark:bg-slate-900 text-slate-900 dark:text-white ${isFinancialLocked ? 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-700 cursor-not-allowed' : 'border-slate-300 dark:border-slate-600'}`}
                value={formData.supplierId || ''}
                disabled={isFinancialLocked}
                onChange={e => { if (isFinancialLocked) return; setFormData(prev => ({ ...prev, supplierId: e.target.value || undefined })); }}>
              <option value="">Без поставщика (списать закуп сразу)</option>
              {supplierList.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            {formData.supplierId && (
              <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                Закуп не будет списан со счёта — заведётся долг перед поставщиком, оплатить можно из деталей договора.
              </p>
            )}
          </div>
        )}

        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-4">
          {/* 🔹 Закуп и Наценка */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                Закуп (Себест.){!isFinancialLocked && <span className="text-rose-500 ml-0.5">*</span>}
              </label>
              <input
                  type="number"
                  min="0"
                  className={`w-full p-3 border rounded-lg outline-none bg-white dark:bg-slate-900 text-slate-900 dark:text-white ${isFinancialLocked ? 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-700 cursor-not-allowed' : 'border-slate-300 dark:border-slate-600'}`}
                  value={formData.buyPrice === 0 ? '' : formData.buyPrice}
                  onChange={e => {
                    if (isFinancialLocked) return;
                    setFormData(prev => ({ ...prev, buyPrice: e.target.value }));
                    setIsPriceManual(false);
                  }}
                  placeholder="0"
                  disabled={isFinancialLocked}/>
              {(formData.stockItems || []).length > 0 && (
                <p className="text-[11px] text-indigo-500 dark:text-indigo-400 mt-1">
                  Сумма товаров со склада
                </p>
              )}
              {buyOverPrice && !isFinancialLocked && (
                <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400 mt-1">
                  Больше цены {mode === 'INSTALLMENT' ? 'договора' : 'продажи'} ({calculatedValues.totalAmount.toLocaleString('ru-RU')} ₽) — нет ли лишнего нуля?
                </p>
              )}
            </div>
            {mode === 'INSTALLMENT' && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Наценка (%)</label>
                  {/* Дробная наценка (25,5 %): текстовое поле с десятичной клавиатурой —
                      у type="number" шаг 1 не пускал дробь, а запятую браузер не понимал.
                      В поле — запятая, как привыкли; в расчёт — число с точкой */}
                  <input
                      type="text"
                      inputMode="decimal"
                      className={`w-full p-3 border rounded-lg outline-none bg-white dark:bg-slate-900 text-slate-900 dark:text-white ${isFinancialLocked ? 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-700 cursor-not-allowed' : 'border-slate-300 dark:border-slate-600'}`}
                      value={formData.interestRate === 0 ? '' : String(formData.interestRate).replace('.', ',')}
                      onChange={e => {
                        if (isFinancialLocked) return;
                        const v = e.target.value.replace(/\s/g, '').replace(',', '.');
                        // Цифры и не больше двух знаков после запятой
                        if (v !== '' && !/^\d{0,4}(\.\d{0,2})?$/.test(v)) return;
                        setFormData(prev => ({ ...prev, interestRate: v as any }));
                        setIsPriceManual(false);
                      }}
                      placeholder="0"
                      disabled={isFinancialLocked}/>
                  {formData.id && !isFinancialLocked && (
                      <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-1">
                        Справочно: не пересчитывает цену автоматически при редактировании
                      </p>
                  )}
                </div>
            )}
          </div>

          {/* 🔹 Цена в рассрочку / Цена продажи */}
          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              {mode === 'INSTALLMENT' ? 'Цена в рассрочку' : 'Цена продажи'}
            </label>
            <div className="relative">
              <input
                  type="number"
                  min="0"
                  className={`w-full p-3 border rounded-lg outline-none font-bold text-slate-900 dark:text-white bg-white dark:bg-slate-900 transition-all ${
                      isFinancialLocked
                          ? 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-700 cursor-not-allowed'
                          : isPriceManual && !formData.id
                              ? 'border-indigo-400 dark:border-indigo-500 ring-2 ring-indigo-100 dark:ring-indigo-900/40'
                              : 'border-slate-300 dark:border-slate-600 hover:border-indigo-300 dark:hover:border-indigo-700 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/40'
                  }`}
                  value={formData.price === 0 ? '' : formData.price}
                  onChange={e => {
                    if (isFinancialLocked) return;
                    const val = e.target.value;
                    const price = val === '' ? 0 : Number(val);
                    // Цена вручную — наценка в поле становится настоящей: цену она не пересчитывает,
                    // пока цена «Вручную» (isPriceManual)
                    setFormData(prev => {
                      const rate = markupForPrice(prev.buyPrice, prev.downPayment, price);
                      return { ...prev, price, ...(rate !== null ? { interestRate: rate } : {}) };
                    });
                    setIsPriceManual(true);
                  }}
                  placeholder="0"
                  disabled={isFinancialLocked}
              />
              {mode === 'INSTALLMENT' && !formData.id && (
                  <div className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold uppercase">
                    {isPriceManual ? (
                        <span className="text-indigo-500 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30 px-2 py-0.5 rounded-full">Вручную</span>
                    ) : (
                        <span className="text-emerald-500 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/30 px-2 py-0.5 rounded-full">Авто</span>
                    )}
                  </div>
              )}
            </div>
          </div>

          {/* 🔹 Срок и Первый взнос */}
          {mode === 'INSTALLMENT' && (
              <div className="grid grid-cols-2 gap-4 border-t border-slate-100 dark:border-slate-700 pt-4">
                {/* Срок */}
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Срок (мес.)</label>
                  {/* Потолок срока — атрибутом max: браузер сам не даёт отправить
                      форму со значением больше него, и на 24 месяцах оформление
                      молча упиралось в это ограничение, без единого объяснения. */}
                  <input
                      type="number"
                      min="1"
                      max="72"
                      className={`w-full p-3 border rounded-lg outline-none text-slate-900 dark:text-white bg-white dark:bg-slate-900 ${isFinancialLocked ? 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-700 cursor-not-allowed' : 'border-slate-300 dark:border-slate-600'}`}
                      value={formData.installments === 0 ? '' : formData.installments}
                      onChange={e => !isFinancialLocked && setFormData(prev => ({ ...prev, installments: e.target.value }))}
                      placeholder="0"
                      disabled={isFinancialLocked}/>
                  {isFinancialLocked && (
                      <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-1">
                        🔒 Заблокировано: по договору уже есть платёж от клиента
                      </p>
                  )}
                </div>

                {/* 🔹 Первый взнос + чекбокс в одну строку */}
                <div className="space-y-2">
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Первый взнос (₽)</label>
                  <div className="relative">
                    <input
                        type="number"
                        min="0"
                        max={calculatedValues.totalAmount}
                        className={`w-full p-3 pr-12 border rounded-lg outline-none text-slate-900 dark:text-white bg-white dark:bg-slate-900 transition-all ${
                            isFinancialLocked
                                ? 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-700 cursor-not-allowed'
                                : downPaymentFromMarkup && !formData.id
                                    ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50/50 dark:bg-emerald-900/20 ring-2 ring-emerald-100 dark:ring-emerald-900/40'
                                    : 'border-slate-300 dark:border-slate-600 hover:border-indigo-300 dark:hover:border-indigo-700 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/40'
                        }`}
                        value={formData.downPayment === 0 ? '' : formData.downPayment}
                        onChange={e => {
                          if (isFinancialLocked) return;
                          setFormData(prev => ({ ...prev, downPayment: e.target.value }));
                          if (downPaymentFromMarkup) setDownPaymentFromMarkup(false);
                        }}
                        placeholder="0"
                        disabled={downPaymentFromMarkup || isFinancialLocked}
                    />
                    {downPaymentFromMarkup && !formData.id && (
                        <div className="absolute right-3 top-1/2 -translate-y-1/2 text-emerald-500">
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7"/>
                          </svg>
                        </div>
                    )}
                  </div>

                  {/* ✅ Чекбокс в одну строку */}
                  {Number(formData.buyPrice) > 0 && !formData.id && (
                      <label
                          className="flex items-center gap-3 p-3 rounded-xl cursor-pointer group hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors border border-transparent hover:border-slate-200 dark:hover:border-slate-600">
                        <div className="relative flex-shrink-0">
                          <input
                              type="checkbox"
                              checked={downPaymentFromMarkup}
                              onChange={e => setDownPaymentFromMarkup(e.target.checked)}
                              className="w-5 h-5 rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500 focus:ring-offset-0 cursor-pointer"
                          />
                          {downPaymentFromMarkup && (
                              <span className="absolute inset-0 rounded-full bg-indigo-100 dark:bg-indigo-900/40 animate-ping opacity-20"/>
                          )}
                        </div>
                        <div className="flex-1 flex items-center justify-between gap-3 min-w-0">
              <span
                  className="text-xs text-slate-600 dark:text-slate-300 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors font-medium truncate">
                Взнос
              </span>
                          <span
                              className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/30 px-2 py-1 rounded-lg whitespace-nowrap flex-shrink-0">
                +{Math.round(Number(formData.buyPrice) * formData.interestRate / 100).toLocaleString()} ₽
              </span>
                        </div>
                      </label>
                  )}
                </div>
              </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm space-y-4">
          <h3 className="text-sm font-semibold text-slate-600 dark:text-slate-300">Поручитель (необязательно)</h3>
          <div className="grid grid-cols-2 gap-4">
            <div><label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">ФИО Поручителя</label><input
                type="text" autoComplete="off" autoCorrect="off" spellCheck={false}
                className="w-full p-3 border rounded-lg outline-none bg-white dark:bg-slate-900 text-slate-900 dark:text-white border-slate-300 dark:border-slate-600"
                value={formData.guarantorName}
                onChange={e => setFormData(prev => ({ ...prev, guarantorName: e.target.value }))}/></div>
            <div><label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Телефон поручителя</label><input
                type="text" autoComplete="off" autoCorrect="off" spellCheck={false}
                className="w-full p-3 border rounded-lg outline-none bg-white dark:bg-slate-900 text-slate-900 dark:text-white border-slate-300 dark:border-slate-600"
                value={formData.guarantorPhone}
                onChange={e => setFormData(prev => ({ ...prev, guarantorPhone: e.target.value }))}/></div>
          </div>
          {extraPrintFields.length > 0 && (
            <details className="pt-3 border-t border-slate-100 dark:border-slate-700">
              <summary className="cursor-pointer text-sm font-medium text-indigo-600 dark:text-indigo-300">
                Дополнительные данные для вашего бланка
              </summary>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                {extraPrintFields.map(key => (
                  <label key={key} className="block text-xs text-slate-500">
                    {TEMPLATE_FIELDS[key]}
                    <input
                      aria-label={TEMPLATE_FIELDS[key]}
                      type={key.includes('Phone') ? 'tel' : 'text'}
                      maxLength={500}
                      autoComplete="off"
                      value={formData[key] || ''}
                      onChange={e => setFormData(prev => ({ ...prev, [key]: e.target.value }))}
                      className="mt-1 w-full p-3 border rounded-lg bg-white dark:bg-slate-900 text-slate-900 dark:text-white border-slate-300 dark:border-slate-600"
                    />
                  </label>
                ))}
              </div>
            </details>
          )}
        </div>

        <div
            className={`${mode === 'INSTALLMENT' ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-100 dark:border-indigo-900/50' : 'bg-emerald-50 dark:bg-emerald-900/30 border-emerald-100 dark:border-emerald-900/50'} p-5 rounded-xl space-y-3 border`}>
          <div className="flex justify-between text-sm"><span
              className="text-slate-500 dark:text-slate-400">{mode === 'INSTALLMENT' ? 'Итоговая цена' : 'Цена продажи'}</span><span
              className="font-medium text-slate-900 dark:text-white">{calculatedValues.totalAmount.toLocaleString()} ₽</span></div>
          {mode === 'INSTALLMENT' && (
              <>
                <div className="flex justify-between text-sm"><span
                    className="text-slate-500 dark:text-slate-400">{buyOverPrice ? 'Убыток' : 'Чистая прибыль'}</span><span
                    className={`font-medium ${buyOverPrice ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>{buyOverPrice ? '−' : '+'}{Math.abs(Math.round(calculatedValues.totalAmount - Number(formData.buyPrice))).toLocaleString()} ₽</span>
                </div>
                {!formData.id && (
                    <div className="flex flex-col gap-2 text-sm pt-3 border-t border-indigo-100 dark:border-indigo-900/50">
                      <span className="text-slate-500 dark:text-slate-400 font-medium">
                        Округление платежа{roundingMode !== 'NONE' ? ` (до ${roundingStep} ₽)` : ''}
                      </span>
                      <div className="flex bg-slate-100 dark:bg-slate-700 p-1 rounded-lg">
                        <button type="button" onClick={() => setRoundingMode('NONE')}
                                className={`flex-1 py-1.5 text-xs font-bold rounded-md transition-all ${roundingMode === 'NONE' ? 'bg-white dark:bg-slate-800 text-slate-800 dark:text-white shadow-sm' : 'text-slate-500 dark:text-slate-400'}`}>Нет
                        </button>
                        <button type="button" onClick={() => setRoundingMode('DOWN')}
                                className={`flex-1 py-1.5 text-xs font-bold rounded-md transition-all ${roundingMode === 'DOWN' ? 'bg-white dark:bg-slate-800 text-slate-800 dark:text-white shadow-sm' : 'text-slate-500 dark:text-slate-400'}`}>Вниз
                        </button>
                        <button type="button" onClick={() => setRoundingMode('UP')}
                                className={`flex-1 py-1.5 text-xs font-bold rounded-md transition-all ${roundingMode === 'UP' ? 'bg-white dark:bg-slate-800 text-slate-800 dark:text-white shadow-sm' : 'text-slate-500 dark:text-slate-400'}`}>Вверх
                        </button>
                      </div>
                      {/* Шаг нужен только при включённом округлении — иначе не занимаем место */}
                      {roundingMode !== 'NONE' && (
                        <div className="flex bg-slate-100 dark:bg-slate-700 p-1 rounded-lg animate-fade-in">
                          {[100, 500, 1000].map(step => (
                            <button key={step} type="button" onClick={() => setRoundingStep(step)}
                                    className={`flex-1 py-1.5 text-xs font-bold rounded-md transition-all ${roundingStep === step ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-sm' : 'text-slate-500 dark:text-slate-400'}`}>
                              {step} ₽
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                )}
                <div className="flex justify-between text-sm pt-3 border-t border-indigo-100 dark:border-indigo-900/50"><span
                    className="text-indigo-800 dark:text-indigo-300 font-semibold">Платёж в месяц</span><span
                    className="text-indigo-800 dark:text-indigo-300 font-bold">{calculatedValues.monthlyPayment.toLocaleString(undefined, {maximumFractionDigits: 0})} ₽</span>
                </div>
              </>
          )}
        </div>

        <button
            type="submit"
            disabled={isSubmitting || isSubscriptionExpired}
            className={`btn-press w-full text-white py-4 rounded-xl font-bold flex items-center justify-center gap-2 ${
                isSubscriptionExpired
                    ? 'bg-slate-400 cursor-not-allowed shadow-none'
                    : isSubmitting
                        ? 'bg-slate-400 cursor-not-allowed'
                        : mode === 'INSTALLMENT'
                            ? 'bg-indigo-600 hover:bg-indigo-700'
                            : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
        >
          {isSubscriptionExpired ? (
              <span className="flex items-center justify-center gap-2">
                🔒 Подписка истекла — оформите для продолжения
              </span>
          ) : isSubmitting ? (
              <>
                <svg className="animate-spin h-5 w-5 text-white" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"
                          fill="none"/>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                </svg>
                Сохранение...
              </>
          ) : (
              <>
                {formData.id ? 'Сохранить изменения' : (mode === 'INSTALLMENT' ? 'Оформить' : 'Провести продажу')}
              </>
          )}
        </button>
      </form>

      {showConfirmModal && (
          <div
              className="fixed inset-0 z-modal flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in"
              onClick={() => { if (!isSubmitting) setShowConfirmModal(false); }}>
            <div className="bg-white dark:bg-slate-800 w-full max-w-sm rounded-2xl shadow-2xl p-6 space-y-4 animate-dialog-in"
                 onClick={e => e.stopPropagation()}>
              <h3 className="text-xl font-bold text-slate-800 dark:text-white text-center">Подтверждение</h3>
              <div className="bg-slate-50 dark:bg-slate-700/50 p-4 rounded-xl space-y-2 text-sm">
                <div className="flex justify-between"><span className="text-slate-500 dark:text-slate-400">Клиент:</span><span
                    className="font-bold text-slate-800 dark:text-white">{selectedCustomer?.name}</span></div>
                <div className="flex justify-between"><span className="text-slate-500 dark:text-slate-400">Товар:</span><span
                    className="font-bold text-slate-800 dark:text-white">{formData.productName}</span></div>
                <div className="flex justify-between"><span className="text-slate-500 dark:text-slate-400">Сумма:</span><span
                    className="font-bold text-indigo-600 dark:text-indigo-400">{calculatedValues.totalAmount.toLocaleString()} ₽</span></div>
                <div className="border-t border-slate-200 dark:border-slate-700 pt-2 mt-2 flex justify-between items-center">
                  <span className="text-slate-500 dark:text-slate-400">Зачисление в:</span>
                  <span
                      className="bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-400 px-2 py-1 rounded text-xs font-bold">{selectedAccount?.name}</span>
                </div>
              </div>
              <div className="flex gap-3 pt-2">
                <button onClick={() => setShowConfirmModal(false)} disabled={isSubmitting}
                        className="btn-press flex-1 py-3 bg-slate-100 dark:bg-slate-700 rounded-xl font-bold text-slate-600 dark:text-slate-300 disabled:opacity-50">Отмена
                </button>
                <button onClick={handleConfirm} disabled={isSubmitting}
                        className="btn-press flex-1 py-3 bg-indigo-600 text-white rounded-xl font-bold disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                  {isSubmitting ? (
                    <>
                      <svg className="animate-spin h-4 w-4 text-white" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none"/>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                      </svg>
                      Сохранение...
                    </>
                  ) : 'Подтвердить'}
                </button>
              </div>
            </div>
          </div>
      )}

      {/* Сохраняем кнопку и её отправку при открытии деталей: повторный монтаж
          заново запустил бы автоматическую отправку и анимацию успеха. */}
      {createdSale && (
          <div
              style={!showSuccessModal ? {visibility:'hidden',pointerEvents:'none'} : undefined}
              aria-hidden={!showSuccessModal || undefined} inert={!showSuccessModal || undefined}
              className="fixed inset-0 z-modal flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in">
            <div className="bg-white dark:bg-slate-800 w-full max-w-sm rounded-2xl shadow-2xl p-6 text-center space-y-5 animate-dialog-in"
                 onClick={e => e.stopPropagation()}>
              <SuccessCheck />
              {/* Заголовок и кнопки появляются с задержкой — сначала дорисовывается галочка */}
              <div className="animate-stage-in" style={{ animationDelay: '0.55s' }}>
                <h3 className="text-2xl font-bold text-slate-800 dark:text-white">Успешно!</h3>
                <p className="text-slate-500 dark:text-slate-400 text-sm mt-1">Сделка оформлена и сохранена.</p>
              </div>
              <div className="flex flex-col gap-3 animate-stage-in" style={{ animationDelay: '0.7s' }}>
                {createdSale?.type === 'INSTALLMENT' && isContractSigningEnabled(appSettings) &&
                  <ContractSigningPanel context={{sale:createdSale,sales,customers,appSettings,user,contractTemplatesAllowed}}
                    autoCreate={automaticSignature}
                    prepare={async()=>{
                      if(selectedCustomer?.id!==createdSale.customerId)throw new Error('Клиент формы изменился. Откройте сохранённый договор из списка для отправки на подпись.');
                      return {blob:await generatePDFBlob(),number:contractNumberFor(sales,createdSale,customers)||''};
                    }}
                    onOpenDetails={hasRequest=>{setShowSuccessModal(false);setOpenManualSignature(!hasRequest&&signingSendMode(appSettings)==='manual');setShowSigningSheet(true);}} />}
                <button onClick={handlePrintContract}
                        className="btn-press w-full py-3 bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold rounded-xl hover:bg-slate-200 dark:hover:bg-slate-600 flex items-center justify-center gap-2">{ICONS.File} Печать
                  договора
                </button>
                {appSettings.whatsapp?.enabled && (
                    <button onClick={handleSendContract}
                            className="btn-press w-full py-3 bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold rounded-xl hover:bg-slate-200 dark:hover:bg-slate-600 flex items-center justify-center gap-2">{ICONS.Send} Отправить
                      договор (PDF)</button>
                )}
              </div>
              <div className="pt-2">
                <button onClick={() => {
                  setShowSuccessModal(false);
                  onClose();
                }} className="text-slate-400 dark:text-slate-500 text-sm font-medium hover:text-slate-600 dark:hover:text-slate-300">Закрыть и вернуться
                </button>
              </div>
            </div>
          </div>
      )}

      {showSigningSheet && createdSale && selectedCustomer && <React.Suspense fallback={<div className="fixed inset-0 z-modal bg-slate-900/40" />}>
        <ContractSigningSheet context={{ sale: createdSale, sales, customers, appSettings, user, contractTemplatesAllowed }}
          autoOpenChat={openManualSignature}
          prepare={async () => {
            if (selectedCustomer.id !== createdSale.customerId) throw new Error('Клиент формы изменился. Откройте сохранённый договор из списка для отправки на подпись.');
            return { blob: await generatePDFBlob(), number: contractNumberFor(sales, createdSale, customers) || '' };
          }}
          onClose={() => { setShowSigningSheet(false); setAutomaticSignature(false); setOpenManualSignature(false); setShowSuccessModal(true); }} />
      </React.Suspense>}

      {/* 🔔 МОДАЛЬНОЕ ОКНО ПОДТВЕРЖДЕНИЯ ОТПРАВКИ В WHATSAPP */}
      {showWhatsAppConfirmModal && (
        <div
          className="fixed inset-0 z-modal flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in"
          onClick={() => { if (!isSendingWhatsApp) setShowWhatsAppConfirmModal(false); }}
        >
          <div
            className="bg-white dark:bg-slate-800 w-full max-w-sm rounded-2xl shadow-2xl p-6 space-y-4 animate-dialog-in"
            onClick={e => e.stopPropagation()}
          >
            {/* Пока идёт отправка — окно превращается в индикатор стадий, а не закрывается */}
            {sendStage !== 'idle' ? (
              <SendStageView
                stage={sendStage}
                target={`${selectedCustomer?.name} · ${formatPhone(selectedCustomer?.phone)}`}
                icons={{ file: ICONS.File, send: ICONS.Send }}
              />
            ) : (
            <>
            <div className="w-16 h-16 bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 rounded-full flex items-center justify-center mx-auto text-3xl">
              {ICONS.Send}
            </div>
            <h3 className="text-xl font-bold text-slate-800 dark:text-white text-center">
              Отправить договор в WhatsApp?
            </h3>
            <div className="bg-slate-50 dark:bg-slate-700/50 p-4 rounded-xl space-y-2 text-sm border border-slate-100 dark:border-slate-700">
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Клиент:</span>
                <span className="font-bold text-slate-800 dark:text-white">{selectedCustomer?.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Телефон:</span>
                <CopyablePhone phone={selectedCustomer?.phone} className="font-medium text-slate-800 dark:text-white">{formatPhone(selectedCustomer?.phone)}</CopyablePhone>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">Договор:</span>
                <span className="font-medium text-slate-800 dark:text-white">{createdSale?.productName}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-700">
                <span className="text-slate-500 dark:text-slate-400">Сумма:</span>
                <span className="font-bold text-indigo-600 dark:text-indigo-400">{createdSale?.totalAmount.toLocaleString()} ₽</span>
              </div>
            </div>
            <div className="bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-900/50 rounded-lg p-3 flex gap-2 items-start">
              <span className="text-amber-500 dark:text-amber-400 flex-shrink-0 mt-0.5">⚠️</span>
              <p className="text-xs text-amber-800 dark:text-amber-300">
                PDF-файл будет отправлен на номер {formatPhone(selectedCustomer?.phone)}.
                Убедитесь, что номер корректен.
              </p>
            </div>
            <div className="flex gap-3 pt-2">
              <button
                  onClick={() => setShowWhatsAppConfirmModal(false)}
                  className="btn-press flex-1 py-3 bg-slate-100 dark:bg-slate-700 rounded-xl font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600"
              >
                Отмена
              </button>
              <button
                  onClick={handleConfirmSendWhatsApp}
                  className="btn-press flex-1 py-3 rounded-xl font-bold shadow-lg flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-200"
              >
                {ICONS.Send}
                Отправить
              </button>
            </div>
            </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default NewSale;
