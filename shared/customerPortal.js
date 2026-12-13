/** Проекция расчёта графика из CustomerDetails. Не меняет договор или план. */
export function customerPaymentSchedule(sale, showCents = true) {
  const plan = sale.paymentPlan || [];
  if (sale.status === 'COMPLETED' || sale.remainingAmount <= 0) return [];
  const totalRealPaid = plan.filter(p => p.isPaid && p.isRealPayment !== false).reduce((sum,p) => sum+p.amount,0);
  const allocated = plan.filter(p => p.isPaid && p.isRealPayment !== true).reduce((sum,p) => sum+p.amount,0);
  let surplus = Math.max(0,totalRealPaid-allocated);
  return plan.filter(p => !p.isPaid && p.isRealPayment !== true)
    .sort((a,b) => new Date(a.date).getTime()-new Date(b.date).getTime())
    .map(p => { const covered=Math.min(p.amount,surplus);surplus=Math.max(0,surplus-covered);return {payment:p,amountToPay:p.amount-covered}; })
    .filter(p => p.amountToPay>=1)
    .map(({payment,amountToPay}) => ({...payment,amountToPay:showCents!==false?amountToPay:Math.round(amountToPay)}));
}
export const isPortalToken = token => typeof token==='string' && /^[A-Za-z0-9_-]{22}$/.test(token);
export const isPortalPath = path => /^\/my\/?$/.test(path);
export const customerPortalUrl = (origin,token) => `${origin.replace(/\/$/,'')}/my#${token}`;
