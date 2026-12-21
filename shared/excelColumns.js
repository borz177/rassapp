// Словарь — единственный источник текста, который можно передать модели из Excel.
// Произвольные заголовки, названия листов и значения ячеек остаются за его пределами.
export const labels = {
  name: 'Клиент',
  phone: 'Телефон',
  phone2: 'Дополнительный телефон',
  extraPhones: 'Дополнительные телефоны',
  phone3: 'Телефон 3',
  notes: 'Заметки клиента',
  birthDate: 'Дата рождения',
  passport: 'Серия и номер паспорта',
  passportSeries: 'Серия паспорта',
  passportNumber: 'Номер паспорта',
  passportIssuedBy: 'Кем выдан паспорт',
  secondGuarantor: 'Второй поручитель',
  secondGuarantorPhone: 'Телефон второго поручителя',
  saleNotes: 'Заметки договора',
  next: 'Следующий платёж',
  left: 'Осталось месяцев',
  monthlyDue: 'Ежемесячный платёж',
  scheduleDate: 'Дата по графику',
  scheduleAmount: 'Сумма по графику',
  rate: 'Доля прибыли инвестора, %',
  funding: 'Финансирование закупа',
  address: 'Адрес',
  ref: 'Номер договора',
  product: 'Товар',
  purchase: 'Цена закупа',
  total: 'Цена рассрочки',
  down: 'Первый взнос',
  term: 'Срок в месяцах',
  start: 'Дата оформления',
  first: 'Первый платёж по графику',
  debt: 'Остаток долга',
  paid: 'Всего оплачено',
  account: 'Счёт или инвестор',
  guarantor: 'Поручитель',
  guarantorPhone: 'Телефон поручителя',
  status: 'Статус договора',
  amount: 'Сумма платежа',
  date: 'Дата оплаты',
  note: 'Вид платежа',
  payStatus: 'Статус платежа',
  month: 'Оплата за дату',
  skip: 'Пропустить',
};
export const roles = {
  sales: 'Договоры',
  payments: 'Платежи',
  schedule: 'График',
  customers: 'Клиенты',
  skip: 'Пропустить лист',
};
export const columnsFor = {
  customers: [
    'name',
    'phone',
    'address',
    'phone2',
    'extraPhones',
    'phone3',
    'notes',
    'birthDate',
    'passport',
    'passportSeries',
    'passportNumber',
    'passportIssuedBy',
  ],
  schedule: ['ref', 'name', 'phone', 'product', 'start', 'scheduleDate', 'scheduleAmount'],
  payments: ['ref', 'name', 'phone', 'product', 'start', 'date', 'amount', 'note', 'payStatus'],
  sales: Object.keys(labels).filter(
    (k) => !['note', 'payStatus', 'skip', 'scheduleDate', 'scheduleAmount'].includes(k)
  ),
  skip: [],
};
const aliases = {
  notes: 'заметка|заметки|комментарий клиента|примечание клиента|заметка клиента|client notes',
  saleNotes: 'примечание договора|комментарий договора|заметка договора',
  extraPhones: 'доп телефоны|доп номера|другие телефоны',
  phone2: 'телефон 2|тел 2|второй телефон|доп телефон|доп номер|phone 2',
  phone3: 'тел 3|третий телефон|phone 3',
  birthDate: 'дата рождения клиента|день рождения|д р|birth date',
  passport: 'паспорт серия номер|серия номер паспорта|паспорт рф|паспорт',
  passportSeries: 'паспорт серия|серия паспорта клиента|серия',
  passportNumber: 'паспорт номер|номер паспорта клиента',
  passportIssuedBy: 'паспорт кем выдан|кем выдан|паспорт выдан',
  secondGuarantor: 'поручитель 2|фио поручителя 2|2 поручитель|поручитель 2 фио',
  secondGuarantorPhone: 'телефон поручителя 2|телефон 2 поручителя|поручитель 2 телефон',
  next: 'следующая оплата|дата следующего платежа|дата ближайшего платежа|следующий платеж дата|next payment date',
  left: 'осталось платежей|остаток месяцев|осталось мес|остаток срока|остаток срока мес|months left',
  monthlyDue: 'платеж в месяц|платеж в мес|сумма в месяц|ежемесячная оплата|monthly payment',
  scheduleDate: 'плановая дата|дата планового платежа|график дата|дата платежа по графику|due date',
  scheduleAmount: 'плановая сумма|сумма планового платежа|график сумма|плановый платеж|amount due',
  rate: 'доля инвестора|процент инвестора|процент прибыли инвестора|доля прибыли инвестора|инвестор процент',
  funding: 'закуп по счетам|доли закупа|финансирование|источники закупа|funding',
  name: 'фио|ф и о|имя|фамилия имя|фамилия имя отчество|заемщик|заёмщик|покупатель|фио клиента|имя клиента|должник|клиенты|customer|name|full name|client',
  phone:
    'тел|моб|номер телефона|телефон клиента|контакт|мобильный|тел клиента|mobile|phone|телефон покупателя',
  address: 'адрес клиента|место жительства|адрес регистрации|address',
  ref: 'договор|договор №|№ договора|код договора|id договора|договор id|контракт|номер контракта|contract id|contract number',
  product:
    'название товара|наименование|наименование товара|модель|товар уникальный|техника|предмет рассрочки|product|item',
  purchase:
    'закуп|себестоимость|закупка|покупка|цена покупки|сумма закупа|цена за наличные|куплен за|buy price|cost',
  total:
    'цена в рассрочку|стоимость в рассрочку|сумма рассрочки|сумма договора|продажа|продал за|цена продажи|в рассрочку|итоговая стоимость|стоимость договора|итого к оплате|total price|total',
  down: 'аванс|первоначалка|первоначальный взнос|взнос|пв|предоплата|down payment',
  term: 'срок|срок мес|срок месяцев|месяцы|количество месяцев|кол во месяцев|срок рассрочки|срок рассрочки мес|срок в мес|рассрочка мес|месяцев|мес|months|term',
  start:
    'оформлен|оформлено|оформление|дата договора|дата начала|дата выдачи|дата продажи|дата сделки|дата оформления договора|дата оформления рассрочки|дата рассрочки|дата заключения договора|дата заключения|дата начала договора|дата начала рассрочки|дата выдачи товара|дата и время оформления|дата оформления дд мм гггг|дата оформления дд мм гг|дата открытия договора|start date|contract date|date of contract|sale date|issue date',
  first:
    'первый платеж|1 й платеж|дата первого платежа|дата 1 платежа|дата первого платежа по графику|первый платеж дата|first payment date',
  debt: 'остаток|осталось|долг|осталось оплатить|задолженность|к оплате осталось|остаток задолженности|balance|remaining',
  paid: 'внесено|всего внесено|уплачено|оплачено|итого оплачено|получено|сумма оплат|paid',
  account: 'счет|название счета|инвестор|источник|банк|investor|account',
  guarantor: 'фио поручителя|поручитель 1|поручитель 1 фио|guarantor',
  guarantorPhone: 'телефон поручителя 1|поручитель 1 телефон|guarantor phone|номер поручителя',
  status: 'статус|состояние',
  amount: 'оплата|приход|сумма оплаты|сумма поступления|payment amount|amount',
  date: 'дата платежа|дата внесения|дата поступления|payment date',
  note: 'платеж|назначение|примечание|тип платежа',
  payStatus: 'статус оплаты',
};
export const normalize = (value) =>
  String(value ?? '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/№/g, ' номер ')
    .replace(/[^\p{L}\d]+/gu, ' ')
    .trim()
    .replace(/ (?:руб|рублей|р|rub)$/u, '');
const dict = new Map();
for (const [field, variants] of Object.entries(aliases)) {
  for (const name of [labels[field], ...variants.split('|')]) dict.set(normalize(name), field);
}
const words = new Set(
  [
    ...dict.keys(),
    'сумма дата план факт ежемесячный последний оплаты остаток выдал номер с учетом без первый аванс рассрочка договоры график проценты первоначальный долг получено итого каждого клиента поступило день месяц дата платежа погашено контракт внес платежи платил взнос цена реализация полная продано кредит номенклатура заказ позиция сумма внесено оплачивал период обязательство товарный выдано отсрочка выручка полная конечная покупки начальная привязка реализация денежные средства долг график доплата клиенту дебет кредит за наличку кому выдан возвращено всего стоимость наценка долг осталось выплатить',
  ]
    .flatMap((v) => v.split(' '))
    .filter((x) => /^\p{L}+$/u.test(x))
);
export const safeWords = (value) =>
  normalize(value)
    .split(' ')
    .filter((x) => words.has(x))
    .slice(0, 7)
    .join(' ');
export const shapes = ['date', 'text', 'money', 'number', 'phone', 'empty', 'mixed'];
const monthNames = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];
// В учёте важен календарный день из ячейки. Разбор через Date.parse может
// поменять день из-за часового пояса или прочитать 05/07 как 7 мая.
export function asDate(value) {
  if (typeof value !== 'string') return '';
  const day = value
    .trim()
    .replace(/\s+/gu, ' ')
    .replace(
      /[ T](?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:[.,]\d{1,9})?)?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)?$/i,
      ''
    )
    .replace(/\s*г\.?$/iu, '');
  const dot = day.match(/^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/);
  const iso = day.match(/^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/);
  const named = day.toLowerCase().match(/^(\d{1,2}) ([а-я]+) (\d{4})$/u);
  let y, m, d;
  if (dot) [y, m, d] = [+dot[4], +dot[3], +dot[1]];
  else if (iso) [y, m, d] = [+iso[1], +iso[3], +iso[4]];
  else if (named) [y, m, d] = [+named[3], monthNames.indexOf(named[2]) + 1, +named[1]];
  else return '';
  const date = new Date(Date.UTC(y, m - 1, d));
  return y >= 1900 && y < 2200 && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
    ? date.toISOString().slice(0, 10)
    : '';
}
export const isSummary = (names) =>
  (names.includes('параметр') && names.includes('значение')) ||
  (names.includes('инвестор') && names.includes('продаж') && !names.includes('клиент'));
// Название месяца указывает на столбец, но не подтверждает день оплаты.
export const monthHeading = (value) =>
  /^(?:янв(?:арь)?|фев(?:раль)?|мар(?:т)?|апр(?:ель)?|май|июн[ь]?|июл[ь]?|авг(?:уст)?|сен(?:тябрь)?|окт(?:ябрь)?|ноя(?:брь)?|дек(?:абрь)?)(?: \d{2,4})?$/.test(
    normalize(value)
  );
export function guess(headers) {
  const names = headers.map(normalize);
  const fields = headers.map((value, i) =>
    asDate(value) || monthHeading(value) ? 'month' : dict.get(names[i]) || 'skip'
  );
  const paymentWithContractDate =
    fields.includes('date') &&
    (fields.includes('amount') || names.includes('сумма')) &&
    !fields.some((f) => ['total', 'debt', 'purchase', 'term', 'down'].includes(f));
  const planned =
    (fields.includes('scheduleDate') || fields.includes('scheduleAmount')) &&
    !fields.some((f) => ['total', 'debt', 'purchase', 'term', 'down', 'payStatus'].includes(f));
  const role = isSummary(names)
    ? 'skip'
    : fields.includes('name') && names.includes('договоров') && !fields.includes('product')
    ? 'customers'
    : planned
    ? 'schedule'
    : paymentWithContractDate
    ? 'payments'
    : fields.some((f) =>
        [
          'total',
          'debt',
          'purchase',
          'term',
          'down',
          'start',
          'left',
          'monthlyDue',
          'next',
          'funding',
        ].includes(f)
      ) ||
      (fields.includes('product') && names.some((h) => ['цена', 'стоимость', 'сумма'].includes(h)))
    ? 'sales'
    : fields.includes('amount') ||
      fields.includes('date') ||
      (names.includes('сумма') && names.includes('дата'))
    ? 'payments'
    : fields.includes('name')
    ? 'customers'
    : 'skip';
  return {
    role,
    fields: fields.map((f, i) => {
      if (role === 'schedule') {
        if ((names[i] === 'сумма' || f === 'amount') && !fields.includes('scheduleAmount'))
          return 'scheduleAmount';
        if ((names[i] === 'дата' || f === 'date') && !fields.includes('scheduleDate')) return 'scheduleDate';
      }
      if (role === 'payments') {
        if (names[i] === 'сумма') return 'amount';
        if (names[i] === 'дата' && !fields.includes('date')) return 'date';
        if (f === 'status') return 'payStatus';
      }
      if (role === 'sales' && names[i] === 'дата' && !fields.includes('start')) return 'start';
      return columnsFor[role].includes(f) ? f : 'skip';
    }),
  };
}

// Без вычисления формул. Для долей требуется явный список вида «Касса: 60%; Иван: 40%».
export function fundingParts(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return [];
  if (raw.length > 1500) return null;
  const parts = raw.split(/\s*(?:;|·|\n)\s*/u);
  if (parts.length < 2 || parts.length > 10) return null;
  const result = [];
  for (const part of parts) {
    const m = part.match(/^(.+?)(?:\s*[:=]\s*|\s+)(\d+(?:[.,]\d{1,2})?)\s*(%|₽|руб\.?)?$/iu);
    if (!m || !m[1].trim() || (m[3] !== '%' && !/[:=]/.test(part))) return null;
    result.push({ label: m[1].trim(), value: m[2], percent: m[3] === '%' });
  }
  return result.every((p) => p.percent === result[0].percent) ? result : null;
}
