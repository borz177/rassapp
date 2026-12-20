const { hash } = require('../ai/canonical');

// Добавление только к неизменённому договору прошлой загрузки с тем же
// номером и полной историей. Ни одна старая проводка не заменяется.
function compareImport(old, next, ledger, fail) {
  if (
    !old ||
    !old.importInfo?.ref ||
    old.importInfo.source !== 'EXCEL' ||
    !['ACTIVE', 'COMPLETED'].includes(old.status) ||
    !Array.isArray(old.paymentPlan) ||
    !ledger ||
    ledger.get(old.id) !== hash(old)
  )
    fail('Договор изменён после переноса или не найден в истории. Проверьте вручную.');
  const terms = (s) => [
    s.type,
    s.customerId,
    s.accountId,
    s.funding,
    s.productName,
    s.startDate,
    s.buyPrice,
    s.totalAmount,
    s.downPayment,
    s.installments,
    s.guarantorName,
    s.guarantorPhone,
    s.secondGuarantorName,
    s.secondGuarantorPhone,
    s.notes,
    s.importInfo.ref,
    s.importInfo.opening,
    s.paymentPlan.filter((p) => p.isRealPayment === false).map((p) => [p.date, p.amount]),
  ];
  if (hash(terms(old)) !== hash(terms(next)))
    fail('Условия или график договора отличаются от предыдущего импорта.');
  const receipt = (p) => p.actualDate + '_' + Math.round(p.amount * 100);
  const oldPaid = old.paymentPlan.filter((p) => p.isRealPayment === true);
  const incoming = next.paymentPlan.filter((p) => p.isRealPayment === true);
  const observed = new Set(incoming.map(receipt));
  if (oldPaid.some((p) => !p.isPaid || !p.importedAt || !observed.has(receipt(p))))
    fail('В файле отсутствуют прежние оплаты. Для сверки нужна полная история.');
  const prior = new Set(oldPaid.map(receipt));
  const added = incoming.filter((p) => !prior.has(receipt(p)));
  if (added.length && (old.status !== 'ACTIVE' || old.importInfo.opening))
    fail('Проверьте оплаты по закрытому договору или перенесённому остатку.');
  return { added, existing: oldPaid.length };
}
module.exports = { compareImport };
