const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readQuestion } = require('./clientQuestions');
const lang = require('./language');
const { edit, apply } = require('./draftChanges');
const payments = require('./paymentTask');
const { dayIntent, dayText } = require('./dayReply');
const { calendarIntent, calendarData, present } = require('./calendarReply');

test('Устные формулировки, опечатки и смешанный язык только для чтения', () => {
  for (const [text, action, query] of [
    ['Мага скок дожен?', 'balance', 'мага'],
    ['Хасиев чё там по оплатам', 'history', 'хасиев'],
    ['Подскажи, сколко должен Магомед?', 'balance', 'магомед'],
    ['Суна долг Магомеда гойта', 'balance', 'магомеда'],
    ['Суна х1инца платежаш Магомеда гойта', 'history', 'магомеда'],
    ['А у него когда платёж?', 'next'],
    ['Чё по оплатам у Али?', 'history', 'али'],
    ['Скока он оплатил?', 'paid'],
    ['Что он обещал по оплате?', 'promise'],
  ]) {
    const r = readQuestion(text);
    assert.equal(r?.action, action, text);
    assert.equal(r.query, query, text);
  }
  for (const [text, result] of [
    ['Суна х1инца тахана платежаш гойта', 'платежи сегодня'],
    ['Суна селхана платежаш гойта', 'поступления вчера'],
    ['Суна хӀинца кхана прибыль гойта', 'ожидаемая прибыль завтра'],
    ['Суна сан де гойта', 'мой день'],
    ['Суна долгаш гойта', 'покажи должников'],
  ])
    assert.equal(lang.readQuestion(text), result);
  for (const text of [
    'Магомед ма запиши платеж 10 тысяч',
    'Долг Али и удали',
    'Долг Али или Магомеда',
    'Платежи за месяц',
    'Тахана ца оплатил 5000',
  ]) {
    assert.equal(readQuestion(text), null, text);
    assert.equal(lang.readQuestion(text), text);
  }
  assert.match(lang.clarify('Суна ца оплатил 5000'), /Ничего не записал/);
  assert.match(lang.clarify('Магомед оплатил ши эзар'), /2\s000.*цифрами/);
});

test('Исправляем только указанные поля, не меняем единицы и не заменяем клиента', () => {
  const old = {
    customerId: 'c',
    accountId: 'a',
    months: 6,
    buyPrice: 80000,
    totalPrice: 90000,
    downPayment: 0,
    productName: 'Товар',
  };
  const next = apply(old, edit('Поставь срок 8 месяцев и наценку 20%').values);
  assert.equal(next.totalPrice, undefined);
  assert.deepEqual({ ...next, totalPrice: 90000 }, { ...old, months: 8, markupPercent: 20 });
  assert.deepEqual(edit('Нет, закуп 45 тысяч, а продажа 60 тысяч').values, {
    buyPrice: 45000,
    totalPrice: 60000,
  });
  assert.deepEqual(edit('Взнос 2,5 тыс., срок 12 мес.').values, { downPayment: 2500, months: 12 });
  assert.deepEqual(edit('Цена закупа 45 000, цена в рассрочку 60 000').values, {
    buyPrice: 45000,
    totalPrice: 60000,
  });
  assert.deepEqual(edit('Цена продажи 60 000, без первого взноса').values, {
    totalPrice: 60000,
    downPayment: 0,
  });
  assert.equal(edit('Закуп 10000 и отправь договор'), null);
  assert.ok(edit('Закуп 45').error);
  assert.ok(edit('Срок 4%').error);
  assert.ok(edit('Срок 12 месяцев и срок 8 месяцев').error);
  assert.ok(edit('Продажа 90 тысяч и наценка 5%').error);
});

test('Связь чека только с тем же платежом и явные суммы', () => {
  assert.deepEqual(payments.intent('Амина внесла 10,5 тысяч, отправь ей чек и покажи остаток долга'), {
    query: 'амина',
    amount: 10500,
  });
  assert.deepEqual(payments.statedPayment('Амина оплатила 10 500 ₽ по телефону и отправь чек'), {
    words: ['амина'],
    amount: 10500,
  });
  for (const text of [
    'Али не оплатил 10 тысяч, отправь чек',
    'Если Али оплатил 3000, отправь чек',
    'Али оплатил 0, отправь чек',
    'Магомед ма внес 500, отправь чек',
  ])
    assert.equal(payments.intent(text)?.blocked, true, text);
  assert.deepEqual(payments.intent('Магомед тахана внёс 3000, отправь чек'), {
    query: 'магомед',
    amount: 3000,
  });
  const a = { tool: 'create_payment', contractId: 'a', kind: 'confirm' };
  assert.equal(payments.matchingPayment([a], 'a'), a);
  assert.equal(payments.matchingPayment([a], 'b'), undefined);
  assert.equal(payments.matchingPayment([{ ...a, kind: 'done', ok: false }], 'a'), undefined);
});

test('30 дней включают сегодня и границу диапазона, без старой просрочки или закрытых договоров', async () => {
  const today = '2026-12-18';
  const request = calendarIntent('Сколько денег освободится через 30 дней?', {}, today);
  assert.equal(request.to, '2027-01-16');
  const sale = {
    id: 's',
    type: 'INSTALLMENT',
    status: 'ACTIVE',
    customerId: 'c',
    productName: 'Телефон',
    accountId: 'a',
    totalAmount: 10000,
    remainingAmount: 10000,
    buyPrice: 8000,
    downPayment: 0,
    startDate: '2026-11-01',
    paymentPlan: ['2026-12-17', today, '2027-01-16', '2027-01-17'].map((date) => ({
      date,
      amount: 2500,
      isPaid: false,
      isRealPayment: false,
    })),
  };
  const data = {
    today,
    customers: [{ id: 'c', name: 'Клиент' }],
    investors: [],
    settings: [],
    sales: [sale, { ...sale, id: 'other', productName: 'Закрытый', status: 'CLOSED', remainingAmount: 0 }],
  };
  const result = await calendarData({ ...data, rawSales: data.sales }, request);
  assert.equal(result.total, 5000);
  assert.equal(result.profit, 1000);
  assert.match(present(result, request, 'Все счета'), /Возврат капитала\s*\|\s*4\s000 ₽/);
  const due = calendarIntent('Кто сегодня так и не оплатил?', {}, today);
  assert.equal((await calendarData({ ...data, rawSales: data.sales }, due)).total, 2500);
  const rows = dayText(data, dayIntent('Какие договоры требуют моего внимания?', {}));
  assert.match(rows, /Телефон.*Просрочка 1 дн.*Платёж сегодня.*5\s000 ₽/);
  assert.doesNotMatch(rows, /Закрытый/);
});
