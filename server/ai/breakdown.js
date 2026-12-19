// Расшифровка с тем же срезом, что у исходного отчёта. У сводки API
// дата операции, у сравнения поступлений — фактическая дата платежа.
const { randomUUID } = require('node:crypto');
const { table, money } = require('./reportTables');
const { loadBusiness } = require('./adviser');
const { mskDay, addDays } = require('./collections');
const { isCustomerSale, collectionPayments } = require('../../shared/collections');
const domain = require('../api/domain');
const tidy = (v) =>
  String(v || '—')
    .replace(/[|\r\n*<>]/g, ' ')
    .trim()
    .slice(0, 65);
const ru = (d) => d.split('-').reverse().join('.');
const pageSize = 6;
const axes = {
  contracts: 'Показать договоры',
  accounts: 'По счетам',
  investors: 'По инвесторам',
  expenses: 'Статьи расходов',
};
const names = {
  profit: 'Прибыль',
  expenses: 'Расходы',
  collected: 'Поступления',
  debt: 'Остаток долга',
  cash: 'Остаток на счетах',
  overdue: 'Просрочка',
};
const options = (rows) => [
  {
    id: 'act_' + randomUUID(),
    kind: 'choices',
    title: 'Расшифровка',
    options: rows.map((label) => (typeof label === 'string' ? { label } : label)),
  },
];
const fail = (reply) => ({ reply, actions: [] });

function request(text, previous, review, today = mskDay()) {
  const q = text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .trim()
    .replace(/[.!?]+$/, '')
    .replace(/\s+/g, ' ');
  const axis = Object.keys(axes).find((k) => axes[k].toLowerCase() === q);
  const match = q.match(
    /^(?:почему|объясни|расшифруй|из чего(?: сложил[аи]сь| складывается)?|откуда|как получилась) (?:эта )?(прибыль|прибыл[ьи]|поступления|расходы|долг|остаток в кассе|остаток на счетах|просрочк[ау]|сумм[ау])(?: (?:составила )?(\d[\d ]*(?:[.,]\d{1,2})?) *(?:₽|руб(?:лей)?)?)?$/u
  );
  const next = q === 'еще строки',
    back = q === 'назад к строкам';
  const prior = previous?.breakdown;
  if (!match && !axis && !((next || back) && prior)) return null;
  const summary = previous?.summary;
  if (!prior && !review && !summary) {
    if (!match) return null;
    if (match[1].startsWith('сумм')) return { error: 'Уточните показатель. Например, «Расшифруй прибыль».' };
  }
  if (previous && Date.now() - previous.at > 30 * 60000)
    return { error: 'Обновите исходный отчёт, чтобы сверить условия.' };
  const source =
    prior ||
    summary ||
    (review
      ? {
          compare: true,
          accountId: review.accountId,
          from: review.weekly ? addDays(review.day, -7) : review.day.slice(0, 8) + '01',
          to: review.weekly ? addDays(review.day, -1) : review.day,
          metric: { payments: 'collected', expenses: 'expenses', profit: 'profit', overdue: 'overdue' }[
            review.view
          ],
        }
      : { from: today.slice(0, 8) + '01', to: today, metric: 'profit' });
  const metric = match
    ? /^прибыл/.test(match[1])
      ? 'profit'
      : {
          поступления: 'collected',
          расходы: 'expenses',
          долг: 'debt',
          просрочку: 'overdue',
          просрочка: 'overdue',
          'остаток в кассе': 'cash',
          'остаток на счетах': 'cash',
        }[match[1]] || source.metric
    : source.metric;
  if (!names[metric]) return { error: 'Уточните сумму. Например, «Расшифруй прибыль» или «Расшифруй расходы».' };
  const requested = match?.[2] ? Number(match[2].replace(/ /g, '').replace(',', '.')) : undefined;
  if (axis === 'expenses' && metric !== 'expenses') return null;
  if (axis === 'contracts' && ['expenses', 'cash'].includes(metric)) return null;
  return {
    ...source,
    metric,
    requested,
    axis:
      metric === 'cash'
        ? 'accounts'
        : axis || (next || back ? prior.axis : metric === 'expenses' ? 'expenses' : 'contracts'),
    offset: next || back ? Math.max(0, prior.offset + (next ? pageSize : -pageSize)) : 0,
  };
}
async function answer(pool, userId, req, disabled = new Set()) {
  if (req.error) return fail(req.error);
  if (
    disabled.has(req.compare ? 'compare_periods' : 'get_summary') ||
    (req.axis === 'investors' && disabled.has('investor_profit'))
  )
    return fail('Этот отчёт временно отключён.');
  const { accountId, compare, from, to, axis, metric } = req;
  const data = await loadBusiness(pool, userId, [
    'accounts',
    'customers',
    'sales',
    'investors',
    'expenses',
    'settings',
    ...(metric === 'cash' ? ['retailSales'] : []),
  ]);
  const { accounts, investors, customers, expenses } = data;
  const namesById = new Map(customers.map((c) => [c.id, c.name]));
  const accountNames = new Map(accounts.map((a) => [a.id, a.name]));
  const own = accounts.filter((a) => !accountId || (a.id === accountId && !a.isArchived));
  if (accountId && !own.length) return fail('Счёт больше недоступен. Обновите отчёт.');
  const inRange = (d) => (!from || mskDay(d) >= from) && (!to || mskDay(d) <= to);
  const settings = data.settings[0] || {};
  const ids = new Set(investors.map((i) => i.id));
  await domain.ready;
  const funded = domain.expandFundedSales(data.sales);
  const groups = new Map();
  function add(key, name, value, sale) {
    if (!value) return;
    const row = groups.get(key) || { name, sale, value: 0 };
    row.value += value;
    groups.set(key, row);
  }
  const accountLabel = (id) => tidy(accountNames.get(id) || 'Без счёта');
  const rows = [];
  if (metric === 'cash') {
    if (disabled.has('reconcile_accounts')) return fail('Сверка счетов временно отключена.');
    const cash = require('./reconciliation')
      .audit(data)
      .accounts.filter((a) => !accountId || accountId === a.id);
    const sum = (field) => money(cash.reduce((n, a) => n + a[field], 0));
    rows.push(
      table(
        ['Состав', 'Сумма'],
        [
          ['Начальный остаток и переводы', sum('initial')],
          ['Поступления', sum('receipts')],
          ['Расходы', sum('expenses')],
          ['Розница за вычетом возвратов', sum('retailNet')],
          ['Остаток', sum('balance')],
        ]
      )
    );
    for (const a of cash) add(a.id, accountLabel(a.id), a.balance);
  } else if (axis === 'investors') {
    if (metric !== 'profit') return fail('Начисления по инвесторам доступны из расшифровки прибыли.');
    const P = await import('../../shared/profit.js');
    for (const a of own) {
      const members = new Set([a.ownerId, ...(a.type === 'POOL' ? a.poolMemberIds || [] : [])]);
      const sales = funded.filter((s) => s.accountId === a.id);
      for (const i of investors.filter((i) => members.has(i.id))) {
        const accruals = P.investorProfitAccruals(
          a,
          investors,
          sales,
          i.id,
          !!settings.profitFromPaymentsOnly,
          expenses
        );
        add(
          i.id,
          tidy(i.name),
          accruals.filter((r) => inRange(r.date)).reduce((n, r) => n + r.amount, 0)
        );
      }
    }
  } else if (metric === 'expenses') {
    for (const e of expenses) {
      if ((accountId && e.accountId !== accountId) || !inRange(e.date)) continue;
      const category = String(e.id).startsWith('exp_sale_') ? 'Закуп' : e.category || 'Прочее';
      if (axis === 'accounts') add(e.accountId, accountLabel(e.accountId), Number(e.amount));
      else add(category, tidy(category), Number(e.amount));
    }
  } else {
    let income = 0,
      profit = 0;
    for (const s of funded) {
      if (
        (accountId && s.accountId !== accountId) ||
        !isCustomerSale(s, ids) ||
        (compare && s.type !== 'INSTALLMENT')
      )
        continue;
      let value = 0;
      if (metric === 'profit') {
        for (const m of domain.moneyIn(s))
          if (m.amount && inRange(m.date)) {
            income += m.amount;
            const part = domain.moneyInProfit(s, m, false);
            profit += part;
            value += part;
          }
      } else if (metric === 'collected') {
        for (const m of collectionPayments(s, !!settings.collectedWithoutDownPayment))
          if (m.amount && inRange(compare ? m.actualDate || m.date : m.date)) value += m.amount;
      } else if (metric === 'overdue')
        value = compare ? require('./analytics').overdueOn(s, to) : domain.overdueAmount(s);
      else value = Number(s.remainingAmount || 0);
      if (axis === 'accounts') add(s.accountId, accountLabel(s.accountId), value);
      else add(s.id, tidy(namesById.get(s.customerId)) + ' · ' + tidy(s.productName), value, s);
    }
    if (metric === 'profit')
      rows.push(
        table(
          ['Состав', 'Сумма'],
          [
            ['Оплаты и первые взносы', money(income)],
            ['Возврат себестоимости', money(income - profit)],
            ['Прибыль до распределения', money(profit)],
          ]
        )
      );
  }
  const list = [...groups.values()].sort((a, b) => b.value - a.value || a.name.localeCompare(b.name, 'ru'));
  const total = list.reduce((n, g) => n + g.value, 0);
  const title = axis === 'investors' ? 'Начислено участникам' : names[metric];
  if (req.requested != null && Math.abs(req.requested - total) > 0.5)
    rows.unshift('По этим условиям получается ' + money(total) + '. Указанная сумма не совпадает.');
  const offset = req.offset < list.length ? req.offset : 0;
  const page = list.slice(offset, offset + pageSize);
  const detail = page.map((g) => [g.name, money(g.value)]);
  detail.push(['Итого', money(total)]);
  rows.push(
    table(
      [{ accounts: 'Счёт', investors: 'Инвестор', expenses: 'Статья', contracts: 'Договор' }[axis], title],
      detail
    )
  );
  if (list.length > pageSize)
    rows.push(
      'Строки ' + (offset + 1) + '–' + (offset + page.length) + ' из ' + list.length + '. Итог по всему списку.'
    );
  if (axis === 'investors')
    rows.push(
      'Начисления по условиям счетов, до выплат. В месячных пулах открытый месяц предварительный, расходы и даты распределения могут отличаться от валовой прибыли.'
    );
  const numbers = page.some((g) => g.sale)
    ? require('../../shared/contractNumbers').contractNumbers(data.sales, customers)
    : {};
  const links = page.flatMap((g) =>
    g.sale
      ? [
          {
            label: numbers[g.sale.id] ? 'Договор №' + numbers[g.sale.id] : 'Открыть договор',
            description: g.name,
            ref: 'report-sale:' + g.sale.id,
          },
        ]
      : []
  );
  const controls = [
    ...(offset ? ['Назад к строкам'] : []),
    ...(offset + page.length < list.length ? ['Ещё строки'] : []),
    ...(metric === 'cash'
      ? []
      : metric === 'expenses'
      ? ['expenses', 'accounts']
      : metric === 'profit'
      ? ['contracts', 'accounts', 'investors']
      : ['contracts', 'accounts']
    )
      .filter((k) => k !== axis)
      .map((k) => axes[k]),
  ];
  const scope = accountId ? accountLabel(accountId) : 'Все счета';
  const period =
    ['cash', 'debt'].includes(metric) || (metric === 'overdue' && !compare)
      ? 'На сегодня'
      : metric === 'overdue'
      ? 'На ' + ru(to)
      : (from ? ru(from) : 'Начало учёта') + ' — ' + (to ? ru(to) : 'сегодня');
  const reply = [scope, period, '### ' + title, ...rows].join('\n\n');
  return {
    reply,
    reportContext: { account: scope, metric: title, period },
    breakdownContext: { accountId, compare, from, to, metric, axis, offset },
    actions: [...(controls.length ? options(controls) : []), ...(links.length ? options(links) : [])],
  };
}
module.exports = { request, answer, options };
