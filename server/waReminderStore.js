/** Меняем только отметки существующих платежей в актуальной версии договора.
 * UPDATE блокирует строку сам: оплата и редактирование, сделанные во время
 * отправки, сохраняются. Удалённые платежи и чужие договоры не восстанавливаем. */
async function markReminderPayments(db, userId, reminder) {
  if (!reminder || !/^\d{4}-\d{2}-\d{2}$/.test(reminder.day || '')) return;
  const bySale = new Map();
  const legacyLabel = new Date(`${reminder.day}T00:00:00+03:00`).toISOString().slice(0, 10);
  for (const ref of reminder.refs || []) {
    if (!ref.saleId || !ref.paymentId) continue;
    if (!bySale.has(ref.saleId)) bySale.set(ref.saleId, new Set());
    bySale.get(ref.saleId).add(String(ref.paymentId));
  }
  // Общий порядок строк защищает два уведомления с пересекающимися договорами от deadlock.
  for (const saleId of [...bySale.keys()].sort()) {
    await db.query(`UPDATE data_items SET
      data = jsonb_set(data, '{paymentPlan}', (
        SELECT jsonb_agg(CASE WHEN p->>'id' = ANY($4::text[])
          THEN p || jsonb_build_object('lastNotificationDay',$3::text,'lastNotificationDate',$5::text) ELSE p END ORDER BY n)
        FROM jsonb_array_elements(data->'paymentPlan') WITH ORDINALITY AS plan(p,n)
      ), false), updated_at = NOW()
      WHERE id = $1 AND user_id = $2 AND type = 'sales'
        AND jsonb_typeof(data->'paymentPlan') = 'array'
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(data->'paymentPlan') p
          WHERE p->>'id' = ANY($4::text[]) AND p->>'lastNotificationDay' IS DISTINCT FROM $3)`,
    [saleId, userId, reminder.day, [...bySale.get(saleId)], legacyLabel]);
  }
}
module.exports = { markReminderPayments };
