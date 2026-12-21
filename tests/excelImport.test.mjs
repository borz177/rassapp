import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { buildCustomersExcel, buildExcelReport } from '../shared/excelReport.js';
import { guess, asDate } from '../shared/excelColumns.js';
import planner from '../server/excelImport/plan.js';
const bundle = await build({
  stdin: {
    contents:
      "export * from './src/excelWorkbook.ts';export * from './src/excelImport.ts';export * from './src/excelCalendar.ts';",
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: 'cjs',
  platform: 'node',
  write: false,
});
const mod = { exports: {} };
new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(
  mod,
  mod.exports,
  createRequire(import.meta.url)
);
const {
  readWorkbook,
  mappedValue,
  structure,
  applyMapping,
  templateKey,
  buildRequest,
  accountLabels,
  changeHeader,
  monthEndFixes,
  fixMonthEnds,
} = mod.exports;
const book = (table, bookType = 'xlsx') => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(table), 'Секретное название');
  return XLSX.write(wb, { bookType, type: 'array' });
};
const unpack = ({ base64 }) => readWorkbook(Uint8Array.from(Buffer.from(base64, 'base64')).buffer);
const options = { mode: 'contracts', accounts: { 'account:': 'main' } };
const plan = async (sheets, settings = options) =>
  planner.planImport({
    userId: 'owner',
    items: [{ type: 'accounts', data: { id: 'main', type: 'MAIN', name: 'Основной' } }],
    limits: { contracts: 500, investors: 5 },
    batch: 'test',
    at: '2025-01-01T10:00:00Z',
    today: '2025-01-01',
    input: buildRequest(sheets, settings),
  });

function calendarBook(extra = {}) {
  const wb = XLSX.utils.book_new();
  const months = 'Январь Февраль Март Апрель Май Июнь Июль Август Сентябрь Октябрь Ноябрь Декабрь'
    .split(' ')
    .map((name, i) => name + ' (' + (i + 1) + ')');
  const headers = [
    '№ Клиента',
    'Дата оформления',
    'ФИО',
    'Серия и номер паспорта',
    'Адрес регистрации',
    'Номер телефона',
    'Товар',
    'Магазин',
    'Куплен за',
    'Продал за',
    'Доход',
    'Первая оплата',
    'Ежемесячная оплата',
    'Количество месяцев',
    ...months,
    'Первый взнос',
    ...months.map((s) => 'За ' + s.toLowerCase()),
    'Остаток',
    'Итого оплачено',
    'Сумма инвестиции',
  ];
  const row = Array(headers.length).fill('');
  Object.assign(row, {
    0: 12,
    1: '01.11.2024',
    2: 'Тест Клиент',
    4: 'Адрес',
    5: '79000000011',
    6: 'Телефон',
    7: 'Магазин',
    8: 8000,
    9: 11000,
    12: 3000,
    13: 3,
    14: '30.01.2025',
    15: '30.02.2025',
    25: '30.12.2024',
    26: 2000,
    27: 500,
    38: 3100,
    39: 5400,
    40: 5600,
    41: 999999,
    ...extra,
  });
  const summary = XLSX.utils.aoa_to_sheet([
    ['Отчет'],
    ['Расход', 'Доход', 'Остаток', 'Итого оплачено'],
    [1, 2, 3, 4],
  ]);
  summary['!ref'] = 'A1:JZ17';
  XLSX.utils.book_append_sheet(wb, summary, 'Отчет');
  const ws = XLSX.utils.aoa_to_sheet([['', '', '', '', '', '', 'ИНФОРМАЦИЯ О ТОВАРЕ'], headers, row]);
  ws['!ref'] = 'A1:LZ3000';
  ws.AN3000 = { t: 'n', f: 'J3000-SUM(AA3000:AM3000)', v: 0 };
  ws.AO3000 = { t: 'n', f: 'SUM(AA3000:AM3000)', v: 0 };
  XLSX.utils.book_append_sheet(wb, ws, 'Инвестиции');
  const copy = XLSX.utils.aoa_to_sheet([
    ['Накладная'],
    ['ФИО', 'Оплата за январь (1)', 'Итого оплачено'],
    ['Тест Клиент'],
  ]);
  copy.A3.f = 'Инвестиции!C3';
  XLSX.utils.book_append_sheet(wb, copy, 'Накладная');
  return readWorkbook(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
}

test('Excel · два календарных блока, пустое форматирование и копия накладной', async () => {
  const original = calendarBook();
  assert.deepEqual(
    original.map((s) => s.role),
    ['skip', 'sales', 'skip']
  );
  assert.equal(original[1].rows.length, 3);
  assert.equal(original[1].calendar.length, 12);
  assert.deepEqual(structure(original), [[], [], []]);
  assert.throws(() => buildRequest(original, options), /Подтвердите/);
  const fixes = monthEndFixes(original);
  assert.equal(fixes.length, 1);
  assert.equal(fixes[0].to, '2025-02-28');
  const sheets = fixMonthEnds(original, fixes);
  assert.equal(original[1].rows[2].values[15], '30.02.2025');
  const opts = { ...options, monthly: true };
  assert.match((await plan(sheets, opts)).preview.issues[0].message, /фактическую дату/);
  sheets[1].rows[2].actual = { 1: '2024-12-31' };
  const { preview, records } = await plan(sheets, opts);
  assert.deepEqual(preview.issues, []);
  assert.equal(preview.summary.remaining, 5400);
  assert.equal(preview.summary.received, 3600);
  assert.equal(preview.summary.cash, 5600);
  assert.equal(preview.summary.sales, 1);
  assert.equal(preview.summary.investors, 0);
  const sale = records.find((r) => r.type === 'sales').data;
  assert.equal(sale.buyPrice, 8000);
  assert.equal(sale.startDate.slice(0, 10), '2024-11-01');
  assert.deepEqual(
    sale.paymentPlan.map((p) => [p.date.slice(0, 10), p.amount, p.isRealPayment]),
    [
      ['2024-12-30', 3000, false],
      ['2025-01-30', 3000, false],
      ['2025-02-28', 3000, false],
      ['2024-12-30', 3100, true],
      ['2024-12-31', 500, true],
    ]
  );
  const balance = await plan(sheets, { ...options, mode: 'balance', asOf: '2025-01-01' });
  assert.deepEqual(balance.preview.issues, []);
  assert.equal(balance.preview.summary.cash, 0);
  assert.deepEqual(
    balance.records.find((r) => r.type === 'sales').data.paymentPlan.map((p) => p.amount),
    [2400, 3000]
  );
});

test('Excel · календарь не скрывает пропуски графика, ошибки сумм и заполненные дальние столбцы', async () => {
  for (const [extra, expected] of [
    [{ 15: '30.02.2025' }, /дату по графику/],
    [{ 13: 4 }, /сроком/],
    [{ 15: '28.02.2026' }, /пропущен месяц/],
    [{ 39: 5401 }, /Остаток/],
    [{ 40: 5601 }, /Оплаты без взноса/],
    [{ 14: '' }, /фактическую дату|сроком/],
  ]) {
    const sheets = calendarBook({ 15: '28.02.2025', 27: '', 38: 3600, ...extra });
    const result = await plan(sheets, { ...options, monthly: true });
    assert.match(result.preview.issues[0].message, expected);
  }
  assert.throws(() => readWorkbook(book([['Клиент', ...Array(199).fill(''), 'Сумма']])), /лишние/);
});
test('Excel · актуальная выгрузка FinUchet, повторное чтение с графиком и без него', async () => {
  const data = {
    customers: [{ id: 'c', name: 'Тестовый клиент', phone: '79000000011' }],
    accounts: [{ id: 'a', name: 'Основной', type: 'MAIN' }],
    sales: [
      {
        id: 's',
        type: 'INSTALLMENT',
        accountId: 'a',
        status: 'ACTIVE',
        customerId: 'c',
        productName: 'Пылесос',
        totalAmount: 12000,
        buyPrice: 8000,
        downPayment: 2000,
        remainingAmount: 9000,
        startDate: '2024-01-11',
        installments: 2,
        paymentPlan: [
          { id: 'p1', amount: 5000, date: '2024-02-11', isRealPayment: false, isPaid: false },
          { id: 'p2', amount: 5000, date: '2024-03-11', isRealPayment: false, isPaid: false },
          { id: 'p3', amount: 1000, date: '2024-02-01', isRealPayment: true, isPaid: true },
        ],
      },
    ],
  };
  for (const includePlanned of [true, false]) {
    const sheets = unpack(buildExcelReport(XLSX, data, { includePlanned }));
    assert.deepEqual(
      sheets.map((s) => s.role),
      ['sales', 'payments', 'skip', 'skip']
    );
    assert.deepEqual(accountLabels(sheets), ['']);
    const result = await plan(sheets);
    assert.deepEqual(result.preview.issues, []);
    assert.equal(result.preview.summary.remaining, 9000);
    assert.equal(result.preview.summary.payments, 1);
    assert.equal(result.preview.summary.cash, 3000);
    assert.equal(result.records[1].data.installments, 2);
    assert.equal(result.records[1].data.startDate.slice(0, 10), '2024-01-11');
  }
  const customers = unpack(buildCustomersExcel(XLSX, data));
  assert.equal(customers[0].role, 'customers');
  assert.equal((await plan(customers)).preview.summary.customers, 1);
});
test('Excel · .xls и .xlsx, пустые строки, защита данных агента, запоминание разметки', async () => {
  for (const format of ['xlsx', 'xls']) {
    const table = [
      ['Секретная таблица от Петрова'],
      [],
      [
        'ФИО',
        'Телефон',
        'Наименование',
        'Стоимость в рассрочку',
        'Цена закупа',
        'Срок, мес',
        'Оформлен',
        'Персональные данные Петров 12345',
        '01.03.2024',
      ],
      ['Иван Петров', '+79001112233', 'Товар А', 12000, 10000, 12, new Date(2024, 0, 9), '123456789', 1000],
    ];
    const sheets = readWorkbook(book(table, format));
    const s = sheets[0];
    assert.equal(s.header, 1);
    assert.equal(s.rows[1].line, 3);
    assert.equal(s.role, 'sales');
    assert.equal(s.rows[2].values[6], '2024-01-09');
    assert.equal(s.fields.at(-1), 'month');
    assert.equal(changeHeader(s, 0).role, 'skip');
    assert.equal(s.fields[7], 'skip');
    const sanitized = JSON.stringify(structure(sheets));
    assert.doesNotMatch(sanitized, /секрет|таблиц|иван|петров|персонал|\d/i);
    assert.ok(sanitized.includes('телефон'));
    assert.deepEqual(structure([{ ...s, hidden: true }]), [[]]);
    assert.notEqual(await templateKey('owner', sheets), await templateKey('other', sheets));
    const changed = applyMapping(
      sheets,
      [{ role: 'sales', fields: s.fields.map((f, i) => (i === 7 ? 'address' : 'skip')) }],
      true
    );
    assert.equal(changed[0].fields[0], 'name');
    assert.equal(changed[0].fields[7], 'address');
    assert.equal(s.fields[7], 'skip');
    assert.deepEqual(buildRequest(sheets, options).rows[0].months, [{ date: '2024-03-01', amount: 1000 }]);
    assert.throws(
      () => buildRequest([{ ...s, fields: s.fields.map((f) => (f === 'phone' ? 'name' : f)) }], options),
      /дважды/
    );
  }
});
test('Excel · файлы с другой структурой и защита от ошибок', () => {
  assert.throws(() => readWorkbook(new ArrayBuffer(16)), /книгу/);
  const monthly = readWorkbook(
    book([
      ['Клиент', 'Срок', 'Оформлен', 'Март 2024'],
      ['Иван', 12, '01.02.2024', 500],
    ])
  );
  assert.equal(monthly[0].fields.at(-1), 'month');
  assert.throws(() => buildRequest(monthly, options), /дату оплаты/);
  assert.equal(asDate('31.02.2025'), '');
  assert.equal(asDate('2026-03-01'), '2026-03-01');
  assert.deepEqual(guess(['№ договора', 'Дата', 'Сумма', 'Статус']), {
    role: 'payments',
    fields: ['ref', 'date', 'amount', 'payStatus'],
  });
  const uncertain = readWorkbook(
    book([
      ['ФИО', 'Цена в кредит', 'Номенклатура'],
      ['Покупатель', 1000, 'Телефон'],
    ])
  );
  assert.equal(uncertain[0].header, 0);
  assert.equal(uncertain[0].role, 'customers');
  const assisted = applyMapping(uncertain, [{ role: 'sales', fields: ['name', 'total', 'product'] }], true);
  assert.equal(assisted[0].role, 'sales');
  assert.deepEqual(assisted[0].fields, ['name', 'total', 'product']);
  const contract = readWorkbook(
    book([
      ['Клиент', 'Долг'],
      ['Клиент А', 987],
    ])
  )[0];
  const payments = readWorkbook(
    book([
      ['Дата', 'Сумма'],
      ['01.02.2024', 500],
    ])
  )[0];
  assert.throws(() => buildRequest([contract, payments], { ...options, mode: 'balance' }), /Дата оформления/);
  assert.equal(
    buildRequest([contract, payments], { ...options, mode: 'balance', useTransferDate: true }).rows.length,
    1
  );
});

test('Excel · календарные дни, время и дата из числового значения Excel', () => {
  for (const [input, expected] of [
    ['31.01.2024 23:59:59', '2024-01-31'],
    ['1/09/2023', '2023-09-01'],
    ['2024-02-29T00:01:00+03:00', '2024-02-29'],
    ['2024-12-31T23:59:59.999Z', '2024-12-31'],
    ['29 февраля 2024 г.', '2024-02-29'],
    ['2024/03/25', '2024-03-25'],
    ['29.02.2023', ''],
    ['31.04.2024', ''],
    ['06.07.24', ''],
    ['2024-10-12 25:34', ''],
    ['02-07/2024', ''],
    ['2024-12-01 11:78:59', ''],
    ['32 января 2024', ''],
    ['13.13.2024', ''],
  ])
    assert.equal(asDate(input), expected, input);
  assert.equal(mappedValue({}, 'start', 45292.99), '2024-01-01');
  assert.equal(mappedValue({ date1904: true }, 'start', 43830), '2024-01-01');
  assert.equal(mappedValue({}, 'total', 45292), 45292);
  assert.equal(mappedValue({}, 'start', 2024), 2024);
  assert.equal(mappedValue({}, 'start', '45292'), '45292');
  assert.deepEqual(guess(['Номер договора', 'Дата договора', 'Дата оплаты', 'Сумма', 'Статус платежа']), {
    role: 'payments',
    fields: ['ref', 'start', 'date', 'amount', 'payStatus'],
  });
  assert.deepEqual(
    guess(['Дата', 'Клиент', 'Дата заключения договора', 'Срок рассрочки', 'Цена в рассрочку']).fields,
    ['skip', 'name', 'start', 'term', 'total']
  );
});
test('Excel · разные даты в одной книге не меняются при сверке и переносе', async () => {
  for (const format of ['xls', 'xlsx']) {
    const sheets = readWorkbook(
      book(
        [
          ['Тестовые договоры'],
          [
            'Номер договора',
            'Имя',
            'Товар',
            'Срок',
            'Закуп',
            'Цена рассрочки',
            'Дата оформления договора',
            'Дата первого платежа',
          ],
          ['001', 'Тест А', 'Стол', 6, 9000, 12000, '31.01.2024 23:58', ''],
          ['002', 'Тест Б', 'Кресло', 6, 9100, 12000, '29 февраля 2024 г.', '05.04.2024'],
          ['003', 'Тест В', 'Полка', 6, 9300, 12000, 45292, ''],
        ],
        format
      )
    );
    const result = await plan(sheets);
    assert.deepEqual(result.preview.issues, []);
    const rows = result.preview.rows;
    assert.deepEqual(
      rows.map((r) => [r.start, r.first]),
      [
        ['2024-01-31', '2024-02-29'],
        ['2024-02-29', '2024-04-05'],
        ['2024-01-01', '2024-02-01'],
      ]
    );
    const saved = result.records.filter((r) => r.type === 'sales');
    assert.deepEqual(
      saved.map((r) => r.data.startDate.slice(0, 10)),
      rows.map((r) => r.start)
    );
    assert.deepEqual(
      saved.map((r) => r.data.paymentPlan[0].date.slice(0, 10)),
      rows.map((r) => r.first)
    );
    assert.equal(result.preview.summary.remaining, 36000);
  }
});

test('Excel · две таблицы подряд, повтор заголовка, итоги и таблицы рядом', async () => {
  const headers = ['Договор №', 'Клиент', 'Телефон', 'Оформлен', 'Товар', 'Закуп', 'Цена рассрочки', 'Срок'];
  const row = ['1001', 'Тест А', '79000000011', '10.01.2024', 'Стол', 6000, 10000, 4];
  const second = ['1002', 'Тест Б', '79000000012', '13.02.2024', 'Стул', 3000, 5000, 2];
  const paid = ['Договор №', 'Дата оплаты', 'Сумма оплаты'];
  const receipt = ['1002', '15.03.2024', 1500];
  const s = readWorkbook(book([headers, row, ['Итого', 10000], headers, second, ['Назад'], paid, receipt]));
  assert.deepEqual(
    s.map((t) => t.role),
    ['sales', 'payments']
  );
  assert.deepEqual(
    s[0].rows.map((r) => r.line),
    [1, 2, 5]
  );
  const check = await plan(s);
  assert.deepEqual(check.preview.issues, []);
  assert.equal(check.preview.summary.remaining, 13500);
  const side = readWorkbook(
    book([
      [...headers, '', ...paid],
      [...second, '', ...receipt],
    ])
  );
  assert.deepEqual(
    side.map((t) => t.role),
    ['sales', 'payments']
  );
  assert.equal((await plan(side)).preview.summary.remaining, 3500);
});
test('Excel · объединённый заголовок, строки клиента и лист с индивидуальным графиком', async () => {
  const wb = XLSX.utils.book_new();
  const s = XLSX.utils.aoa_to_sheet([
    ['Клиент', 'Договор №', 'Дата оформления', 'Товар', 'Цена', null, 'Срок'],
    [null, null, null, null, 'закупа', 'рассрочки', null],
    ['Пример Тест', '01', '10.02.2024', 'Печь', 7000, 9000, 2],
    [null, '02', '10.03.2024', 'Телефон', 11000, 13000, 4],
  ]);
  s['!merges'] = ['A1:A2', 'B1:B2', 'C1:C2', 'D1:D2', 'E1:F1', 'G1:G2', 'A3:A4'].map(XLSX.utils.decode_range);
  XLSX.utils.book_append_sheet(wb, s, 'Договоры');
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Номер договора', 'Дата', 'Сумма'],
      ['01', '15.03.2024', 3000],
      ['01', '25.04.2024', 6000],
    ]),
    'График'
  );
  const tables = readWorkbook(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
  assert.deepEqual(
    tables.map((t) => t.role),
    ['sales', 'schedule']
  );
  assert.deepEqual(tables[0].fields, ['name', 'ref', 'start', 'product', 'purchase', 'total', 'term']);
  const p = await plan(tables);
  assert.deepEqual(p.preview.issues, []);
  assert.equal(p.preview.summary.customers, 1);
  assert.equal(p.preview.summary.payments, 0);
  assert.equal(p.preview.rows[0].firstAmount, 3000);
  assert.equal(p.preview.rows[0].lastAmount, 6000);
});
test('Excel · уточнение цены, исправления с предварительным просмотром и безопасный экспорт', async () => {
  const { questions, answer, bulkChanges, issueTable } = mod.exports;
  const sheets = readWorkbook(
    book([
      ['Клиент', 'Телефон', 'Товар', 'Дата оформления', 'Цена', 'Закуп', 'Срок', 'Статус', 'Инвестор'],
      ['Клиент Тест', '8 (900) 000-00-11', 'Кофеварка', '04/30/2024', 12000, 9000, 5, 'act', 'Иван'],
    ])
  );
  const before = JSON.stringify(sheets);
  const s = applyMapping(
    sheets,
    [{ role: 'sales', fields: ['skip', 'skip', 'skip', 'skip', 'total', 'skip', 'skip', 'skip', 'skip'] }],
    true
  );
  assert.equal(questions(s[0])[0].proposed, 'total');
  assert.equal(s[0].fields[4], 'skip');
  let current = [answer(s[0], 4, 'total')];
  for (const rule of [
    { kind: 'phones' },
    { kind: 'dates', target: 'mdy' },
    { kind: 'accounts', source: 'Иван', target: 'Основной' },
    { kind: 'statuses', source: 'act', target: 'Активный' },
  ]) {
    const result = bulkChanges(current, rule);
    assert.equal(result.count, 1);
    assert.equal(result.samples[0].line, 2);
    current = result.next;
  }
  assert.equal(JSON.stringify(sheets), before);
  assert.deepEqual(current[0].rows[1].values.slice(1, 9), [
    '+79000000011',
    'Кофеварка',
    '2024-04-30',
    12000,
    9000,
    5,
    'Активный',
    'Основной',
  ]);
  assert.deepEqual(questions(current[0]), []);
  const issues = issueTable(
    [{ ...s[0], name: '=имя' }],
    [{ sheet: 0, line: 2, message: 'Исправить дату' }],
    [{ sheet: 0, line: 3 }]
  );
  assert.equal(issues.length, 3);
  assert.equal(issues[1][0], '1');
  assert.doesNotMatch(JSON.stringify(issues), /900|Тест|кофеварка/i);
});
test('Excel · данные из названия листа только по явному выбору и без передачи агенту', async () => {
  const [sheet] = readWorkbook(
    book([
      ['Товар', 'Дата договора', 'Срок', 'Цена рассрочки', 'Закуп'],
      ['Телефон', '2024-01-15', 3, 3000, 2100],
    ])
  );
  assert.equal(buildRequest([sheet], options).rows[0].values.name, undefined);
  const withName = { ...sheet, fromTitle: 'name' };
  assert.equal(buildRequest([withName], options).rows[0].values.name, 'Секретное название');
  assert.doesNotMatch(JSON.stringify(structure([withName])), /Секретное/);
  assert.deepEqual(accountLabels([{ ...sheet, fromTitle: 'account' }]), ['Секретное название']);
});

test('Excel · скрытый лист, процент из ячейки, пустой разделитель и личные данные из выгрузки', async () => {
  const wb = XLSX.utils.book_new();
  const s = XLSX.utils.aoa_to_sheet([
    [
      'Клиент',
      'Телефон',
      '',
      'Товар',
      'Срок',
      'Оформлен',
      'Закуп',
      'Цена рассрочки',
      'Инвестор',
      'Процент инвестора',
    ],
    ['Клиент Тестовый', '79001234561', '', 'Стол', 3, '2024-01-03', 9000, 12000, 'Пример', 0.35],
  ]);
  s.J2.z = '0%';
  XLSX.utils.book_append_sheet(wb, s, 'Учет');
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Имя', 'Телефон'],
      ['Скрыто', '79000000011'],
    ]),
    'Архив'
  );
  XLSX.utils.book_set_sheet_visibility(wb, 1, 1);
  const parsed = readWorkbook(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
  assert.deepEqual(
    parsed.map((s) => s.role),
    ['sales', 'skip']
  );
  assert.equal(mod.exports.investorRates(parsed).get('Пример'), '35');
  assert.equal(buildRequest(parsed, options).rows.length, 1);
  const source = {
    id: 'a',
    name: 'Тестовый Клиент',
    phone: '79000000001',
    extraPhones: [{ phone: '79000000002' }, { phone: '79000000003' }],
    passportSeries: '0011',
    passportNumber: '012345',
    passportIssuedBy: 'Выдан',
    birthDate: '2001-02-18',
    notes: 'Заметка клиента',
  };
  const customers = unpack(buildCustomersExcel(XLSX, { customers: [source], sales: [], accounts: [] }));
  assert.doesNotMatch(JSON.stringify(structure(customers)), /7900|0011|012345|Тестовый|Выдан/u);
  const result = await plan(customers);
  assert.deepEqual(result.preview.issues, []);
  const c = result.records[0].data;
  for (const f of [
    'passportSeries',
    'passportNumber',
    'extraPhones',
    'passportIssuedBy',
    'birthDate',
    'notes',
  ])
    assert.deepEqual(c[f], source[f], f);
});
