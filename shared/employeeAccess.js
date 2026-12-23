// Одна политика для ответа API, предварительного просмотра и локального кэша.
// Старые флаги оставляем для прежних клиентов. Отсутствие нового права никогда
// не должно автоматически открывать раздел, недоступный в прошлой версии.
export const employeeRights = (p = {}) => {
  p = p || {};
  const legacy = p.version !== 2;
  const create = p.canCreate === true,
    edit = p.canEdit === true,
    remove = p.canDelete === true;
  const flag = (key, fallback = false) => (legacy ? fallback : p[key] === true);
  return {
    shopWrite: flag('shopWrite', create && edit),
    canCreate: create,
    canEdit: edit,
    canDelete: remove,
    canUseShop: p.canUseShop === true,
    createCustomer: flag('createCustomer', create),
    editCustomer: flag('editCustomer', edit),
    deleteCustomer: flag('deleteCustomer', remove),
    documents: flag('documents', legacy),
    createContract: flag('createContract', create),
    editContract: flag('editContract', edit),
    deleteContract: flag('deleteContract', remove),
    seeCost: flag('seeCost', legacy),
    collect: flag('collect', edit),
    reverse: flag('reverse', remove && edit),
    expense: flag('expense', create),
    balance: flag('balance', legacy),
    reports: flag('reports'),
    exportData: flag('exportData'),
    whatsapp: flag('whatsapp', legacy),
    approveDelete: flag('approveDelete'),
    approveReverse: flag('approveReverse'),
    expenseLimit: Number.isFinite(p.expenseLimit) && p.expenseLimit > 0 ? p.expenseLimit : 0,
  };
};
export const canEmployee = (user, key) => user?.role !== 'employee' || employeeRights(user.permissions)[key] === true;
export const accountKey = (a) =>
  a.type === 'MAIN' ? 'MAIN_ACCOUNT' : a.type === 'INVESTOR' && a.ownerId ? a.ownerId : 'ACCOUNT:' + a.id;

export function accountLevel(a, allowed, full, p) {
  const keys = [accountKey(a)];
  // Для старых настроек доступ к пулу выдавался через участника.
  if (p?.version !== 2 && a.type === 'POOL') keys.push(...(a.poolMemberIds || []));
  return keys.reduce((level, key) => (!allowed.has(key) ? level : full.has(key) ? 2 : Math.max(1, level)), 0);
}
export function employeeScope(accounts, allowedIds, fullIds, employeeId, p) {
  const allowed = new Set(allowedIds || []),
    full = new Set(fullIds || []);
  const levels = new Map(accounts.map((a) => [a.id, accountLevel(a, allowed, full, p)]));
  const ids = (r) => [r.accountId, ...(r.funding || []).map((f) => f.accountId)].filter(Boolean);
  return {
    levels,
    visible: (r) =>
      ids(r).some((id) => levels.get(id) === 2 || (levels.get(id) === 1 && r.createdByUserId === employeeId)),
    writable: (r) =>
      !!r.accountId &&
      ids(r).every((id) => levels.get(id) === 2 || (levels.get(id) === 1 && r.createdByUserId === employeeId)),
  };
}

export const omitFields = (source, fields) => {
  const result = { ...source };
  for (const key of fields) delete result[key];
  return result;
};
export const privateFields = {
  customers: ['documents', 'passportSeries', 'passportNumber', 'passportIssuedBy', 'address', 'birthDate', 'photo'],
  sales: [
    'customerPassport',
    'guarantorPassportSeries',
    'guarantorPassportNumber',
    'guarantorPassportIssuedBy',
    'guarantorAddress',
    'secondGuarantorPassportSeries',
    'secondGuarantorPassportNumber',
    'secondGuarantorPassportIssuedBy',
    'secondGuarantorAddress',
  ],
};
export function employeeView(type, item, p) {
  const r = employeeRights(p);
  let result = item;
  if (!r.documents && privateFields[type]) result = omitFields(result, privateFields[type]);
  if (type === 'sales' && !r.seeCost)
    result = {
      ...omitFields(result, ['interestRate', 'funding', 'supplierId', 'partnerDebtPaidAmount', 'stockItems']),
      buyPrice: 0,
    };
  if (type === 'products') {
    if (!r.seeCost) result = omitFields(result, ['buyPrice']);
    if (p?.allowedWarehouseIds?.length) {
      const stocks = item.warehouseStocks || { main: item.stock || 0 };
      const warehouseStocks = Object.fromEntries(
        Object.entries(stocks).filter(([id]) => p.allowedWarehouseIds.includes(id))
      );
      result = { ...result, warehouseStocks, stock: Object.values(warehouseStocks).reduce((a, b) => a + Number(b), 0) };
    }
  }
  if (!r.seeCost && type === 'stockMovements') result = omitFields(result, ['unitPrice', 'buyPrice']);
  if (!r.seeCost && type === 'retailSales')
    result = { ...result, cost: 0, profit: 0, items: (item.items || []).map((i) => omitFields(i, ['buyPrice'])) };
  return result;
}
export function filterDataForEmployee(data, allowedIds, fullIds, employeeId, p = {}) {
  const r = employeeRights(p);
  const scope = employeeScope(data.accounts || [], allowedIds, fullIds, employeeId, p);
  const accounts = (data.accounts || []).filter((a) => scope.levels.get(a.id));
  const sales = (data.sales || []).filter(scope.visible);
  const customersWithSales = new Set(sales.map((s) => s.customerId));
  const customers = (data.customers || []).filter(
    (c) => customersWithSales.has(c.id) || (accounts.length && c.createdByUserId === employeeId)
  );
  const customerIds = new Set(customers.map((c) => c.id)),
    saleIds = new Set(sales.map((s) => s.id));
  const wh = r.canUseShop && p.allowedWarehouseIds?.length ? new Set(p.allowedWarehouseIds) : null;
  const inWh = (id) => !wh || wh.has(id || 'main');
  const movements = r.canUseShop ? data.stockMovements || [] : [];
  const receiptWarehouses = new Map();
  for (const m of movements)
    if (m.saleId && !m.contractId && m.type === 'SALE') {
      const ids = receiptWarehouses.get(m.saleId) || new Set();
      ids.add(m.warehouseId || 'main');
      receiptWarehouses.set(m.saleId, ids);
    }
  const shop = r.canUseShop;
  const settings = data.settings || {};
  const view = (type, rows) => rows.map((item) => employeeView(type, item, p));
  const safeSettings = Object.fromEntries(
    [
      'theme',
      'currency',
      'showCents',
      'companyName',
      'shopEnabled',
      'profitFromPaymentsOnly',
      'contractTemplate',
      'customContractTemplates',
      'legacyContractTemplate',
      'markupFromNetBuyPrice',
      'collectedWithoutDownPayment',
      'coFundingEnabled',
      'shopAllowNegativeStock',
      'shopDashboardTab',
      'customCategories',
    ]
      .filter((k) => settings[k] !== undefined)
      .map((k) => [k, settings[k]])
  );
  if (r.documents && settings.contractSigning) {
    const signing = settings.contractSigning;
    safeSettings.contractSigning = {
      manualShareWhatsApp: signing.manualShareWhatsApp === true,
      autoSendWhatsApp: signing.autoSendWhatsApp === true,
      autoSendGuarantorWhatsApp: signing.autoSendGuarantorWhatsApp === true,
    };
  }
  if (r.whatsapp && settings.whatsapp?.enabled && settings.whatsapp.provider === 'builtin')
    safeSettings.whatsapp = { provider: 'builtin', enabled: true };
  return {
    settings: safeSettings,
    employees: [],
    accounts: accounts.map((a) => {
      let account = omitFields(a, [
        'cashEntries',
        'lossEvents',
        'reinvestPlan',
        'employeeBalance',
        'poolAccounting',
        'poolRequests',
        'managerShareSplit',
        'poolMemberIds',
        'partners',
      ]);
      if (p?.version !== 2 && a.type === 'POOL')
        account.poolMemberIds = (a.poolMemberIds || []).filter((id) => allowedIds.includes(id));
      if (!r.balance || scope.levels.get(a.id) !== 2) account = omitFields(account, ['balance', 'initialBalance']);
      if (!r.seeCost) account = omitFields(account, ['managerShareSplit', 'poolAccounting']);
      return account;
    }),
    investors: (data.investors || [])
      .filter((i) => allowedIds?.includes(i.id))
      .map((i) => ({
        id: i.id,
        name: i.name,
        userId: i.userId,
        ...(r.seeCost ? { profitPercentage: i.profitPercentage } : {}),
      })),
    sales: view('sales', sales),
    expenses: (data.expenses || []).filter(
      (e) =>
        scope.visible(e) && (r.seeCost || !(e.category === 'Себестоимость' || String(e.id).startsWith('exp_sale_')))
    ),
    customers: view('customers', customers),
    customerRecords: (data.customerRecords || []).filter(
      (c) => customerIds.has(c.customerId) && (!c.saleId || saleIds.has(c.saleId))
    ),
    tasks: (data.tasks || []).filter((t) => t.assigneeId === employeeId),
    suppliers: [],
    partnerships: [],
    products: shop ? view('products', data.products || []) : [],
    warehouses: shop ? (data.warehouses || []).filter((w) => inWh(w.id)) : [],
    stockMovements: view(
      'stockMovements',
      movements.filter((m) => inWh(m.warehouseId) && (!m.toWarehouseId || inWh(m.toWarehouseId)))
    ),
    retailSales: shop
      ? view(
          'retailSales',
          (data.retailSales || []).filter((s) => {
            const ids = receiptWarehouses.get(s.id) || (s.warehouseId ? new Set([s.warehouseId]) : null);
            return (
              (!s.accountId || scope.visible(s)) &&
              (!wh || (!!ids && [...ids].every(inWh) && inWh(s.warehouseId || [...ids][0])))
            );
          })
        )
      : [],
  };
}
