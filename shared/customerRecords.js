export const CUSTOMER_RECORD_KINDS = { CALL: 'Звонок', MESSAGE: 'Сообщение', NOTE: 'Заметка' };
export const CUSTOMER_RECORD_TEXT_LIMIT = 2000;

export function customerRecordContent(input) {
  if (!input || !Object.hasOwn(CUSTOMER_RECORD_KINDS, input.kind)) throw new Error('Выберите тип записи.');
  if (typeof input.text !== 'string' || !input.text.trim()) throw new Error('Добавьте текст записи.');
  if (input.text.length > CUSTOMER_RECORD_TEXT_LIMIT) throw new Error(`Не больше ${CUSTOMER_RECORD_TEXT_LIMIT} символов.`);
  return { kind: input.kind, text: input.text.trim() };
}

/** История договора не расширяет доступ к другим счетам того же клиента. */
export function filterCustomerRecords(records = [], customers = [], sales = [], restrictSales = true) {
  const customerIds = new Set(customers.map(c => c.id));
  const saleCustomers = new Map(sales.map(s => [s.id, s.customerId]));
  return records.filter(r => customerIds.has(r.customerId) && (!restrictSales || !r.saleId || saleCustomers.get(r.saleId) === r.customerId));
}
