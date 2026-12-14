export const CUSTOMER_RECORD_KINDS = { CALL: 'Звонок', MESSAGE: 'Сообщение', NOTE: 'Заметка' };
export const CUSTOMER_RECORD_TEXT_LIMIT = 2000;

export const RECORD_OUTCOMES = {
  PROMISE: 'Обещал оплатить', MISSED: 'Не ответил', CALLBACK: 'Перезвонить позже',
  SENT: 'Отправлено сообщение', OTHER: 'Другое',
};

export function recordDay(offset = 0) {
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' });
  return new Date(Date.parse(today) + offset * 86400000).toISOString().slice(0,10);
}

export function customerRecordContent(input) {
  if (!input || !Object.hasOwn(CUSTOMER_RECORD_KINDS, input.kind)) throw new Error('Выберите тип записи.');
  const { kind, outcome, dueDate, amount } = input;
  if (outcome !== undefined && (typeof outcome !== 'string' || !Object.hasOwn(RECORD_OUTCOMES, outcome))) throw new Error('Выберите результат.');
  if (typeof input.text !== 'string' || (!input.text.trim() && (!outcome || outcome === 'OTHER'))) throw new Error('Добавьте текст записи.');
  if (input.text.length > CUSTOMER_RECORD_TEXT_LIMIT) throw new Error(`Не больше ${CUSTOMER_RECORD_TEXT_LIMIT} символов.`);
  const base = { kind, text: input.text.trim() || RECORD_OUTCOMES[outcome] };
  if (!outcome) return base;
  if (outcome !== 'PROMISE' && outcome !== 'CALLBACK') return { ...base, outcome };
  if (typeof dueDate !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(dueDate) ||
      !Number.isFinite(Date.parse(dueDate)) || new Date(dueDate).toISOString().slice(0,10) !== dueDate)
    throw new Error('Проверьте дату.');
  if (outcome === 'CALLBACK') return { ...base, outcome, dueDate };
  if (typeof amount !== 'number' || !(amount > 0) || amount > 1e12 || Number(amount.toFixed(2)) !== amount)
    throw new Error('Укажите сумму больше нуля, до двух знаков после запятой.');
  return { ...base, outcome, dueDate, amount };
}

/** История договора не расширяет доступ к другим счетам того же клиента. */
export function filterCustomerRecords(records = [], customers = [], sales = [], restrictSales = true) {
  const customerIds = new Set(customers.map(c => c.id));
  const saleCustomers = new Map(sales.map(s => [s.id, s.customerId]));
  return records.filter(r => customerIds.has(r.customerId) && (!restrictSales || !r.saleId || saleCustomers.get(r.saleId) === r.customerId));
}
