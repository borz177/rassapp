// Составной запрос. Операцию создаём только через штатный журнал подтверждений.
// Повтор чека никогда не получает доступ к созданию платежа.
const { randomUUID } = require('node:crypto');
const { hash } = require('./canonical');
const { money, table } = require('./reportTables');
const { date, safe } = require('./clientPaymentViews');
const { operationWarning } = require('./adviser');
const { validPhone, lookup } = require('./contractDelivery');
const { amount } = require('./draftChanges');
const actionId = () => 'act_' + randomUUID();
const reply = (text, extra = {}) => ({ reply: text, actions: [], ...extra });
const choices = (title, options) => [{ id: actionId(), kind: 'choices', title, options }];
const identity = (c) => hash([c.id, c.name || '', c.phone || null]);
const expired = 'Выбор изменился или устарел. Запросите платёж заново. Ничего не записано.';
const fresh = (at, now) => Number.isFinite(at) && at <= now + 1000 && now - at < 10 * 60000;
function intent(text) {
  if (!text || text.length > 280) return null;
  const q = text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '');
  const match = q.match(
    /^(.{2,90}?) (?:внес|внесла|заплатил[а]?|оплатил[а]?|перевел[а]?) (\d{1,9}(?: \d{3})*(?:[.,]\d{1,2})?)\s*(тыс\.?|тысяч[аи]?|к)?(?: ?(?:₽|руб\.?|рублей|рубля))?[, ]+(?:и )?(?:отправь|скинь|вышли|пришли) (?:(?:ему|ей|клиенту) )?чек(?: (?:ему|ей|клиенту))?(?: в (?:whatsapp|ватсап))?(?:[, ]+(?:и )?(?:(?:скажи|покажи|напиши)[, ]+)?(?:сколько (?:ему |ей )?осталось(?: платить| оплатить)?|остаток(?: долга)?))?$/u
  );
  if (!match) return null;
  const who = match[1]
    .trim()
    .replace(/^(?:сегодня|тахана) /, '')
    .replace(/ (?:сегодня|тахана)$/, '');
  if (
    !/^[\p{L}'-]+(?: [\p{L}'-]+){0,3}$/u.test(who) ||
    /(?:^| )(?:не|я|мне|неужели|если|ма|ца|или|и|проверь|кто|вчера|завтра|он же|отмена|верни|удали)(?: |$)/.test(
      who
    )
  )
    return { blocked: true };
  const n = amount(match[2], match[3]);
  if (!(n > 0 && n <= 1e9)) return { blocked: true };
  return { query: /^(?:он|она|клиент)$/.test(who) ? '' : who.replace(/^клиент /, ''), amount: n };
}
// Дополнительная сверка при свободной формулировке, которую разбирает модель.
// Проверяем только однозначный платёж, не разбираем пачки и расчёты скидок.
function statedPayment(text) {
  const q = text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[.!?]+$/, '');
  const m = q.match(
    /^([\p{L}'-]+(?: [\p{L}'-]+){0,3}) (?:внес(?:ла)?|заплатил[а]?|оплатил[а]?|перевел[а]?) (\d{1,9}(?: \d{3})*(?:[.,]\d{1,2})?)\s*(тыс\.?|тысяч[аи]?|к)?(?: ?(?:₽|руб\.?|рублей|рубля))?(?: по [\p{L}'-]+(?: [\p{L}'-]+){0,2})?(?:[, ]+(?:и )?(?:отправь|скинь|вышли|пришли) (?:ему |ей |клиенту )?чек(?: в (?:whatsapp|ватсап))?)?$/u
  );
  if (!m) return null;
  const who = m[1].replace(/^клиент /, '').replace(/ (?:вчера|сегодня|тахана|селхана)$/, '');
  if (/(?:^| )(?:если|или|не|ма|ца|никто|кто|проверь|он|она|я|уже|за|по|из|от|и|все|отмена)(?: |$)/.test(who))
    return null;
  return { amount: amount(m[2], m[3]), words: who.split(' ') };
}
function matchingPayment(payments, saleId) {
  return payments.find(
    (a) =>
      (a.kind === 'confirm' || (a.kind === 'done' && a.ok)) &&
      ((a.tool === 'create_payment' && a.contractId === saleId) ||
        (a.tool === 'record_payments' && a.args?.payments?.some((p) => p.contractId === saleId)))
  );
}
const refFor = (s, c, paymentId) => ({
  customerId: c.id,
  saleId: s.id,
  binding: identity(c),
  paymentId,
  at: Date.now(),
});
function receipt(ref, row, id) {
  const phone = validPhone(row.customer.phone);
  return {
    kind: 'send_doc',
    doc: 'receipt',
    boundReceipt: true,
    binding: ref.binding,
    id,
    dependsOn: ref.paymentId,
    auto: false,
    saleId: ref.saleId,
    title: 'Чек в WhatsApp',
    summary: [safe(row.customer.name), safe(row.sale.productName), '•••• ' + phone.slice(-4)].join(' · '),
  };
}
function hasPayment(sale, payment) {
  return (
    !!payment.undo_data?.ref &&
    sale.paymentPlan?.some(
      (p) =>
        p.id === payment.undo_data.ref &&
        p.isPaid &&
        p.isRealPayment === true &&
        Number(p.amount) === Number(payment.payload.args.amount)
    )
  );
}
function matchesPayment(row, payment, saleId) {
  const snapshot = payment?.after_state?.rows?.find((r) => r.type === 'sales' && r.id === saleId);
  return !!snapshot && !!row && !row.customer.isArchived && !!validPhone(row.customer.phone) &&
    hash(row.sale) === snapshot.hash && hasPayment(row.sale, payment);
}
// Кнопка под уже проведённым платежом. Получателя и договор определяет сервер.
async function inlineReceipt(db, userId, payment) {
  const saleId = payment.payload.args.contractId;
  const document = await lookup(db, userId, saleId);
  if (!matchesPayment(document, payment, saleId)) return null;
  const ref = refFor(document.sale, document.customer, payment.id);
  return { card: receipt(ref, document, actionId()), document };
}
async function verifyReceipt(pool, userId, card) {
  if (
    card?.doc !== 'receipt' ||
    card.kind !== 'send_doc' ||
    !card.boundReceipt ||
    !card.dependsOn ||
    !card.binding
  )
    return null;
  const payment = (
    await pool.query(
      "SELECT after_state,undo_data,payload FROM ai_actions WHERE user_id=$1 AND id=$2 AND status='done' AND payload->>'tool'='create_payment' AND payload->'args'->>'contractId'=$3",
      [userId, card.dependsOn, card.saleId]
    )
  ).rows[0];
  if (!payment?.undo_data?.ref) return null;
  const row = await lookup(pool, userId, card.saleId);
  return matchesPayment(row, payment, card.saleId) && identity(row.customer) === card.binding ? row : null;
}
async function follow({ pool, userId, text, previousTurn, canSend, screen, disabled }) {
  const ref = previousTurn?.paymentTask;
  const q = text
    .toLowerCase()
    .trim()
    .replace(/ё/g, 'е')
    .replace(/[?!\.]+$/, '')
    .replace(/^а /, '');
  const retry =
    /^(?:продолжи отправку чека|повтори(?:ть)? (?:только )?(?:отправку )?чек[а]?|отправь чек(?: еще раз| заново)?|повтори отправку|повтори|продолжи)$/.test(
      q
    );
  if (
    !ref ||
    (!retry &&
      !/^(?:проверить отправку|статус(?: оплаты| платежа| чека)?|что с чеком|чек (?:ушел|отправлен)|отправил(?: чек)?|платеж (?:принят|прошел)|что получилось|сейчас)$/.test(
        q
      ))
  )
    return null;
  if (disabled.has('customer_overview'))
    return reply('Проверка клиента временно недоступна. Проверьте журнал действий.');
  if (!fresh(ref.at, Date.now()) || screen)
    return reply('Откройте журнал и проверьте результат операции. Повторно ничего не выполнено.');
  const pay = (
    await pool.query(
      "SELECT status,payload,undo_data FROM ai_actions WHERE user_id=$1 AND id=$2 AND payload->>'tool'='create_payment'",
      [userId, ref.paymentId]
    )
  ).rows[0];
  const context = { paymentTask: ref };
  if (!pay || pay.payload.args?.contractId !== ref.saleId)
    return reply('Не удалось сверить платёж. Проверьте журнал действий.');
  if (pay.status === 'pending')
    context.clientContext = { customerId: ref.customerId, contractId: ref.saleId };
  if (pay.status !== 'done') {
    const state =
      {
        pending: 'Платёж ждёт подтверждения в карточке.',
        undone: 'Платёж отменён.',
        cancelled: 'Платёж отменён.',
        failed: 'Платёж не проведён.',
        stale: 'Данные изменились. Платёж не проведён.',
      }[pay.status] || 'Статус платежа нужно проверить в журнале.';
    return reply(state + ' Отправка чека заблокирована.', context);
  }
  const doc =
    ref.receiptId &&
    (
      await pool.query(
        "SELECT status,result FROM ai_client_actions WHERE user_id=$1 AND id=$2 AND payload->>'dependsOn'=$3",
        [userId, ref.receiptId, ref.paymentId]
      )
    ).rows[0];
  const row = await lookup(pool, userId, ref.saleId);
  const same =
    row &&
    !row.customer.isArchived &&
    row.customer.id === ref.customerId &&
    identity(row.customer) === ref.binding;
  if (!same || !hasPayment(row.sale, pay)) {
    return reply(
      'Платёж отмечен в журнале, но текущие данные не совпадают. Проверьте историю оплат. Повторная отправка заблокирована.',
      context
    );
  }
  const summary =
    'Платёж ' +
    money(pay.payload.args.amount) +
    ' проведён.' +
    ' Текущий остаток ' +
    money(Number(row.sale.remainingAmount)) +
    '.';
  context.clientContext = { customerId: ref.customerId, contractId: ref.saleId };
  if (doc?.status === 'done' || doc?.status === 'running' || doc?.status === 'uncertain') {
    const status =
      doc.status === 'done' && doc.result?.ok
        ? doc.result.queued
          ? 'Чек в очереди WhatsApp.'
          : 'Отправка чека подтверждена WhatsApp.'
        : 'Результат отправки уточните в WhatsApp.';
    return reply(summary + ' ' + status + ' Повторной отправки нет.', context);
  }
  if (doc?.status === 'cancelled') return reply(summary + ' Отправка чека отменена.', context);
  if (!retry) return reply(summary + ' ' + (doc?.result?.text || 'Чек пока не отправлен.'), context);
  if (!validPhone(row.customer.phone) || !(await canSend()))
    return reply(summary + ' Чек не отправлен. Проверьте получателя и подключение WhatsApp.', context);
  // Две одновременные попытки повтора ссылаются на одну и ту же карточку.
  const nextId =
    ref.receiptId && !doc
      ? ref.receiptId
      : 'act_' + hash([ref.paymentId, ref.receiptId || 'initial']).slice(0, 32);
  const card = receipt(ref, row, nextId);
  if (!(await verifyReceipt(pool, userId, card)))
    return reply(summary + ' Договор изменился. Сверьте историю оплат.', context);
  return reply(summary + ' Подготовлен только чек. Проверьте получателя.', {
    ...context,
    paymentTask: { ...ref, receiptId: nextId },
    actions: [{ ...card, paymentConfirmed: true, expiresAt: new Date(ref.at + 600000).toISOString() }],
  });
}
async function handle(args) {
  const { text, pool, userId, previousTurn, screen, assistant, disabled, canWrite, signal } = args;
  const canSend = async () =>
    !disabled.has('send_document') &&
    (await canWrite()) &&
    (await assistant.canUseWhatsApp(userId)) &&
    !!(await pool.query('SELECT whatsapp_settings FROM users WHERE id=$1', [userId])).rows[0]
      ?.whatsapp_settings?.enabled;
  if (previousTurn?.paymentTask) {
    const status = await follow({ ...args, canSend });
    if (status) return status;
  }
  const pick = text.match(/\[paypick:([a-f0-9-]+):(\d+)\]\s*$/);
  const prev = previousTurn?.paymentSelection;
  const request = pick ? null : intent(text);
  if (!request && !pick) {
    if (prev && /^(?:отмена|не надо|стоп)$/iu.test(text.trim()))
      return reply('Выбор отменён. Платёж не записан.');
    return null;
  }
  if (request?.blocked)
    return reply('Укажите одного клиента и точную сумму платежа. Ничего не записано и не отправлено.');
  if (screen)
    return reply('Укажите одного клиента и сумму платежа в чате без выбранного экрана. Ничего не записано.');
  if (disabled.has('create_payment') || disabled.has('customer_overview') || !(await canWrite()))
    return reply('Нет доступа к записи платежа. Ничего не выполнено.');
  const now = Date.now();
  const n = request?.amount ?? prev?.amount;
  const item = pick && prev?.items?.[Number(pick[2])];
  if (pick && (!item || pick[1] !== prev?.token || !fresh(prev.at, now))) return reply(expired);
  const choose = (title, items) => {
    const token = randomUUID();
    if (items.length > 10)
      return reply('Слишком много совпадений. Уточните клиента или договор. Платёж не записан.');
    return reply(title, {
      paymentSelection: {
        token,
        amount: n,
        at: pick ? prev.at : now,
        items: items.map(({ target }) => target),
      },
      actions: choices(
        title,
        items.map(({ label, description }, i) => ({ label, description, ref: 'paypick:' + token + ':' + i }))
      ),
    });
  };
  let customerId = item?.customerId;
  if (request?.query) {
    const result = JSON.parse(
      await assistant.customerOverview(userId, { query: request.query }, null, { contactsOnly: true })
    );
    const people = result.customers;
    if (!people?.length) return reply('Клиент не найден. Уточните имя. Платёж не записан.');
    if (people.length > 1)
      return choose(
        'Чей платёж ' + money(n) + '?',
        people.map((c) => ({
          label: safe(c.name),
          description:
            '•••• ' +
            String(c.phone || '')
              .replace(/\D/g, '')
              .slice(-4),
          target: { customerId: c.id, binding: identity(c) },
        }))
      );
    customerId = people[0].id;
  } else if (!pick && fresh(previousTurn?.at, now)) customerId = previousTurn.client?.customerId;
  if (!customerId || String(customerId).startsWith('system_'))
    return reply('Уточните имя клиента и сумму. Платёж не записан.');
  const c = (
    await pool.query("SELECT data FROM data_items WHERE user_id=$1 AND type='customers' AND id=$2", [
      userId,
      customerId,
    ])
  ).rows[0]?.data;
  if (!c || c.id !== customerId || c.isArchived || (item && item.binding !== identity(c)))
    return reply(expired);
  // После полного погашения выбранная рассрочка исчезает из активных.
  // Сначала проверяем журнал, чтобы повтор не попал в другой договор.
  const last = previousTurn?.paymentTask;
  if (
    last?.customerId === customerId &&
    (!item?.saleId || last.saleId === item.saleId) &&
    fresh(last.at, now)
  ) {
    const recent = (
      await pool.query('SELECT status,payload FROM ai_actions WHERE user_id=$1 AND id=$2', [
        userId,
        last.paymentId,
      ])
    ).rows[0];
    if (
      recent?.payload?.tool === 'create_payment' &&
      recent.payload.args?.contractId === last.saleId &&
      recent.payload.args.amount === n &&
      ['pending', 'executing', 'done', 'uncertain', 'undoing'].includes(recent.status)
    ) {
      const status = await follow({ ...args, text: 'статус', canSend });
      return {
        ...status,
        reply: 'Такой платёж уже запрашивали. ' + status.reply + ' Повторный платёж не создан.',
      };
    }
  }
  const rows = (
    await pool.query(
      "SELECT data FROM data_items WHERE user_id=$1 AND type='sales' AND data->>'customerId'=$2 AND id=data->>'id' ORDER BY data->>'startDate' DESC,id",
      [userId, customerId]
    )
  ).rows
    .map((r) => r.data)
    .filter((s) => s.type === 'INSTALLMENT' && s.status === 'ACTIVE' && s.remainingAmount > 0);
  if (!rows.length) return reply('Активных рассрочек нет. Платёж не записан.');
  if (rows.length > 1 && !item?.saleId)
    return choose(
      'По какой рассрочке принять ' + money(n) + '?',
      rows.map((s) => ({
        label: safe(s.productName) || 'Рассрочка',
        description: date(s.startDate) + ' · остаток ' + money(Number(s.remainingAmount)),
        target: { customerId, binding: identity(c), saleId: s.id, version: hash(s) },
      }))
    );
  const sale = item?.saleId ? rows.find((s) => s.id === item.saleId) : rows[0];
  if (!sale || (item?.version && hash(sale) !== item.version)) return reply(expired);
  if (n > Number(sale.remainingAmount))
    return reply(
      'Сумма превышает остаток ' +
        money(Number(sale.remainingAmount)) +
        '. Уточните сумму. Платёж не записан.'
    );
  // В старых импортированных данных график и поле остатка иногда расходятся.
  // Предпросмотр должен совпадать с тем же пересчётом, который сделает API.
  const after = require('../api/reconcilePayment')({
    ...sale,
    paymentPlan: [...(sale.paymentPlan || []), { amount: n, isPaid: true, isRealPayment: true }],
  });
  if (
    !Number.isFinite(after.remainingAmount) ||
    Math.round(after.remainingAmount * 100) !== Math.round((Number(sale.remainingAmount) - n) * 100)
  )
    return reply(
      'Остаток не совпадает с историей оплат. Сверьте договор перед записью. Платёж не проведён, чек не отправлен.'
    );
  const phone = validPhone(c.phone);
  const enabled = phone && (await canSend());
  const warning = operationWarning('create_payment', { contractId: sale.id, amount: n }, [sale]);
  const id = actionId(),
    ref = refFor(sale, c, id);
  const summary =
    money(n) + ' · ' + safe(c.name) + ' · ' + safe(sale.productName) + ' · ' + date(sale.startDate);
  const payload = {
    userId,
    tool: 'create_payment',
    args: { contractId: sale.id, amount: n },
    summary,
    at: now,
  };
  if (signal?.aborted || !(await assistant.actionStore.prepare(id, payload, { sale, customer: c })))
    return reply(expired);
  const actions = [
    {
      id,
      kind: 'confirm',
      tool: payload.tool,
      contractId: sale.id,
      title: 'Принять платёж',
      summary,
      warning,
      withReceipt: !!enabled,
    },
  ];
  if (enabled) {
    ref.receiptId = actionId();
    actions.push(receipt(ref, { customer: c, sale }, ref.receiptId));
  }
  const delivery = enabled
    ? 'После подтверждения платежа'
    : phone
    ? 'WhatsApp недоступен'
    : 'Проверьте номер клиента';
  return reply(
    [
      '### ' + safe(c.name),
      table(
        ['Проверка', 'Условия'],
        [
          ['Сумма платежа', money(n)],
          ['Остаток после оплаты', money(after.remainingAmount)],
          ['Чек', delivery],
        ]
      ),
      enabled
        ? 'Подтвердите платёж и отправку чека на номер из карточки клиента.'
        : 'Можно подтвердить только платёж. Чек не отправлен.',
    ].join('\n\n'),
    { actions, paymentTask: ref, clientContext: { customerId, contractId: sale.id } }
  );
}
module.exports = { intent, handle, verifyReceipt, inlineReceipt, statedPayment, matchingPayment };
