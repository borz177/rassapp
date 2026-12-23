
export enum PaymentStatus {
  PENDING = 'PENDING',
  PAID = 'PAID',
  OVERDUE = 'OVERDUE'
}

export type SubscriptionPlan = 'TRIAL' | 'START' | 'STANDARD' | 'BUSINESS' | 'BUSINESS_PRO';

export interface UserSubscription {
  plan: SubscriptionPlan;
  expiresAt: string; // ISO String
}

export interface UserPermissions {
  version?: 2;
  preset?: 'viewer'|'cashier'|'manager'|'seller'|'custom';
  createCustomer?:boolean;
  editCustomer?:boolean;
  deleteCustomer?:boolean;
  documents?:boolean;
  createContract?:boolean;
  editContract?:boolean;
  deleteContract?:boolean;
  seeCost?:boolean;
  collect?:boolean;
  reverse?:boolean;
  expense?:boolean;
  balance?:boolean;
  reports?:boolean;
  exportData?:boolean;
  whatsapp?:boolean;
  shopWrite?:boolean;
  approveDelete?:boolean;
  approveReverse?:boolean;
  expenseLimit?:number;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  /**
   * Доступ к магазину и складу. Отдельно от CRUD: те права отвечают на вопрос
   * «что сотруднику можно делать с записью», а этот — «пускать ли его в этот
   * раздел вообще». Продавцу за прилавком незачем видеть договоры рассрочки,
   * а менеджеру по рассрочке — остатки и закупочные цены.
   *
   * Пусто у сотрудников, заведённых до появления магазина: доступа у них не
   * было, и включать его молча нельзя.
   */
  canUseShop?: boolean;
  /**
   * Склады магазина, с которыми работает сотрудник. Пусто — все склады, в том
   * числе заведённые позже: так новый склад не остаётся без продавцов, а у всех,
   * кто заведён до появления выбора, доступ не сужается молча. Действует, только
   * когда складов больше одного.
   */
  allowedWarehouseIds?: string[];
}

export interface WhatsAppTemplates {
  threeDays?: string; // За 3 дня; необязательно для старых настроек
  upcoming: string; // За N дней
  today: string;    // В день оплаты
  overdue: string;  // При просрочке
  welcome?: string
}

export interface WhatsAppSettings {
  enabled: boolean;
  /**
   * Способ отправки: builtin — номер подключён прямо в приложении (свой сервис
   * на сервере, ключи в приложение не попадают); иначе — Green API по ключам,
   * которые пользователь ввёл сам (idInstance / apiTokenInstance).
   */
  provider?: 'builtin' | 'greenapi';
  idInstance: string;
  apiTokenInstance: string;
  reminderTime: string; // "09:00"
  // -3 = за 3 дня, -1 = за день, 0 = в день оплаты, 1 = при просрочке
  reminderDays: number[];
  templates?: WhatsAppTemplates; // New field for custom templates
  botEnabled?: boolean;
  welcomeEnabled?: boolean;  // 🔥 НОВОЕ: включено ли приветствие
  welcomeInterval?: number;
  historyEnabled?: boolean;      // ← НОВОЕ
  conditionsEnabled?: boolean;
  calculator?: CalculatorSettings;
  companyName?: string;
  calculatorConfigId?: string;
  overdueReminderInterval?: number
  /**
   * Дата окончания подписки инстанса, введённая вручную.
   * Нужна только для инстансов, заведённых мимо партнёрского аккаунта: Green API
   * не отдаёт их срок ни одним методом уровня инстанса — эти данные видны лишь
   * владельцу аккаунта в его личном кабинете. Для партнёрских инстансов срок
   * приходит с сервера и это поле не используется.
   */
  expiresAt?: string; // YYYY-MM-DD
}

export interface User {
  id: string;
  name: string;
  email: string;
  phone?: string;
  password?: string;
  role: 'admin' | 'manager' | 'investor' | 'employee';
  managerId?: string; // If role is 'investor' or 'employee', this links to the manager
  permissions?: UserPermissions; // Only for employees
  allowedInvestorIds?: string[]; // IDs of investors (+ 'MAIN_ACCOUNT') this employee can access
  fullAccessInvestorIds?: string[]; // Subset of allowedInvestorIds where employee sees ALL records, not just their own
  // 💰 Мотивация сотрудника: процент от прибыли.
  // Начисляется по мере поступления платежей, а не сразу от суммы договора —
  // иначе премия начислялась бы за деньги, которые ещё не пришли.
  // Берётся из доли МЕНЕДЖЕРА: сотрудник нанят им, и договорённости
  // с инвесторами не должны меняться от найма.
  profitPercentage?: number;
  /**
   * От чего считать процент:
   *  CONTRACTS — прибыль по договорам, которые сотрудник оформил (createdByUserId)
   *  PAYMENTS  — прибыль по платежам, которые он принял (recordedByUserId)
   *  ALL       — вся прибыль менеджера
   */
  profitBase?: 'CONTRACTS' | 'PAYMENTS' | 'ALL';
  /** Уменьшать прибыль менеджера сразу при начислении (по умолчанию) или только при выплате. */
  profitReducesManager?: boolean;
  /** Процент бизнес-партнёра. Пусто — не партнёр. Суммы приходят отдельным запросом. */
  partnerPercent?: number;
  /**
   * Из чьей прибыли платится премия сотруднику:
   *  MANAGER — из доли менеджера (по умолчанию): сотрудник нанят им.
   *  SHARED  — расход общего дела: вычитается из прибыли ДО распределения,
   *            то есть ложится и на инвесторов. Нужен, когда доля менеджера равна нулю
   *            и платить премию попросту не из чего. Требует договорённости с инвесторами.
   */
  profitSource?: 'MANAGER' | 'SHARED';
  /**
   * С какой даты начисляется премия. Платежи, поступившие раньше, в расчёт не идут —
   * иначе при установке процента сотруднику разом «набегала» премия за всю историю,
   * включая договоры, которых он не касался.
   * Проставляется автоматически в момент включения процента, но её можно поправить,
   * если договорились с сотрудником с другого числа.
   */
  profitSince?: string;

  subscription?: UserSubscription; // New field
  whatsapp_settings?: WhatsAppSettings; // Saved in users table
  // Admin specific optional fields
  salesCount?: number;
  lastLogin?: string;
  apiKey?: string;
  blocked?: boolean;
}

export interface InvestorPermissions {
  canViewContracts: boolean;
  canViewHistory: boolean;
}

// Один период участия инвестора в пуле (поддержка повторного входа).
// Если поле investmentPeriods задано — используется вместо устаревших joinedDate/leftPoolDate/initialAmount.
/**
 * Изменение капитала инвестора внутри периода: пополнение (+), возврат
 * вложений или убыток (−). initialAmount периода — сумма ПОСЛЕ всех изменений;
 * по журналу восстанавливается, сколько было вложено на любую прошлую дату.
 */
export interface CapitalChange {
  id: string;
  date: string;
  delta: number;
  /** Операция, которая вызвала изменение (приход, расход, убыток) — по ней изменение отменяется */
  sourceId?: string;
}

export interface InvestmentPeriod {
  id: string;
  joinedDate: string;
  leftPoolDate?: string;
  initialAmount: number;
  note?: string;
  capitalChanges?: CapitalChange[];
}

export interface Investor {
  id: string; // This will match the User.id
  userId: string; // The Manager's ID
  name: string;
  email: string; // Login email
  phone: string;
  joinedDate: string;
  // Дата выхода из общего пула (type === 'POOL'). Не влияет на историю ДО этой даты —
  // см. getAccountShares/getInvestorCapitalShare в src/utils.ts.
  leftPoolDate?: string;
  // This now represents the current investment balance, not just the initial deposit.
  initialAmount: number;
  profitPercentage: number;
  permissions?: InvestorPermissions;
  notes?: string;
  color?: string;
  allowedInvestorIds?: string[];
  // Список периодов инвестирования (при повторных входах в пул).
  // Если задан — перекрывает joinedDate/leftPoolDate/initialAmount для расчётов.
  investmentPeriods?: InvestmentPeriod[];
  /** Выплаты из Excel уже учтены в остатках капитала. Только для истории владельца. */
  ownerPayoutArchive?: {
    accountId: string;
    months: { month: string; amount: number }[];
  };
  /**
   * «Это я»: владелец кассы вложил в неё свои деньги и завёл себя инвестором.
   * Только для показа — его прибыль с вложений и доля менеджера (за управление
   * и договоры до входа инвесторов) показываются одной строкой «вы». Расчёт
   * долей не меняется: его капитал по-прежнему в общем капитале кассы.
   */
  isOwner?: boolean;
}

// Убыток пула — по принципу аль-гунм биль-гурм (الغنم بالغرم).
// Распределяется пропорционально КАПИТАЛУ (не проценту прибыли — см. getCapitalShares в utils.ts).
export interface LossEvent {
  id: string;
  date: string;
  amount: number;       // Полная сумма убытка для пула
  description: string;
  saleId?: string;      // Ссылка на проблемный договор (необязательно)

  // Мудараба: обычный убыток ложится на капитал инвесторов пропорционально вложениям,
  // но убыток из-за небрежности управляющего (та'адди/тафрит) — лично на него,
  // и тогда доли участников не уменьшаются.
  blamedOnManager?: boolean;

  // Служебное: расход, которым убыток списан со счёта (если деньги были реальными).
  // Нужен, чтобы при удалении убытка убрать и списание.
  expenseId?: string;
}

export type PoolProfitBasis = 'MONTH' | 'SCHEDULE_PERIOD';
export interface PoolTerms {
  date: string;
  members: Record<string, { rate: number; disposition: 'PAYABLE' | 'REINVEST' | 'REINVEST_ALL' }>;
  managerShareSplit: { investorId: string; percent: number }[];
  profitBasis?: PoolProfitBasis;
}
type PoolProfitPart = { id: string; amount: number };
type PoolEntryDateAdjustment = {
  id: string; date: string; investorId: string; previousDate: string; entryDate: string;
  supersededBy?: string;
  months: string[]; parts: PoolProfitPart[]; managerOrigins: PoolProfitPart[];
};
type PoolProfitSourceParts = { parts?: PoolProfitPart[]; managerOrigins?: PoolProfitPart[] };
export interface PoolMonthReport {
  issues?: string[]; month: string; status: 'PRELIMINARY' | 'CLOSED'; date: string; asOf: string;
  gross: number; costs: number; net: number; distributable: number;
  carryIn: number; carryOut: number; unallocated: number;
  shares: { investorId: string; name: string; capitalDays: number; capitalPercentage: number; basePercentage?: number; percentage: number }[];
  allocations: PoolProfitPart[];
  carryParts?: PoolProfitPart[];
  managerAllocations?: PoolProfitPart[];
  managerCarryParts?: PoolProfitPart[];
  entryDateAdjustments?: PoolEntryDateAdjustment[];
  sources: (PoolProfitSourceParts & { saleId: string; paymentId: string; date: string; amount: number; customerId?: string; productName?: string; earningMonths?: string[] })[];
  costRows: (PoolProfitSourceParts & { id: string; date: string; amount: number; title: string })[];
}
export interface PoolAccounting {
  revision?: number; version: 1; startMonth: string; profitFromPaymentsOnly?: boolean; openingTerms: PoolTerms; terms: (Partial<PoolTerms> & {date:string})[];
  paymentUndos?: { id: string; date: string; saleId: string; paymentId: string; paymentDate: string; amount: number; discountAmount: number }[];
  contractDeletions?: { id: string; date: string; saleId: string; productName: string; amount: number; purchaseAmount: number; expenseIds: string[] }[];
  adjustments?: { id: string; date: string; amount: number; reason: string; saleId?: string }[];
  entryDateAdjustments?: PoolEntryDateAdjustment[];
  excludedSaleIds: string[]; closed: PoolMonthReport[];
  profitTransfers?: ProfitTransfer[];
  reinvestments: { id: string; investorId: string; date: string; amount: number; managerAmount?: number; fromManager?: boolean; month?: string; reversalOf?:string }[];
  requests?: { id: string; hash: string; action: string; refs?: { investors:string[]; sales:string[]; expenses:string[]; products?: string[]; deleted?: { sales: string[]; expenses: string[]; stockMovements: string[] } } }[];
}
export interface ProfitTransfer {
  id: string;
  date: string;
  investorId: string;
  amount: number;
}
export interface CashEntry {
  id: string;
  date: string;
  amount: number;
  kind: 'REINVEST' | 'IN' | 'OUT' | 'PROFIT_TRANSFER';
  fromManager?: boolean;
  reversalOf?: string;
  peerId?: string;
  investorId?: string;
  month?: string;
}
export interface Account {
  employeeBalance?: number;
  reinvestPlan?: {id:string; month:string; investor:boolean; manager:boolean};
  cashEntries?: CashEntry[];
  id: string;
  userId: string; // Owner (Manager)
  name: string;
  type: 'MAIN' | 'INVESTOR' | 'CUSTOM' | 'SHARED' | 'POOL';
  ownerId?: string; // If type is INVESTOR, points to Investor User ID
  partners?: string[]; // IDs of Investors for SHARED accounts
  poolMemberIds?: string[]; // IDs of Investors sharing this account (type === 'POOL', BUSINESS_PRO). Each member's share of pool profit = (their initialAmount / total pool capital) × their own Investor.profitPercentage; manager gets the remainder.
  isMain?: boolean; // "Сделать основным" — отмечает счёт основным БЕЗ изменения его структурного type (INVESTOR/POOL/SHARED/CUSTOM)
  balance?: number;
  currency?: string;
  isArchived?: boolean;
  initialBalance?: number;
  lossEvents?: LossEvent[]; // Убытки пула (Исламские финансы: мушарака/мудараба)
  /**
   * Доля за управление (только POOL). Остаток прибыли после долей инвесторов по
   * умолчанию менеджера; здесь его можно отдать участникам, которые ведут дело,
   * — в процентах от этого остатка. Что не распределено, остаётся менеджеру.
   * См. getAccountShares в shared/profit.js.
   */
  managerShareSplit?: { investorId: string; percent: number }[];
  poolAccounting?: PoolAccounting;
  /**
   * Счёт был обычным, и инвестора привязали к нему при создании (а не завели
   * новый счёт): здесь его прежний тип. При удалении инвестора счёт с его
   * договорами не удаляется, а возвращается к этому типу.
   */
  typeBeforeInvestor?: Account['type'];
}

export interface Partnership {
  id: string;
  userId: string; // Owner (Manager)
  name: string;
  accountId: string;
  partnerIds: string[];
  createdAt: string;
}

// Поставщик (модуль "Партнеры", тариф BUSINESS_PRO). Не путать с Partnership выше —
// это отдельная сущность для учёта закупа/долгов по нему, не связанная с совместными счетами.
export interface Supplier {
  id: string;
  userId: string; // Owner (Manager)
  createdByUserId?: string;
  name: string;
  phone?: string;
  email?: string;
  notes?: string;
  createdAt: string;
}


export interface CustomerDocument {
  id: string;
  name: string;
  category: 'passport' | 'guarantor' | 'contract' | 'other' | 'photo';
  fileUrl: string;           // base64 | /uploads/... | s3Key | temp_doc_*
  fileType: 'image' | 'pdf';
  uploadedAt: string;
  description?: string;
  fileSize?: number;

  _isTemp?: boolean;
  mimeType?: string;
}

/** Права API-ключа: чтение или чтение и запись. */
export type ApiKeyScope = 'read' | 'write';

/** Ключ в списке: самого ключа здесь нет — он показывается один раз при создании. */
export interface ApiKeyInfo {
  id: string;
  name: string;
  /** Начало ключа, чтобы опознать его в списке: sk_live_xxxxxxxx */
  prefix: string;
  scopes: ApiKeyScope[];
  createdAt: string;
  lastUsedAt: string | null;
  requestsTotal: number;
  revokedAt: string | null;
}

/** Ответ на создание ключа — единственный раз, когда сервер отдаёт сам ключ. */
export interface ApiKeyCreated {
  id: string;
  key: string;
  prefix: string;
  name: string;
  scopes: ApiKeyScope[];
}

/** Подключённый помощник в списке пользователя. */
export interface OAuthConnection {
  id: string;
  /** Название помощника, как его зарегистрировали */
  app: string;
  scopes: ApiKeyScope[];
  createdAt: string;
  lastUsedAt: string | null;
}

/** Зарегистрированный помощник (видит только администратор сервиса). */
export interface OAuthClientInfo {
  id: string;
  name: string;
  redirectUris: string[];
  createdAt: string;
  disabledAt: string | null;
  /** Сколько пользователей его подключили */
  connections: number;
}

/** Ответ на регистрацию помощника — секрет показывается один раз. */
export interface OAuthClientCreated {
  clientId: string;
  clientSecret: string;
  name: string;
  redirectUris: string[];
}

/** Дополнительный телефон клиента: сам номер и, по желанию, чей он («Жена», «Работа») */
export interface CustomerPhone {
  phone: string;
  label?: string;
}

export interface Customer {
  id: string;
  /** Запись сделал FinUchetGPT — в журнале операций метка */
  createdVia?: 'ai';
  userId: string; // Owner
  createdByUserId?: string; // Actual creator (manager or employee id) — for audit/visibility
  createdAt?: string; // ISO String
  name: string;
  phone: string;
  /** До двух дополнительных номеров (всего с основным — три). Напоминания и звонок по умолчанию — на основной */
  extraPhones?: CustomerPhone[];
  email: string;
  address?: string; // New field
  trustScore: number; // 0-100, AI calculated
  notes: string;
  photo?: string; // Base64 string
  allowWhatsappNotification?: boolean; // New field for toggle
  totalPurchases?: number;
  activeContracts?: number;
  overdueContracts?: number;
  documents?: CustomerDocument[];
    passportSeries?: string;
  passportNumber?: string;
  passportIssuedBy?: string;
  /**
   * Дата рождения, ISO (YYYY-MM-DD).
   *
   * Хранится строкой, а не Date: карточку заводят и по фотографии паспорта, где
   * дата может прочитаться неполно, и вручную — тип Date заставил бы выдумывать
   * значение там, где его нет.
   */
  birthDate?: string;
  /**
   * Где клиента завели: 'RETAIL' — в кассе магазина. Нужно только пока у него
   * нет ни договоров, ни чеков; дальше раздел определяется историей
   * (src/customerSegments.ts).
   */
  segment?: 'INSTALLMENT' | 'RETAIL';

}

export interface Product {
  id: string;
  userId: string; // Owner
  name: string;
  price: number;
  category: string;
  stock: number;

  // 🛒 Поля магазина. Все необязательные: 14 товаров, заведённых до магазина,
  // должны продолжать работать без миграции.
  /**
   * Артикул — внутреннее обозначение товара. До появления штрихкодов сюда же
   * вписывали штрихкод, поэтому поиск по отсканированному коду смотрит и сюда.
   */
  sku?: string;
  /**
   * Штрихкоды. Списком: у одного товара бывает несколько кодов — от разных
   * поставщиков или на штучной и групповой упаковке. Хранятся без пробелов.
   */
  barcodes?: string[];
  /** Цена закупа: без неё маржу по рознице не посчитать */
  buyPrice?: number;
  /** Единица измерения: шт, кг, кор. Выбирается из справочника src/units.ts */
  unit?: string;
  /**
   * Сколько содержимого в одной упаковке, коробке, ящике, комплекте.
   *
   * Справочное: остаток как считался в выбранной единице, так и считается —
   * коробка на складе это одна коробка, а не двенадцать штук. Нужно, чтобы
   * человек видел «5 кор (60 шт)» и не писал вложение в название единицы,
   * как приходилось раньше («5 комплект»).
   */
  packSize?: number;
  /** Что именно внутри: шт, г, мл. По умолчанию штуки */
  packUnit?: string;
  /** Ссылки на картинки. Первая — обложка карточки */
  images?: string[];
  /** Порог «мало на складе». Пусто — не следим */
  minStock?: number;
  description?: string;
  isArchived?: boolean;
  /**
   * Ручной порядок в каталоге. Пусто у товаров, которых ни разу не двигали, —
   * такие идут по алфавиту после расставленных. Шаг между значениями крупный
   * (1000), чтобы вставка между соседями не требовала переписывать весь список.
   */
  sortOrder?: number;
  updatedAt?: string;
  /**
   * Остатки по складам. Поле stock остаётся суммой по всем складам — на него
   * опираются витрина кассы, отчёты и пометка «мало на складе», и пересчитывать
   * их все было бы куда рискованнее, чем держать итог рядом.
   */
  warehouseStocks?: Record<string, number>;

  /**
   * Варианты одной модели (размер, цвет, память). Каждый вариант — обычный
   * товар со своим остатком, ценой, артикулом и штрихкодом: склад, чеки,
   * возвраты и отчёты работают с ним как с любым товаром, а старые версии
   * приложения видят его просто отдельной позицией с полным названием.
   * Общие поля лишь связывают варианты в одну карточку на витрине и в каталоге.
   */
  variantGroupId?: string;
  /** Название модели без характеристик: «Кроссовки Air Max» */
  variantBase?: string;
  /** Характеристики этого варианта: { Размер: '42', Цвет: 'Чёрный' } */
  variantAttrs?: Record<string, string>;
  /** Характеристики модели и их значения по порядку — общие для всех вариантов */
  variantOptions?: VariantOption[];
  /**
   * Фото «по значению» — обычно по цвету: одно фото на чёрный, другое на белый,
   * для всех размеров сразу. variantPhotoBy — по какой характеристике, а сама
   * картинка стоит первой в images. Остальные картинки — общие фото модели.
   */
  variantPhoto?: string;
  variantPhotoBy?: string;
}

export interface VariantOption {
  name: string;
  values: string[];
}

/**
 * Движение по складу. Остаток товара — это сумма движений, а не отдельно
 * хранимое число: без истории цифру невозможно объяснить, а именно на ней
 * сходятся все споры о недостаче.
 *
 * Поле Product.stock остаётся как быстрый снимок для списков, но истина здесь.
 */
/**
 * Позиция розничного чека. Название и цены копируются в момент продажи: товар
 * потом переименуют или переоценят, а чек должен остаться таким, каким был.
 */
export interface RetailSaleItem {
  productId: string;
  name: string;
  quantity: number;
  price: number;
  buyPrice?: number;
  unit?: string;
}

/**
 * Деньги, полученные по розничной продаже в долг.
 *
 * Живут внутри самого чека, а не отдельной коллекцией: так платёж невозможно
 * потерять отдельно от продажи, к которой он относится, и не нужно заводить на
 * сервере новый тип данных ради двух полей. Тем же способом устроен график
 * платежей у рассрочки.
 */
export interface RetailPayment {
  id: string;
  amount: number;
  date: string;
  /** Счёт, на который фактически пришли деньги — он может отличаться от счёта чека */
  accountId: string;
  note?: string;
  recordedByUserId?: string;
}

/** Розничная продажа за наличные. Отдельно от Sale: там рассрочка с графиком. */
export interface RetailSale {
  warehouseId?: string;
  id: string;
  userId: string;
  accountId: string;
  /** Пусто — розничный покупатель без карточки клиента */
  customerId?: string;
  items: RetailSaleItem[];
  subtotal: number;
  discount: number;
  total: number;
  /** Себестоимость на момент продажи — чтобы маржа не поплыла при переоценке */
  cost: number;
  profit: number;
  note?: string;
  date: string;
  /** Номер документа. По умолчанию порядковый, но кассир может задать свой. */
  docNumber?: string;
  createdByUserId?: string;
  isCancelled?: boolean;
  /**
   * Продажа в долг: товар отдан, деньги в кассу не поступили. Такой чек не
   * увеличивает баланс счёта — его увеличивают полученные позже платежи.
   */
  isCredit?: boolean;
  /** Полученные по долгу деньги. У обычного чека пусто: там всё получено сразу. */
  payments?: RetailPayment[];

  /**
   * Возврат: id чека, по которому вернули товар. Возврат — отдельный документ
   * с отрицательными количествами и суммами, поэтому выручка, прибыль, проданные
   * штуки в отчётах уменьшаются простым сложением, а исходный чек остаётся
   * таким, каким его пробили.
   */
  returnOf?: string;
  /**
   * Сколько денег отдано покупателю со счёта accountId (≥ 0). У возврата по
   * чеку в долг сначала гасится долг, и отдаётся только то, что сверх него.
   */
  refund?: number;
  /**
   * У исходного чека в долг: сколько долга списал каждый возврат. Без этого
   * остаток долга считался бы с полной суммы, хотя часть товара уже вернули.
   */
  returnedDebt?: { returnId: string; amount: number }[];
}

/**
 * Склад как место хранения. Назван StockLocation, а не Warehouse: компонент
 * экрана уже занимает это имя, и одинаковые названия для сущности и экрана
 * рано или поздно приводят к импорту не того.
 *
 * Если складов не заведено, всё лежит на складе с id 'main' — так остатки,
 * записанные до появления складов, не теряются и не требуют миграции.
 */
export interface StockLocation {
  id: string;
  userId: string;
  name: string;
  address?: string;
  /**
   * Счёт, на который по умолчанию идёт выручка магазина с этого склада.
   * Точка продажи почти всегда сдаёт деньги в одну и ту же кассу, и заставлять
   * кассира выбирать её в каждом чеке — лишний шаг и лишняя ошибка.
   */
  accountId?: string;
  isMain?: boolean;
  isArchived?: boolean;
}

export const DEFAULT_WAREHOUSE_ID = 'main';

export type StockMovementType = 'IN' | 'SALE' | 'WRITE_OFF' | 'RETURN' | 'CORRECTION' | 'TRANSFER';

export interface StockMovement {
  id: string;
  userId: string;
  productId: string;
  type: StockMovementType;
  /** Со знаком: приход положительный, продажа и списание отрицательные */
  quantity: number;
  /** Цена за единицу на момент движения: закуп для прихода, продажи для продажи */
  unitPrice?: number;
  /** Продажа, из которой возникло движение */
  saleId?: string;
  note?: string;
  date: string;
  createdByUserId?: string;

  /** Склад, с которым связано движение */
  warehouseId?: string;
  /** Склад-получатель у перемещения. Перемещение пишется двумя записями: минус
      на складе-источнике и плюс на получателе, обе с общим batchId. */
  toWarehouseId?: string;
  /** Общий идентификатор документа: приход, перемещение и списание проводятся
      пачкой, и без него разобрать, что пришло одной накладной, невозможно. */
  batchId?: string;
  /**
   * Номер документа — свой у каждого вида: приход, списание, перемещение и
   * инвентаризация нумеруются с единицы, как и продажи. Хранится, а не
   * считается на лету: напечатанная накладная №5 не должна стать №6 оттого,
   * что кто-то провёл документ задним числом.
   */
  docNumber?: string;
  supplierId?: string;
  /**
   * Договор рассрочки, по которому ушёл товар. Отличает отгрузку по договору от
   * розничного чека: у обоих type === 'SALE', но чек сам себе документ, а
   * отгрузка по договору — отдельная бумага в журнале.
   */
  contractId?: string;
}

export interface Payment {
  id: string;
  /** Запись сделал FinUchetGPT — в журнале операций метка */
  createdVia?: 'ai';
  saleId: string;
  amount: number;
  date: string; // ISO String
  isPaid: boolean;
  lastNotificationDate?: string; // ISO String (YYYY-MM-DD) of last sent reminder
  lastNotificationDay?: string; // День отправки в Europe/Moscow; дата выше сохранена для старых клиентов
  actualDate?: string | null;
  note?: string;
  isRealPayment?: boolean;
  importedAt?: string;
  recordedByUserId?: string; // Who actually logged this payment (manager or employee id) — for audit/visibility
  /** Скидка клиенту при досрочном погашении (деньгами не пришла) */
  discountAmount?: number;
  discountPercent?: number;
  /** Скидка идёт из прибыли — делят инвесторы и менеджер (см. moneyInProfit в shared/profit.js).
   *  Ставится на новые платежи со скидкой с 28.10.2026; у прежних нет — они считаются как раньше */
  discountFromProfit?: boolean;
}

export interface Expense {
  id: string;
  /** Запись сделал FinUchetGPT — в журнале операций метка */
  createdVia?: 'ai';
  userId: string; // Owner
  createdByUserId?: string; // Actual creator (manager or employee id) — for audit/visibility
  accountId: string; // Linked account
  title: string;
  amount: number;
  category: string;
  date: string;

  // 🔹 Опциональные поля для расширенной функциональности
  createdAt?: string;              // Дата создания записи
  description?: string;            // Подробное описание операции
  customerId?: string;             // Связь с клиентом (для возвратов)

  // 🔹 Типы выплат для инвесторов и возвратов
  payoutType?: 'INVESTMENT' | 'PROFIT' | 'REFUND' | 'OTHER' | string;

  // 🔹 Источник выплаты для менеджера
  managerPayoutSource?: 'CAPITAL' | 'PROFIT';

  /**
   * Чью прибыль уменьшает расход, списанный из прибыли:
   *  SHARED  — расход общего дела: делится между менеджером и инвесторами по долям счёта.
   *            Допустимо только если так договорились с инвесторами заранее.
   *  MANAGER — расход менеджера: вся сумма с его доли, инвесторы не затрагиваются.
   * Для зарплаты сотрудника по умолчанию MANAGER — он нанят менеджером.
   */
  profitSource?: 'SHARED' | 'MANAGER';

  // 🔹 Общий расход списан из заработанной прибыли, а не из оборотных средств.
  // Сумма делится между менеджером и инвесторами по их долям в счёте на дату расхода —
  // симметрично тому, как прибыль по этому счёту начисляется.
  // См. getManagerProfitDeduction / getInvestorProfitDeduction в src/utils.ts.
  fromProfit?: boolean;

  // 🔹 Флаг возврата (для фильтрации и отчётности)
  isRefund?: boolean;

  // 🔹 Для совместных счетов
  investorId?: string;
  employeeId?: string;

  // 🔹 Оплата поставщику (модуль "Партнеры")
  supplierId?: string;
  saleId?: string; // договор, долг по которому гасит этот расход
  /**
   * Приход на склад, долг за который гасит оплата партнёру: ключ документа
   * (batchId прихода). Необязателен — без него оплата гасит поставки по очереди,
   * от старых к новым (см. supplierSupplyBalances).
   */
  supplyDocId?: string;

}

/** Блок личной печатной формы: приложение рисует из блоков договор само */
export interface TemplateCell { label: string; text: string; width: number; fill: boolean; bold: boolean; align: 'left' | 'center' | 'right'; }
export interface TemplateColumn { key: 'number' | 'date' | 'paid' | 'remaining' | 'signature' | 'blank'; title: string; width: number; }
export type TemplateBlock =
  | { type: 'title' | 'text'; text: string; align: 'left' | 'center' | 'right' | 'justify'; bold: boolean; italic: boolean; size: 'small' | 'normal' | 'large' }
  | { type: 'row'; cells: TemplateCell[] }
  | { type: 'list'; items: string[]; size: 'small' | 'normal' | 'large' }
  | { type: 'schedule'; columns: TemplateColumn[]; rows: number }
  | { type: 'signatures'; items: string[]; buyerIndex?: number | null; guarantorIndex?: number | null; sellerIndex?: number | null }
  | { type: 'gap'; size: number }
  | { type: 'pagebreak' };

export interface CustomContractTemplate {
  id: string;
  name: string;
  fontFamily: 'serif' | 'sans';
  fontSize: number;
  createdAt: string;
  layout: { blocks: TemplateBlock[] };
  /** Прежний текстовый вид: читается и превращается в блоки */
  text?: string;
}

export interface Sale {
  /** Режим переноса закупа. Не меняет деньги; помогает сверке отличить
   * договор без истории расходов от несохранившегося закупа. */
  importInfo?: {
    source: 'EXCEL' | 'FINPAY';
    historical?: boolean;
    opening?: boolean;
    openingAsOf?: string;
    usedTransferDate?: boolean;
    ref?: string;
    importedAt: string;
    purchaseMode: 'WITH_EXPENSE' | 'WITHOUT_EXPENSE' | 'UNKNOWN';
  };
  /** Печатная форма закрепляется при оформлении; личная версия сохраняется целиком. */
  contractTemplateId?: 'MODERN' | 'CLASSIC' | `CUSTOM:${string}`;
  contractTemplateSnapshot?: CustomContractTemplate;
  /** Категория прочего прихода: по ней операция находится в фильтрах */
  category?: string;
  id: string;
  /** Запись сделал FinUchetGPT — в журнале операций метка */
  createdVia?: 'ai';
  userId: string; // Owner
  createdByUserId?: string; // Actual creator (manager or employee id) — for audit/visibility
  type: 'INSTALLMENT' | 'CASH';
  customerId: string;
  productName: string; // Changed from productId to name for flexibility
  productId?: string; // Optional link to inventory
  buyPrice: number; // Cost price
  accountId: string;
  totalAmount: number; // Selling Price + Interest
  downPayment: number;
  remainingAmount: number;
  interestRate: number;
  installments: number;
  startDate: string;
  paymentDay?: number;
  status: 'ACTIVE' | 'COMPLETED' | 'DEFAULTED' | 'DRAFT';
  /** Паспорт покупателя, зафиксированный для этого договора. */
  customerPassport?: {customerId?:string;passportSeries?:string;passportNumber?:string;passportIssuedBy?:string;address?:string};
  secondGuarantorName?: string;
  secondGuarantorPhone?: string;
  secondGuarantorPhone2?: string;
  secondGuarantorPassportSeries?: string;
  secondGuarantorPassportNumber?: string;
  secondGuarantorPassportIssuedBy?: string;
  secondGuarantorAddress?: string;
  guarantorName?: string;
  guarantorPhone?: string;
  customerPhone2?: string;
  guarantorPhone2?: string;
  guarantorPassportSeries?: string;
  guarantorPassportNumber?: string;
  guarantorPassportIssuedBy?: string;
  guarantorAddress?: string;
  paymentPlan: Payment[];
  notes?: string;
  price?: number;

  // 🔹 Долг перед поставщиком (модуль "Партнеры")
  supplierId?: string;
  partnerDebtPaidAmount?: number; // сколько уже оплачено поставщику по этому договору
  isPartnerDebtPaid?: boolean; // true когда partnerDebtPaidAmount >= buyPrice

  /**
   * Товары, взятые под этот договор со склада. Пусто у договоров, оформленных
   * без магазина: там товар просто называют строкой, и склад к делу не причастен.
   */
  stockItems?: SaleStockItem[];
  /**
   * Совместное финансирование (тарифы «Бизнес» и «Бизнес Pro»): закуп оплачен с
   * нескольких счетов — сколько дал каждый. Первый — основной (= accountId).
   * Платежи и прибыль делятся между счетами в тех же долях (shared/funding.js).
   * Нет поля или один счёт — обычный договор.
   */
  funding?: { accountId: string; amount: number }[];
  /** Склад, с которого отгрузили. Нужен, чтобы вернуть товар при удалении договора. */
  stockWarehouseId?: string;
}

/**
 * Позиция со склада, ушедшая по договору рассрочки.
 *
 * Цена здесь — цена продажи склада на момент оформления: магазин отдаёт товар в
 * рассрочку по своей розничной цене, и она же становится себестоимостью договора,
 * на которую считается наценка. Копируем её в договор, а не берём из карточки
 * товара: переоценка склада не должна задним числом переписывать прибыль.
 */
export interface SaleStockItem {
  productId: string;
  name: string;
  quantity: number;
  price: number;
  unit?: string;
}

export interface TermRate {
    months: number;
    rate: number;
}

/**
 * Категория товара в калькуляторе (телефоны, мебель, техника…): свои ставки по
 * срокам и примечание, которое видит клиент на публичной странице.
 */
export interface CalculatorCategory {
    id: string;
    name: string;
    /** Видно клиенту под выбором категории: «Без поручителя до 50 000 ₽» */
    note?: string;
    /** Ставка, если для срока нет своей; пусто — базовая ставка калькулятора */
    defaultRate?: number;
    rates: TermRate[];
}

/** «Взнос от 20% — наценка меньше на 5%» */
export interface DownDiscount {
    fromPercent: number;
    minus: number;
}

export interface CalculatorSettings {
    defaultInterestRate: number;
    maxMonths: number;
    termRates?: TermRate[]; // Array of specific rates for specific terms
    categories?: CalculatorCategory[];
    /** Адрес ссылки для клиента: rassrochka.pro/c/<linkSlug> */
    linkSlug?: string;
    /** Взнос снижает наценку: от fromPercent % взноса — ставка меньше на minus % */
    downDiscounts?: DownDiscount[];
    /** Правила расчёта — уходят и в ссылку для клиента, но ему не показываются */
    roundStep?: number;
    roundDir?: 'up' | 'down';
    markupOnRemainder?: boolean;
}

export interface NotificationEventToggles {
  payment: boolean;
  newContract: boolean;
  contractClosed: boolean;
  expense: boolean;
  whatsappSent: boolean;
  adminBroadcast: boolean;
  supportMessage: boolean;
  taskDue: boolean;
}

export interface NotificationSettings {
  enabled: boolean;
  pushEnabled?: boolean;
  events: NotificationEventToggles;
}

export interface PushSubscriptionInfo {
  id: string;
  userAgent?: string;
  createdAt: string;
}

/**
 * Как считать закят (src/zakat.ts). Все поля необязательны: по умолчанию — лунный год,
 * нисаб по серебру (как у Муфтията ЧР), долг клиентов целиком, товар по закупу,
 * долги поставщикам вычитаются.
 */
export interface ZakatSettings {
  /** Год закята: лунный — 2,5%, солнечный — 2,577% (на 11 дней длиннее) */
  year?: 'LUNAR' | 'SOLAR';
  /** Нисаб: 595 г серебра, 85 г золота или своя сумма (например, объявленная муфтиятом) */
  nisabMetal?: 'SILVER' | 'GOLD' | 'CUSTOM';
  /** Своя сумма нисаба, ₽ — при nisabMetal === 'CUSTOM' */
  customNisab?: number;
  /** Не облагать будущую наценку в долге клиентов (подход AAOIFI) */
  excludeFutureMarkup?: boolean;
  /** Не облагать долг по договорам с просрочкой больше 90 дней — до получения */
  excludeDoubtful?: boolean;
  /** Вычитать долги поставщикам */
  deductSupplierDebt?: boolean;
  /** Товар на складе: по цене закупа или по цене продажи */
  inventoryPrice?: 'BUY' | 'SELL';
  /** Дата, с которой идёт текущий год закята (ISO-дата) */
  hawlStart?: string;
  /** Цена грамма металла вручную — если курс ЦБ недоступен */
  manualMetalPrice?: number;
}

export interface AppSettings {
  sellerSignature?: {strokes:number[][][];aspectRatio:number;enabled:boolean;updatedAt?:string}|null;
  sellerSignatureRevision?:number;
  sellerSignatureOwnerId?:string;
  companyName: string;
  /** Расчёт закята: окно «В обороте → Закят» */
  zakat?: ZakatSettings;
  sellerPhone?: string;
  whatsapp?: WhatsAppSettings;
  /** Общая настройка: автоматически отправлять на подпись новые договоры рассрочки. */
  contractSigning?: { autoSendWhatsApp?: boolean; manualShareWhatsApp?: boolean; autoSendGuarantorWhatsApp?: boolean };
  calculator?: CalculatorSettings;
  theme?: 'PURPLE' | 'BLUE' | 'GREEN' | 'BLACK';
  showCents?: boolean;
  /** «Собрано», отчёты и графики поступлений: без первых взносов по рассрочкам. Кассу, долг и прибыль не меняет. */
  collectedWithoutDownPayment?: boolean;
  markupFromNetBuyPrice?: boolean;
  /**
   * Прибыль начисляется только с платежей графика, а первый взнос её не несёт:
   * он считается возвратом закупа. Выключено по умолчанию — так считали всегда,
   * и менять счёт у тех, кто ничего не выбирал, нельзя. Общая прибыль договора
   * от настройки не меняется, меняется лишь момент её признания (см.
   * saleProfitMargin в src/utils.ts).
   */
  profitFromPaymentsOnly?: boolean;
  /**
   * «Закуп с нескольких счетов» на странице оформления договора (Sale.funding).
   * Выключено по умолчанию — большинству не нужно, а лишний блок в форме мешает.
   * Работает вместе с тарифом («Бизнес» и выше). Уже совместные договоры от
   * выключения не меняются: доли видны и считаются, только новые не завести.
   */
  coFundingEnabled?: boolean;
  notifications?: NotificationSettings;
  /**
   * Режим магазина: розничные продажи за наличные и склад.
   * Выключен по умолчанию — большинству он не нужен, а лишние разделы в меню
   * мешают. Доступен только на тарифе Бизнес Про; одного этого флага мало,
   * решение принимается вместе с проверкой тарифа.
   */
  /**
   * Печатная форма договора. Пусто — «Современный»: он был единственным, и
   * менять вид бумаги у тех, кто ничего не выбирал, нельзя.
   */
  contractTemplate?: 'MODERN' | 'CLASSIC' | `CUSTOM:${string}`;
  /** Форма старых договоров без закреплённой версии при выборе личного шаблона. */
  legacyContractTemplate?: 'MODERN' | 'CLASSIC';
  customContractTemplates?: CustomContractTemplate[];
  /**
   * Свои категории операций. Заводятся при оприходовании прочего прихода и
   * доступны и в расходе — категория одна и та же, в какую бы сторону ни шли
   * деньги.
   */
  customCategories?: string[];
  shopEnabled?: boolean;
  /**
   * Вкладка «Наличные» на главном экране. Отдельно от shopEnabled: магазин
   * может быть подсобной частью дела, и тогда занимать им половину главного
   * экрана незачем — а может быть основным занятием, и тогда касса нужна
   * первой же кнопкой.
   */
  shopDashboardTab?: boolean;
  /**
   * Разрешить продавать в минус — брать товара больше, чем числится на складе.
   *
   * По умолчанию выключено: остаток на то и остаток, чтобы ему верили, а тихо
   * ушедший в минус товар потом не сходится ни с инвентаризацией, ни с
   * себестоимостью. Кому пересчёт делать некогда — включает и продаёт как есть,
   * система только предупреждает.
   */
  shopAllowNegativeStock?: boolean;
}

/**
 * Возможности тарифа. Приходят с сервера (PLAN_LIMITS в server/index.js) вместе
 * с ценами — интерфейс на их основе показывает, что теряется при понижении тарифа.
 * Значение -1 у числовых полей означает «без ограничений».
 */
export interface PlanLimits {
  customerPortal?: boolean;
  contracts: number;
  investors: number;
  employees: number;
  whatsapp: boolean;
  ai: boolean;
  suppliers: boolean;
  investorPools: boolean;
  notifications: boolean;
  tasks: boolean;
  shop: boolean;
}

export type BackupFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY';

/**
 * Настройки резервного копирования на почту. Живут не в AppSettings, а в отдельной
 * таблице на сервере (backup_settings): приложение сохраняет AppSettings целиком,
 * и служебные отметки планировщика (nextRunAt/lastRunAt) затирались бы при каждом
 * сохранении любой другой настройки.
 */
export interface BackupSettings {
  enabled: boolean;
  frequency: BackupFrequency;
  /** Подтверждённый дополнительный адрес (кроме почты аккаунта). */
  extraEmail: string | null;
  extraEmailVerified: boolean;
  /** Адрес, для которого запрошен код, но подтверждение ещё не введено. */
  extraEmailPending: string | null;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: 'OK' | 'EMPTY' | 'ERROR' | 'SKIPPED' | 'OVERSIZED' | 'TOO_MANY' | null;
  lastError: string | null;
  accountEmail: string;
  plan: string;
  /** Что разрешает текущий тариф — решает сервер, интерфейс только отображает. */
  allowedFrequencies: BackupFrequency[];
}

export type NotificationType =
  | 'PAYMENT'
  | 'NEW_CONTRACT'
  | 'CONTRACT_CLOSED'
  | 'EXPENSE'
  | 'WHATSAPP_SENT'
  | 'AI_DIGEST' // утренняя сводка FinUchetGPT (server/ai/digest.js)
  | 'ADMIN_BROADCAST'
  | 'SUPPORT_MESSAGE'
  | 'TASK_ASSIGNED'
  | 'TASK_DONE'
  | 'TASK_DUE'
  | 'REFERRAL_BONUS'
  | 'SUBSCRIPTION';

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  body?: string;
  data?: { saleId?: string; customerId?: string; expenseId?: string; ticketId?: string; amount?: number; [key: string]: any } | null;
  isRead: boolean;
  isArchived?: boolean;
  createdAt: string;
}


export interface WhatsAppReminderPayload {
  phone: string;
  customerName: string;
  productName: string;
  overdueAmount: number;
  monthsOverdue: number;
  template?: 'overdue';
}

export interface CustomerRecordContent {
  kind: 'CALL' | 'MESSAGE' | 'NOTE';
  text: string;
  outcome?: 'PROMISE' | 'MISSED' | 'CALLBACK' | 'SENT' | 'OTHER';
  dueDate?: string;
  amount?: number;
}

export interface CustomerRecord extends CustomerRecordContent {
  id: string;
  userId: string;
  customerId: string;
  saleId?: string;
  saleTitle?: string;
  createdAt: string;
  createdByUserId: string;
  createdByName: string;
}

export type ViewState =
  | 'DASHBOARD'
  | 'REFERRAL'
  | 'PARTNER'
  | 'WAREHOUSE'
  | 'JOURNAL'
  | 'RETAIL_SALE'
  | 'CASH_REGISTER'
  | 'CUSTOMERS'
  | 'CLIENT_WATCHLIST'
  | 'CUSTOMER_DETAILS'
  | 'MANAGE_PRODUCTS'
  | 'MORE'
  | 'OPERATIONS'
  | 'INVESTORS'
  | 'INVESTOR_DETAILS'
  | 'EMPLOYEE_ACTIVITY'
  | 'AI_ASSISTANT'
  | 'CONTRACTS'
  | 'CREATE_SALE'
  | 'CREATE_INCOME'
  | 'CREATE_EXPENSE'
  | 'SELECT_CUSTOMER'
  | 'EMPLOYEES'
  | 'SETTINGS'
  | 'CONTRACT_SETTINGS'
  | 'INTEGRATIONS'
  | 'CALCULATOR'
  | 'REPORTS'
  | 'PROFILE'
  | 'PARTNERS'
  | 'SUPPLIERS'
  | 'SUPPLIER_DETAILS'
  | 'TARIFFS'
  | 'ADMIN_SUPPORT'
  | 'ADMIN_PANEL'
  | 'TASKS'
  | 'HELP'
  | 'AI_ASSISTANT'
  | 'AI_TARIFFS'
  | 'NOTIFICATIONS';

// Задачи менеджера — личный список дел, не привязанный к договорам.
// Доступны на тарифах Бизнес и Бизнес Pro.
export interface Task {
  id: string;
  userId: string;
  title: string;
  note?: string;           // дополнительная информация
  dueDate?: string;        // ISO-строка; время внутри неё, если задано
  hasTime?: boolean;       // false — только дата, время не показываем
  isFavorite?: boolean;
  isDone?: boolean;
  completedAt?: string;
  createdAt: string;

  // Поручение сотруднику: пусто — личная задача менеджера.
  // Сервер отдаёт сотруднику только задачи с его assigneeId (filterDataForEmployee).
  assigneeId?: string;
  assigneeName?: string;   // снимок имени, чтобы список не зависел от загрузки сотрудников

  // Привязка к работе — задача из карточки клиента или договора
  customerId?: string;
  customerName?: string;
  saleId?: string;

  // Отметка cron-скрипта, что напоминание о наступившем сроке уже отправлено
  notifiedAt?: string;
}

// 🤝 Бизнес-партнёрство: процент с оплат приведённых клиентов.
// Отдельно от реферальной программы — та начисляет дни и один раз за клиента.
export interface PartnerRow {
  id: string;
  name: string;
  email: string;
  phone?: string;
  referral_code?: string;
  partner_percent: string | number | null;
  partner_since: string | null;
  /** null — бессрочно */
  partner_term_months: number | null;
  earned: string | number;
  paid: string | number;
  pending: string | number;
  clients: string | number;
}

export interface PartnerCommission {
  id: string;
  amount: string | number;
  base_amount: string | number;
  percent: string | number;
  status: 'accrued' | 'paid' | 'cancelled';
  created_at: string;
  plan: string;
  months: number;
  client_name: string | null;
}

export interface PartnerPayout {
  id: string;
  amount: string | number;
  method: string | null;
  receipt: string | null;
  note: string | null;
  created_at: string;
}

/**
 * Заявка партнёра на вывод.
 *
 * Отдельно от PartnerPayout: там факт перевода, здесь просьба о нём. Пока
 * заявка висит, деньги ещё не выплачены, и путать одно с другим нельзя.
 */
export interface PartnerPayoutRequest {
  id: string;
  amount: string | number;
  method: string | null;
  /** Куда переводить: номер карты, телефон для СБП и т. п. */
  details: string | null;
  comment: string | null;
  status: 'pending' | 'paid' | 'rejected' | 'cancelled';
  reject_reason: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export interface PartnerSummary {
  isPartner: boolean;
  percent?: number;
  since?: string | null;
  termMonths?: number | null;
  totals?: { earned: number; paid: number; pending: number; clients: number };
  commissions?: PartnerCommission[];
  payouts?: PartnerPayout[];
  payoutRequests?: PartnerPayoutRequest[];
  /** Порог вывода приходит с сервера — своего числа интерфейс не держит */
  minPayout?: number;
}

// 🧾 Оплата подписки в админке. receipt_* — чек НПД из «Мой налог»:
// кассовый чек по 54-ФЗ самозанятый не выдаёт, ККТ он не применяет.
export interface AdminPayment {
  id: string;
  amount: string | number;
  plan: string;
  months: number;
  paid_at: string;
  receipt_number: string | null;
  receipt_url: string | null;
  refunded_at: string | null;
  /** Чек «Мой налог»: issuing | issued | error | unknown (проверить вручную) | canceled */
  receipt_status?: string | null;
  receipt_error?: string | null;
  receipt_auto?: boolean | null;
  user_name: string | null;
  user_email: string | null;
}

/** Подключение «Мой налог» для автоматических чеков (админка) */
export interface NpdStatus {
  connected: boolean;
  needsLogin: boolean;
  inn: string | null;
  phone: string | null;
  displayName: string | null;
  enabled: boolean;
  enabledSince: string | null;
  connectedAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  /** Код уже отправлен на этот номер и ещё действует */
  codeSentTo: string | null;
  pendingSinceEnabled: number;
  yearIncome: number;
  yearLimit: number;
}


/**
 * Лимит договоров по тарифам — зеркало PLAN_LIMITS в server/index.js.
 * Нужен на клиенте только для офлайн-проверки: сервера в этот момент нет, а
 * создать договор сверх тарифа нельзя. Живёт здесь, а не копией внутри api.ts,
 * потому что копия уже успела разойтись с сервером: у TRIAL стояло 10 против
 * серверной 1000, и офлайн-сохранение отказывало на одиннадцатом договоре.
 * -1 — без ограничения.
 */
export const PLAN_CONTRACT_LIMITS: Record<string, number> = {
  TRIAL: 1000,
  START: 100,
  STANDARD: 500,
  BUSINESS: -1,
  BUSINESS_PRO: -1,
};
