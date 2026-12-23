const { isDeepStrictEqual: same } = require('node:util');
const {
  employeeRights,
  employeeScope,
  employeeView,
  privateFields,
  omitFields,
  filterDataForEmployee,
} = require('../shared/employeeAccess.js');
const { reconcileSalePaymentPlan } = require('../shared/salePlan.js');
const ids = (value) => (Array.isArray(value) ? value.filter((id) => typeof id === 'string') : []);
const deny = (msg = 'Нет доступа к этой операции.', status = 403) => ({ ok: false, status, body: { msg } });
const paid = (sale) => (sale?.paymentPlan || []).filter((p) => p.isPaid && p.isRealPayment !== false);
const withoutLocal = (data) =>
  omitFields(data, ['_isOffline', '_updated', 'updatedAt', '_syncedAt', '_localUpdatedAt']);
function restore(item, old, fields) {
  for (const field of fields) {
    if (old && Object.hasOwn(old, field)) item[field] = old[field];
    else delete item[field];
  }
}
function acceptPayment(old, item, user, rights) {
  if (!rights.collect || old.type !== 'INSTALLMENT') return deny('Нет права принимать платежи.');
  const before = paid(old),
    after = paid(item);
  const added = after.filter((p) => !before.some((b) => b.id === p.id));
  if (
    !added.length ||
    after.length !== before.length + added.length ||
    !before.every((b) =>
      same(
        after.find((p) => p.id === b.id),
        b
      )
    )
  )
    return deny('Платежи изменились. Обновите договор.', 409);
  const plan = [...(old.paymentPlan || [])];
  let remaining = Number(old.remainingAmount);
  for (const payment of added) {
    const { id, amount, date, actualDate, discountAmount = 0, discountPercent = 0 } = payment;
    if (
      typeof id !== 'string' ||
      !id ||
      plan.some((p) => p.id === id) ||
      payment.isRealPayment !== true ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !Number.isFinite(discountAmount) ||
      discountAmount < 0 ||
      !Number.isFinite(remaining) ||
      amount + discountAmount > remaining + 0.005 ||
      typeof date !== 'string' ||
      !Number.isFinite(Date.parse(date)) ||
      (actualDate && !Number.isFinite(Date.parse(actualDate)))
    )
      return deny('Проверьте сумму и дату платежа.', 400);
    if (discountAmount && (!rights.editContract || Math.abs(remaining - amount - discountAmount) > 0.005))
      return deny('Скидку может оформить сотрудник с правом редактирования договора.');
    plan.push({
      id,
      amount,
      date,
      saleId: old.id,
      recordedByUserId: user.id,
      isPaid: true,
      isRealPayment: true,
      ...(actualDate ? { actualDate } : {}),
      ...(payment.confirmedRepeat ? { confirmedRepeat: true } : {}),
      ...(discountAmount ? { discountAmount, discountPercent, discountFromProfit: true, note: payment.note } : {}),
    });
    remaining -= amount + discountAmount;
  }
  const next = reconcileSalePaymentPlan({ ...old, paymentPlan: plan });
  if (next.remainingAmount <= 0) next.status = 'COMPLETED';
  return { ok: true, action: 'collect', item: next };
}
function validEmployeeGrants({
  permissions: p,
  allowedInvestorIds: allowed,
  fullAccessInvestorIds: full,
  profitPercentage,
}) {
  if (
    profitPercentage != null &&
    (!Number.isFinite(Number(profitPercentage)) || Number(profitPercentage) < 0 || Number(profitPercentage) > 100)
  )
    return false;
  if (!p || p.version === undefined) return true;
  const validIds = (a) => Array.isArray(a) && a.every((id) => typeof id === 'string' && id.trim() && id.length <= 250);
  if (p.version !== 2 || !validIds(allowed) || !validIds(full) || full.some((id) => !allowed.includes(id)))
    return false;
  if (
    p.allowedWarehouseIds !== undefined &&
    (!validIds(p.allowedWarehouseIds) || (p.canUseShop && !p.allowedWarehouseIds.length))
  )
    return false;
  if (p.expenseLimit !== undefined && (!Number.isFinite(p.expenseLimit) || p.expenseLimit < 0)) return false;
  return Object.keys(employeeRights(p)).every(
    (k) => k === 'expenseLimit' || p[k] === undefined || typeof p[k] === 'boolean'
  );
}
function createEmployeePolicy(db, storageIdFor) {
  const profile = async (user, lock = false) => {
    const row = (
      await db.query(
        `SELECT permissions,allowed_investor_ids,full_access_investor_ids,
      employee_session,blocked,manager_id FROM users WHERE id=$1 AND role='employee'${lock ? ' FOR SHARE' : ''}`,
        [user.id]
      )
    ).rows[0];
    if (
      !row ||
      row.blocked ||
      !row.manager_id ||
      row.manager_id !== user.managerId ||
      (row.employee_session || 0) !== (user.employeeSession || 0)
    )
      return null;
    return {
      permissions: row.permissions || {},
      allowedInvestorIds: ids(row.allowed_investor_ids),
      fullAccessInvestorIds: ids(row.full_access_investor_ids),
    };
  };
  const visibleCustomers = async (user, access) => {
    const data = { customers: [], accounts: [], sales: [] };
    const rows = await db.query(
      "SELECT type,data FROM data_items WHERE user_id=$1 AND type IN ('customers','accounts','sales')",
      [user.managerId]
    );
    for (const row of rows.rows) data[row.type].push(row.data);
    return filterDataForEmployee(
      data,
      access.allowedInvestorIds,
      access.fullAccessInvestorIds,
      user.id,
      access.permissions
    ).customers;
  };
  async function check({ user, type, itemId, item, isDelete = false, purpose, approved = false }) {
    if (user.role !== 'employee') return { ok: true };
    const access = await profile(user, true);
    if (!access) return deny('Войдите заново.', 401);
    const p = access.permissions,
      r = employeeRights(p),
      owner = user.managerId;
    if (
      !['sales', 'expenses', 'customers', 'products', 'stockMovements', 'warehouses', 'retailSales', 'tasks'].includes(
        type
      )
    )
      return deny();
    const stored = (
      await db.query('SELECT type,data FROM data_items WHERE user_id=$1 AND id=$2', [
        owner,
        storageIdFor(type, itemId, owner),
      ])
    ).rows[0];
    if (stored && stored.type !== type) return deny();
    const old = stored?.data;
    if (isDelete && !old) return deny('Запись уже удалена.', 404);
    const accounts = (
      await db.query("SELECT data FROM data_items WHERE user_id=$1 AND type='accounts'", [owner])
    ).rows.map((a) => a.data);
    const scope = employeeScope(accounts, access.allowedInvestorIds, access.fullAccessInvestorIds, user.id, p);
    const visibleCustomer = async (id) => (await visibleCustomers(user, access)).some((c) => c.id === id);
    const action = isDelete ? 'delete' : old ? 'edit' : 'create';
    const ok = (kind = action, next = item) => ({ ok: true, old, action: kind, item: next, permissions: p });
    const basic = isDelete ? r.canDelete : old ? r.canEdit : r.canCreate;
    if (!isDelete && !purpose) {
      item.userId = owner;
      if (old) restore(item, old, ['createdByUserId', 'createdAt']);
      else item.createdByUserId = user.id;
      if (!r.documents && privateFields[type]) restore(item, old, privateFields[type]);
    }
    if (type === 'tasks') {
      if (isDelete || !old || old.assigneeId !== user.id || !r.canEdit) return deny();
      return ok('edit', {
        ...old,
        isDone: item.isDone === true,
        completedAt: item.isDone ? item.completedAt || new Date().toISOString() : null,
      });
    }
    if (type === 'customers') {
      if (![...scope.levels.values()].some(Boolean) || (old && !(await visibleCustomer(old.id)))) return deny();
      if (!(isDelete ? r.deleteCustomer : old ? r.editCustomer : r.createCustomer)) return deny();
      if (
        isDelete &&
        (
          await db.query(
            "SELECT 1 FROM data_items WHERE user_id=$1 AND type IN ('sales','retailSales') AND data->>'customerId'=$2 LIMIT 1",
            [owner, itemId]
          )
        ).rowCount
      )
        return deny('У клиента есть договоры или покупки.', 409);
      if (!isDelete && r.documents) {
        const previous = new Set((old?.documents || []).map((d) => d.fileUrl));
        for (const doc of item.documents || []) {
          if (!doc.fileUrl?.startsWith('/uploads/documents/') || previous.has(doc.fileUrl)) continue;
          if (
            !(
              await db.query('SELECT 1 FROM employee_uploads WHERE owner_id=$1 AND employee_id=$2 AND url=$3', [
                owner,
                user.id,
                doc.fileUrl,
              ])
            ).rowCount
          )
            return deny();
        }
      }
      return ok();
    }
    const whAllowed = (id) => !p.allowedWarehouseIds?.length || p.allowedWarehouseIds.includes(id || 'main');
    if (type === 'sales' || type === 'expenses' || type === 'retailSales') {
      if (old && (!scope.visible(old) || !scope.writable(old))) return deny();
      if (!isDelete && !scope.writable(item)) return deny('Нет доступа к счёту.');
    }
    if (type === 'sales') {
      if (purpose === 'delete' && approved && r.deleteContract) return ok();
      if (purpose === 'reverse' && approved && r.reverse) return ok();
      if (purpose) {
        if (
          !old ||
          !r.documents ||
          (purpose === 'guarantor' && !r.editContract) ||
          (purpose === 'sign' && !(r.whatsapp && (r.editContract || r.createContract)))
        )
          return deny();
        return ok();
      }
      if (isDelete) {
        if (!r.deleteContract || (!approved && r.approveDelete)) return deny('Требуется подтверждение владельца.');
        return ok();
      }
      if (!r.seeCost && old)
        restore(item, old, [
          'buyPrice',
          'interestRate',
          'funding',
          'supplierId',
          'partnerDebtPaidAmount',
          'stockItems',
        ]);
      if (old && r.collect && same(withoutLocal(old), withoutLocal(item))) return ok('retry', old);
      if (old && !same(paid(old), paid(item))) {
        // Удаление платежа — только отдельной командой по id, никогда полной заменой договора.
        const change = acceptPayment(old, item, user, r);
        if (!change.ok) return change;
        const stable = (obj) => omitFields(withoutLocal(obj), ['paymentPlan', 'remainingAmount', 'status']);
        if (!same(stable(old), stable(item))) return deny('Сначала сохраните изменения договора.');
        return ok('collect', change.item);
      }
      if (
        !(old ? r.editContract : r.createContract) ||
        !r.seeCost ||
        item.status === 'DELETED' ||
        (!old && paid(item).length) ||
        (item.importInfo && !old)
      )
        return deny();
      if (old && old.type !== item.type) return deny();
      if (item.type === 'CASH') {
        if (!r.collect || (item.customerId?.startsWith('system_') && item.customerId !== 'system_other')) return deny();
      } else if (
        item.type !== 'INSTALLMENT' ||
        ((!old || old.customerId !== item.customerId) && !(await visibleCustomer(item.customerId)))
      )
        return deny();
      if (
        (item.stockItems?.length || item.productId || old?.stockItems?.length || old?.productId) &&
        (!r.canUseShop ||
          !r.shopWrite ||
          !whAllowed(item.stockWarehouseId) ||
          (old && !whAllowed(old.stockWarehouseId)))
      )
        return deny();
      if ((old && !same(item.supplierId, old.supplierId)) || (!old && item.supplierId)) return deny();
      if (item.type === 'INSTALLMENT') {
        if (
          !Array.isArray(item.paymentPlan) ||
          !Number.isFinite(item.totalAmount) ||
          item.totalAmount <= 0 ||
          !Number.isFinite(item.downPayment) ||
          item.downPayment < 0 ||
          item.downPayment > item.totalAmount ||
          !Number.isInteger(item.installments) ||
          item.installments < 1 ||
          item.installments > 1200
        )
          return deny('Проверьте условия договора.', 400);
        restore(item, old, ['partnerDebtPaidAmount', 'isPartnerDebtPaid', 'importInfo']);
        const next = reconcileSalePaymentPlan(item);
        next.status = next.remainingAmount > 0 ? 'ACTIVE' : 'COMPLETED';
        return ok(action, next);
      }
      return ok();
    }
    if (type === 'expenses') {
      const purchase = /^exp_sale_(.+?)(?:__.*)?$/.exec(itemId);
      if (purchase) {
        const sale = (
          await db.query("SELECT data FROM data_items WHERE type='sales' AND user_id=$1 AND id=$2", [
            owner,
            purchase[1],
          ])
        ).rows[0]?.data;
        if (
          !sale ||
          !scope.visible(sale) ||
          !scope.writable(sale) ||
          !(r.editContract || (!old && r.createContract && sale.createdByUserId === user.id))
        )
          return deny();
        const amount = (accountId) =>
          sale.supplierId
            ? 0
            : sale.funding?.length
              ? sale.funding.find((f) => f.accountId === accountId)?.amount
              : sale.accountId === accountId
                ? sale.buyPrice
                : 0;
        if (
          isDelete
            ? amount(old.accountId) > 0
            : !(
                item.amount > 0 &&
                item.amount === amount(item.accountId) &&
                itemId === 'exp_sale_' + sale.id + (item.accountId === sale.accountId ? '' : '__' + item.accountId) &&
                item.category === 'Себестоимость'
              )
        )
          return deny();
        if (!isDelete)
          Object.assign(item, { date: old?.date || sale.startDate, category: 'Себестоимость', isRefund: false });
        return ok();
      }
      const ordinary = (e) =>
        !e.investorId &&
        !e.payoutType &&
        !e.employeeId &&
        !e.supplierId &&
        !e.saleId &&
        !e.isRefund &&
        !e.managerPayoutSource &&
        !['Salary', 'Моя выплата', 'Себестоимость', 'Возврат клиенту'].includes(e.category);
      if (!r.expense || (old && (p.version === 2 || !ordinary(old) || !basic))) return deny();
      if (!isDelete && (!ordinary(item) || !Number.isFinite(item.amount) || item.amount <= 0)) return deny();
      if (!isDelete && r.expenseLimit && item.amount >= r.expenseLimit && !approved)
        return deny('Требуется подтверждение владельца.');
      return ok();
    }
    if (!r.canUseShop || (p.version === 2 && !r.shopWrite)) return deny();
    if (type === 'warehouses') return deny('Складами управляет владелец.');
    if (type === 'stockMovements') {
      if (
        ![old, isDelete ? null : item]
          .filter(Boolean)
          .every((m) => whAllowed(m.warehouseId) && (!m.toWarehouseId || whAllowed(m.toWarehouseId)))
      )
        return deny();
      if (!r.seeCost && !isDelete) restore(item, old, ['unitPrice', 'buyPrice']);
    }
    if (type === 'retailSales') {
      const moves = (
        await db.query(
          "SELECT data FROM data_items WHERE user_id=$1 AND type='stockMovements' AND data->>'saleId'=$2 AND data->>'type'='SALE'",
          [owner, itemId]
        )
      ).rows;
      if (
        p.allowedWarehouseIds?.length &&
        (moves.some((m) => !whAllowed(m.data.warehouseId)) ||
          (old && !moves.length && !old.warehouseId) ||
          (!isDelete && !whAllowed(item.warehouseId || old?.warehouseId || moves[0]?.data.warehouseId)))
      )
        return deny();
      if (!isDelete && item.customerId && !(await visibleCustomer(item.customerId))) return deny();
      if (!isDelete && !r.seeCost) {
        const prices = new Map(
          (
            await db.query("SELECT data FROM data_items WHERE user_id=$1 AND type='products' AND id=ANY($2)", [
              owner,
              item.items.map((i) => i.productId),
            ])
          ).rows.map(({ data }) => [data.id, data.buyPrice || 0])
        );
        item.items = item.items.map((i) => ({
          ...i,
          buyPrice: old?.items.find((o) => o.productId === i.productId)?.buyPrice ?? prices.get(i.productId) ?? 0,
        }));
        item.cost = item.items.reduce((sum, i) => sum + i.buyPrice * i.quantity, 0);
        item.profit = item.total - item.cost;
      }
    }
    if (type === 'products') {
      if (!isDelete && !r.seeCost) restore(item, old, ['buyPrice']);
      if (p.allowedWarehouseIds?.length) {
        if (isDelete) return deny();
        const stocks = old?.warehouseStocks || { main: old?.stock || 0 };
        const incoming = item.warehouseStocks || { main: item.stock || 0 };
        if (!Object.keys(incoming).every(whAllowed)) return deny();
        item.warehouseStocks = { ...stocks, ...incoming };
        item.stock = Object.values(item.warehouseStocks).reduce((a, b) => a + Number(b), 0);
      }
    }
    return (p.version === 2 ? r.shopWrite && !isDelete : basic) ? ok() : deny();
  }
  return { check, profile, visibleCustomers };
}
module.exports = { validEmployeeGrants, createEmployeePolicy, employeeView, filterDataForEmployee, paid, deny };
