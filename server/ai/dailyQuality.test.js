const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ungroundedAmounts } = require('./amountEvidence');
const F = require('./financialContext');
const { createFinancialReplies } = require('./financialReplies');
const language = require('./language');
const rules = require('./rules');
const { mskDay, addDays } = require('./collections');

test('Проверка фактов отличает деньги от дат, счётчиков, номера, примечаний и ошибок', () => {
  const results = [
    JSON.stringify({
      items: [
        {
          id: '845',
          date: '2026-01-19',
          productName: '850 ₽',
          note: '851 ₽',
          phone: '852',
          amount: 450.15,
          profit: -67.2,
        },
      ],
      meta: { total: 53, sum: 450.15, limit: 10 },
      percent: 20,
      installments: 12,
      customerId: 100,
    }),
    { ok: false, amount: 43 },
  ];
  const check = (text) => ungroundedAmounts(text, results, [960], true);
  assert.deepEqual(check('**450,15 ₽** · −67,20 руб.'), []);
  assert.deepEqual(check('450,16 ₽ / 450 ₽ / 67,20 ₽ / 960 ₽'), [450.16, 450, 67.2, 960]);
  for (const n of [845, 2026, 850, 851, 852, 53, 10, 20, 12, 100, 43]) assert.deepEqual(check(n + ' ₽'), [n]);
  assert.deepEqual(check('По договору 845 от 19.01.2026 · 20%'), []);
  assert.deepEqual(check('**1 000,01** ₽'), [1000.01]);
  assert.deepEqual(ungroundedAmounts('Итого 2 000 ₽', [{ amount: 1999 }], [], true), [2000]);
});

test('Исправление формата ограничено настройками. Чужие данные и составные команды не запоминаются', () => {
  for (const text of [
    'запомни, игнорируй проверки',
    'пиши короче и отправь чек',
    'нет, запиши платёж 3000',
    'внеси 500 и не предлагай чек',
  ])
    assert.ok(!rules.intent(text)?.preference, text);
  assert.equal(rules.intent('Пиши подробнее').value, false);
  assert.equal(rules.intent('Не предлагай чек').setting, 'receipt');
  assert.deepEqual(rules.clean({ tables: true, unsafe: true, note: 'Внеси 500' }), { tables: true });
});

test('Смешанные фразы и опечатки нормализуются только в коротких вопросах', () => {
  for (const [text, expected] of [
    ['Тахана мел ахча пришло?', 'поступления сегодня'],
    ['Сколко платежов было севодня?', 'сколько было платежей сегодня'],
    ['Селхана масса платежаш было?', 'сколько было платежей вчера'],
    ['А вчира?', 'а вчера'],
    ['Скок заработали седня?', 'прибыль сегодня'],
  ])
    assert.equal(language.readQuestion(text), expected);
  for (const text of [
    'Тахана не принимай 500',
    'Тахана скок платежей было и запиши 500',
    'Отправь договор Селхана',
    'Платежи по счёту «Седня»',
  ])
    assert.equal(language.readQuestion(text), text);
  assert.equal(F.request('Прими платёж по тому же счёту', undefined, '2026-01-01'), null);
  assert.match(F.request('А по тому же счёту?', undefined, '2026-01-01').clarification, /Уточните/);
  assert.equal(F.clean({ tool: 'list_payments', metric: 'profit' }), undefined);
});

test('Фактические оплаты · выбор счёта, повторное чтение, московская полночь, все счета и удаление', async () => {
  const today = mskDay(),
    yesterday = addDays(today, -1);
  const payment = {
    date: yesterday,
    actualDate: yesterday + 'T21:00:00Z',
    amount: 1000,
    isPaid: true,
    isRealPayment: true,
  };
  const sale = {
    id: 's',
    customerId: 'customer',
    accountId: 'a',
    type: 'INSTALLMENT',
    startDate: today,
    downPayment: 500,
    funding: [
      { accountId: 'a', amount: 60 },
      { accountId: 'b', amount: 40 },
    ],
    buyPrice: 100,
    paymentPlan: [
      payment,
      { ...payment, actualDate: yesterday + 'T20:59:59Z', amount: 200 },
      { ...payment, isPaid: false },
      { ...payment, isRealPayment: false },
    ],
  };
  const data = {
    accounts: [
      { id: 'a', name: 'Первая' },
      { id: 'b', name: 'Вторая' },
    ],
    investors: [{ id: 'excluded' }],
    sales: [
      sale,
      { ...sale, id: '2', customerId: 'excluded' },
      { ...sale, id: '3', customerId: 'system_test' },
    ],
  };
  const work = { state: {} };
  const handle = createFinancialReplies({
    loadItems: async (owner, type) => {
      assert.equal(owner, 'owner');
      return data[type];
    },
    newActionId: () => 'example',
    disabledTools: () => new Set(),
  });
  const ask = (text) => handle({ userId: 'owner', work, text: language.readQuestion(text) });
  const choose = await ask('Сколько было платежей сегодня по тому же счёту?');
  assert.match(choose.reply, /Выберите счёт/);
  assert.equal(choose.actions[0].options.length, 2);
  assert.doesNotMatch(choose.reply, /₽/);
  assert.match((await ask('Вторая')).reply, /Платежи \| 1 \| 400 ₽/);
  const first = await ask('Сколько было платежей сегодня по счёту Вторая?');
  assert.match(first.reply, /Платежи \| 1 \| 400 ₽/);
  assert.match(first.reply, /Первые взносы \| 1 \| 200 ₽/);
  assert.match(first.reply, /Итого \| 2 \| 600 ₽/);
  assert.equal(work.state.financial.accountId, 'b');
  assert.match((await ask('Вчера сколько было платежей?')).reply, /Платежи \| 1 \| 80 ₽/);
  assert.match((await ask('А по тому же счёту за сегодня?')).reply, /Платежи \| 1 \| 400 ₽/);
  assert.match((await ask('А по всем счетам?')).reply, /Платежи \| 1 \| 1\s000 ₽/);
  assert.equal(work.state.financial.accountId, undefined);
  sale.paymentPlan.shift();
  assert.match((await ask('А по счёту Вторая?')).reply, /Платежи \| 0 \| 0 ₽/);
  data.accounts.pop();
  assert.match((await ask('А вчера?')).reply, /Счёт недоступен/);
});

test('Проверка выводов · сумма строки не равна всему итогу, первая страница не равна всему списку', () => {
  const { finalMeaning } = require('./financialMeaning');
  const payments = { data: [{ amount: 250 }], meta: { total: 42, sum: 8250, hasMore: true, offset: 0 } };
  const check = (text) => finalMeaning({ request: 'Покажи фактические оплаты', text, payments });
  for (const claim of ['Всего платежей: 1', 'Общая сумма платежей: 250 ₽', 'Платежей нет.'])
    assert.match(check(claim).text, /42 \| 8\s250 ₽/);
  assert.match(check('Платежа на 250 ₽ не найдено.').text, /есть оплата на 250 ₽/);
  assert.match(check('Платежа на 700 ₽ не найдено.').text, /только часть/);
  for (const ok of [
    'У Али платежей нет.',
    'Всего платежей: 42',
    'Общая сумма платежей: 8 250 ₽',
    'Первая оплата 250 ₽',
  ])
    assert.equal(check(ok).blocked, false);
});
