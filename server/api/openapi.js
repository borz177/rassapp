// Машиночитаемое описание публичного API (OpenAPI 3.1), отдаётся по
// /api/v1/openapi.json без ключа. По нему генерируют клиентов, его подсовывают
// в Postman, и по нему же подключается помощник вроде ChatGPT: там схему
// импортируют как «действия» (Actions).
//
// Требования конструктора действий, которые здесь учтены:
//   • версия ровно 3.1.0 или 3.1.1;
//   • у каждой операции есть operationId — по нему называется инструмент;
//   • у схемы ответа типа object перечислены свойства: пустой object он
//     пропускает, и помощник не знает, что ему вернули;
//   • параметры пути объявлены внутри операции, а не у самого пути, иначе
//     маршрут пропускается целиком.
// Человеческая документация — на /api.

const money = (description, example) => ({ type: 'number', format: 'double', description, example });
const str = (description, example) => ({ type: 'string', description, example });

const Error = {
  type: 'object',
  properties: {
    error: {
      type: 'object',
      properties: {
        code: str('Машинный код ошибки', 'validation_error'),
        message: str('Пояснение для человека', 'Проверьте поля запроса.'),
        details: {
          type: 'array',
          description: 'Что именно не так — по полям',
          items: {
            type: 'object',
            properties: {
              field: str('Поле запроса', 'amount'),
              code: str('Короткая причина', 'min'),
              message: str('Пояснение', 'не меньше 0.01'),
            },
          },
        },
      },
      required: ['code', 'message'],
    },
    requestId: str('Идентификатор запроса — назовите его в поддержке'),
  },
};

const Customer = {
  type: 'object',
  properties: {
    id: str('Идентификатор', 'cust_1727100000000_a1b2c3'),
    name: str('Имя клиента', 'Иванов Иван'),
    phone: str('Телефон', '+7 900 000-00-00'),
    email: { type: ['string', 'null'] },
    address: { type: ['string', 'null'] },
    birthDate: { type: ['string', 'null'], description: 'ISO YYYY-MM-DD' },
    passport: {
      type: ['object', 'null'],
      properties: { series: { type: ['string', 'null'] }, number: { type: ['string', 'null'] }, issuedBy: { type: ['string', 'null'] } },
    },
    trustScore: { type: 'integer', minimum: 0, maximum: 100 },
    notes: { type: 'string' },
    createdAt: { type: ['string', 'null'], format: 'date-time' },
  },
};

const ScheduleRow = {
  type: 'object',
  properties: {
    id: str('Идентификатор строки'),
    contractId: str('Договор'),
    amount: money('Сумма', 20000),
    date: { type: 'string', format: 'date-time' },
    isPaid: { type: 'boolean', description: 'Закрыта ли строка деньгами' },
    kind: { type: 'string', enum: ['scheduled', 'payment'], description: 'Плановый месяц графика или фактический платёж' },
    actualDate: { type: ['string', 'null'], format: 'date-time' },
    note: { type: ['string', 'null'] },
  },
};

const Contract = {
  type: 'object',
  properties: {
    id: str('Идентификатор', 'sale_1727100000000_a1b2c3'),
    type: { type: 'string', enum: ['INSTALLMENT', 'CASH'] },
    status: { type: 'string', enum: ['ACTIVE', 'COMPLETED', 'DEFAULTED', 'DRAFT'] },
    customerId: str('Клиент'),
    accountId: str('Счёт, на который приходят деньги'),
    productName: str('Товар', 'Холодильник'),
    productId: { type: ['string', 'null'] },
    buyPrice: money('Закупочная цена', 60000),
    totalAmount: money('Сумма договора с наценкой', 100000),
    downPayment: money('Первый взнос', 20000),
    remainingAmount: money('Остаток долга', 40000),
    collectedAmount: money('Сколько уже получено по договору', 60000),
    overdueAmount: money('Просроченная сумма на сегодня', 0),
    interestRate: { type: 'number' },
    installments: { type: 'integer', description: 'Число платежей графика' },
    startDate: { type: 'string', format: 'date-time' },
    paymentDay: { type: ['integer', 'null'], description: 'День месяца для платежей' },
    notes: { type: 'string' },
    guarantor: { type: ['object', 'null'], properties: { name: { type: ['string', 'null'] }, phone: { type: ['string', 'null'] } } },
    schedule: { type: 'array', items: ScheduleRow, description: 'Только в ответе на запрос одного договора' },
    scheduledPaymentAmounts: { type: 'array', items: { type: 'number' }, description: 'Уникальные суммы плановых платежей из сохранённого графика, без фактических оплат' },
    customerName: { type: ['string', 'null'], description: 'Имя клиента при поиске по scheduledPaymentAmount' },
    matchingScheduledPayments: { type: 'object', description: 'При поиске по scheduledPaymentAmount: совпавшие строки графика', properties: {
      amount: money('Искомая сумма'), count: { type: 'integer' }, unpaidCount: { type: 'integer' },
    } },
  },
};

const Payment = {
  type: 'object',
  properties: {
    id: str('Идентификатор платежа'),
    contractId: str('Договор'),
    customerId: str('Клиент'),
    amount: money('Сумма', 20000),
    date: { type: 'string', format: 'date-time' },
    kind: { type: 'string', enum: ['down_payment', 'payment'], description: 'Первый взнос или платёж' },
    note: { type: ['string', 'null'] },
    accountId: { type: ['string', 'null'], description: 'Счёт, на который пришли деньги (счёт договора)' },
    accountName: { type: ['string', 'null'] },
  },
};

const Expense = {
  type: 'object',
  properties: {
    id: str('Идентификатор'),
    accountId: str('Счёт'),
    title: str('Назначение', 'Аренда'),
    amount: money('Сумма', 15000),
    category: str('Категория', 'Аренда'),
    date: { type: 'string', format: 'date-time' },
    description: { type: ['string', 'null'] },
    customerId: { type: ['string', 'null'] },
    supplierId: { type: ['string', 'null'] },
    payoutType: { type: ['string', 'null'] },
  },
};

const Account = {
  type: 'object',
  properties: {
    id: str('Идентификатор'),
    name: str('Название', 'Касса'),
    type: { type: 'string', enum: ['MAIN', 'INVESTOR', 'POOL', 'SHARED'] },
    isMain: { type: 'boolean' },
    ownerInvestorId: { type: ['string', 'null'] },
    ownerInvestorName: { type: ['string', 'null'], description: 'Имя инвестора — владельца счёта' },
    poolMembers: { type: 'array', description: 'Участники пула (type = POOL)', items: { type: 'object', properties: { id: str('Инвестор'), name: str('Имя') } } },
    balance: money('Остаток по счёту', 125000),
  },
};

const Product = {
  type: 'object',
  properties: {
    id: str('Идентификатор'),
    name: str('Название'),
    sku: { type: ['string', 'null'] },
    barcodes: { type: 'array', items: { type: 'string' } },
    category: { type: ['string', 'null'] },
    price: money('Цена продажи'),
    buyPrice: money('Цена закупа'),
    stock: { type: 'number', description: 'Остаток' },
    unit: { type: ['string', 'null'] },
  },
};

const Investor = {
  type: 'object',
  properties: {
    id: str('Идентификатор'),
    name: str('Имя'),
    initialAmount: money('Вложено'),
    profitPercentage: { type: 'number', description: 'Процент прибыли инвестора' },
    joinedDate: { type: ['string', 'null'], format: 'date-time' },
    exitDate: { type: ['string', 'null'], format: 'date-time' },
  },
};


const Me = {
  type: 'object',
  properties: {
    account: {
      type: 'object',
      properties: {
        id: str('Идентификатор аккаунта'), name: str('Название'),
        email: str('Почта'), role: str('Роль', 'manager'),
      },
    },
    plan: str('Действующий тариф', 'BUSINESS'),
    subscription: {
      type: 'object',
      properties: {
        plan: { type: ['string', 'null'], description: 'Оплаченный тариф' },
        expiresAt: { type: ['string', 'null'], format: 'date-time', description: 'До какого числа оплачен' },
      },
    },
    key: {
      type: 'object',
      properties: {
        id: str('Идентификатор ключа или подключения'),
        name: str('Название'), prefix: str('Начало ключа'),
        scopes: { type: 'array', items: { type: 'string' }, description: 'Права: read, write' },
      },
    },
    limits: {
      type: 'object',
      properties: {
        contracts: { type: 'integer', description: 'Лимит договоров по тарифу, −1 — без ограничения' },
        investors: { type: 'integer', description: 'Лимит инвесторов, −1 — без ограничения' },
        requestsPerMinute: { type: 'integer' },
        requestsPerDay: { type: 'integer' },
      },
    },
  },
};

const PaymentResult = {
  type: 'object',
  properties: {
    payment: { $ref: '#/components/schemas/Payment' },
    contract: { $ref: '#/components/schemas/Contract' },
  },
};

const Income = {
  type: 'object',
  properties: {
    id: str('Идентификатор'),
    accountId: str('Счёт'),
    amount: money('Сумма', 5000),
    note: { type: ['string', 'null'], description: 'Назначение' },
    category: { type: ['string', 'null'] },
    date: { type: 'string', format: 'date-time' },
  },
};

const Warehouse = {
  type: 'object',
  properties: {
    id: str('Идентификатор'),
    name: str('Название склада'),
    accountId: { type: ['string', 'null'], description: 'Счёт, к которому привязан склад' },
    isMain: { type: 'boolean' },
  },
};

const RetailSale = {
  type: 'object',
  properties: {
    id: str('Идентификатор'),
    accountId: { type: ['string', 'null'] },
    warehouseId: { type: ['string', 'null'] },
    customerId: { type: ['string', 'null'] },
    total: money('Сумма продажи', 12000),
    isCredit: { type: 'boolean', description: 'Долговой чек: деньги придут платежами' },
    isCancelled: { type: 'boolean' },
    date: { type: ['string', 'null'], format: 'date-time' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          productId: str('Товар'), name: str('Название'),
          quantity: { type: 'number' }, price: money('Цена'),
        },
      },
    },
  },
};

const Summary = {
  type: 'object',
  properties: {
    period: {
      type: 'object',
      properties: {
        from: { type: ['string', 'null'], description: 'Начало периода' },
        to: { type: ['string', 'null'], description: 'Конец периода' },
      },
    },
    contracts: {
      type: 'object',
      properties: {
        total: { type: 'integer', description: 'Всего договоров' },
        created: { type: 'integer', description: 'Оформлено за период' },
        active: { type: 'integer' }, completed: { type: 'integer' },
        overdue: { type: 'integer', description: 'С просрочкой на сегодня' },
      },
    },
    money: {
      type: 'object',
      properties: {
        collected: money('Собрано за период с учётом настройки «Без первых взносов»'),
        collectedWithoutDownPayment: { type: 'boolean', description: 'Первые взносы по рассрочкам исключены из collected' },
        profit: money('Прибыль с полученного'),
        expenses: money('Расходы за период'),
        outstandingDebt: money('Остаток долга по договорам'),
        overdueDebt: money('Просроченный долг'),
        cashOnAccounts: money('Сейчас на счетах'),
      },
    },
  },
};

// Отчёт проверки содержит снимок результатов, а источник — текущую запись.
const AuditSourceRef = { type: 'object', properties: {
  kind: str('Вид записи'), id: str('Идентификатор'), label: str('Подпись кнопки'), contractId: str('Договор платежа'),
} };
const AuditSummary = { type: 'object', properties: {
  id: str('Идентификатор отчёта'), calculatedAt: { type: 'string', format: 'date-time' }, summary: str('Итог'), stale: { type: 'boolean' },
  scope: { type: 'object', properties: { accountIds: { type: ['array', 'null'], items: { type: 'string' } }, label: str('Область проверки'), includesArchived: { type: 'boolean' } } },
  counts: { type: 'object', properties: Object.fromEntries(['confirmed', 'review', 'information', 'affectedRecords'].map(k => [k, { type: 'integer' }])) },
  checked: { type: 'object', properties: Object.fromEntries(['accounts', 'contracts', 'payments', 'expenses', 'stockDocuments'].map(k => [k, { type: 'integer' }])) },
} };
const AuditFinding = { type: 'object', properties: {
  id: str('Стабильный идентификатор находки'), code: str('Код проверки'), title: str('Причина'), explanation: str('Основание'), nextStep: str('Что проверить'),
  severity: { type: 'string', enum: ['confirmed', 'review', 'information'] }, customer: str('Клиент'), product: str('Товар'), accountName: str('Счёт'),
  facts: { type: 'array', items: { type: 'object', properties: { label: str('Что сравнивается'), value: { type: ['number', 'string'] }, format: { type: 'string', enum: ['money', 'text'] } } } },
  sources: { type: 'array', items: AuditSourceRef }, difference: money('Разница только в пределах этого сравнения; находки могут пересекаться'),
} };
const AuditReport = { type: 'object', properties: { ...AuditSummary.properties,
  findings: { type: 'array', items: AuditFinding }, findingsTotal: { type: 'integer' }, offset: { type: 'integer' }, hasMore: { type: 'boolean' },
  limitations: { type: 'array', items: { type: 'string' } }, financialDataChanged: { type: 'boolean', const: false },
} };
const AuditSource = { type: 'object', properties: {
  kind: str('Вид записи'), id: str('Идентификатор'), contractId: str('Договор'), customerId: str('Клиент'), title: str('Название'), customer: str('Имя клиента'),
  accountName: str('Счёт'), amount: money('Текущая сумма'), date: str('Дата'), category: str('Категория'), discountAmount: money('Скидка'), remainingAmount: money('Текущий долг'), stale: { type: 'boolean' },
} };

const listMeta = {
  type: 'object',
  properties: {
    total: { type: 'integer' }, limit: { type: 'integer' }, offset: { type: 'integer' }, hasMore: { type: 'boolean' },
  },
};

const listOf = ref => ({
  type: 'object',
  properties: { data: { type: 'array', items: { $ref: `#/components/schemas/${ref}` } }, meta: listMeta },
});
const itemOf = ref => ({ type: 'object', properties: { data: { $ref: `#/components/schemas/${ref}` } } });
// Ответ без постраничной меты: такие списки короткие и отдаются целиком.
const arrayOf = ref => ({
  type: 'object',
  properties: { data: { type: 'array', items: { $ref: `#/components/schemas/${ref}` } } },
});

const errorResponses = {
  400: { description: 'Некорректные параметры', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  401: { description: 'Нет ключа или ключ неверный', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  403: { description: 'Ключу не хватает прав, тариф не позволяет или аккаунт заблокирован', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  404: { description: 'Не найдено', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  409: { description: 'Конфликт: запись занята связями или повтор с другим телом', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  422: { description: 'Не прошли проверку поля запроса', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  429: { description: 'Превышена частота запросов', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
};

const pagingParams = [
  { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 }, description: 'Сколько записей вернуть' },
  { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0, default: 0 }, description: 'Сколько пропустить' },
];

const jsonBody = properties => ({
  required: true,
  content: { 'application/json': { schema: { type: 'object', properties } } },
});

const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'FinUchet API',
    version: '1.0.0',
    description: [
      'API учёта рассрочки FinUchet. Ключ передаётся заголовком Authorization: Bearer.',
      'Доступно на тарифах Бизнес и Бизнес Pro. Документация: https://rassrochka.pro/api',
    ].join(' '),
    contact: { name: 'Поддержка FinUchet', url: 'https://rassrochka.pro' },
  },
  servers: [{ url: 'https://rassrochka.pro/api/v1', description: 'Боевой сервер' }],
  security: [{ bearerAuth: [] }],
  tags: [
    { name: 'Аккаунт', description: 'Кто владелец ключа, тариф и лимиты' },
    { name: 'Клиенты' }, { name: 'Договоры' }, { name: 'Платежи' },
    { name: 'Деньги', description: 'Счета, расходы, прочий приход' },
    { name: 'Склад' }, { name: 'Инвесторы' }, { name: 'Отчёты' },
  ],
  paths: {
    '/me': {
      get: {
        tags: ['Аккаунт'], summary: 'Владелец ключа, тариф и лимиты',
        responses: { 200: { description: 'Сведения об аккаунте', content: { 'application/json': { schema: itemOf('Me') } } }, ...errorResponses },
      },
    },
    '/accounts': {
      get: {
        tags: ['Деньги'], summary: 'Счета с остатками',
        responses: { 200: { description: 'Список счетов', content: { 'application/json': { schema: arrayOf('Account') } } }, ...errorResponses },
      },
    },
    '/customers': {
      get: {
        tags: ['Клиенты'], summary: 'Список клиентов',
        parameters: [...pagingParams, { name: 'search', in: 'query', schema: { type: 'string' }, description: 'Поиск по имени или телефону' }],
        responses: { 200: { description: 'Клиенты', content: { 'application/json': { schema: listOf('Customer') } } }, ...errorResponses },
      },
      post: {
        tags: ['Клиенты'], summary: 'Создать клиента',
        requestBody: jsonBody({
          name: str('Имя', 'Иванов Иван'), phone: str('Телефон', '+79000000000'),
          email: { type: 'string' }, address: { type: 'string' }, birthDate: { type: 'string' },
          notes: { type: 'string' }, trustScore: { type: 'integer' },
          passportSeries: { type: 'string' }, passportNumber: { type: 'string' }, passportIssuedBy: { type: 'string' },
        }),
        responses: { 201: { description: 'Создан', content: { 'application/json': { schema: itemOf('Customer') } } }, ...errorResponses },
      },
    },
    '/customers/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      get: { tags: ['Клиенты'], summary: 'Клиент по идентификатору', responses: { 200: { description: 'Клиент', content: { 'application/json': { schema: itemOf('Customer') } } }, ...errorResponses } },
      patch: { tags: ['Клиенты'], summary: 'Изменить клиента', requestBody: jsonBody({ name: { type: 'string' }, phone: { type: 'string' }, notes: { type: 'string' } }), responses: { 200: { description: 'Изменён', content: { 'application/json': { schema: itemOf('Customer') } } }, ...errorResponses } },
      delete: { tags: ['Клиенты'], summary: 'Удалить клиента (только без договоров)', responses: { 204: { description: 'Удалён' }, ...errorResponses } },
    },
    '/contracts': {
      get: {
        tags: ['Договоры'], summary: 'Список договоров',
        parameters: [
          ...pagingParams,
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['ACTIVE', 'COMPLETED', 'DEFAULTED', 'DRAFT'] } },
          { name: 'customerId', in: 'query', schema: { type: 'string' } },
          { name: 'accountId', in: 'query', schema: { type: 'string' } },
          { name: 'overdue', in: 'query', schema: { type: 'boolean' }, description: 'Только просроченные' },
          { name: 'scheduledPaymentAmount', in: 'query', schema: { type: 'number', exclusiveMinimum: 0 }, description: 'Точное совпадение по сумме строки сохранённого графика (до пагинации), без фактических оплат' },
          { name: 'from', in: 'query', schema: { type: 'string' }, description: 'Дата договора от (YYYY-MM-DD)' },
          { name: 'to', in: 'query', schema: { type: 'string' }, description: 'Дата договора до' },
        ],
        responses: { 200: { description: 'Договоры', content: { 'application/json': { schema: listOf('Contract') } } }, ...errorResponses },
      },
      post: {
        tags: ['Договоры'], summary: 'Оформить договор',
        description: 'График платежей строится автоматически по числу месяцев и дню платежа.',
        requestBody: jsonBody({
          customerId: str('Клиент'), accountId: str('Счёт'), productName: str('Товар'),
          totalAmount: money('Сумма договора', 100000), buyPrice: money('Закуп', 60000),
          downPayment: money('Первый взнос', 20000), installments: { type: 'integer', example: 4 },
          interestRate: { type: 'number' }, startDate: { type: 'string' }, paymentDay: { type: 'integer' },
          notes: { type: 'string' }, guarantorName: { type: 'string' }, guarantorPhone: { type: 'string' },
        }),
        responses: { 201: { description: 'Создан', content: { 'application/json': { schema: itemOf('Contract') } } }, ...errorResponses },
      },
    },
    '/contracts/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      get: { tags: ['Договоры'], summary: 'Договор с графиком', responses: { 200: { description: 'Договор', content: { 'application/json': { schema: itemOf('Contract') } } }, ...errorResponses } },
      patch: { tags: ['Договоры'], summary: 'Изменить примечание, статус, день платежа', requestBody: jsonBody({ status: { type: 'string' }, notes: { type: 'string' }, paymentDay: { type: 'integer' } }), responses: { 200: { description: 'Изменён', content: { 'application/json': { schema: itemOf('Contract') } } }, ...errorResponses } },
      delete: { tags: ['Договоры'], summary: 'Удалить договор (только пока по нему нет денег)', responses: { 204: { description: 'Удалён' }, ...errorResponses } },
    },
    '/payments': {
      get: {
        tags: ['Платежи'], summary: 'Полученные деньги по договорам',
        parameters: [...pagingParams,
          { name: 'contractId', in: 'query', schema: { type: 'string' } },
          { name: 'from', in: 'query', schema: { type: 'string' } },
          { name: 'to', in: 'query', schema: { type: 'string' } }],
        responses: { 200: { description: 'Платежи', content: { 'application/json': { schema: listOf('Payment') } } }, ...errorResponses },
      },
      post: {
        tags: ['Платежи'], summary: 'Принять платёж по договору',
        description: 'Сумма больше остатка долга отклоняется кодом 409 — переплату нужно подтвердить параметром allowOverpay=true. Повтор запроса с тем же Idempotency-Key вернёт прежний ответ и второй платёж не создаст.',
        parameters: [{ name: 'allowOverpay', in: 'query', schema: { type: 'boolean' }, description: 'Разрешить переплату' }],
        requestBody: jsonBody({ contractId: str('Договор'), amount: money('Сумма платежа', 20000), date: { type: 'string' }, note: { type: 'string' }, discountAmount: { type: 'number', description: 'Скидка при полном погашении: сумма платежа и скидка вместе закрывают остаток долга' } }),
        responses: { 201: { description: 'Платёж принят', content: { 'application/json': { schema: itemOf('PaymentResult') } } }, ...errorResponses },
      },
    },
    '/payments/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      delete: { tags: ['Платежи'], summary: 'Отменить платёж', responses: { 200: { description: 'Договор после отмены', content: { 'application/json': { schema: itemOf('Contract') } } }, ...errorResponses } },
    },
    '/expenses': {
      get: {
        tags: ['Деньги'], summary: 'Расходы',
        parameters: [...pagingParams,
          { name: 'accountId', in: 'query', schema: { type: 'string' } },
          { name: 'category', in: 'query', schema: { type: 'string' } },
          { name: 'from', in: 'query', schema: { type: 'string' } },
          { name: 'to', in: 'query', schema: { type: 'string' } }],
        responses: { 200: { description: 'Расходы', content: { 'application/json': { schema: listOf('Expense') } } }, ...errorResponses },
      },
      post: {
        tags: ['Деньги'], summary: 'Записать расход',
        requestBody: jsonBody({ accountId: str('Счёт'), title: str('Назначение'), amount: money('Сумма', 15000), category: { type: 'string' }, date: { type: 'string' }, description: { type: 'string' } }),
        responses: { 201: { description: 'Создан', content: { 'application/json': { schema: itemOf('Expense') } } }, ...errorResponses },
      },
    },
    '/expenses/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      get: { tags: ['Деньги'], summary: 'Расход по идентификатору', responses: { 200: { description: 'Расход', content: { 'application/json': { schema: itemOf('Expense') } } }, ...errorResponses } },
      patch: { tags: ['Деньги'], summary: 'Изменить расход', requestBody: jsonBody({ title: { type: 'string' }, amount: { type: 'number' }, category: { type: 'string' } }), responses: { 200: { description: 'Изменён', content: { 'application/json': { schema: itemOf('Expense') } } }, ...errorResponses } },
      delete: { tags: ['Деньги'], summary: 'Удалить расход', responses: { 204: { description: 'Удалён' }, ...errorResponses } },
    },
    '/income': {
      post: {
        tags: ['Деньги'], summary: 'Прочий приход в кассу',
        requestBody: jsonBody({ accountId: str('Счёт'), amount: money('Сумма', 5000), note: { type: 'string' }, category: { type: 'string' }, date: { type: 'string' } }),
        responses: { 201: { description: 'Приход записан', content: { 'application/json': { schema: itemOf('Income') } } }, ...errorResponses },
      },
    },
    '/products': {
      get: {
        tags: ['Склад'], summary: 'Каталог товаров с остатками',
        parameters: [...pagingParams,
          { name: 'search', in: 'query', schema: { type: 'string' }, description: 'Название, артикул или штрихкод' },
          { name: 'inStock', in: 'query', schema: { type: 'boolean' }, description: 'Только с остатком' }],
        responses: { 200: { description: 'Товары', content: { 'application/json': { schema: listOf('Product') } } }, ...errorResponses },
      },
    },
    '/products/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      get: { tags: ['Склад'], summary: 'Товар по идентификатору', responses: { 200: { description: 'Товар', content: { 'application/json': { schema: itemOf('Product') } } }, ...errorResponses } },
    },
    '/warehouses': {
      get: { tags: ['Склад'], summary: 'Склады', responses: { 200: { description: 'Склады', content: { 'application/json': { schema: listOf('Warehouse') } } }, ...errorResponses } },
    },
    '/retail-sales': {
      get: {
        tags: ['Склад'], summary: 'Розничные продажи',
        parameters: [...pagingParams,
          { name: 'warehouseId', in: 'query', schema: { type: 'string' } },
          { name: 'from', in: 'query', schema: { type: 'string' } },
          { name: 'to', in: 'query', schema: { type: 'string' } }],
        responses: { 200: { description: 'Продажи', content: { 'application/json': { schema: listOf('RetailSale') } } }, ...errorResponses },
      },
    },
    '/investors': {
      get: { tags: ['Инвесторы'], summary: 'Инвесторы', responses: { 200: { description: 'Инвесторы', content: { 'application/json': { schema: arrayOf('Investor') } } }, ...errorResponses } },
    },
    '/investors/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      get: { tags: ['Инвесторы'], summary: 'Инвестор по идентификатору', responses: { 200: { description: 'Инвестор', content: { 'application/json': { schema: itemOf('Investor') } } }, ...errorResponses } },
    },
    '/reports/accounting-audit': {
      get: { tags: ['Отчёты'], summary: 'Проверка учёта без модели и финансовых изменений',
        description: 'Сохранённый снимок записей. Повтор при тех же данных использует кеш. Находки могут пересекаться.',
        parameters: [{ name: 'accountIds', in: 'query', schema: { type: 'string' }, description: 'ID счетов через запятую; без параметра — все, включая архивные.' }],
        responses: { 200: { description: 'Итог проверки', content: { 'application/json': { schema: itemOf('AuditSummary') } } }, ...errorResponses },
      },
    },
    '/reports/accounting-audit/{id}': {
      get: { tags: ['Отчёты'], summary: 'Причины и источники сохранённой проверки',
        description: 'Страница находок. stale=true означает, что данные изменились. Разрешено только чтение.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          ...['offset', 'limit', 'severity', 'kind'].map(name => ({ name, in: 'query', schema: { type: ['offset', 'limit'].includes(name) ? 'integer' : 'string' } }))],
        responses: { 200: { description: 'Отчёт с находками', content: { 'application/json': { schema: itemOf('AuditReport') } } }, ...errorResponses },
      },
    },
    '/reports/accounting-audit/{id}/source': {
      get: { tags: ['Отчёты'], summary: 'Текущая исходная запись проверки',
        description: 'Только запись владельца, указанная в отчёте. Паспорт, телефон и адрес исключены. Для платежа передайте contractId. Удалённая запись — 404.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          ...['kind', 'id', 'contractId'].map(name => ({ name, in: 'query', required: name !== 'contractId', schema: { type: 'string' } }))],
        responses: { 200: { description: 'Текущая запись', content: { 'application/json': { schema: itemOf('AuditSource') } } }, ...errorResponses },
      },
    },
    '/reports/owner-investment': {
      get: {
        tags: ['Отчёты'], summary: 'Личные вложения владельца за всё время',
        description: 'Стартовый баланс + личные пополнения − возврат капитала. Исключает чужие и совместные средства. uncertainty — старые выплаты без источника и пополнения без счёта. totals.net — разность; totals.left — сумма неотрицательных остатков по счетам, как в интерфейсе.',
        parameters: [{ name: 'accountId', in: 'query', schema: { type: 'string' } }],
        responses: { 200: { description: 'Итоги, счета и ограничения расчёта', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: {
          scope: { const: 'owner' }, period: { const: 'all_time' },
          totals: { type: 'object', properties: Object.fromEntries(['initial','deposits','invested','returned','left','net'].map(k => [k,{type:'number'}])) },
          accounts: { type: 'array', items: { type: 'object' } }, excludedAccounts: { type: 'integer' }, uncertainty: { type: 'object' }, basis: { type: 'string' },
        } } } } } } }, ...errorResponses },
      },
    },
    '/help/agent': {
      get: {
        tags: ['Отчёты'], summary: 'Справка о возможностях приложения',
        parameters: [{ name: 'topic', in: 'query', required: true, schema: { type: 'string', enum: ['watchlist','investor_access','subscription','agent'] } }],
        responses: { 200: { description: 'Проверенные инструкции без данных клиентов', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { topic: {type:'string'}, text: {type:'string'}, written: {const:false} } } } } } } }, ...errorResponses },
      },
    },
    '/reports/summary': {
      get: {
        tags: ['Отчёты'], summary: 'Сводка: договоры, деньги, долги',
        parameters: [
          { name: 'from', in: 'query', schema: { type: 'string' }, description: 'Начало периода (YYYY-MM-DD)' },
          { name: 'to', in: 'query', schema: { type: 'string' }, description: 'Конец периода' },
          { name: 'accountId', in: 'query', schema: { type: 'string' }, description: 'Только по одному счёту' },
        ],
        responses: { 200: { description: 'Сводка', content: { 'application/json': { schema: itemOf('Summary') } } }, ...errorResponses },
      },
    },
    '/reports/breakdown': {
      get: {
        tags: ['Отчёты'], summary: 'Итоги договоров с разбивкой по товару, клиенту, счёту или месяцу',
        parameters: ['groupBy', 'search', 'from', 'to', 'sort', 'limit'].map(name => ({ name, in: 'query', schema: { type: name === 'limit' ? 'integer' : 'string' } })),
        responses: { 200: { description: 'Разбивка', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object' } } } } } }, ...errorResponses },
      },
    },
    '/reports/threshold': {
      get: {
        tags: ['Отчёты'], summary: 'Когда показатель впервые достиг указанной суммы',
        description: 'На конец дня по сохранившимся записям: деньги на счетах, долг клиентов или полученные платежи. Порог — не меньше суммы. При неполной истории complete=false, точная дата не подтверждается. Удалённые и прежние исправленные записи не восстанавливаются.',
        parameters: [
          {name:'metric',in:'query',required:true,schema:{type:'string',enum:['cash','debt','collected']}},
          {name:'threshold',in:'query',required:true,schema:{type:'number',exclusiveMinimum:0,maximum:1e15}},
          ...['accountId','from','to'].map(name=>({name,in:'query',schema:{type:'string'}})),
        ],
        responses: {200:{description:'Исторический порог',content:{'application/json':{schema:{type:'object',properties:{data:{type:'object'}}}}}},...errorResponses},
      },
    },
    '/reports/monthly': {
      get: {
        tags: ['Отчёты'], summary: 'Помесячно: собрано, прибыль, расходы, новые договоры',
        parameters: ['from', 'to', 'accountId'].map(name => ({ name, in: 'query', schema: { type: 'string' } })),
        responses: { 200: { description: 'По месяцам', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object' } } } } } }, ...errorResponses },
      },
    },
    '/reports/compare': {
      get: {
        tags: ['Отчёты'], summary: 'Сравнение двух периодов и что объясняет разницу',
        description: 'Собрано, прибыль, расходы (закуп отдельно), новые договоры и просрочка на конец периода — за период и период сравнения, разница и объяснения: статьи расходов, крупные траты, клиенты, которые перестали платить. Без дат — месяц по сегодня против того же отрезка прошлого месяца.',
        parameters: [
          { name: 'from', in: 'query', schema: { type: 'string' }, description: 'Начало периода (YYYY-MM-DD)' },
          { name: 'to', in: 'query', schema: { type: 'string' }, description: 'Конец периода' },
          { name: 'compareFrom', in: 'query', schema: { type: 'string' }, description: 'Начало периода сравнения' },
          { name: 'compareTo', in: 'query', schema: { type: 'string' }, description: 'Конец периода сравнения' },
          { name: 'accountId', in: 'query', schema: { type: 'string' }, description: 'Только по одному счёту' },
        ],
        responses: { 200: { description: 'Сравнение', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object' } } } } } }, ...errorResponses },
      },
    },
    '/reports/movements': {
      get: {
        tags: ['Отчёты'], summary: 'Выписка по счёту: из чего сложился остаток',
        description: 'Каждая операция за период (первые взносы, платежи, приходы, взносы и выплаты инвесторов, расходы, закупы, магазин), остаток на начало и конец периода по каждому счёту и записи, изменённые в периоде, но датированные другим днём (changedElsewhere). Начальный остаток плюс все операции равен остатку счёта. Без дат — сегодня. Удалённые записи не видны.',
        parameters: [
          { name: 'accountId', in: 'query', schema: { type: 'string' }, description: 'Только этот счёт; не задан — все' },
          { name: 'from', in: 'query', schema: { type: 'string' }, description: 'С какого дня (YYYY-MM-DD), по умолчанию сегодня' },
          { name: 'to', in: 'query', schema: { type: 'string' }, description: 'По какой день включительно, по умолчанию = from' },
        ],
        responses: { 200: { description: 'Выписка', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object' } } } } } }, ...errorResponses },
      },
    },
    '/reports/forecast': {
      get: {
        tags: ['Отчёты'], summary: 'Прогноз поступлений по графику платежей',
        description: 'Непогашенные строки графика на ближайшие дни (по неделям и месяцам), ожидаемая прибыль, реалистичная оценка с учётом того, как каждый клиент платил раньше, текущая просрочка и клиенты, которые часто опаздывают.',
        parameters: [
          { name: 'days', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 1100, default: 30 }, description: 'Сколько дней вперёд, начиная с сегодня' },
          { name: 'untilEnd', in: 'query', schema: { type: 'boolean' }, description: 'До последнего платежа по всем договорам (days тогда не нужен)' },
          { name: 'month', in: 'query', schema: { type: 'string' }, description: 'Один месяц целиком, YYYY-MM (текущий — с сегодня)' },
          { name: 'accountId', in: 'query', schema: { type: 'string' }, description: 'Один счёт с учётом долей совместно профинансированных договоров' },
        ],
        responses: { 200: { description: 'Прогноз', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object' } } } } } }, ...errorResponses },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', description: 'API-ключ вида sk_live_…, выдаётся в настройках приложения' },
    },
    schemas: { AuditSummary, AuditReport, AuditSource, Error, Customer, Contract, ScheduleRow, Payment, Expense, Account, Product, Investor, Me, PaymentResult, Income, Warehouse, RetailSale, Summary },
  },
};

// Уникальное имя операции. Помощник показывает его как название инструмента
// («listContracts»), а генераторы клиентов делают из него имя метода. Без него
// конструктор действий ChatGPT схему не принимает.
const OPERATION_IDS = {
  'get /me': 'getMe',
  'get /accounts': 'listAccounts',
  'get /customers': 'listCustomers',
  'post /customers': 'createCustomer',
  'get /customers/{id}': 'getCustomer',
  'patch /customers/{id}': 'updateCustomer',
  'delete /customers/{id}': 'deleteCustomer',
  'get /contracts': 'listContracts',
  'post /contracts': 'createContract',
  'get /contracts/{id}': 'getContract',
  'patch /contracts/{id}': 'updateContract',
  'delete /contracts/{id}': 'deleteContract',
  'get /payments': 'listPayments',
  'post /payments': 'createPayment',
  'delete /payments/{id}': 'cancelPayment',
  'get /expenses': 'listExpenses',
  'post /expenses': 'createExpense',
  'get /expenses/{id}': 'getExpense',
  'patch /expenses/{id}': 'updateExpense',
  'delete /expenses/{id}': 'deleteExpense',
  'post /income': 'createIncome',
  'get /products': 'listProducts',
  'get /products/{id}': 'getProduct',
  'get /warehouses': 'listWarehouses',
  'get /retail-sales': 'listRetailSales',
  'get /investors': 'listInvestors',
  'get /investors/{id}': 'getInvestor',
  'get /reports/accounting-audit': 'accountingAudit',
  'get /reports/accounting-audit/{id}': 'accountingAuditFindings',
  'get /reports/accounting-audit/{id}/source': 'accountingAuditSource',
  'get /reports/owner-investment': 'ownerInvestment',
  'get /help/agent': 'agentHelp',
  'get /reports/summary': 'getSummary',
  'get /reports/forecast': 'getForecast',
  'get /reports/compare': 'comparePeriods',
  'get /reports/breakdown': 'salesBreakdown',
  'get /reports/threshold': 'balanceThreshold',
  'get /reports/monthly': 'monthlyReport',
};

const fallbackId = (method, path) =>
  method + path.replace(/[^a-zA-Z0-9]+(.)/g, (_, c) => c.toUpperCase()).replace(/[^a-zA-Z0-9]/g, '');

for (const [path, item] of Object.entries(openApiSpec.paths)) {
  // Параметры, объявленные у самого пути, конструктор действий не понимает и
  // пропускает такой маршрут целиком — переносим их в каждую операцию.
  const shared = item.parameters || [];
  delete item.parameters;

  for (const method of ['get', 'post', 'patch', 'delete']) {
    if (!item[method]) continue;
    // Новый маршрут без записи в списке получит имя автоматически: пусть будет
    // некрасивое, но схема останется рабочей.
    item[method].operationId = OPERATION_IDS[`${method} ${path}`] || fallbackId(method, path);
    if (shared.length) item[method].parameters = [...shared, ...(item[method].parameters || [])];
  }
}

module.exports = { openApiSpec };
