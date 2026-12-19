// Итоги на момент расчёта. Утренний остаток восстанавливается по операциям,
// а не по isPaid плановой строки, которая к вечеру уже могла закрыться.
const { mskDay, openRows, addDays } = require('./collections');
const { isCustomerSale, collectionPayments } = require('../../shared/collections');
const { loadBusiness } = require('./adviser');
const { money, table } = require('./reportTables');
const { myDay } = require('./myDay');
const domain = require('../api/domain');
const safe = (s) =>
  String(s || 'Клиент')
    .replace(/[|\r\n*<>]/g, ' ')
    .slice(0, 70);
const hourOf = (value) => (Number.isInteger(value) && value >= 17 && value <= 23 ? value : 20);

function eveningReport(data, today = mskDay()) {
  const excluded = new Set(data.investors.map((i) => i.id));
  const without = !!data.settings?.[0]?.collectedWithoutDownPayment;
  let plan = 0,
    paid = 0,
    discount = 0,
    received = 0,
    profit = 0,
    contracts = 0,
    tomorrow = 0;
  const next = addDays(today, 1);
  for (const sale of data.sales) {
    if (
      sale.type !== 'INSTALLMENT' ||
      !isCustomerSale(sale, excluded) ||
      !['ACTIVE', 'COMPLETED'].includes(sale.status)
    )
      continue;
    if (mskDay(sale.startDate) === today) contracts++;
    const payments = collectionPayments(sale, true);
    const before = payments
      .filter((p) => mskDay(p.actualDate || p.date) < today)
      .reduce((s, p) => s + p.amount + Number(p.discountAmount || 0), 0);
    const due = Math.max(0, Number(sale.totalAmount || 0) - Number(sale.downPayment || 0) - before);
    const opening = openRows({ ...sale, remainingAmount: due });
    const sum = (rows, test) => rows.reduce((s, r) => s + (test(r.day) ? r.open : 0), 0);
    const arrears = sum(opening, (d) => d < today);
    const planned = Math.min(
      sum(opening, (d) => d === today),
      Math.max(0, due - arrears)
    );
    const real = payments.filter((p) => mskDay(p.actualDate || p.date) === today);
    const cash = real.reduce((s, p) => s + p.amount, 0);
    const credits = real.reduce((s, p) => s + Number(p.discountAmount || 0), 0);
    const applied = Math.min(planned, Math.max(0, cash - arrears));
    plan += planned;
    paid += applied;
    discount += Math.min(planned, Math.max(0, cash + credits - arrears)) - applied;
    received += cash + (!without && mskDay(sale.startDate) === today ? Number(sale.downPayment || 0) : 0);
    if (sale.status === 'ACTIVE') tomorrow += sum(openRows(sale), (d) => d === next);
    for (const m of domain.moneyIn(sale))
      if (mskDay(m.date) === today)
        profit += domain.moneyInProfit(sale, m, !!data.settings?.[0]?.profitFromPaymentsOnly);
  }
  const { items } = myDay({ ...data, today });
  const follow = items.filter((x) => x.promised || x.broken || x.callback);
  const left = Math.max(0, plan - paid - discount);
  const rows = [
    ['План платежей', money(plan)],
    ['Получено по плану', money(paid)],
    ...(discount ? [['Закрыто скидкой', money(discount)]] : []),
    ['Не поступило по плану', money(left)],
    [without ? 'Всего без первых взносов' : 'Всего получено', money(received)],
    ['Новых договоров', contracts],
    ['Прибыль до распределения', money(profit)],
  ];
  const text = [
    '### Итоги дня · ' + today.split('-').reverse().join('.'),
    table(['Рассрочки', 'Сегодня'], rows),
    'План учитывает предоплаты на начало дня. Поступления сначала закрывают старый долг.',
    follow.length ? '### Проверить завтра · ' + follow.length : '',
    follow.length
      ? table(
          ['Клиент', 'Причина'],
          follow
            .slice(0, 8)
            .map((x) => [
              safe(x.name),
              [
                x.broken ? 'Срок прошёл · ' + money(x.broken) : '',
                x.promised ? 'Ждём сегодня · ' + money(x.promised) : '',
                x.callback ? 'Перезвонить' : '',
              ]
                .filter(Boolean)
                .join(', '),
            ])
        )
      : '',
    follow.length > 8 ? 'Первые 8 клиентов. Полный список в «Мой день».' : '',
    'По графику на завтра — ' + money(tomorrow) + '.',
  ]
    .filter(Boolean)
    .join('\n\n');
  return { plan, paid, left, received, contracts, profit, discount, tomorrow, text };
}
async function build(pool, userId, today = mskDay(), commitments = require('./promises').createPromises(pool)) {
  const data = await loadBusiness(pool, userId, [
    'sales',
    'customers',
    'investors',
    'customerRecords',
    'settings',
  ]);
  data.promises = await commitments.list(userId, data.customerRecords);
  return eveningReport(data, today);
}
function createEvening({ pool, allowed, createNotification, aiPlans, aiTrialRequests }) {
  const commitments = require('./promises').createPromises(pool);
  const tick = async (now = new Date()) => {
    const hour = Number(
      now.toLocaleString('en-GB', { timeZone: 'Europe/Moscow', hour: '2-digit', hourCycle: 'h23' })
    );
    if (
      hour < 17 ||
      String(process.env.AI_DISABLED_TOOLS || '')
        .split(',')
        .some((k) => k.trim() === 'evening_digest')
    )
      return;
    const day = mskDay(now);
    const filter = `blocked IS NOT TRUE AND ai_consent_at IS NOT NULL AND role IN ('manager','admin')
      AND ai_settings->>'eveningDigest'='true' AND coalesce(ai_settings->>'eveningSentOn','')<>$1`;
    const { rows } = await pool.query(
      `SELECT id,role,ai_subscription,ai_trial_used,ai_settings FROM users WHERE ` + filter,
      [day]
    );
    for (const u of rows) {
      if (!allowed(u.role) || hour < hourOf(u.ai_settings.eveningHour)) continue;
      const sub = u.ai_subscription;
      if (
        u.role !== 'admin' &&
        !(sub && new Date(sub.expiresAt) > now && aiPlans[sub.plan]) &&
        (u.ai_trial_used || 0) >= aiTrialRequests
      )
        continue;
      try {
        const { text } = await build(pool, u.id, day, commitments);
        // Захват дня одним UPDATE. В уведомлении и на экране блокировки нет имён и сумм.
        const claim = await pool.query(
          `UPDATE users SET ai_settings=ai_settings||jsonb_build_object('eveningSentOn',$1::text,'eveningReport',$3::jsonb)
          WHERE id=$2 AND ` +
            filter +
            ` AND ai_settings IS NOT DISTINCT FROM $4::jsonb`,
          [day, u.id, JSON.stringify({ date: day, text, at: now.toISOString() }), JSON.stringify(u.ai_settings)]
        );
        if (claim.rowCount)
          await createNotification(
            u.id,
            'AI_DIGEST',
            'FinUchetGPT · Итоги дня',
            'Отчёт по рассрочкам готов. Откройте чат агента.',
            { url: '/app?open=ai' }
          );
      } catch (e) {
        console.error('AI evening:', e.message);
      }
    }
  };
  const run = () => tick().catch((e) => console.error('AI evening tick:', e.message));
  return {
    tick,
    start() {
      setInterval(run, 60000);
      run();
    },
  };
}
module.exports = { eveningReport, build, createEvening, hourOf };
