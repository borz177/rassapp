export const retailCashIn = (r) => {
  if (r.returnOf) return -Math.max(0, Number(r.refund ?? -r.total) || 0);
  return r.isCredit ? 0 : Number(r.total) || 0;
};

export const computeAccountBalances = (accounts, sales, expenses, retailSales = []) => {
  const balances = {};

  accounts.forEach((acc) => {
    let total = acc.initialBalance || 0;
    for (const entry of acc.cashEntries || []) {
      if (entry.kind === 'IN') total += entry.amount;
      if (entry.kind === 'OUT') total -= entry.amount;
    }

    sales
      .filter((s) => s.accountId === acc.id)
      .forEach((s) => {
        total += s.downPayment;
        // isRealPayment === false — плановая строка графика, а не полученные
        // деньги: она не должна попадать в кассу.
        s.paymentPlan
          .filter((p) => p.isPaid && p.isRealPayment !== false)
          .forEach((p) => {
            total += p.amount;
          });
      });

    // Возврат (isRefund) уменьшает не кассу, а обязательство: деньги по нему
    // уже учтены другой записью.
    total -= expenses
      .filter((e) => e.accountId === acc.id && e.isRefund !== true)
      .reduce((sum, e) => sum + e.amount, 0);

    retailSales
      .filter((r) => !r.isCancelled)
      .forEach((r) => {
        // Долговой чек денег в кассу не приносит — их приносят платежи по нему,
        // и приходят они на тот счёт, куда их реально положили.
        if (r.accountId === acc.id) total += retailCashIn(r);
        (r.payments || []).forEach((pm) => {
          if (pm.accountId === acc.id) total += pm.amount;
        });
      });

    balances[acc.id] = total;
  });

  return balances;
};
