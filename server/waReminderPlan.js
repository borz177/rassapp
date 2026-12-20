const { calculateSalePaymentStates, reminderTrigger } = require('./whatsappReminderContent');
const { waClock } = require('./waDates');

// Повторно используется перед отправкой: оплаченный или удалённый договор,
// изменённая сумма и запрет напоминаний должны учитываться уже после постановки в очередь.
function buildReminderPlans(sales, customers, settings, at = Date.now()) {
  const { day } = waClock(at);
  const today = new Date(day + 'T00:00:00+03:00');
  // Совместимость с предыдущим cron: он сохранял UTC-дату московской полуночи.
  const legacyLabel = today.toISOString().slice(0, 10);
  const reminderDays = Array.isArray(settings.reminderDays) ? settings.reminderDays : [0];
  const customerReminders = {};

  for (const sale of sales) {
    if (sale.importInfo?.source === 'EXCEL' && sale.importInfo.historical === true) continue;
    if (sale.status !== 'ACTIVE' && sale.status !== 'DRAFT') continue;
    if (!sale.paymentPlan || sale.paymentPlan.length === 0) continue;

    const customer = customers.find(c => c.id === sale.customerId);
    if (!customer || !customer.phone) continue;
    // ✅ Уважаем тумблер "Разрешить WhatsApp-уведомления" на карточке клиента —
    // раньше эта автоматическая рассылка его вообще не проверяла.
    if (customer.allowWhatsappNotification === false) continue;

    const paymentStates = calculateSalePaymentStates(sale);

    for (const p of paymentStates) {
      const paymentDay = waClock(new Date(p.date).getTime()).day;
      const diffDays = Math.round((Date.parse(paymentDay + 'T00:00:00+03:00') - today.getTime()) / 86400000);

      const isTrigger = reminderTrigger(diffDays, reminderDays);

      const isOverdue = diffDays < 0;
      const isUpcomingOrToday = [0, 1, 3].includes(diffDays);

      if (!isOverdue && !isUpcomingOrToday) continue;
      if (!isTrigger && !isOverdue) continue;

      // По одному платежу — не больше одного напоминания в сутки. Без этой проверки
      // смена времени рассылки в течение дня отправляла клиенту второе сообщение:
      // для «сегодня» и «завтра» дедупликации не было вовсе, а для просрочки она
      // работала только при overdueReminderInterval > 1.
      if (p.lastNotificationDay ? p.lastNotificationDay === day : p.lastNotificationDate === legacyLabel) continue;

      if (isOverdue && settings.overdueReminderInterval > 1) {
        const lastDay = p.lastNotificationDay || (p.lastNotificationDate ? new Date(Date.parse(p.lastNotificationDate + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10) : null);
        const lastNotif = lastDay ? new Date(lastDay + 'T00:00:00+03:00') : null;
        if (lastNotif) {
          const daysSinceLast = Math.floor((today - lastNotif) / (1000 * 60 * 60 * 24));
          if (daysSinceLast < settings.overdueReminderInterval) continue;
        }
      }

      if (!customerReminders[customer.id]) {
        customerReminders[customer.id] = {
          customer,
          items: [],
          totalDueToday: 0,
          totalDueTomorrow: 0,
          totalDueThreeDays: 0,
          totalOverdue: 0,
          paymentsToUpdate: [],
          hasTrigger: false
        };
      }

      const clientData = customerReminders[customer.id];

      if (isTrigger) {
        clientData.hasTrigger = true;
      }

      clientData.items.push({
        saleId: sale.id,
        productName: sale.productName,
        date: p.date,
        remaining: p.remaining,
        originalAmount: p.originalAmount,
        dateObj: p.dateObj,
        diffDays,
        triggerType: isTrigger ? (diffDays === 3 ? 'threeDays' : diffDays === 1 ? 'upcoming' : diffDays === 0 ? 'today' : 'overdue') : 'debt_only'
      });

      if (diffDays < 0) {
        clientData.totalOverdue += p.remaining;
      } else if (diffDays === 0) {
        clientData.totalDueToday += p.remaining;
      } else if (diffDays === 1) {
        clientData.totalDueTomorrow += p.remaining;
      } else if (diffDays === 3) {
        clientData.totalDueThreeDays += p.remaining;
      }

      if (isTrigger) {
        clientData.paymentsToUpdate.push({ saleId: sale.id, paymentId: p.id, customerId: customer.id });
      }
    }
  }

  return customerReminders;
}
module.exports = { buildReminderPlans };
