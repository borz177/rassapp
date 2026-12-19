// Представление готовых расчётов. Здесь нет суммирования или формул прибыли.
const cell = value => String(value ?? '—').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ').replace(/\*\*/g, '').slice(0, 400);
const money = value => Number.isFinite(value) ? `${value.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽` : '—';
const count = value => Number.isFinite(value) ? value.toLocaleString('ru-RU') : '—';
const date = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value.split('-').reverse().join('.') : value || '—';
const month = value => /^\d{4}-\d{2}$/.test(value || '') ? new Intl.DateTimeFormat('ru-RU',{month:'short',year:'numeric',timeZone:'Europe/Moscow'}).format(new Date(`${value}-15T12:00:00Z`)).replace(/ г\.$/,'') : value || '—';
const period = value => value?.from || value?.to ? `${date(value.from || 'начала учёта')} — ${date(value.to || 'сегодня')}` : 'За всё время';
const table = (headers, rows, right = headers.map((_, i) => i > 0)) => [
  `| ${headers.map(cell).join(' | ')} |`, `| ${headers.map((_, i) => right[i] ? '---:' : '---').join(' | ')} |`,
  ...rows.map(row => `| ${row.map(cell).join(' | ')} |`),
].join('\n');
const parse = raw => { try { const r = typeof raw === 'string' ? JSON.parse(raw) : raw; return r?.data && !r.money && !r.months ? r.data : r; } catch { return null; } };
function reportTable(name, raw, { scope = 'Все счета', args = {}, metric } = {}) {
  const r = parse(raw); if (!r || r.error) return null;
  const heading = title => `### ${title}\n${cell(scope)}`;
  if (name === 'compare_periods' && r.current && r.previous && r.change) {
    const {current,previous,change}=r;
    const labels={profit:'Полученная прибыль',collected:'Поступления',expenses:'Расходы'};
    const keys=Object.hasOwn(labels,metric)?[metric]:Object.keys(labels);
    if(!keys.every(k=>[current[k],previous[k],change[k]?.delta].every(Number.isFinite)))return null;
    const delta=k=>(change[k].delta>0?'+':'')+money(change[k].delta);
    const rows=keys.map(k=>[labels[k],money(previous[k]),money(current[k]),delta(k)]);
    return [heading('Сравнение периодов'), 'Было — '+period(previous)+'\n\nСтало — '+period(current),
      table(['Показатель','Было','Стало','Изменение'],rows),
      keys.includes('collected') ? 'Суммы округлены до рубля. Поступления учтены по дате платежа.' : 'Суммы округлены до рубля.'].join('\n\n');
  }
  if (name === 'get_summary' && r.money && r.contracts) {
    const focused={profit:['Полученная прибыль',r.money.profit],expenses:['Расходы',r.money.expenses],collected:['Получено от клиентов',r.money.collected],debt:['Долг клиентов',r.money.outstandingDebt],cash:['Деньги на счетах',r.money.cashOnAccounts]}[metric];
    if(focused)return [heading(focused[0]),['debt','cash'].includes(metric)?'Остаток на сегодня':period(r.period),table(['Показатель','Сумма'],[[focused[0],money(focused[1])]]),metric==='profit'?'Наценка в полученных платежах до расходов и распределения. Это не доступная к выводу сумма.':metric==='debt'||metric==='cash'?'Показатель на сегодня. Исторический остаток за прошлый период этим отчётом не подтверждается.':''].filter(Boolean).join('\n\n');
    return [heading('Сводка учёта'), period(r.period), table(['Показатель', 'Сумма'], [
      ['Получено от клиентов', money(r.money.collected)], ['Полученная прибыль', money(r.money.profit)], ['Расходы', money(r.money.expenses)],
    ]), '### Остатки на сегодня', table(['Показатель', 'Сумма'], [
      ['Долг клиентов', money(r.money.outstandingDebt)], ['Просрочено', money(r.money.overdueDebt)], ['Деньги на счетах', money(r.money.cashOnAccounts)],
    ]), `Договоров: ${count(r.contracts.total)} · активных: ${count(r.contracts.active)} · закрытых: ${count(r.contracts.completed)} · с просрочкой: ${count(r.contracts.overdue)}. Создано за период: ${count(r.contracts.created)}. Прибыль — наценка в полученных платежах до расходов и распределения.`].join('\n\n');
  }
  if (name === 'monthly_report' && Array.isArray(r.months) && r.totals) {
    return [heading('Отчёт по месяцам'), `${month(r.months[0]?.month)} — ${month(r.months.at(-1)?.month)}`, table(['Месяц', 'Получено', 'Прибыль', 'Расходы'], [
      ...r.months.slice(0, 24).map(m => [month(m.month), money(m.collected), money(m.profit), money(m.expenses)]),
      ['Итого', money(r.totals.collected), money(r.totals.profit), money(r.totals.expenses)],
    ]), 'Текущий месяц — по сегодня. Прибыль — наценка в полученных платежах до расходов и распределения.'].join('\n\n');
  }
  if (name === 'sales_breakdown' && Array.isArray(r.groups) && r.totals) {
    return [heading('Отчёт по договорам'), `Период оформления: ${period(r.period)}`, table(['Группа', 'Договоров', 'Сумма', 'Получено', 'Прибыль', 'Остаток'], [
      ...r.groups.slice(0, 30).map(g => [g.name, count(g.contracts), money(g.totalAmount), money(g.collected), money(g.profitReceived), money(g.remaining)]),
      ['Итого', count(r.totals.contracts), money(r.totals.totalAmount), money(r.totals.collected), money(r.totals.profitReceived), money(r.totals.remaining)],
    ]), table(['Показатель','Сумма'],[['Закуп',money(r.totals.buyPrice)],['Наценка',money(r.totals.markup)],['Средний договор',money(r.totals.averageTotal)],['Просрочено',money(r.totals.overdue)]]), (r.groupsCount > Math.min(r.groups.length, 30) ? `Показаны первые ${Math.min(r.groups.length, 30)} групп. Итог — по всей выборке. ` : '') + 'Получено и прибыль — за всё время по выбранным договорам.'].join('\n\n');
  }
  if (name === 'investor_profit' && r.investor && Array.isArray(r.accounts) && Number.isFinite(r.totalInPeriod)) {
    return [`### Начисленная прибыль\n${cell(r.investor)}`, period(r.period), table(['Счёт', 'Начислено'], [
      ...r.accounts.map(a => [a.account, money(a.earnedInPeriod)]), ['Итого', money(r.totalInPeriod)],
    ]), 'Это начисление, не подтверждение выплаты. Текущий месяц предварительный; выплаты и доступный остаток — в карточке инвестора.'].join('\n\n');
  }
  if (name === 'cash_forecast' && (r.scheduled || Number.isFinite(r.profit))) {
    const note = 'Прибыль — наценка в непогашенных платежах выбранного периода, до расходов и распределения. Просрочка прошлых периодов в прогноз не включена. Оценка поступлений учитывает историю оплат и не гарантирует получение денег.';
    if (r.month || r.range) {
      const income = ['Ожидаемые платежи', money(r.total)], profit = ['Ожидаемая прибыль', money(r.profit)];
      return [heading(metric === 'profit' ? 'Прогноз прибыли' : 'Прогноз платежей'), period(r), table(['Показатель', 'Значение'], [
        ...(metric === 'profit' ? [profit, income] : [income, profit]),
        ['Платежей', count(r.count)], ['Клиентов', count(r.customers)], ['Оценка поступлений', money(r.realistic)],
      ]), r.fullMonth === false ? 'Текущий месяц — оставшиеся платежи с сегодняшнего дня.' : '', note].filter(Boolean).join('\n\n');
    }
    const rows = (r.byMonth || []).map(m => [m.from && m.to ? `${date(m.from)} — ${date(m.to)}` : m.month, count(m.count), count(m.customers), money(m.total), money(m.profit)]);
    if (r.scheduled) rows.push(['Итого', count(r.scheduled.count), count(r.scheduled.customers), money(r.scheduled.total), money(r.expectedProfit)]);
    return [heading('Прогноз поступлений'), period(r), table(['Период', 'Платежей', 'Клиентов', 'По графику', 'Прибыль'], rows), `Оценка поступлений за период — ${money(r.realistic)}.`, note].join('\n\n');
  }
  if (name === 'balance_threshold' && r.metric && Number.isFinite(r.threshold)) {
    return [`### История показателя\n${cell(r.scope || scope)}`, r.complete === false ? 'Для точной даты не хватает истории записей.' : r.reachedBeforeHistory ? 'Порог достигнут до начала доступной истории. Точная дата неизвестна.' : r.date ? `По сохранившимся записям порог впервые достигнут ${date(r.date)} — на конец дня.` : 'В сохранившихся записях показатель не достиг этого уровня.',
      table(['Показатель', 'Значение'], [[r.label, money(r.threshold)], ['Дата достижения', r.complete === false || r.reachedBeforeHistory ? 'Не определена' : date(r.date)], ['Значение на дату', money(r.amount)]]), r.basis].filter(Boolean).join('\n\n');
  }
  return null;
}
module.exports = { reportTable, table, money };
