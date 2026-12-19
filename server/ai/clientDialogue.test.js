const { test } = require('node:test');
const assert = require('node:assert/strict');
const { handle } = require('./clientDialogue');
const delivery = require('./contractDelivery');
const today = '2026-12-18';
const customer = { id: 'c', name: 'Магомед Тестов', phone: '+79001234567' };
const plan = (date, amount) => ({ date, amount, isPaid: false, isRealPayment: false });
const receipt = (id, date, amount) => ({ id, date, amount, isPaid: true, isRealPayment: true });
const sale = {
  id: 's',
  customerId: 'c',
  type: 'INSTALLMENT',
  status: 'ACTIVE',
  productName: 'Телефон',
  startDate: '2026-10-01',
  downPayment: 10000,
  totalAmount: 40000,
  remainingAmount: 26000,
  paymentPlan: [
    plan('2026-11-18', 10000),
    plan('2026-12-17T21:00:00Z', 10000),
    plan('2027-01-18', 10000),
    { ...receipt('p', '2026-11-19', 4000), actualDate: '2026-11-21T22:00:00Z' },
  ],
};
const second = {
  ...sale,
  id: 'b',
  productName: 'Ноутбук',
  startDate: '2026-09-01',
  remainingAmount: 3100,
  totalAmount: 3100,
  downPayment: 0,
  paymentPlan: [plan('2027-01-12', 3100)],
};
function conversation(items = [sale]) {
  let previous;
  const assistant = {
    customerOverview: async (owner, { query }, selected, opts) => {
      assert.equal(owner, 'me');
      assert.equal(opts.contactsOnly, true);
      const who = query === 'али' || selected === 'a' ? { id: 'a', name: 'Али' } : customer;
      const suggestions = query === 'могомед' ? [customer] : null;
      return JSON.stringify({ customers: suggestions ? [] : [who], suggestions });
    },
    listCommitments: async () => [],
  };
  const pool = {
    query: async (sql, [owner, client, types]) => {
      assert.match(sql, /user_id=\$1/);
      assert.equal(owner, 'me');
      assert.ok(types.includes('sales'));
      return { rows: items.filter((s) => s.customerId === client).map((data) => ({ type: 'sales', data })) };
    },
  };
  return async (text, options = {}) => {
    const result = await handle({
      text,
      userId: 'me',
      pool,
      assistant,
      today,
      previous,
      disabled: new Set(),
      ...options,
    });
    previous = { client: result?.clientContext, at: Date.now() };
    if (result) assert.ok(result.actions.every((a) => a.kind === 'choices'));
    return result;
  };
}
test('Долг, просрочка и ближайшая дата по Москве после частичной оплаты', async () => {
  const ask = conversation();
  const debt = await ask('Сколько должен Магомед?');
  assert.match(debt.reply, /26\s000 ₽ \| 6\s000 ₽/);
  assert.match((await ask('У него есть просрочка?')).reply, /6\s000 ₽/);
  const next = await ask('Когда следующий платёж?');
  assert.match(next.reply, /Сегодня · 10\s000 ₽ \| 6\s000 ₽/);
  assert.doesNotMatch(next.reply, /16\s000 ₽/);
  const partial = { ...sale, remainingAmount: 18000 };
  const paid = await conversation([partial])('Ближайший платёж у Магомеда');
  assert.match(paid.reply, /Сегодня · 8\s000 ₽ \| 0 ₽/);
  const past = await conversation([second])('Когда следующий платёж у Магомеда?', { today: '2027-02-02' });
  assert.match(past.reply, /Нет будущих платежей \| 3\s100 ₽/);
  const missing = await conversation([{ ...sale, paymentPlan: [] }])('Следующий платёж у Магомеда');
  assert.match(missing.reply, /Проверьте график/);
  assert.doesNotMatch(missing.reply, /Invalid Date|Просрочки нет/);
});
test('Уточнение по номеру строки использует прежний порядок и свежие суммы. Смена клиента сбрасывает договор', async () => {
  const items = structuredClone([
    sale,
    second,
    { ...second, id: 'ali', customerId: 'a', productName: 'Стол' },
  ]);
  const ask = conversation(items);
  const list = await ask('Какой остаток у Магомеда?');
  assert.match(list.reply, /2\. Ноутбук/);
  assert.match(list.reply, /29\s100 ₽/);
  items.unshift({ ...sale, id: 'new', productName: 'Часы', startDate: '2026-12-18' });
  items[2].remainingAmount = 1700;
  const two = await ask('А по второй?');
  assert.equal(two.clientContext.contractId, 'b');
  assert.match(two.reply, /1\s700 ₽/);
  assert.doesNotMatch(two.reply, /Часы|Телефон/);
  assert.match((await ask('А по первой рассрочке?')).reply, /Телефон/);
  const other = await ask('А у Али?');
  assert.match(other.reply, /Стол/);
  assert.doesNotMatch(other.reply, /Телефон|Часы|Ноутбук/);
  assert.equal(other.clientContext.contractId, null);
  await ask('Покажи рассрочки Магомеда');
  items.splice(1, 1);
  assert.match((await ask('По второй')).reply, /уже нет/);
});
test('История показывает только поступления по фактической дате и первый взнос, без выбора для исправления', async () => {
  const items = structuredClone([sale]);
  items[0].paymentPlan[0].isPaid = true;
  items[0].paymentPlan.push({ ...receipt('unpaid', today, 123), isPaid: false });
  const ask = conversation(items);
  const history = await ask('Покажи историю платежей Магомеда');
  assert.match(history.reply, /22\.11\.2026.*4\s000 ₽/);
  assert.match(history.reply, /первый взнос.*10\s000 ₽/);
  assert.match(history.reply, /Всего внесено 14\s000 ₽/);
  assert.doesNotMatch(history.reply, /19\.11\.2026|18\.11\.2026|123 ₽/);
  assert.equal(history.clientContext.selectedPayment, undefined);
  assert.equal(history.clientContext.payments, undefined);
  items[0].paymentPlan.splice(3, 1);
  assert.doesNotMatch((await ask('История оплат')).reply, /22\.11\.2026/);
  assert.match((await ask('Последний платёж')).reply, /первый взнос/);
});
test('Листание истории без повторов, при изменениях запрашивается свежая история', async () => {
  const items = structuredClone([sale]);
  for (let i = 1; i <= 9; i++) items[0].paymentPlan.push(receipt('row' + i, '2026-12-0' + i, 100 + i));
  const ask = conversation(items);
  const one = await ask('Покажи историю оплат Магомеда');
  assert.match(one.reply, /1–8 из 11/);
  assert.equal(one.actions[0].options[0].label, 'Ещё платежи');
  const two = await ask('Ещё платежи');
  assert.match(two.reply, /9–11 из 11/);
  assert.match(two.reply, /101 ₽/);
  assert.doesNotMatch(two.reply, /102 ₽/);
  await ask('История оплат');
  items[0].paymentPlan.pop();
  assert.match((await ask('Ещё платежи')).reply, /изменилась/);
});
test('Похожее имя требует выбора даже при одном кандидате. Намерение сохраняется', async () => {
  const ask = conversation();
  const choice = await ask('Когда следующий платеж у Могомед?');
  assert.match(choice.reply, /Точного совпадения нет/);
  assert.doesNotMatch(JSON.stringify(choice), /7900123|Телефон|₽/);
  assert.match((await ask(choice.actions[0].options[0].label)).reply, /Ближайший платёж/);
});
test('Соседние запросы не подменяются сводкой клиента. Без актуального контекста нет чтения', async () => {
  for (const text of [
    'Сколько должен я?',
    'Долг клиентов',
    'Сколько должны клиенты?',
    'Покажи платежи за месяц',
    'Платежи сегодня',
    'Остаток на счёте',
    'Остаток по счёту',
    'Сколько он заплатил за ноябрь?',
    'Когда следующий платёж по договору №2?',
    'Покажи договоры за год',
    'Запиши платёж 500',
    'Сколько должен Али и отправь договор',
    'Покажи просрочку на сегодня',
  ]) {
    assert.equal(
      await handle({
        text,
        previous: { client: { customerId: 'c', view: 'list' }, at: Date.now() },
        disabled: new Set(),
      }),
      null,
      text
    );
  }
  for (const at of [undefined, Date.now() + 5000, Date.now() - 31 * 60000]) {
    assert.match(
      (
        await handle({
          text: 'А сколько он должен?',
          previous: { client: { customerId: 'c' }, at },
          disabled: new Set(),
        })
      ).reply,
      /Уточните клиента/
    );
  }
  const ask = conversation();
  assert.match(
    (await ask('Долг Магомеда', { disabled: new Set(['customer_overview']) })).reply,
    /недоступна/
  );
  assert.match((await ask('Платежи Магомеда', { disabled: new Set(['list_payments']) })).reply, /недоступна/);
});
test('Повторный статус не продлевает срок отправки и не принимает вопросы за имя получателя', async () => {
  const previousTurn = {
    at: Date.now(),
    documentStatus: { at: Date.now() - 11 * 60000, actionId: 'old', saleId: 's' },
    contractStatus: { status: 'done', result: { ok: true } },
  };
  const expired = await delivery.handle({ text: 'Отправил?', previousTurn });
  assert.match(expired.reply, /истёк/);
  assert.deepEqual(expired.actions, []);
  for (const text of ['Последний платёж', 'Как дела?', 'Сколько он должен?', 'Покажи платежи', 'Да']) {
    assert.equal(
      await delivery.handle({ text, previousTurn: { at: Date.now(), document: { kind: 'name' } } }),
      null
    );
  }
});

test('Естественный порядок слов и уточнения не подменяют клиента словами «ещё» и «уже»', async () => {
  const { readQuestion } = require('./clientQuestions');
  for (const [text, key, query] of [
    ['какой у магомеда долг', 'balance', 'магомеда'],
    ['сколько али должен', 'balance', 'али'],
    ['сколько он еще должен', 'balance'],
    ['сколько еще должен', 'balance'],
    ['сколько у него осталось', 'balance'],
    ['сколько уже выплатил', 'paid'],
    ['у нее есть просрочка', 'overdue'],
    ['когда у магомеда следующий платеж', 'next', 'магомеда'],
    ['когда у нее ближайший платеж', 'next'],
    ['у магомеда какой остаток', 'balance', 'магомеда'],
    ['история оплат у клиента али', 'history', 'али'],
  ]) {
    const result = readQuestion(text);
    assert.equal(result?.action, key, text);
    assert.equal(result.query, query, text);
  }
  assert.equal(readQuestion('сколько осталось по второй рассрочке', { contracts: ['a', 'b'] }).index, 1);
  assert.equal(readQuestion('платежи 2026-12-01'), null);
});
test('Платежи в один день по двум договорам суммируются без просрочки и погашенных договоров', async () => {
  const items = [
    sale,
    { ...second, paymentPlan: [plan(today, 3100)] },
    { ...second, id: 'paid', status: 'COMPLETED', remainingAmount: 0 },
    { ...second, id: 'draft', status: 'DRAFT', productName: 'Неподписанный черновик' },
  ];
  const ask = conversation(items);
  const r = await ask('Когда у Магомеда следующий платёж?');
  assert.match(r.reply, /Ближайшая дата — 18\.12\.2026 · 13\s100 ₽/);
  assert.match(r.reply, /Уже просрочено 6\s000 ₽/);
  assert.doesNotMatch(r.reply, /19\s100 ₽|черновик/);
  const selected = await ask('Когда следующий платёж по второй рассрочке?');
  assert.equal(selected.clientContext.contractId, 'b');
  assert.match(selected.reply, /3\s100 ₽/);
  assert.doesNotMatch(selected.reply, /Телефон|13\s100 ₽/);
});

test('Вопрос о договоре без журнала или из другой карточки не подтверждает отправку', async () => {
  const missing = await delivery.handle({ text: 'Ты отправил договор?' });
  assert.match(missing.reply, /не удалось подтвердить/);
  const previousTurn = {
    at: Date.now(),
    client: { customerId: 'c', contractId: 's' },
    documentStatus: { at: Date.now(), actionId: 'ok', saleId: 's' },
    contractStatus: { status: 'done', result: { ok: true } },
  };
  const result = await delivery.handle({
    text: 'Договор ушёл?',
    previousTurn,
    screen: { kind: 'sales', id: 'other', customerId: 'c' },
  });
  assert.match(result.reply, /не относится/);
  assert.deepEqual(result.actions, []);
  assert.equal(result.clientContext, undefined);
});

test('Кнопка выбора рассрочки сохраняет вопрос, ответ ограничен выбранным договором', async () => {
  const ask = conversation([sale, second]);
  const history = await ask('История оплат Магомеда');
  const choose = history.actions[0].options.find((o) => o.label === 'Выбрать рассрочку');
  const options = await ask(choose.label);
  const item = options.actions[0].options.find((o) => o.description.includes('Ноутбук'));
  const result = await ask(item.label);
  assert.equal(result.clientContext.view, 'history');
  assert.equal(result.clientContext.contractId, 'b');
  assert.match(result.reply, /Поступлений ещё не было/);
  assert.doesNotMatch(result.reply, /Телефон|4\s000/);
  assert.equal(result.actions[0].options[0].label, 'Все рассрочки');
  assert.match((await ask('Все рассрочки')).reply, /Телефон/);
});

test('После сводки возвращаемся к выбранному договору и только явно расширяем до всех', async () => {
  const ask = conversation([sale,second]);
  await ask('Какой остаток у Магомеда?');
  const selected = await ask('А по второй?');
  const earlierClient = {at:Date.now(),client:selected.clientContext};
  const again = await ask('А по нему сколько осталось?',{previous:{earlierClient}});
  assert.equal(again.clientContext.contractId, 'b');
  assert.match(again.reply,/3\s100 ₽/);
  assert.doesNotMatch(again.reply,/Телефон/);
  assert.match((await ask('У него мел ахча осталось гойта')).reply,/3\s100 ₽/);
  const all = await ask('А остаток по всем его договорам?');
  assert.equal(all.clientContext.contractId,null);
  assert.match(all.reply,/29\s100 ₽/);
  const screen = await ask('Остаток по всем его договорам',{scope:{customerId:'c',contractId:'b'}});
  assert.match(screen.reply,/Открыт один договор/);
  const stale = await ask('А по нему сколько осталось?',{previous:{earlierClient:{...earlierClient,at:0}}});
  assert.doesNotMatch(stale.reply,/₽|Магомед/);
});
