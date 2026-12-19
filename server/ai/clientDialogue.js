// Короткие уточнения только в пределах текущей серверной ветки.
// Кнопки передают номера строк. Принадлежность каждой записи перепроверяется.
const { randomUUID } = require('node:crypto');
const { money, table } = require('./reportTables');
const { mskDay, openRows, promiseStatus } = require('./collections');
const { hash } = require('./canonical');
const { turnContext } = require('./conversations');
const { collectionPayments } = require('../../shared/collections');
const { readQuestion, isView } = require('./clientQuestions');
const { safe, date, balances, history: paymentHistory } = require('./clientPaymentViews');
const time = (p) => Date.parse(p.actualDate || p.date);
const choices = (items) =>
  items.length
    ? [
        {
          kind: 'choices',
          id: 'act_' + randomUUID(),
          title: 'Уточнить',
          options: items.map((x) => (typeof x === 'string' ? { label: x } : x)),
        },
      ]
    : [];
const commands = [
  [
    'draft',
    /^(?:подготовь|составь|напиши) (?:(?:ему|ей|клиенту) )?(?:сообщение|текст напоминания|напоминание)(?: об оплате)?$/,
  ],
  ['payments', /^выбрать платеж$/],
  ['choose', /^выбрать рассрочку$/],
  ['more', /^(?:еще платежи|еще оплаты)$/],
];
const labels = {
  balance: 'Остаток долга',
  next: 'Следующий платёж',
  history: 'История оплат',
  promise: 'Обещания клиента',
  draft: 'Подготовь сообщение',
  payments: 'Выбрать платёж',
};
const help = () => ({ reply: 'Уточните клиента по имени или откройте его карточку.', actions: [] });
const stale = () => ({
  reply: 'Этой рассрочки уже нет в списке. Запросите рассрочки клиента заново.',
  actions: [],
});
async function handle({ pool, assistant, userId, text, previous, disabled, scope, today = mskDay() }) {
  let q = text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '')
    .replace(/^а[, ]+/, '');
  const resume=q.match(/^(?:вернемся к клиенту|вернись к клиенту|по тому же клиенту|по этому же клиенту|по этому клиенту|по той же клиентке)(?:[, ]+(.+))?$/);
  if (!scope && (!previous?.client || resume)) {
    const follow=resume?.[1] || (resume?'его рассрочки':q);
    const question=readQuestion(follow,previous?.earlierClient?.client);
    if(resume || (previous?.earlierClient && /(?:^| )(?:он|она|него|нее|ему|ей|его|ее|нему|ней|по этому договору|по этой рассрочке)(?: |$)/.test(follow))){
      if(!question || question.query)return resume?help():null;
      if(!previous?.client)previous=previous?.earlierClient;
      q=follow;
    }
  }
  const fresh =
    Number.isFinite(previous?.at) &&
    previous.at <= Date.now() + 1000 &&
    Date.now() - previous.at < 30 * 60000;
  const prior = previous?.client;
  const onScreen =
    scope &&
    fresh &&
    prior?.customerId === scope.customerId &&
    (scope.contractId ? prior.contractId === scope.contractId : prior.screenCustomer === scope.customerId);
  const prev = scope ? (onScreen ? prior : scope) : prior;
  const read = readQuestion(q, prev);
  if(scope?.contractId && read?.allContracts)
    return {reply:'Открыт один договор. Сбросьте выбор, чтобы посмотреть все рассрочки клиента.',actions:[]};
  const pick = q.match(/^(клиент|рассрочка|платеж) №(\d{1,3})$/);
  const start = read?.query;
  let action = read?.action || commands.find(([, re]) => re.test(q))?.[0];
  if (
    scope &&
    (start ||
      pick ||
      (!read && action !== 'more') ||
      (scope.contractId && (read?.index !== undefined || action === 'list')))
  )
    return null;
  if (!start && !pick && !(action && prev)) {
    if (read && !previous && /(?:^| )(?:он|она|него|нее|ему|ей|его|ее|нему|ней|по этому договору|по этой рассрочке)(?: |$)/.test(q)) return help();
    return null;
  }
  if (disabled.has('customer_overview'))
    return { reply: 'Карточка клиента временно недоступна.', actions: [] };
  if (!scope && (!start || read?.followUp) && (!prev || !fresh)) return help();
  const response = (reply, ctx, items = []) => {
    const ref = previous?.documentStatus;
    const sameDocument =
      ref &&
      !start &&
      fresh &&
      prior?.customerId === ctx.customerId &&
      prior.contractId === ref.saleId &&
      ctx.contractId === ref.saleId &&
      isView(ctx.view) &&
      Date.now() - ref.at < 10 * 60000;
    return {
      reply,
      clientContext: ctx,
      actions: choices(items),
      ...(sameDocument ? { documentStatusContext: ref } : {}),
      ...(!start && fresh && isView(ctx.view) && previous?.paymentTask?.saleId===ctx.contractId &&
        previous?.paymentTask?.customerId===ctx.customerId ? {paymentTask:previous.paymentTask}:{}),
    };
  };
  const idx = Number(pick?.[2]) - 1;
  let id = start ? null : prev.customerId;
  if (pick?.[1] === 'клиент') {
    id = prev.people?.[idx];
    action = isView(prev.view) ? prev.view : 'list';
  }
  if (!start && !id) return help();
  if (pick?.[1] === 'рассрочка') action = prev.action;
  if (disabled.has('list_payments') && ['last', 'history', 'more', 'payments'].includes(action))
    return { reply: 'История платежей временно недоступна.', actions: [] };
  const found = JSON.parse(
    await assistant.customerOverview(userId, { query: start || '' }, id, { contactsOnly: true })
  );
  const similar = !found.customers?.length && start && found.suggestions?.length;
  const people = similar ? found.suggestions : found.customers;
  const current = turnContext.getStore();
  const focus = async (customers, contracts = []) => {
    if (!scope && current?.userId === userId)
      await assistant.setClientFocus(userId, current.threadId, { customers, contracts });
  };
  if (!people?.length) {
    await focus([]);
    return { reply: 'Клиент не найден. Уточните имя или телефон.', actions: [] };
  }
  if (similar || people.length > 1) {
    const ids = people.map((c) => c.id);
    await focus(similar ? [] : ids);
    return response(
      similar
        ? 'Точного совпадения нет. Это кто-то из этих клиентов?'
        : 'Уточните клиента по имени и последним цифрам телефона.',
      { people: ids, view: action },
      people.map((c, i) => ({
        label: 'Клиент №' + (i + 1),
        description: safe(c.name) + (c.phone ? ' · …' + String(c.phone).replace(/\D/g, '').slice(-4) : ''),
      }))
    );
  }
  const person = people[0];
  if (!person.id || (id && person.id !== id)) return help();
  id = person.id;
  const records = (
    await pool.query(
      "SELECT type,data FROM data_items WHERE user_id=$1 AND type=ANY($3::text[]) AND data->>'customerId'=$2 AND id=data->>'id'",
      [userId, id, action === 'promise' ? ['sales', 'customerRecords'] : ['sales']]
    )
  ).rows;
  const data = (kind) => records.filter((x) => x.type === kind).map((x) => x.data);
  const all = data('sales')
    .filter((s) => s.type === 'INSTALLMENT' && ['ACTIVE', 'COMPLETED'].includes(s.status))
    .sort((a, b) => Date.parse(b.startDate) - Date.parse(a.startDate) || a.id.localeCompare(b.id));
  // Порядковый номер относится только к показанному списку. После изменения
  // порядка в базе нельзя переключаться на новую строку с тем же номером.
  const index = read?.index ?? (pick?.[1] === 'рассрочка' ? idx : undefined);
  let contract = start || action === 'list' || read?.allContracts ? null : prev.contractId;
  if (index !== undefined) {
    contract = prev.contracts?.[index];
    if (!contract || !action) return stale();
  }
  const matched = all.find((s) => s.id === contract);
  if (contract && !matched) {
    await focus([id]);
    return stale();
  }
  if (!all.length) {
    await focus([id]);
    return response(safe(person.name) + ' · рассрочек нет.', { customerId: id });
  }
  const sales = matched ? [matched] : all;
  const ctx = { customerId: id, contractId: contract };
  if (scope && !scope.contractId) ctx.screenCustomer = scope.customerId;
  if (action === 'more' && !prev.historyPage)
    return response('Запросите историю оплат заново.', ctx, ['История оплат']);
  const page = action === 'more' ? prev.historyPage : null;
  if (page) action = 'history';
  if (isView(action)) {
    ctx.view = action;
    if (!start && prev.contracts && !prev.action && !prev.people) ctx.contracts = prev.contracts;
    if (matched && prev.contracts) ctx.contracts = prev.contracts;
    if (!matched && ['balance', 'overdue', 'next', 'paid', 'list'].includes(action))
      ctx.contracts = sales.map((s) => s.id);
  }
  const title = '### ' + safe(person.name) + (matched ? ' · ' + safe(matched.productName) : '');
  const links = ['balance', 'next', 'history', action === 'history' ? 'payments' : 'promise', 'draft'];
  const buttons = links
    .filter(
      (key) =>
        !(scope && ['draft', 'payments'].includes(key)) &&
        key !== action &&
        !(key === 'payments' && disabled.has('correct_payment')) &&
        !(key === 'history' && disabled.has('list_payments'))
    )
    .map((key) => labels[key]);
  if (contract && !scope?.contractId) buttons.unshift('Все рассрочки');
  if (!scope && !contract && sales.length > 1 && isView(action)) buttons.unshift('Выбрать рассрочку');
  await focus(
    [id],
    sales.map((s) => s.id)
  );
  const product = (s) => safe(s.productName || 'Рассрочка') + ' · ' + date(s.startDate);
  const rowLabel = (s, i) => (sales.length > 1 ? i + 1 + '. ' : '') + product(s);
  const selection = (list, task) =>
    response(
      'Выберите рассрочку для клиента «' + safe(person.name) + '».',
      { ...ctx, contracts: list.map((s) => s.id), action: task, ...(isView(task) ? { view: task } : {}) },
      list.map((s, i) => ({
        label: 'Рассрочка №' + (i + 1),
        description: product(s) + ' · ' + money(Number(s.remainingAmount)),
      }))
    );
  if (action === 'choose') return selection(all, isView(prev.view) ? prev.view : 'list');
  if (pick?.[1] === 'платеж') {
    const target = prev.payments?.[idx],
      sale = sales.find((s) => s.id === target?.contractId);
    if (!sale || hash(sale) !== target.version)
      return response('Платёж изменился. Обновите список.', ctx, ['Выбрать платёж']);
    return response(
      title +
        '\n\n' +
        product(sale) +
        ' · платёж ' +
        money(target.before) +
        ' от ' +
        date(target.date) +
        '. Напишите «Исправь платёж на …» и укажите новую сумму.',
      { ...ctx, contractId: sale.id, selectedPayment: target },
      ['Выбрать платёж']
    );
  }
  if (action === 'payments') {
    if (disabled.has('correct_payment')) return response('Исправление платежей временно недоступно.', ctx);
    if (sales.length > 1) return selection(sales, action);
    const s = sales[0],
      version = hash(s);
    const payments = (s.paymentPlan || [])
      .filter((p) => p.isRealPayment === true && p.isPaid && p.id)
      .sort((a, b) => time(b) - time(a))
      .slice(0, 10)
      .map((p) => ({
        paymentId: p.id,
        contractId: s.id,
        customerId: id,
        before: Number(p.amount),
        date: p.actualDate || p.date,
        version,
      }));
    if (!payments.length)
      return response('Нет проведённых платежей для исправления.', ctx, ['Все рассрочки']);
    return response(
      title + '\n\nВыберите один из последних платежей.',
      { ...ctx, payments },
      payments.map((p, i) => ({
        label: 'Платёж №' + (i + 1),
        description: date(p.date) + ' · ' + money(p.before),
      }))
    );
  }
  if (action === 'draft') {
    if (prev.contracts && !prev.people) ctx.contracts=prev.contracts;
    const active = sales.filter((s) => s.status === 'ACTIVE' && s.remainingAmount > 0);
    if (!active.length) return response('По выбранным договорам долга нет.', ctx, ['Все рассрочки']);
    if (active.length > 1) return selection(active, action);
    const s = active[0],
      rows = openRows(s),
      due = rows.filter((r) => r.day <= today);
    const n = due.length ? due.reduce((sum, r) => sum + r.open, 0) : rows[0]?.open;
    if (!n) return response('Проверьте график в договоре.', ctx);
    const draft =
      'Здравствуйте! По рассрочке «' +
      safe(s.productName) +
      '» ' +
      (due.length ? 'к оплате ' : 'ближайший платёж ' + date(rows[0].day) + ' — ') +
      money(Math.min(n, s.remainingAmount)) +
      '. Подскажите, когда вам удобно внести оплату?';
    return response(
      '### Черновик сообщения\n\n' + draft + '\n\nСообщение не отправлено.',
      { ...ctx, contractId: s.id },
      ['Все рассрочки']
    );
  }
  if (action === 'promise') {
    const history = data('customerRecords');
    const promises = await assistant.listCommitments(userId, history);
    const rows = [];
    for (const s of sales) {
      const p = promises.find((p) => p.sale_id === s.id && (!p.customer_id || p.customer_id === id));
      if (!p) continue;
      const result = promiseStatus(p, s, today);
      rows.push([
        safe(s.productName),
        money(Number(p.amount)) + ' до ' + date(p.due_date),
        { kept: 'Выполнено', broken: 'Срок прошёл', pending: 'Ожидается' }[result.status],
      ]);
    }
    return response(
      title +
        '\n\n' +
        (rows.length
          ? table(['Товар', 'Обещание', 'Статус'], rows)
          : 'Записанных обещаний по этим рассрочкам нет.'),
      ctx,
      buttons
    );
  }
  if (['balance', 'overdue', 'next'].includes(action)) {
    return response(title + '\n\n' + balances(sales, action, today, rowLabel), ctx, buttons);
  }
  if (action === 'last' || action === 'history') {
    const view = paymentHistory(sales, action, page);
    if (view.next) {
      ctx.historyPage = view.next;
      buttons.unshift('Ещё платежи');
    }
    return response(title + '\n\n' + view.text, ctx, view.changed ? ['История оплат'] : buttons);
  }
  const rows = sales.map((s, i) => [
    rowLabel(s, i),
    collectionPayments(s, false).reduce((sum, p) => sum + p.amount, 0),
    Number(s.remainingAmount),
  ]);
  if (rows.length > 1)
    rows.push(['Итого', rows.reduce((n, x) => n + x[1], 0), rows.reduce((n, x) => n + x[2], 0)]);
  return response(
    [
      title,
      table(
        ['Рассрочка', 'Внесено', 'Остаток'],
        rows.map(([name, p, r]) => [name, money(p), money(r)])
      ),
      'Внесено с учётом первого взноса.',
    ].join('\n\n'),
    ctx,
    buttons
  );
}
module.exports = { handle };
