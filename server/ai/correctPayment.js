// Исправление только существующего взноса. Ни удаления, ни второй проводки.
const { randomUUID } = require('node:crypto');
const { money, table } = require('./reportTables');
const { hash } = require('./canonical');
const reconcile = require('../api/reconcilePayment');
const { mskDay } = require('./collections');
const clean = (x) =>
  String(x || '')
    .replace(/[|<>\r\n*]/g, ' ')
    .slice(0, 80);
const cash = String.raw`(\d{1,3}(?: \d{3})+|\d+)(?:[.,](\d{1,2}))? *(тыс(?:яч[иау]?)?\.?|к)? *(?:руб(?:лей|ля)?|₽)?`;
const parse = (m, i, inherited = false) =>
  Math.round(Number(m[i].replace(/ /g, '') + '.' + (m[i + 1] || 0)) * (m[i + 2] || inherited ? 1000 : 1) * 100) /
  100;
function intent(text) {
  const q = text
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .replace(/[.?!]+$/, '');
  const correction =
    /^(?:(?:я )?(?:ошибся|ошиблась|ошибка)|(?:поправь|исправь|измени) (?:сумму )?(?:последн(?:ий|его) )?платеж|не \d.*[, ]а \d|(?:он|она) (?:за)?(?:о?платил[а]?) .*а не \d)/u;
  if (/^(?:(?:я )?(?:ошибся|ошиблась|ошибка))/.test(q) && !/(?:плат[еёи]|оплат|заплат|внес|отдал|не \d)/.test(q))
    return null;
  if (!correction.test(q) || /расход|приход|товар|наценк|взнос|срок|дату|имя|телефон/.test(q)) return null;
  const part = q
    .replace(/^(?:я )?(?:ошибся|ошиблась|ошибка)[, :]+/, '')
    .replace(/^(?:исправь|поправь|измени) (?:сумму )?(?:последн(?:ий|его) )?платеж(?:а)?[, :]+/, '')
    .replace(/^(?:(?:он|она|клиент) )?(?:оплатил|заплатил|внес|отдал)а? /, '');
  const reverse = part.match(new RegExp('^не ' + cash + ',? *а ' + cash + '$', 'u'));
  const forward = part.match(new RegExp('^(?:на )?' + cash + '(?:,? *а не ' + cash + ')?$', 'u'));
  const m = reverse || forward;
  if (!m) return {};
  const first = parse(m, 1),
    second = m[4] ? parse(m, 4) : undefined;
  // «15 тысяч, а не 10» — единицу второй суммы уточняем по фактическому платежу.
  if ((reverse && !m[6] && m[3] && second < 1000) || (forward && !m[3] && m[6] && first < 1000)) return {};
  return reverse
    ? { amount: second, old: first, maybeThousands: !m[3] && !!m[6] }
    : { amount: first, old: second, maybeThousands: !m[6] && !!m[3] };
}
const fail = (text) => ({ ok: false, text });
function change(sale, args) {
  if (
    !sale ||
    sale.type !== 'INSTALLMENT' ||
    !['COMPLETED', 'ACTIVE'].includes(sale.status) ||
    sale.id !== args.contractId ||
    sale.customerId !== args.customerId ||
    hash(sale) !== args.version
  )
    return fail('Договор изменился. Проверьте платёж заново.');
  const plan = sale.paymentPlan || [];
  const matches = plan.filter((p) => p.id === args.paymentId);
  const p = matches[0];
  if (
    matches.length !== 1 ||
    !p.isPaid ||
    p.isRealPayment !== true ||
    Number(p.amount) !== args.before ||
    !(args.before > 0) ||
    (p.saleId && p.saleId !== sale.id) ||
    plan.some((x) => x.isRealPayment == null || Number(x.discountAmount) || x.discountFromProfit)
  )
    return fail('Проверьте график и скидки в договоре. Платёж не изменён.');
  if (
    !(args.amount > 0 && args.amount <= 1e12 && Math.round(args.amount * 100) / 100 === args.amount) ||
    args.amount === args.before
  )
    return fail('Укажите другую положительную сумму с точностью до копеек.');
  const left = Math.round((Number(sale.remainingAmount) + args.before - args.amount) * 100) / 100;
  if (!Number.isFinite(left) || left < 0) return fail('Сумма превышает остаток долга.');
  const updated = reconcile({
    ...sale,
    status: 'ACTIVE',
    paymentPlan: plan.map((x) => (x.id === p.id ? { ...p, amount: args.amount } : x)),
  });
  if (updated.remainingAmount !== left) return fail('Остаток расходится с платежами. Сначала проверьте договор.');
  return { ok: true, updated, payment: p };
}

async function prepare({ pool, userId, req, previous, store, guard }) {
  const info = (reply) => ({ reply, actions: [] });
  if (!req.amount) return info('Уточните сумму. Например, «Исправь платёж на 15 000 ₽».');
  if (!previous || Date.now() - previous.at > 15 * 60000)
    return info('Сначала откройте рассрочки клиента в чате и выберите платёж.');
  let target = previous.client?.selectedPayment;
  if (!target) {
    const { rows } = await pool.query(
      `SELECT payload,undo_data,status FROM ai_actions WHERE user_id=$1 AND payload->>'turnId'=$2
      AND payload->>'tool' IN ('create_payment','record_payments','early_payoff') LIMIT 2`,
      [userId, previous.id]
    );
    const a = rows[0];
    if (rows.length === 1 && a.status === 'done' && a.payload.tool === 'create_payment' && a.undo_data?.ref)
      target = {
        contractId: a.payload.args.contractId,
        paymentId: a.undo_data.ref,
        before: Number(a.payload.args.amount),
      };
  }
  if (!target)
    return info(
      'Не удалось однозначно выбрать платёж. Напишите «Покажи рассрочки» и имя клиента, затем нажмите «Выбрать платёж».'
    );
  const { rows } = await pool.query(
    `SELECT s.data,c.data->>'name' AS name FROM data_items s JOIN data_items c
    ON c.user_id=s.user_id AND c.type='customers' AND c.id=s.data->>'customerId'
    WHERE s.user_id=$1 AND s.type='sales' AND s.id=$2`,
    [userId, target.contractId]
  );
  const sale = rows[0]?.data;
  if (!sale || (target.customerId && target.customerId !== sale.customerId)) return info('Договор недоступен.');
  if (req.old != null && req.old !== target.before && !(req.maybeThousands && req.old * 1000 === target.before))
    return info('Прежняя сумма не совпадает. Сверьте договор и платёж.');
  const args = {
    ...target,
    customerId: sale.customerId,
    version: target.version || hash(sale),
    amount: req.amount,
  };
  const result = change(sale, args);
  if (!result.ok) return info(result.text);
  if (guard)
    try {
      await guard.guardWrite(userId, 'sales', result.updated, sale, false, pool);
    } catch {
      return info('Изменение затрагивает защищённые операции пула. Сверьте договор.');
    }
  const title =
    clean(rows[0].name) +
    ' · ' +
    clean(sale.productName) +
    ' · ' +
    mskDay(result.payment.actualDate || result.payment.date)
      .split('-')
      .reverse()
      .join('.');
  const summary = title + ' · ' + money(args.before) + ' → ' + money(args.amount);
  const tool = 'correct_payment',
    id = 'act_' + randomUUID();
  await store.prepare(id, { userId, tool, args, summary, at: Date.now() });
  const reply = [
    '### Проверьте исправление',
    title,
    table(
      ['Показатель', 'Было', 'Стало'],
      [
        ['Платёж', money(args.before), money(args.amount)],
        ['Остаток', money(Number(sale.remainingAmount)), money(result.updated.remainingAmount)],
      ]
    ),
    'Дата сохранится. Ранее отправленные чеки автоматически не обновятся.',
  ].join('\n\n');
  return { reply, actions: [{ id, tool, title: 'Исправить платёж', kind: 'confirm', summary }] };
}
// Вызывается только из confirmAction под блокировкой версии договора.
async function apply(pool, userId, args, guard) {
  const sale = (
    await pool.query("SELECT data FROM data_items WHERE user_id=$1 AND id=$2 AND type='sales' FOR UPDATE", [
      userId,
      args.contractId,
    ])
  ).rows[0]?.data;
  const result = change(sale, args);
  if (!result.ok) return result;
  await pool.query(
    "SELECT id FROM data_items WHERE user_id=$1 AND type='accounts' AND id=ANY($2::text[]) ORDER BY id FOR UPDATE",
    [userId, [sale.accountId, ...(sale.funding || []).map((x) => x.accountId)].filter(Boolean)]
  );
  if (guard)
    try {
      await guard.guardWrite(userId, 'sales', result.updated, sale, false, pool);
    } catch {
      return fail('Проверьте связанные операции пула. Платёж не изменён.');
    }
  const saved = await pool.query(
    "UPDATE data_items SET data=$3,updated_at=NOW() WHERE user_id=$1 AND id=$2 AND type='sales'",
    [userId, sale.id, JSON.stringify(result.updated)]
  );
  if (saved.rowCount !== 1) return fail('Договор недоступен.');
  return {
    ok: true,
    text: 'Платёж исправлен · ' + money(args.amount) + '. Остаток ' + money(result.updated.remainingAmount) + '.',
  };
}
module.exports = { intent, change, prepare, apply };
