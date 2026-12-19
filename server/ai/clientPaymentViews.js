// Используем правила учёта приложения. Не переносим рассчитанные суммы
// в контекст беседы — каждый вопрос читает актуальный договор.
const { money, table } = require('./reportTables');
const { mskDay, openRows } = require('./collections');
const { collectionPayments } = require('../../shared/collections');
const { hash } = require('./canonical');
const safe = (x) =>
  String(x || '')
    .replace(/[|*\r\n<>]/g, ' ')
    .slice(0, 80);
const { overdueAmount } = require('../api/domain');
const date = (x) => (x && Number.isFinite(Date.parse(x)) ? mskDay(x).split('-').reverse().join('.') : '—');

function balances(sales, action, today, rowLabel) {
  const cutoff = new Date(today + 'T00:00:00+03:00');
  const debts = sales.map((s, i) => {
    const left = s.remainingAmount == null ? NaN : Number(s.remainingAmount);
    const open = s.status === 'ACTIVE' && left > 0;
    const schedule = open ? openRows(s) : [];
    const next = schedule.find((row) => row.day >= today);
    const missing =
      !Number.isFinite(left) ||
      left < 0 ||
      (!open && left > 0) ||
      (open &&
        (!schedule.length ||
          schedule.some((row) => !/^\d{4}-\d{2}-\d{2}$/.test(row.day)) ||
          Math.abs(schedule.reduce((sum, row) => sum + row.open, 0) - left) >= 1));
    return {
      label: rowLabel(s, i),
      left,
      due: missing ? null : next,
      late: missing ? NaN : open ? overdueAmount(s, cutoff) : 0,
      next: missing
        ? 'Проверьте график'
        : !open
        ? 'Погашено'
        : !next
        ? 'Нет будущих платежей'
        : (next.day === today ? 'Сегодня' : date(next.day)) + ' · ' + money(next.open),
    };
  });
  const total = debts.reduce((n, d) => n + d.left, 0);
  const late = debts.reduce((n, d) => n + d.late, 0);
  const showNext = action === 'next';
  const rows = debts.map((d) => [d.label, showNext ? d.next : money(d.left), money(d.late)]);
  if (!showNext && debts.length > 1) rows.push(['Итого', money(total), money(late)]);
  const hint = !Number.isFinite(late)
    ? 'Для проверки просрочки уточните график в договоре.'
    : !late
    ? 'Просрочки нет.'
    : showNext
    ? 'Уже просрочено ' + money(late) + '. Эта сумма указана отдельно.'
    : 'Просрочка входит в остаток долга.';
  const lines = [];
  if (showNext && debts.length > 1 && Number.isFinite(late)) {
    const earliest = debts
      .map((d) => d.due?.day)
      .filter(Boolean)
      .sort()[0];
    if (earliest) {
      const amount = debts.filter((d) => d.due?.day === earliest).reduce((n, d) => n + d.due.open, 0);
      lines.push('Ближайшая дата — ' + date(earliest) + ' · ' + money(amount));
    }
  }
  lines.push(table(['Рассрочка', showNext ? 'Ближайший платёж' : 'Остаток', 'Просрочка'], rows), hint);
  return lines.join('\n\n');
}

function history(sales, action, page) {
  const receipts = sales
    .flatMap((s) =>
      collectionPayments(s, false)
        .filter((p) => p.amount > 0)
        .map((p) => ({
          sale: s.id,
          id: p.id,
          date: p.actualDate || p.date,
          amount: p.amount,
          product: safe(s.productName),
          down: p.id === s.id + '_dp',
        }))
    )
    .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
  const last = receipts[0];
  if (!last) return { text: 'Поступлений ещё не было.' };
  if (action === 'last')
    return {
      text: [date(last.date), money(last.amount), last.product, last.down ? 'первый взнос' : '']
        .filter(Boolean)
        .join(' · '),
    };
  const limit = 8;
  const version = page || receipts.length > limit ? hash(receipts) : null;
  if (page && page.version !== version)
    return { text: 'История оплат изменилась. Откройте её заново.', changed: true };
  const offset = page?.offset || 0;
  const rows = receipts
    .slice(offset, offset + limit)
    .map((p) => [date(p.date), p.product + (p.down ? ' · первый взнос' : ''), money(p.amount)]);
  const end = offset + rows.length;
  const next = end < receipts.length ? { offset: end, version } : null;
  const count = receipts.length > limit ? ' · ' + (offset + 1) + '–' + end + ' из ' + receipts.length : '';
  return {
    next,
    text: [
      'История оплат' + count,
      table(['Дата', 'Рассрочка', 'Внесено'], rows, [false, false, true]),
      'Всего внесено ' + money(receipts.reduce((n, p) => n + p.amount, 0)) + '.',
    ].join('\n\n'),
  };
}

module.exports = { safe, date, balances, history };
