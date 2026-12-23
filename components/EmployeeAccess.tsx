import React, { useMemo, useState } from 'react';
import {
  BadgePercent,
  ChevronDown,
  CircleUserRound,
  Eye,
  FileText,
  Landmark,
  ShieldCheck,
  Store,
  Users,
  Wallet,
} from 'lucide-react';
import { Account, Customer, Sale, StockLocation, User, UserPermissions } from '../types';
import { accountKey, accountLevel, employeeRights, filterDataForEmployee } from '../shared/employeeAccess';
import { SheetField, SheetSegmented, SheetToggle, sheetInputClass } from './GlassSheet';

export const presets = {
  viewer: 'Просмотр',
  cashier: 'Кассир',
  manager: 'Менеджер',
  seller: 'Продавец',
  custom: 'Свои права',
};
export type Preset = keyof typeof presets;
type Flag = Exclude<keyof ReturnType<typeof employeeRights>, 'expenseLimit'>;
const roles: Record<Exclude<Preset, 'custom'>, Flag[]> = {
  viewer: [],
  cashier: ['collect', 'canCreate'],
  manager: [
    'canCreate',
    'createCustomer',
    'editCustomer',
    'createContract',
    'collect',
    'seeCost',
    'documents',
    'whatsapp',
  ],
  seller: ['canUseShop', 'shopWrite', 'canCreate', 'createCustomer', 'collect'],
};
export function presetRights(name: Exclude<Preset, 'custom'>): UserPermissions {
  const values = employeeRights({ version: 2 });
  for (const key of roles[name]) values[key] = true;
  return { ...values, version: 2, preset: name };
}
export function initialAccess(emp: User, accounts: Account[]) {
  const allowed = new Set(emp.allowedInvestorIds || []),
    full = new Set(emp.fullAccessInvestorIds || []);
  // При первой правке старого профиля сохраняем фактически открытые пулы.
  for (const a of accounts) {
    if (a.type !== 'POOL' || emp.permissions?.version === 2) continue;
    const level = accountLevel(a, allowed, full, emp.permissions);
    if (level) allowed.add(accountKey(a));
    if (level === 2) full.add(accountKey(a));
  }
  const currentKeys = new Set(accounts.map(accountKey));
  return {
    allowed: [...allowed].filter((id) => currentKeys.has(id)),
    full: [...full].filter((id) => currentKeys.has(id) && allowed.has(id)),
  };
}
export function Fold({
  icon: Icon,
  label,
  summary,
  children,
  initial = false,
}: {
  icon: typeof Eye;
  label: string;
  summary?: React.ReactNode;
  children: React.ReactNode;
  initial?: boolean;
}) {
  const [open, setOpen] = useState(initial);
  return (
    <section
      className="rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 overflow-hidden"
      onInvalidCapture={() => setOpen(true)}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center w-full text-left px-3 py-3 gap-2.5"
      >
        <span className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 dark:bg-slate-700 dark:text-slate-200 grid place-items-center shrink-0">
          <Icon size={17} />
        </span>
        <span className="flex-1 text-[15px] font-semibold text-slate-800 dark:text-white">{label}</span>
        <span className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[38%]">{summary}</span>
        <ChevronDown
          size={16}
          className={'text-slate-400 shrink-0 transition-transform ' + (open ? 'rotate-180' : '')}
        />
      </button>
      <div
        inert={!open}
        className={
          'grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ' +
          (open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')
        }
      >
        <div className="min-h-0 overflow-hidden">
          <div className="divide-y divide-slate-100 dark:divide-slate-700 border-t border-slate-100 dark:border-slate-700">
            {children}
          </div>
        </div>
      </div>
    </section>
  );
}
export { CircleUserRound, BadgePercent };

export function EmployeeAccess({
  employeeId,
  accounts,
  sales,
  customers,
  permissions: p,
  allowed,
  full,
  warehouses,
  showShop,
  setPermissions,
  setAccess,
}: {
  employeeId: string | null;
  accounts: Account[];
  sales: Sale[];
  customers: Customer[];
  permissions: UserPermissions;
  allowed: string[];
  full: string[];
  warehouses: StockLocation[];
  showShop: boolean;
  setPermissions: (p: UserPermissions) => void;
  setAccess: (a: { allowed: string[]; full: string[] }) => void;
}) {
  const [search, setSearch] = useState('');
  const [preview, setPreview] = useState(false);
  const items = useMemo(() => Array.from(new Map(accounts.map((a) => [accountKey(a), a])).values()), [accounts]);
  const active = items.filter((a) => allowed.includes(accountKey(a)));
  const visible = useMemo(
    () =>
      preview
        ? filterDataForEmployee({ accounts, sales, customers }, allowed, full, employeeId || 'new-employee', p)
        : null,
    [preview, accounts, sales, customers, allowed, full, employeeId, p]
  );
  const patch = (values: Partial<UserPermissions>) => setPermissions({ ...p, ...values, preset: 'custom' });
  const toggle = (key: Flag, label: string, description?: string) => {
    const update = (v: boolean) => {
      const change: Partial<UserPermissions> = { [key]: v };
      if (v && ['createContract', 'editContract', 'reports'].includes(key)) change.seeCost = true;
      if (v && key === 'reports') change.balance = true;
      if (!v && key === 'seeCost')
        Object.assign(change, { createContract: false, editContract: false, reports: false });
      if (!v && key === 'balance') change.reports = false;
      if (!v && ['seeCost', 'balance', 'reports'].includes(key)) change.exportData = false;
      if (!v && key === 'reverse') change.approveReverse = false;
      if (!v && key === 'deleteContract') change.approveDelete = false;
      if (!v && key === 'expense') change.expenseLimit = 0;
      patch(change);
    };
    return (
      <SheetToggle key={key} size="sm" label={label} description={description} checked={!!p[key]} onChange={update} />
    );
  };
  const count = (...keys: Flag[]) => keys.filter((key) => p[key]).length + ' из ' + keys.length;
  const mode = (id: string) => (!allowed.includes(id) ? 'none' : full.includes(id) ? 'all' : 'own');
  const options = [
    { id: 'none', label: 'Нет доступа' },
    { id: 'own', label: 'Только свои' },
    { id: 'all', label: 'Все записи' },
  ];
  const assign = (keys: string[], value: string) => {
    const rest = allowed.filter((id) => !keys.includes(id)),
      other = full.filter((id) => !keys.includes(id));
    setAccess({
      allowed: value === 'none' ? rest : [...rest, ...keys],
      full: value === 'all' ? [...other, ...keys] : other,
    });
  };
  const wh = p.allowedWarehouseIds;
  return (
    <>
      <div className="grid grid-cols-2 gap-1.5">
        {(Object.keys(roles) as Exclude<Preset, 'custom'>[])
          .filter((key) => showShop || key !== 'seller')
          .map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={p.preset === key}
              onClick={() => {
                const next = presetRights(key);
                setPermissions({
                  ...next,
                  allowedWarehouseIds: p.allowedWarehouseIds,
                  approveDelete: p.approveDelete,
                  approveReverse: p.approveReverse,
                  expenseLimit: p.expenseLimit,
                });
              }}
              className={
                'rounded-xl py-2.5 text-sm font-medium border transition-colors ' +
                (p.preset === key
                  ? 'bg-indigo-600 text-white border-transparent'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800')
              }
            >
              {presets[key]}
            </button>
          ))}
      </div>
      <Fold
        icon={Landmark}
        label="Доступ к счетам"
        summary={active.length + ' из ' + items.length}
        initial={!employeeId}
      >
        {items.length > 1 && (
          <div className="px-4 py-2.5">
            <label className="flex items-center justify-between gap-3 text-sm font-medium">
              Все счета
              <select
                aria-label="Все счета"
                className="rounded-lg py-1.5 px-2 text-sm bg-slate-100 dark:bg-slate-700"
                value={
                  items.every((a) => mode(accountKey(a)) === mode(accountKey(items[0])))
                    ? mode(accountKey(items[0]))
                    : ''
                }
                onChange={(e) =>
                  setAccess({
                    allowed: e.target.value === 'none' ? [] : items.map(accountKey),
                    full: e.target.value === 'all' ? items.map(accountKey) : [],
                  })
                }
              >
                <option value="" disabled>
                  По отдельности
                </option>
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            {items.length > 6 && (
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Найти счёт"
                className={sheetInputClass + ' mt-1'}
              />
            )}
          </div>
        )}
        {items
          .filter((a) => a.name.toLowerCase().includes(search.trim().toLowerCase()))
          .map((a) => {
            const key = accountKey(a);
            return (
              <div
                key={key}
                className="px-3 py-2.5 max-[360px]:[&_button]:text-[11px]"
                role="group"
                aria-label={a.name}
              >
                <div className="text-sm font-medium mb-1.5 break-words">
                  {a.name} {a.type === 'POOL' && !/пул/i.test(a.name) && <small className="text-slate-400">Пул</small>}
                </div>
                <SheetSegmented value={mode(key)} options={options} onChange={(v) => assign([key], v)} />
              </div>
            );
          })}
        {!items.length && <p className="px-4 py-3 text-sm text-slate-400">Счетов пока нет</p>}
      </Fold>
      <Fold
        icon={Users}
        label="Клиенты"
        summary={count('createCustomer', 'editCustomer', 'deleteCustomer', 'documents', 'canCreate', 'canDelete')}
      >
        {toggle('createCustomer', 'Добавлять клиентов')}
        {toggle('editCustomer', 'Редактировать')}
        {toggle('deleteCustomer', 'Удалять')}
        {toggle('documents', 'Паспорт и документы')}
        {toggle('canCreate', 'Добавлять записи общения')}
        {toggle('canDelete', 'Удалять свои записи')}
      </Fold>
      <Fold
        icon={FileText}
        label="Договоры"
        summary={count('createContract', 'editContract', 'deleteContract', 'seeCost')}
      >
        {toggle('createContract', 'Оформлять')}
        {toggle('editContract', 'Редактировать и давать скидку')}
        {toggle('deleteContract', 'Удалять')}
        {toggle('seeCost', 'Закуп и прибыль', 'Нужны для оформления, правки и отчётов')}
      </Fold>
      <Fold icon={Wallet} label="Касса" summary={count('collect', 'reverse', 'expense', 'balance')}>
        {toggle('collect', 'Принимать платежи')}
        {toggle('reverse', 'Отменять платежи')}
        {toggle('expense', 'Проводить расходы')}
        {toggle('balance', 'Видеть остатки', 'Только на счетах с доступом ко всем записям')}
      </Fold>
      {showShop && (
        <Fold icon={Store} label="Магазин и склад" summary={p.canUseShop ? 'Открыт' : 'Закрыт'}>
          {toggle('canUseShop', 'Открыть магазин')}
          {p.canUseShop && (
            <>
              {toggle('shopWrite', 'Продавать и вести склад')}
              <SheetToggle
                size="sm"
                label="Все склады"
                checked={!wh}
                onChange={(v) => patch({ allowedWarehouseIds: v ? undefined : [] })}
              />
              {wh &&
                warehouses.map((w) => (
                  <SheetToggle
                    size="sm"
                    key={w.id}
                    label={w.name}
                    checked={wh.includes(w.id)}
                    onChange={(v) => patch({ allowedWarehouseIds: v ? [...wh, w.id] : wh.filter((id) => id !== w.id) })}
                  />
                ))}
            </>
          )}
        </Fold>
      )}
      <Fold icon={ShieldCheck} label="Дополнительно" summary={count('reports', 'exportData', 'whatsapp', 'canEdit')}>
        {toggle('reports', 'Отчёты', 'Включает закуп, прибыль и остатки')}
        {p.reports && toggle('exportData', 'Экспорт отчётов')}
        {toggle('whatsapp', 'WhatsApp компании')}
        {toggle('canEdit', 'Выполнять поручения')}
      </Fold>
      {(p.deleteContract || p.reverse || p.expense) && (
        <Fold icon={ShieldCheck} label="Моё подтверждение">
          {p.deleteContract && toggle('approveDelete', 'Удаление договора')}
          {p.reverse && toggle('approveReverse', 'Отмена платежа')}
          {p.expense && (
            <SheetField label="Расход от, ₽">
              <input
                className={sheetInputClass}
                type="number"
                step=".01"
                min="0"
                placeholder="Без согласования"
                value={p.expenseLimit || ''}
                onChange={(e) => patch({ expenseLimit: Number(e.target.value) })}
              />
            </SheetField>
          )}
        </Fold>
      )}
      <button
        type="button"
        aria-expanded={preview}
        onClick={() => setPreview(!preview)}
        className="mx-auto flex items-center justify-center gap-2 py-2 text-sm font-semibold text-indigo-600 dark:text-blue-300"
      >
        <Eye size={16} />
        {preview ? 'Скрыть просмотр' : 'Что увидит сотрудник'}
      </button>
      {visible && (
        <section className="bg-white dark:bg-slate-800 p-4 rounded-2xl space-y-3">
          <div className="grid grid-cols-3 text-center">
            {[
              ['Счета', active.length],
              ['Клиенты', visible.customers.length],
              ['Договоры', visible.sales.filter((s) => s.type === 'INSTALLMENT').length],
            ].map(([label, n]) => (
              <div key={label} className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
                <b className="text-lg text-slate-800 dark:text-white">{n}</b>
                {label}
              </div>
            ))}
          </div>
          {active.map((a) => (
            <div key={a.id} className="flex justify-between gap-3 text-sm">
              <span>{a.name}</span>
              <span className="shrink-0 text-slate-500 dark:text-slate-400">
                {mode(accountKey(a)) === 'all' ? 'Все записи' : 'Только свои'}
              </span>
            </div>
          ))}
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {[
              p.collect && 'Приём платежей',
              p.reverse && 'Отмена',
              p.expense && 'Расходы',
              p.documents && 'Документы',
              p.seeCost && 'Прибыль',
              p.balance && 'Остатки',
              p.reports && 'Отчёты',
              p.whatsapp && 'WhatsApp',
              p.exportData && 'Экспорт',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </section>
      )}
    </>
  );
}
