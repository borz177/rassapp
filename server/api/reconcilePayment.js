const num = v => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : 0);
// Пересчёт графика от фактических денег: какие плановые строки закрыты и
// сколько осталось долга. Повторяет хвост reconcileSalePaymentPlan из App.tsx —
// без него платёж, проведённый через API, виден в истории, но график
// продолжает показывать месяц неоплаченным.
const reconcile = sale => {
  if (!Array.isArray(sale.paymentPlan)) return sale;
  const realPaid = sale.paymentPlan.filter(p => p.isPaid && p.isRealPayment !== false);
  const totalRealPaid = realPaid.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const totalDiscounts = realPaid.reduce((sum, p) => sum + (Number(p.discountAmount) || 0), 0);
  const scheduled = sale.paymentPlan.filter(p => p.isRealPayment !== true)
    .sort((a, b) => new Date(a.date) - new Date(b.date));
  const totalDue = Math.max(0, num(sale.totalAmount) - num(sale.downPayment));

  let surplus = totalRealPaid + totalDiscounts;
  const reconciled = scheduled.map(p => {
    const covered = surplus >= p.amount - 0.01;
    if (covered) surplus = Math.max(0, surplus - p.amount);
    return { ...p, isPaid: covered };
  });
  const remaining = Math.max(0, Math.round((totalDue - totalRealPaid - totalDiscounts) * 100) / 100);
  return {
    ...sale,
    paymentPlan: [...reconciled, ...sale.paymentPlan.filter(p => p.isRealPayment === true)],
    remainingAmount: remaining,
    status: remaining === 0 && sale.status === 'ACTIVE' ? 'COMPLETED' : sale.status,
  };
};

module.exports = reconcile;
