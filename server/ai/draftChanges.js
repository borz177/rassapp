// Только явные поправки к предыдущему черновику. Не угадываем единицы,
// не разрешаем менять адресата или разрешение на отправку вместе с ценой.
const { table, money } = require('./reportTables');
const fields = [
  ['buyPrice', 'Закуп', /^(?:цена закупа|закуп(?:ка)?)$/],
  [
    'totalPrice',
    'Цена продажи',
    /^(?:продажа|продажу|цена продажи|цена в рассрочку|в рассрочку|итоговая цена)$/,
  ],
  ['months', 'Срок', /^срок$/],
  ['markupPercent', 'Наценка', /^наценк[ау]$/],
  ['downPayment', 'Первый взнос', /^(?:(?:первый|первоначальный) )?взнос$/],
];
function amount(raw, unit = '') {
  return (
    Math.round(
      Number(raw.replace(/\s/g, '').replace(',', '.')) * (/^(?:тыс|к)/.test(unit) ? 1000 : 1) * 100
    ) / 100
  );
}
function edit(text) {
  if (!text || text.length > 280) return null;
  const q = text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '')
    .replace(/^(?:(?:нет|а|и|лучше|теперь|исправь|поменяй|измени|сделай|поставь|тогда)[, ]+)+/, '')
    .replace(/^(\d+)\s*(?:месяц(?:а|ев)?|мес)$/, 'срок $1 месяцев')
    .replace(/(?:первый|первоначальный) взнос/g, 'взнос')
    .replace(/цена закупа/g, 'закуп')
    .replace(/итоговая цена|цена продажи|цена в рассрочку/g, 'продажа')
    .replace(/без (?:первого )?взноса/g, 'взнос 0');
  const items = q.split(
    /(?:,\s*|\s+)(?:а |и )?(?=(?:закуп|продаж|взнос|первый|первоначальный|срок|наценк|цена|в рассрочку|итоговая))/
  );
  const values = {};
  const ambiguous = [];
  for (const item of items) {
    const m = item.match(
      /^(.+?)\s*[:—-]?\s+(?:на )?(\d{1,10}(?: \d{3})*(?:[,.]\d{1,2})?)\s*(тыс\.?|тысяч[аи]?|к|руб(?:лей|ля)?\.?|₽|месяц(?:а|ев)?|мес\.?|%|процент(?:а|ов)?)?$/
    );
    if (!m) return null;
    const field = fields.find((f) => f[2].test(m[1]))?.[0];
    if (!field) return null;
    const unit = m[3] || '';
    if (
      unit &&
      (field === 'months'
        ? !unit.startsWith('мес')
        : field === 'markupPercent'
        ? !/^(%|процент)/.test(unit)
        : /^(мес|%|процент)/.test(unit))
    )
      return { error: 'Проверьте единицы суммы, срока и наценки.' };
    const n = amount(m[2], unit);
    if (
      Object.hasOwn(values, field) ||
      n > 1e9 ||
      (field === 'months' && (!Number.isInteger(n) || n < 1 || n > 120)) ||
      (['buyPrice', 'totalPrice'].includes(field) && !n)
    )
      return {
        error: 'Проверьте значения. Для каждого поля укажите одно значение, срок от 1 до 120 месяцев.',
      };
    if (n > 0 && n < 1000 && !unit && ['buyPrice', 'totalPrice', 'downPayment'].includes(field))
      ambiguous.push({ item, n });
    values[field] = n;
  }
  if ('totalPrice' in values && 'markupPercent' in values)
    return { error: 'Укажите цену продажи или наценку, чтобы условия не противоречили друг другу.' };
  if (ambiguous.length === 1) {
    const { item, n } = ambiguous[0];
    const options = [' тысяч', ' ₽'].map((unit) => ({
      label: items.map((v) => (v === item ? v + unit : v)).join(', '),
    }));
    return {
      error: 'Уточните сумму. Вы имели в виду ' + money(n * 1000) + ' или ' + money(n) + '?',
      options,
    };
  }
  if (ambiguous.length) return { error: 'Уточните единицы сумм в рублях или тысячах.' };
  return { values };
}
function apply(draft, values) {
  const next = { ...draft, ...values };
  if ('totalPrice' in values) {
    delete next.markupPercent;
    delete next.monthlyPayment;
  }
  if ('markupPercent' in values) {
    delete next.totalPrice;
    delete next.monthlyPayment;
  }
  if ('buyPrice' in values && next.markupPercent != null) delete next.totalPrice;
  if ('months' in values && next.monthlyPayment) delete next.totalPrice;
  return next;
}
const display = (key, value) =>
  value == null
    ? '—'
    : key === 'months'
    ? value + ' мес.'
    : key === 'markupPercent'
    ? value + '%'
    : money(value);
function update({ text, history, missingFields, makeId }) {
  const W = require('./workContext');
  const work = W.create(history, text);
  const old = work.state.draft;
  if (!old || work.state.task?.name !== 'prepare_contract') return null;
  const patch = edit(text);
  if (!patch) return null;
  const stop = (reason) => ({
    reply: reason + ' Черновик сохранён без изменений.',
    actions: [],
    workContext: work.export(),
  });
  if (patch.error) {
    const result = stop(patch.error);
    if (patch.options)
      result.actions.push({
        id: makeId(),
        kind: 'choices',
        title: 'Уточните условия',
        options: patch.options,
      });
    return result;
  }
  const draft = apply(old, patch.values);
  if (draft.totalPrice && draft.downPayment >= draft.totalPrice)
    return stop('Взнос должен быть меньше цены продажи.');
  if (draft.funding && 'buyPrice' in patch.values && draft.buyPrice !== old.buyPrice)
    return stop('Поменяйте закуп вместе с распределением по счетам в форме договора.');
  const rows = fields
    .filter(([k]) => k in patch.values || old[k] !== draft[k])
    .map(([k, label]) => [label, display(k, old[k]), display(k, draft[k])]);
  const missing = missingFields(draft);
  const id = missing.length ? null : makeId();
  // Перепроверка клиента, счёта и условий в штатной форме перед сохранением.
  draft.requiresForm = true;
  work.draft(draft, missing, id);
  return {
    reply: [
      '### Изменения в черновике',
      table(['Поле', 'Было', 'Стало'], rows),
      missing.length
        ? 'Уточните ' + missing.join(', ') + '.'
        : 'Проверьте условия в форме. Договор ещё не оформлен.',
    ].join('\n\n'),
    actions: id
      ? [
          {
            id,
            kind: 'contract_form',
            draft,
            auto: false,
            review: true,
            title: 'Проверить договор',
            warnings: require('./adviser').draftChecks(draft, {}),
          },
        ]
      : [],
    workContext: work.export(),
  };
}
module.exports = { amount, edit, apply, update };
