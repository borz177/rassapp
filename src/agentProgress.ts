import type { AgentScreen } from './agentScreen';

const screenSteps: Record<AgentScreen['kind'], string> = {
  customers: 'Смотрю карточку клиента…',
  sales: 'Смотрю договор…',
  accounts: 'Проверяю остаток на счёте…',
  investors: 'Смотрю данные инвестора…',
  products: 'Проверяю остатки на складе…',
  reports: 'Собираю отчёт…',
};

// Только подпись в чате. Не используем этот текст для выбора операции или отправки данных.
export function initialAgentStep(input: {
  text?: string; note?: string; audio?: unknown; image?: unknown; images?: string[];
  auditReportId?: string;
}, screen?: AgentScreen['kind']): string {
  if (input.audio) return 'Слушаю голосовое…';
  if (input.image || input.images?.length) return 'Читаю фото…';
  if (input.auditReportId) return 'Смотрю результаты проверки…';
  if (input.note?.startsWith('docpick:')) return 'Смотрю договор…';
  if (input.note?.startsWith('paypick:')) return 'Проверяю платёж…';

  const q = (input.text || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
  if (/черн[а-я]* спис|(?:^| )чс(?:$|[ ?!.])/.test(q)) return 'Проверяю чёрный список…';
  if (/провер[а-я]* учет|сверк[ауи] учет/.test(q)) return 'Проверяю записи учёта…';
  if (/^(?:запомни|отвечай|пиши |не предлагай|нет,? отвечай|мои правила)/.test(q)) return 'Проверяю настройки…';
  if (/^(?:отправь|вышли|пришли|скинь).*(?:договор|чек)/.test(q)) return 'Готовлю документ…';
  if (/^(?:запиши|добавь|прими|внеси|проведи) (?:платеж|оплату)/.test(q)) return 'Проверяю платёж…';
  if (/сравни/.test(q)) return 'Сравниваю периоды…';
  if (/прогноз/.test(q)) return 'Считаю прогноз…';
  if (/истори[а-я]* (?:общения|сообщений)/.test(q)) return 'Смотрю историю общения…';
  if (/сообщени|напомина/.test(q)) return 'Готовлю сообщение…';
  if (/просроч/.test(q)) return 'Смотрю просрочки…';
  if (/обеща/.test(q)) return 'Проверяю обещания…';
  if (/график|следующ[а-я]* платеж/.test(q)) return 'Смотрю график платежей…';
  if (/долг(?!о(?: |$|[.,!?]))|(?:^| )долж|задолж/.test(q)) return 'Проверяю задолженность…';
  if (/прибыл/.test(q)) return 'Считаю прибыль…';
  if (/платеж|оплат|поступлен|получил|пришло/.test(q)) return 'Смотрю платежи…';
  if (/расход|трат[ыиа]/.test(q)) return 'Смотрю расходы…';
  if (/отчет|excel/.test(q)) return 'Готовлю отчёт…';
  if (/(?:договор|рассрочк[ау]) (?:№|номер|[0-9])/.test(q)) return 'Смотрю договор…';
  if (/договор|рассроч/.test(q)) return 'Смотрю договоры…';
  if (/инвестор/.test(q)) return 'Смотрю инвесторов…';
  if (/склад|товар/.test(q)) return 'Проверяю склад…';
  if (/(?:^| )счет|касс|баланс|свободные деньги/.test(q)) return 'Смотрю остатки по счетам…';
  if (/капитал/.test(q)) return 'Считаю капитал…';
  if (/клиенты|клиентов/.test(q)) return 'Смотрю список клиентов…';
  if (/клиент|^найди |^поищи /.test(q)) return 'Ищу клиента…';
  if (screen) return screenSteps[screen];
  if (/итоги|сводк|как идут дела|мой день|^сан де[?!.]*$/.test(q)) return 'Собираю сводку…';
  return 'Думаю…';
}

// Не задерживаем отображение изменений учёта, отправку документов и остановку.
export function canPreviewStep(actions: readonly { kind: string }[], stopped: boolean) {
  return !stopped && actions.every(a =>
    ['choices', 'report', 'customers_report', 'accounting_audit'].includes(a.kind));
}
