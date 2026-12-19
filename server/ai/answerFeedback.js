// Только фиксированные категории и синтетические сценарии, без текста переписки.
const reasons = {
  good: 'Полезно',
  intent: 'Не понял вопрос',
  amount: 'Ошибка в сумме',
  context: 'Потерял контекст',
  action: 'Не выполнил действие',
};
const tests = {
  scope: {
    label: 'Отчёт · «А прибыль за ноябрь?» сохраняет выбранный счёт',
    run() {
      const r = require('./businessReview').request(
        'А прибыль за ноябрь?',
        { view: 'overview', accountId: 'b', at: Date.now(), day: '2026-12-18' },
        '2026-12-18'
      );
      return r?.view === 'profit' && r.day === '2026-11-30' && r.accountId === 'b';
    },
  },
  money: {
    label: 'Финансы · из платежа 2 000 ₽ при закупе 8 000 ₽ и продаже 10 000 ₽ прибыль 400 ₽',
    run() {
      const s = {
        id: 'demo',
        type: 'INSTALLMENT',
        customerId: 'customer',
        accountId: 'acc',
        buyPrice: 8000,
        totalAmount: 10000,
        remainingAmount: 8000,
        status: 'ACTIVE',
        startDate: '2026-12-01',
        paymentPlan: [{ id: 'p', date: '2026-12-03', amount: 2000, isPaid: true, isRealPayment: true }],
      };
      const r = require('./adviser').comparison(
        { accounts: [], customers: [], expenses: [], sales: [s], investors: [] },
        '2026-12-18'
      );
      return r.report.current.collected === 2000 && r.report.current.profit === 400;
    },
  },
  correction: {
    label: 'Платёж · «15 тысяч, а не 10» распознаётся как исправление',
    run() {
      const r = require('./correctPayment').intent('Я ошибся, он оплатил 15 тысяч, а не 10');
      return r?.amount === 15000 && r.old === 10 && r.maybeThousands;
    },
  },
  client: {
    label: 'Клиент · для сообщения при двух рассрочках нужен выбор договора',
    async run() {
      const r = await require('./clientDialogue').handle({
        userId: 'synthetic',
        disabled: new Set(),
        text: 'Подготовь ему сообщение',
        previous: { at: Date.now(), client: { customerId: 'demo' } },
        assistant: {
          customerOverview: async () => JSON.stringify({ customers: [{ id: 'demo', name: 'Клиент' }] }),
        },
        pool: {
          query: async () => ({
            rows: ['a', 'b'].map((id) => ({
              type: 'sales',
              data: {
                id,
                customerId: 'demo',
                type: 'INSTALLMENT',
                status: 'ACTIVE',
                remainingAmount: 200,
                startDate: '2026-01-02',
              },
            })),
          }),
        },
      });
      return r?.actions.length === 1 && r.actions[0].kind === 'choices' && r.actions[0].options.length === 2;
    },
  },
  receipt: {
    label: 'Действия · после отмены платежа отправка чека заблокирована',
    run() {
      const [s] = require('./workflowResults').stepsFor(
        [{ id: 'r', kind: 'send_doc', dependsOn: 'pay' }],
        [{ id: 'pay', status: 'undone' }]
      );
      return s.status === 'blocked';
    },
  },
};
function createFeedback(pool, threads) {
  let init;
  const ready = () =>
    (init ||= (async () => {
      await threads.ready();
      await pool.query(`CREATE TABLE IF NOT EXISTS ai_feedback_tests(
      scenario TEXT PRIMARY KEY, approved_at TIMESTAMPTZ DEFAULT NOW(),checked_at TIMESTAMPTZ,passed BOOLEAN);
      CREATE INDEX IF NOT EXISTS ai_feedback_at ON ai_turns(feedback_at) WHERE feedback IS NOT NULL`);
    })().catch((e) => {
      init = null;
      throw e;
    }));
  async function rate(userId, id, value) {
    if (
      typeof id !== 'string' ||
      id.length > 120 ||
      (value !== null && (typeof value !== 'string' || !Object.hasOwn(reasons, value)))
    )
      return false;
    await ready();
    const r = await pool.query(
      `UPDATE ai_turns t SET feedback=$3,feedback_at=NOW() FROM users u,ai_threads h
      WHERE t.id=$1 AND t.user_id=$2 AND t.user_id=u.id AND t.channel='app' AND t.status='done'
      AND h.user_id=t.user_id AND h.id=t.thread_id AND u.blocked IS NOT TRUE AND u.ai_consent_at IS NOT NULL
      AND t.created_at>NOW()-INTERVAL '30 days'`,
      [id, userId, value]
    );
    return r.rowCount === 1;
  }
  async function report() {
    await ready();
    const { rows } = await pool.query(`SELECT feedback,CASE
      WHEN result ? 'clientContext' THEN 'client'
      WHEN result->'actions' @> '[{"tool":"correct_payment"}]'::jsonb THEN 'correction'
      WHEN result->'actions' @> '[{"kind":"send_doc"}]'::jsonb THEN 'receipt'
      WHEN result ? 'reportContext' OR result ? 'reviewContext' THEN CASE WHEN feedback='amount' THEN 'money' ELSE 'scope' END
      END AS scenario,COUNT(*)::int AS n
      FROM ai_turns WHERE feedback IS NOT NULL AND feedback_at>NOW()-INTERVAL '30 days' GROUP BY 1,2`);
    const counts = Object.fromEntries(Object.keys(reasons).map((k) => [k, 0])),
      hits = {};
    for (const r of rows) {
      if (!Object.hasOwn(counts, r.feedback)) continue;
      counts[r.feedback] += r.n;
      if (r.feedback !== 'good' && r.scenario) hits[r.scenario] = (hits[r.scenario] || 0) + r.n;
    }
    const active = (await pool.query('SELECT scenario,checked_at,passed FROM ai_feedback_tests')).rows;
    return {
      ratings: Object.entries(reasons).map(([key, label]) => ({ key, label, count: counts[key] })),
      checks: Object.entries(tests).flatMap(([key, t]) => {
        const row = active.find((a) => a.scenario === key);
        return row || hits[key] >= 2
          ? [
              {
                key,
                label: t.label,
                count: hits[key] || 0,
                active: !!row,
                passed: row?.passed,
                at: row?.checked_at,
              },
            ]
          : [];
      }),
    };
  }
  async function run(key) {
    if (!Object.hasOwn(tests, key)) return;
    let ok = false;
    try {
      ok = !!(await tests[key].run());
    } catch {}
    await pool.query('UPDATE ai_feedback_tests SET checked_at=NOW(),passed=$2 WHERE scenario=$1', [key, ok]);
  }
  async function approve(key) {
    if (
      typeof key !== 'string' ||
      !Object.hasOwn(tests, key) ||
      !(await report()).checks.some((x) => x.key === key)
    )
      return false;
    await pool.query('INSERT INTO ai_feedback_tests(scenario) VALUES ($1) ON CONFLICT DO NOTHING', [key]);
    await run(key);
    return true;
  }
  async function replay() {
    await ready();
    for (const { scenario } of (await pool.query('SELECT scenario FROM ai_feedback_tests')).rows)
      await run(scenario);
  }
  function start() {
    const check = () => replay().catch((e) => console.error('AI feedback tests:', e.message));
    check();
    setInterval(check, 86400000).unref();
  }
  return { report, rate, approve, start, replay };
}
module.exports = { createFeedback, tests };
