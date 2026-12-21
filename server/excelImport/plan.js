// Только подготовка. Никаких записей, внешних запросов и исправлений исходных сумм.
const { independentRows } = require('./groups');
const { compareImport } = require('./repeat');
const { hash } = require('../ai/canonical');
const { normalizePhone } = require('../phone-utils');
const { mskDay } = require('../ai/collections');
const fail = (message) => {
  throw Object.assign(new Error(message), { status: 400 });
};
const key = (s) =>
  String(s ?? '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ');
const present = (v) => v !== undefined && v !== null && v !== '';
const txt = (v, n = 180) => {
  if (!present(v)) return '';
  if (
    !['number', 'string'].includes(typeof v) ||
    String(v).length > n ||
    /[\0-\x1f]|#ОШИБКА!|^[=+@]/u.test(String(v).trim())
  )
    fail('Проверьте текст или формулу в ячейке.');
  return String(v).trim();
};
function cents(v, field) {
  if (
    typeof v === 'number' &&
    Number.isFinite(v) &&
    v >= 0 &&
    v <= 1e10 &&
    Math.abs(v * 100 - Math.round(v * 100)) < 0.0001
  )
    return Math.round(v * 100);
  if (!['string', 'number'].includes(typeof v)) fail('Проверьте сумму в поле «' + field + '».');
  const s = String(v ?? '')
    .trim()
    .replace(/\s*(₽|руб\.?|р\.?|rub)$/iu, '')
    .trim();
  if (!/^(?:\d{1,11}|\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,3})(?:[.,]\d{1,2})?$/.test(s))
    fail('Проверьте сумму в поле «' + field + '».');
  const n = Number(s.replace(/\s/g, '').replace(',', '.'));
  if (n > 1e10) fail('Слишком большая сумма в поле «' + field + '».');
  return Math.round(n * 100);
}
function phone(v) {
  if (!present(v)) return '';
  if (!/^[+()\d \u00a0–-]+$/.test(String(v))) fail('Проверьте телефон.');
  return normalizePhone(String(v)).phone || fail('Проверьте телефон.');
}
const plusMonths = (iso, count) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + count, Math.min(d, new Date(Date.UTC(y, m + count, 0)).getUTCDate())))
    .toISOString()
    .slice(0, 10);
};
const iso = (d) => d + 'T12:00:00.000Z';
const money = (n) => n / 100;
const totalLine = /^(?:итого|всего|итог|общая сумма)\s*:?$/iu;
const fields = () => import('../../shared/excelColumns.js');
const schedule = () => import('../../shared/salePlan.js');
const refKey = (v) => key(txt(v, 80));
const byType = (items, type) => items.filter((i) => i.type === type).map((i) => i.data);
const monthFormat = new Intl.DateTimeFormat('ru', { month: 'long', timeZone: 'UTC' });

// Горизонтальная ведомость. План строится только из дат, поступления —
// только из непустых сумм. Проверяем каждую строку до записи и при подтверждении.
function monthlyCalendar(row, options, start, today, asDate) {
  const { values: v, calendar } = row;
  const balance = options.mode === 'balance';
  if (!balance && options.monthly !== true) fail('Подтвердите перенос оплат по датам графика.');
  if (
    !Array.isArray(calendar) ||
    calendar.length > 12 ||
    row.months.length ||
    present(v.amount) ||
    present(v.date)
  )
    fail('Оставьте один источник помесячных оплат.');
  const seen = new Set(),
    slots = [],
    payments = [];
  let covered = 0;
  const missingDates = [];
  for (const cell of calendar) {
    const { month, due, actual } = cell;
    if (!Number.isInteger(month) || month < 1 || month > 12 || seen.has(month))
      fail('Проверьте повторяющиеся месяцы в графике.');
    seen.add(month);
    const amount = present(cell.amount) ? cents(cell.amount, 'Оплата за месяц ' + month) : 0;
    covered += amount;
    const day = asDate(due);
    if (due) {
      if (!day || Number(day.slice(5, 7)) !== month || day < start)
        fail('Проверьте дату по графику за месяц ' + month + '.');
      slots.push({ row, day, amount: 0 });
    }
    if (actual && !amount) fail('Указана дата поступления без суммы.');
    if (!amount || balance) continue;
    const paidOn = actual ? asDate(actual) : day;
    if (!paidOn || paidOn > today || paidOn < start) {
      missingDates.push(monthFormat.format(Date.UTC(2000, month - 1)));
      continue;
    }
    payments.push({ date: paidOn, amount: money(amount), bySchedule: !actual });
  }
  slots.sort((a, b) => a.day.localeCompare(b.day));
  if (!slots.length || !/^\d{1,2}$/.test(String(v.term)) || slots.length !== Number(v.term))
    fail(
      'Число дат в графике (' +
        slots.length +
        ') не совпадает со сроком. Проверьте лишние или пропущенные даты.'
    );
  for (let i = 1; i < slots.length; i++) {
    if (plusMonths(slots[i - 1].day, 1).slice(0, 7) !== slots[i].day.slice(0, 7))
      fail('В графике пропущен месяц. Проверьте год и даты по порядку.');
  }
  if (missingDates.length)
    fail(
      'Укажите фактическую дату поступления за ' +
        missingDates.join(', ') +
        '. Выберите день от оформления до сегодня.'
    );
  const total = cents(v.total, 'Цена рассрочки');
  const down = present(v.down) ? cents(v.down, 'Первый взнос') : 0;
  const monthly = cents(v.monthlyDue, 'Ежемесячный платёж');
  const last = total - down - monthly * (slots.length - 1);
  if (!monthly || last <= 0 || monthly > total - down)
    fail('Сверьте срок, взнос и ежемесячный платёж. На последний месяц не остаётся суммы.');
  slots.forEach((p, i) => {
    p.amount = i === slots.length - 1 ? last : monthly;
  });
  if (!balance) return { slots, payments };

  // При переносе только долгов погашаем первые сроки по очереди, включая
  // частичную оплату. В кассу и историю платежей эти суммы не добавляются.
  if (present(v.paid) && cents(v.paid, 'Итого оплачено') !== covered + down)
    fail('Сумма по месяцам и взнос расходятся с «Итого оплачено».');
  if (total - down - covered !== cents(v.debt, 'Остаток долга'))
    fail('Остаток расходится с ценой, взносом и оплатами по месяцам.');
  for (const slot of slots) {
    const paid = Math.min(slot.amount, covered);
    covered -= paid;
    slot.amount -= paid;
  }
  return { slots: slots.filter((p) => p.amount > 0), payments };
}
function accountsFor(items, locked = []) {
  const investors = new Map(byType(items, 'investors').map((i) => [i.id, i]));
  return byType(items, 'accounts')
    .filter(
      (a) =>
        !a.isArchived &&
        a.type !== 'POOL' &&
        !a.poolAccounting &&
        !a.reinvestPlan &&
        !locked.includes(a.id) &&
        (!a.ownerId || (investors.has(a.ownerId) && !investors.get(a.ownerId).isArchived))
    )
    .map((a) => ({
      id: a.id,
      name: a.name,
      main: !!a.isMain || a.type === 'MAIN',
      investor: investors.get(a.ownerId)?.name,
      ownerId: a.ownerId,
      rate: investors.get(a.ownerId)?.profitPercentage,
    }));
}
async function planImport(params) {
  const full = await calculate(params);
  const {
    input: { rows, options },
  } = params;
  if (full.preview.issues.length && !full.globalFailure) {
    const connected = independentRows(rows, full.preview.issues);
    if (connected) {
      const { safe, skipped } = connected;
      const clean = await calculate({ ...params, input: { rows: safe, options } });
      if (!clean.preview.issues.length && clean.records.length) {
        const counts = {
          sales: clean.preview.summary.sales,
          customers: clean.preview.summary.customers,
          payments: clean.preview.summary.payments,
          excluded: skipped.length,
        };
        if (options.partial === true) {
          clean.preview.partial = counts;
          clean.preview.excluded = skipped;
          clean.preview.reasons = full.preview.issues;
          return clean;
        }
        full.preview.available = counts;
      }
    }
  }
  return full;
}
async function calculate({
  userId,
  input,
  items,
  limits,
  locked = [],
  today = mskDay(),
  batch,
  at,
  ledger,
  pastRefs,
}) {
  const [
    { columnsFor, asDate, fundingParts },
    { reconcileSalePaymentPlan },
    { normalizeFunding, splitByShares },
  ] = await Promise.all([fields(), schedule(), import('../../shared/funding.js')]);
  const { rows, options: o } = input || {};
  if (
    !Array.isArray(rows) ||
    !rows.length ||
    rows.length > 25000 ||
    !['contracts', 'balance'].includes(o?.mode)
  )
    fail('Проверьте строки и режим импорта.');
  const balance = o.mode === 'balance';
  let globalFailure = false;
  const delta = { updated: 0, unchanged: 0, existingPayments: 0, added: 0 };
  const schedules = new Map();
  const date = (v, field) => asDate(v) || fail('Укажите точную дату в поле «' + field + '».');
  const id = (part, ...args) => 'xl_' + part + '_' + hash([userId, batch, ...args]).slice(0, 28);
  const issues = [],
    records = [],
    details = [],
    sales = [],
    paymentRows = [];
  const issue = (row, message) => issues.push({ sheet: row.sheet, line: row.line, message });
  const step = (row, fn) => {
    try {
      fn();
    } catch (e) {
      if (e.status !== 400) throw e;
      issue(row, e.message);
    }
  };
  const add = (type, data) => {
    records.push({ type, data: { ...data, userId, createdByUserId: userId } });
    return records[records.length - 1].data;
  };
  const known = byType(items, 'sales').filter((s) => s.status !== 'DELETED');
  const customers = byType(items, 'customers'),
    investors = byType(items, 'investors');
  const accounts = accountsFor(items, locked),
    newAccounts = new Map();
  const names = new Map(),
    phones = new Map(),
    contracts = new Map(),
    refs = new Map();
  const put = (map, k, value) => {
    if (!k) return;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(value);
  };
  const index = (c) => {
    put(names, key(c.name), c);
    put(phones, normalizePhone(String(c.phone || '')).phone, c);
  };
  customers.forEach(index);
  const saleKey = (cid, product, start) => JSON.stringify([cid, key(product), start]);
  const existing = new Set(
    known.map((s) => saleKey(s.customerId, s.productName, mskDay(new Date(s.startDate).getTime() || 0)))
  );
  const usedRefs = new Set(known.map((s) => key(s.importInfo?.ref)).filter(Boolean));
  const previous = new Map();
  for (const s of known) if (s.importInfo?.ref) put(previous, key(s.importInfo.ref), s);
  const previousProducts = new Set(known.map((s) => saleKey(s.customerId, s.productName, '')));
  const carried = new Set(
    known.filter((s) => s.importInfo?.opening).map((s) => saleKey(s.customerId, s.productName, ''))
  );
  const touched = new Map();
  const fresh = new Set();
  const groups = new Map();
  function customer(row) {
    const v = row.values;
    const group = row.group == null ? null : row.sheet + ':' + row.group;
    const name = txt(v.name),
      p = phone(v.phone),
      address = txt(v.address, 400);
    if (!name || !/\p{L}/u.test(name)) fail('Укажите имя клиента.');
    const sameName = names.get(key(name)) || [],
      samePhone = p ? phones.get(p) || [] : [];
    if (samePhone.length > 1 || (samePhone.length === 1 && key(samePhone[0].name) !== key(name)))
      fail('Телефон совпал с другой карточкой. Проверьте клиента.');
    if (!samePhone.length && sameName.length) {
      const joined = group && groups.get(group) === sameName[0].id && fresh.has(sameName[0].id);
      if (p || sameName.length > 1 || (!joined && (!touched.has(sameName[0].id) || !sameName[0].phone)))
        fail('Совпало только имя. Уточните телефон, чтобы не объединить однофамильцев.');
    }
    const combinedPhones = present(v.extraPhones)
      ? String(v.extraPhones)
          .split(/[,;\n]/)
          .map((s) => phone(s.trim()))
      : [];
    const extras = [phone(v.phone2), phone(v.phone3), ...combinedPhones].filter(Boolean);
    const combined = txt(v.passport, 24).replace(/\s/g, '');
    if (combined && (!/^\d{10}$/.test(combined) || present(v.passportSeries) || present(v.passportNumber)))
      fail('Проверьте паспорт. Укажите серию и номер один раз, всего 10 цифр.');
    const passportSeries = combined ? combined.slice(0, 4) : txt(v.passportSeries, 12).replace(/\s/g, ''),
      passportNumber = combined ? combined.slice(4) : txt(v.passportNumber, 15).replace(/\s/g, '');
    if (
      (passportSeries && !/^\d{4}$/.test(passportSeries)) ||
      (passportNumber && !/^\d{6}$/.test(passportNumber))
    )
      fail('Проверьте паспорт. Серия — 4 цифры, номер — 6. Сохраните начальные нули.');
    const birthDate = present(v.birthDate) ? date(v.birthDate, 'Дата рождения') : '';
    if (birthDate && birthDate >= today) fail('Проверьте дату рождения.');
    const extraPhones = [...new Set(extras.filter((n) => n !== p))].map((phone) => ({ phone }));
    if (extraPhones.length > 2) fail('У клиента больше двух дополнительных номеров. Выберите два номера.');
    const data = {
      address,
      passportSeries,
      passportNumber,
      passportIssuedBy: txt(v.passportIssuedBy, 350),
      birthDate,
      notes: txt(v.notes, 1200),
      extraPhones: extraPhones.length ? extraPhones : null,
    };
    let c = samePhone[0] || sameName[0];
    if (c?.isArchived) fail('Клиент в архиве. Сначала проверьте его карточку.');
    if (!c) {
      c = add('customers', {
        id: id('c', key(name), p),
        name,
        phone: p,
        address,
        email: '',
        trustScore: 100,
        notes: '',
      });
      fresh.add(c.id);
      index(c);
    }
    if (fresh.has(c.id))
      for (const [field, value] of Object.entries(data)) {
        if (!value) continue;
        if (c[field] && hash(c[field]) !== hash(value))
          fail('У клиента разные данные в строках. Проверьте карточку.');
        c[field] = value;
      }
    if (group) {
      if (groups.has(group) && groups.get(group) !== c.id) fail('В одной группе указаны разные клиенты.');
      groups.set(group, c.id);
    }
    touched.set(c.id, c);
    return c;
  }
  const investorNames = new Set(investors.map((i) => key(i.name)));
  const existingAccounts = byType(items, 'accounts').length;
  let mainAccount;
  function account(v) {
    const value = txt(v.account),
      label = /^[-–—]$|^нет$/i.test(value) ? '' : value;
    if (/%| · /.test(label)) fail('Совместное финансирование требует отдельной проверки долей.');
    const k = 'account:' + label;
    const selected = o.accounts?.[k];
    const found = accounts.find((a) => a.id === selected);
    if (found) return found;
    if (newAccounts.has(k)) return newAccounts.get(k);
    if (selected === 'new-main' && !existingAccounts) {
      if (mainAccount) return mainAccount;
      const a = add('accounts', {
        id: id('main'),
        name: 'Основной счёт',
        type: 'MAIN',
        isMain: true,
        ownerId: null,
        balance: 0,
        currency: 'RUB',
        isArchived: false,
      });
      mainAccount = a;
      return a;
    }
    if (!label || selected !== 'new-investor') fail('Выберите доступный счёт для договора.');
    if (investorNames.has(key(label))) fail('Инвестор уже есть. Выберите его действующий счёт.');
    const share = cents(o.shares?.[k], 'Доля прибыли');
    if (share > 10000) fail('Доля инвестора должна быть от 0 до 100%.');
    const investor = add('investors', {
      id: id('i', key(label)),
      name: label,
      joinedDate: at,
      initialAmount: 0,
      profitPercentage: share / 100,
      permissions: { canViewContracts: false, canViewHistory: false },
      phone: '',
      email: '',
      notes: 'Импорт из Excel',
    });
    investorById.set(investor.id, investor);
    investorNames.add(key(label));
    const a = add('accounts', {
      id: id('a', investor.id),
      name: 'Счёт · ' + label,
      ownerId: investor.id,
      type: 'INVESTOR',
      currency: 'RUB',
      balance: 0,
      isArchived: false,
    });
    newAccounts.set(k, a);
    return a;
  }
  const investorById = new Map(investors.map((i) => [i.id, i]));
  function sourcesFor(v, buy) {
    const raw = v.funding || (/%| · /.test(String(v.account || '')) ? v.account : '');
    if (!raw) {
      const acc = account(v);
      if (present(v.rate)) {
        const rate = cents(String(v.rate).replace(/\s*%$/, ''), 'Доля прибыли инвестора');
        if (
          rate > 10000 ||
          !acc.ownerId ||
          rate !== Math.round((investorById.get(acc.ownerId)?.profitPercentage ?? NaN) * 100)
        )
          fail('Доля прибыли не совпадает с условиями инвестора. Проверьте счёт и процент.');
      }
      return { acc };
    }
    if (!limits.cofund) fail('Закуп с нескольких счетов доступен на тарифах Бизнес и Бизнес Pro.');
    if (balance || !buy) fail('Для совместного закупа требуется история и цена закупа.');
    if (o.confirmFunding !== true) fail('Подтвердите проверку финансирования закупа.');
    if (present(v.rate)) fail('Для нескольких счетов проверьте условия каждого инвестора отдельно.');
    const parts = fundingParts(raw);
    if (!parts?.length) fail('Укажите счета и доли, например Касса: 60%; Иван: 40%.');
    const accounts = parts.map((p) => account({ account: p.label }));
    const acc = accounts[0];
    if (v.funding && v.account && account(v).id !== acc.id)
      fail('Первый счёт закупа должен совпадать с основным.');
    const values = parts.map((p) => cents(p.value, 'Часть закупа'));
    const percent = parts[0].percent;
    if (values.some((n) => !n) || values.reduce((a, b) => a + b, 0) !== (percent ? 10000 : buy))
      fail('Части закупа должны составлять ровно 100% или сумму закупа.');
    const amounts = percent
      ? splitByShares(
          money(buy),
          values.map((n) => ({ share: n / 10000 }))
        )
      : values.map(money);
    const funding = accounts.map((a, i) => ({ accountId: a.id, amount: amounts[i] }));
    const checked = normalizeFunding({ funding, accountId: acc.id, buyPrice: money(buy) });
    if (!checked.funding || amounts.some((n) => n <= 0) || hash(checked.funding) !== hash(funding))
      fail('Проверьте доли. Счета не должны повторяться, суммы должны быть положительными.');
    return { acc, funding, breakdown: accounts.map((a, i) => ({ name: a.name, amount: amounts[i] })) };
  }
  let newIncome = 0;
  let ignored = 0,
    slots = 0,
    settled = 0;
  const control = { paid: 0, debt: 0, total: 0 };
  const summary = {
    customers: 0,
    investors: 0,
    sales: 0,
    payments: 0,
    total: 0,
    down: 0,
    received: 0,
    remaining: 0,
    purchase: 0,
    cash: 0,
  };
  const sources = new Set();
  for (const row of rows) {
    const v = row?.values;
    if (
      !row ||
      !['customers', 'payments', 'sales', 'schedule'].includes(row.role) ||
      (row.group != null && (!Number.isInteger(row.group) || row.group < 0 || row.group > row.line)) ||
      !Number.isInteger(row.sheet) ||
      !Number.isInteger(row.line) ||
      row.line < 1 ||
      row.line > 25000 ||
      row.sheet < 0 ||
      row.sheet >= 200 ||
      !v ||
      typeof v !== 'object' ||
      Array.isArray(v) ||
      Object.keys(v).some(
        (k) =>
          !columnsFor[row.role].includes(k) ||
          !['number', 'string'].includes(typeof v[k]) ||
          String(v[k]).length > 4000
      ) ||
      !Array.isArray(row.months) ||
      row.months.length > 200 ||
      (row.role !== 'sales' && row.months.length > 0) ||
      row.months.some(
        (m) =>
          !m ||
          typeof m.date !== 'string' ||
          m.date.length > 80 ||
          !['number', 'string'].includes(typeof m.amount) ||
          String(m.amount).length > 80
      )
    )
      fail('Проверьте сопоставление колонок.');
    const pos = row.sheet + '-' + row.line;
    if (sources.has(pos)) fail('Одна строка указана дважды.');
    sources.add(pos);
    if (Object.values(v).some((value) => String(value).includes('#ОШИБКА!'))) {
      issue(row, 'Пересчитайте формулы в Excel и сохраните файл.');
      continue;
    }
    if (totalLine.test(String(v.name || '').trim())) {
      ignored++;
      continue;
    }
    if (row.role === 'customers') step(row, () => customer(row));
    else if (row.role === 'schedule')
      step(row, () => {
        const ref = refKey(v.ref);
        if (!ref) fail('Для графика укажите номер договора на обоих листах.');
        const day = date(v.scheduleDate, 'Дата по графику'),
          amount = cents(v.scheduleAmount, 'Сумма по графику');
        if (!amount) fail('Сумма по графику должна быть больше нуля.');
        put(schedules, ref, { row, day, amount });
      });
    else if (row.role === 'payments') paymentRows.push(row);
    else sales.push(row);
  }
  if (balance && paymentRows.length) fail('Для переноса остатков отключите лист с оплатами.');
  const deals = [],
    byName = new Map(),
    byPhone = new Map();
  for (const row of sales)
    step(row, () => {
      const v = row.values;
      const calendar =
        row.calendar && monthlyCalendar(row, o, date(v.start, 'Дата оформления'), today, asDate);
      if (balance && cents(v.debt, 'Остаток долга') === 0) {
        settled++;
        return;
      }
      const c = customer(row),
        ref = refKey(v.ref);
      const product = txt(v.product) || (balance ? 'Начальный остаток' : '');
      if (!product) fail('Укажите товар.');
      // Дата среза долга не заменяет дату заключения договора.
      // Если столбец выбран, даже пустая ячейка требует исправления.
      const asOf = balance ? date(o.asOf, 'Дата переноса') : null;
      const useTransferDate = balance && !Object.hasOwn(v, 'start') && o.useTransferDate === true;
      const start = useTransferDate ? asOf : date(v.start, 'Дата оформления');
      if (start > today) fail('Дата оформления ещё не наступила.');
      if (balance && asOf > today) fail('Дата переноса ещё не наступила.');
      if (balance && start > asOf) fail('Дата оформления позже даты переноса долга.');
      const total = cents(balance ? v.debt : v.total, balance ? 'Остаток долга' : 'Цена рассрочки');
      if (!total) fail('Сумма должна быть больше нуля.');
      const buy = balance ? total : cents(v.purchase, 'Цена закупа');
      const down = balance || !present(v.down) ? 0 : cents(v.down, 'Первый взнос');
      if (down > total) fail('Первый взнос превышает цену.');
      if (calendar && ref && schedules.has(ref)) fail('Выберите один источник графика.');
      const custom = calendar?.slots || (ref ? schedules.get(ref) : null);
      const rawDuration = balance ? v.left : v.term;
      const duration = present(rawDuration)
        ? rawDuration
        : custom?.length || (balance ? o.months : undefined);
      if (!balance && !custom && !present(v.term)) fail('Укажите срок в месяцах.');
      if (!/^[0-9]{1,3}$/.test(String(duration))) fail('Укажите срок в месяцах целым числом.');
      const term = Number(duration);
      if (!Number.isInteger(term) || term < 1 || term > 600 || (total > down && total - down < term))
        fail('Проверьте срок в месяцах.');
      if ((slots += term) > 150000) {
        globalFailure = true;
        fail('Разделите большую книгу на несколько файлов.');
      }
      if (custom) {
        custom.sort((a, b) => a.day.localeCompare(b.day));
        if (custom.length !== term || custom.reduce((a, b) => a + b.amount, 0) !== total - down)
          fail('График не совпадает со сроком или суммой к оплате.');
        for (const [i, p] of custom.entries()) {
          const q = p.row.values;
          if (
            (i && p.day === custom[i - 1].day) ||
            (q.name && key(q.name) !== key(c.name)) ||
            (q.phone && phone(q.phone) !== c.phone) ||
            (q.product && key(q.product) !== key(product)) ||
            (q.start && date(q.start, 'Дата оформления') !== start)
          )
            fail('Проверьте даты и клиента в графике.');
        }
        const specified = balance ? v.next : v.first;
        if (present(specified) && date(specified, 'Первая дата графика') !== custom[0].day)
          fail('Первая дата не совпадает с графиком.');
      }
      const first = custom
        ? custom[0].day
        : balance
        ? date(present(v.next) ? v.next : o.next, 'Следующий платёж')
        : present(v.first)
        ? date(v.first, 'Первый платёж')
        : plusMonths(start, 1);
      if (balance && !custom && !present(v.next) && first < asOf)
        fail('Следующий платёж раньше даты переноса долга.');
      if (balance && first < asOf && o.confirmOverdue !== true)
        fail('Дата раньше переноса долга. Подтвердите сохранение просрочки.');
      if (first < start) fail('Первый платёж раньше даты оформления.');
      const k = saleKey(c.id, product, start),
        base = saleKey(c.id, product, '');
      if (ref && pastRefs?.has(hash([userId, ref])) && !previous.has(ref))
        fail('Договор из прошлой загрузки удалён или его номер изменён. Проверьте вручную.');
      const old = o.repeat === true && ref && previous.get(ref)?.length === 1 ? previous.get(ref)[0] : null;
      if (
        contracts.has(k) ||
        (ref && refs.has(ref)) ||
        (!old &&
          (existing.has(k) ||
            (ref && usedRefs.has(ref)) ||
            carried.has(base) ||
            (balance && previousProducts.has(base))))
      )
        fail('Возможный дубль договора. Сверьте товар, дату и номер.');
      if (balance && /^(завершен|закрыт|погашен|completed|closed)$/.test(key(v.status)))
        fail('У закрытого договора не может быть остатка долга.');
      if (
        v.status &&
        !/^(активен|активный|действует|открыт|завершен|закрыт|погашен|просрочен|active|completed|closed)$/u.test(
          key(v.status)
        )
      )
        fail('Проверьте статус договора. Черновики и удалённые договоры не переносятся.');
      if (old && (!v.phone || old.customerId !== c.id))
        fail('Для повторной загрузки проверьте телефон клиента и номер договора.');
      const { acc, funding, breakdown } = sourcesFor(v, buy);
      const deal = {
        old,
        custom,
        calendar,
        funding,
        breakdown,
        row,
        c,
        product,
        ref,
        start,
        asOf,
        useTransferDate,
        first,
        total,
        buy,
        down,
        term,
        acc,
        entries: [],
        unique: new Set(),
      };
      deals.push(deal);
      contracts.set(k, deal);
      if (ref) {
        refs.set(ref, deal);
        usedRefs.add(ref);
      }
      put(byName, key(c.name), deal);
      put(byPhone, normalizePhone(c.phone).phone, deal);
    });
  for (const [ref, parts] of schedules)
    if (!refs.has(ref)) issue(parts[0].row, 'Нет договора для графика. Проверьте номер.');
  function payment(d, v) {
    const amount = cents(v.amount, 'Сумма платежа'),
      day = date(v.date, 'Дата оплаты');
    if (!amount || day < d.start || day > today)
      fail('Проверьте сумму или дату оплаты. Будущие платежи нельзя считать полученными.');
    const k = day + '_' + amount;
    if (d.unique.has(k)) fail('Две одинаковые оплаты в один день. Проверьте возможный дубль.');
    d.unique.add(k);
    d.entries.push({ amount, day, bySchedule: v.bySchedule === true });
  }
  for (const row of paymentRows)
    step(row, () => {
      const v = row.values;
      const mark = key(v.payStatus),
        note = key(v.note);
      if (
        /^(?:нет платежей|план|плановый|удален|отменен|не оплачен|ожидается|planned|deleted)$/.test(mark) ||
        /^(?:план|по графику|нет платежей|удален)(?: |$)/.test(note)
      ) {
        ignored++;
        return;
      }
      if (mark && !/^(оплата|оплачен|оплачено|принят|получен|внесен|paid|done)$/.test(mark))
        fail('Непонятный статус оплаты. Уточните фактическое поступление.');
      const ref = refKey(v.ref),
        name = key(v.name),
        p = phone(v.phone),
        product = key(v.product),
        start = present(v.start) ? date(v.start, 'Дата оформления') : '';
      if (ref && start && refs.has(ref) && refs.get(ref).start !== start)
        fail('Дата оформления в платеже отличается от даты договора с этим номером.');
      let list = ref ? [refs.get(ref)].filter(Boolean) : p ? byPhone.get(p) || [] : byName.get(name) || [];
      if (list.length > 500) fail('Слишком много совпадений. Укажите номер договора.');
      list = list.filter(
        (d) =>
          (!start || d.start === start) &&
          (!product || product === key(d.product)) &&
          (!name || name === key(d.c.name)) &&
          (!p || p === normalizePhone(d.c.phone).phone)
      );
      if (list.length !== 1)
        fail('Не удалось однозначно определить договор. Укажите номер договора на обоих листах.');
      if (/^(?:первый взнос|первоначальный взнос|взнос)(?: |$)/.test(note)) {
        const d = list[0];
        if (
          !d.down ||
          d.downSeen ||
          cents(v.amount, 'Взнос') !== d.down ||
          date(v.date, 'Дата взноса') !== d.start
        )
          fail('Сверьте первый взнос с суммой и датой оформления в договоре.');
        d.downSeen = true;
        ignored++;
        return;
      }
      payment(list[0], v);
    });
  for (const d of deals)
    step(d.row, () => {
      const { row, c, product, ref, start, first, total, buy, down, term, acc, entries } = d;
      const v = row.values;
      if (!balance) {
        const months = d.calendar?.payments || row.months;
        if (months.length && o.monthly !== true)
          fail('Подтвердите, что в столбцах по датам указаны реальные оплаты.');
        if ((months.length || d.calendar) && entries.length)
          fail('Оплаты есть и в строке, и на другом листе. Выберите один источник.');
        for (const m of months) {
          if (!m || typeof m !== 'object') fail('Проверьте столбцы оплат.');
          if (cents(m.amount, 'Оплата за дату') > 0) payment(d, m);
        }
        if (present(v.amount) || present(v.date)) {
          if (entries.length) fail('Указано два источника платежей. Оставьте один.');
          payment(d, v);
        }
      }
      const received = entries.reduce((sum, p) => sum + p.amount, 0);
      if (received + down > total) fail('Сумма оплат и взноса больше цены. Проверьте двойной учёт взноса.');
      const remaining = total - down - received;
      const fromFile = present(v.debt) ? cents(v.debt, 'Остаток долга') : null;
      const paid = present(v.paid) && !balance ? cents(v.paid, 'Всего оплачено') : null;
      if (paid !== null && down && !d.calendar && !['yes', 'no'].includes(o.paidIncludes))
        fail('Уточните, входит ли первый взнос в «Всего оплачено».');
      const net = paid === null ? null : paid - (d.calendar || o.paidIncludes === 'yes' ? down : 0);
      if (!balance && net !== null && net !== received)
        issue(
          row,
          `Оплаты без взноса в файле ${money(net)} ₽, по истории ${money(
            received
          )} ₽. Проверьте строки оплат или перенесите остатки.`
        );
      if (fromFile !== null && fromFile !== remaining)
        issue(
          row,
          `Остаток в файле ${money(fromFile)} ₽, по расчёту ${money(
            remaining
          )} ₽. Проверьте оплаты или выберите перенос остатков.`
        );
      if (
        !balance &&
        v.status &&
        /^(завершен|закрыт|погашен|completed|closed)$/.test(key(v.status)) !== (remaining === 0)
      )
        issue(row, 'Статус договора расходится с остатком долга.');
      const saleId = d.old?.id || id('s', c.id, product, start);
      const plan = [];
      const monthly =
        !d.custom && present(v.monthlyDue)
          ? cents(v.monthlyDue, 'Ежемесячный платёж')
          : Math.floor((total - down) / term);
      if (
        !d.custom &&
        total > down &&
        (monthly <= 0 ||
          monthly * (term - 1) >= total - down ||
          (present(v.monthlyDue) && monthly > total - down))
      )
        fail('Проверьте ежемесячный платёж, остаток и срок.');
      if (
        present(v.monthlyDue) &&
        d.custom &&
        !d.calendar &&
        d.custom.slice(0, -1).some((p) => p.amount !== cents(v.monthlyDue, 'Ежемесячный платёж'))
      )
        fail('Ежемесячный платёж расходится с графиком.');
      for (let i = 0; i < term; i++) {
        plan.push({
          id: saleId + '_slot_' + i,
          saleId,
          date: iso(d.custom ? d.custom[i].day : plusMonths(first, i)),
          amount: money(
            d.custom ? d.custom[i].amount : i === term - 1 ? total - down - monthly * i : monthly
          ),
          isPaid: false,
          isRealPayment: false,
        });
      }
      entries.sort((a, b) => a.day.localeCompare(b.day));
      for (const [i, p] of entries.entries())
        plan.push({
          id: d.old ? id('p', saleId, p.day, p.amount) : saleId + '_pay_' + i,
          saleId,
          date: iso(p.day),
          actualDate: iso(p.day),
          amount: money(p.amount),
          isPaid: true,
          isRealPayment: true,
          recordedByUserId: userId,
          importedAt: at,
          note: p.bySchedule ? 'Импорт из Excel · дата по графику' : 'Импорт из Excel',
        });
      const expense = !balance && o.purchase === true && buy > 0;
      let guarantor = txt(v.guarantor, 250),
        gp = v.guarantorPhone;
      const combined = guarantor.match(/^(.+),\s*(\+?[\d ()-]{10,})$/);
      if (combined && !gp) {
        guarantor = combined[1];
        gp = combined[2];
      }
      const second = txt(v.secondGuarantor, 250);
      if (v.secondGuarantorPhone && !second) fail('Укажите имя второго поручителя.');
      const sale = reconcileSalePaymentPlan({
        ...(d.funding && { funding: d.funding }),
        ...(second && { secondGuarantorName: second, secondGuarantorPhone: phone(v.secondGuarantorPhone) }),
        id: saleId,
        type: 'INSTALLMENT',
        customerId: c.id,
        productName: product,
        status: remaining ? 'ACTIVE' : 'COMPLETED',
        accountId: acc.id,
        startDate: iso(start),
        installments: term,
        paymentDay: Number(first.slice(-2)),
        buyPrice: money(buy),
        totalAmount: money(total),
        downPayment: money(down),
        interestRate: 0,
        remainingAmount: money(remaining),
        paymentPlan: plan,
        guarantorName: guarantor,
        guarantorPhone: phone(gp),
        notes: txt(v.saleNotes, 1200) || (balance ? 'Перенос остатка без истории оплат' : 'Импорт из Excel'),
        importInfo: {
          source: 'EXCEL',
          historical: true,
          importedAt: at,
          ref,
          opening: balance,
          ...(balance && { openingAsOf: d.asOf, usedTransferDate: d.useTransferDate }),
          purchaseMode: expense ? 'WITH_EXPENSE' : 'WITHOUT_EXPENSE',
        },
      });
      if (Math.round(sale.remainingAmount * 100) !== remaining) fail('Остаток не совпадает с графиком.');
      let appended = [];
      if (d.old) {
        const { added, existing } = compareImport(d.old, sale, ledger, fail);
        delta.existingPayments += existing;
        appended = added.map((p) => ({ amount: p.amount, date: p.actualDate.slice(0, 10) }));
        if (!added.length) delta.unchanged++;
        else {
          const updated = reconcileSalePaymentPlan({
            ...d.old,
            paymentPlan: [...d.old.paymentPlan, ...added],
            status: sale.status,
          });
          if (Math.round(updated.remainingAmount * 100) !== remaining)
            fail('Новые оплаты не сходятся с остатком.');
          records.push({ type: 'sales', data: updated, beforeHash: hash(d.old) });
          delta.updated++;
          delta.added += added.reduce((n, p) => n + Math.round(p.amount * 100), 0);
          summary.payments += added.length;
        }
      } else {
        add('sales', sale);
        if (expense)
          for (const [i, piece] of (d.funding || [{ accountId: acc.id, amount: money(buy) }]).entries())
            add('expenses', {
              id: 'exp_sale_' + saleId + (i ? '__' + piece.accountId : ''),
              saleId,
              accountId: piece.accountId,
              title: 'Закуп: ' + product,
              amount: piece.amount,
              category: 'Себестоимость',
              date: sale.startDate,
            });
        summary.payments += entries.length;
        summary.sales++;
        summary.purchase += expense ? buy : 0;
      }
      summary.total += total;
      summary.down += down;
      summary.remaining += remaining;
      summary.received += received;
      if (!d.old) newIncome += down + received;
      for (const [field, n] of Object.entries({ total: balance ? null : total, paid: net, debt: fromFile })) {
        if (n === null) control[field] = null;
        else if (control[field] !== null) control[field] += n;
      }
      details.push({
        name: c.name,
        product,
        start,
        usedTransferDate: d.useTransferDate,
        first,
        account: acc.name,
        term,
        ...(d.custom && { custom: true }),
        ...(d.breakdown && { breakdown: d.breakdown }),
        ...(d.old && { existing: true, appended }),
        overdue: balance && first < d.asOf,
        firstAmount: plan[0].amount,
        lastAmount: plan[term - 1].amount,
        sheet: row.sheet,
        line: row.line,
        remaining: money(remaining),
        received: money(received),
        fromFile: fromFile === null ? null : money(fromFile),
      });
    });
  summary.customers = byType(records, 'customers').length;
  summary.investors = byType(records, 'investors').length;
  summary.cash = newIncome + delta.added - summary.purchase;
  delta.added = money(delta.added);
  if (
    ![...Object.values(summary), ...Object.values(control)].every(
      (n) => n === null || Number.isSafeInteger(n)
    )
  )
    fail('Слишком большая общая сумма. Разделите файл и повторите сверку.');
  for (const k of ['total', 'received', 'remaining', 'down', 'purchase', 'cash'])
    summary[k] = money(summary[k]);
  for (const k of Object.keys(control))
    control[k] = control[k] === null || !details.length ? null : money(control[k]);
  const count = (s) =>
    limits.contractsCountAll
      ? !String(s.customerId || '').startsWith('system_') && !s.id.startsWith('inc_')
      : ['DRAFT', 'ACTIVE'].includes(s.status);
  const added = byType(
    records.filter((r) => !r.beforeHash),
    'sales'
  ).filter(count).length;
  const rowErrorCount = issues.length;
  if (added && limits.contracts >= 0 && known.filter(count).length + added > limits.contracts)
    issue(
      rows[0],
      `Превышен лимит тарифа. Доступно договоров для переноса в пределах лимита — ${Math.max(
        0,
        limits.contracts - known.filter(count).length
      )}.`
    );
  if (summary.investors && limits.investors >= 0 && summary.investors + investors.length > limits.investors)
    issue(rows[0], 'Превышен лимит инвесторов на действующем тарифе.');
  if (!records.length && !issues.length) issue(rows[0], 'Новых записей для импорта нет.');
  globalFailure ||= issues.length !== rowErrorCount;
  const created = new Set(byType(records, 'customers').map((c) => c.id));
  const clients = [...touched.values()].map(({ id, name, phone }) => ({
    name,
    phone: phone || '',
    existing: !created.has(id),
  }));
  return {
    records,
    globalFailure,
    preview: { summary, delta, issues, control, rows: details, ignored, clients, settled },
  };
}
module.exports = { planImport, accountsFor, fail, key };
