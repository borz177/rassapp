import React, { useEffect, useState } from 'react';
import { User, UserPermissions, Account, Customer, Sale, Investor, AppSettings, StockLocation } from '../types';
import { ICONS } from '../constants';
import { appConfirm } from '../src/dialogs';
import GlassSheet, { SheetField, SheetToggle, SheetSegmented, sheetInputClass } from './GlassSheet';

import {
  EmployeeAccess,
  initialAccess,
  Fold,
  BadgePercent,
  CircleUserRound,
  presetRights,
  presets,
} from './EmployeeAccess';
import TeamLog from './TeamLog';
import { employeeRights } from '../shared/employeeAccess';
import { api } from '../services/api';
import { LockKeyhole, LockKeyholeOpen } from 'lucide-react';

interface EmployeesProps {
  accounts: Account[];
  sales: Sale[];
  customers: Customer[];
  onRefresh: () => Promise<void>;
  employees: User[];
  investors: Investor[];
  onAddEmployee: (data: any) => void;
  onUpdateEmployee: (data: User) => void;
  onDeleteEmployee: (id: string) => void;
  onSelectActivity: (id: string) => void;
  appSettings?: AppSettings;
  /** Магазин включён у менеджера — иначе право выдавать не за что */
  showShop?: boolean;
  /** Склады магазина — чтобы открыть сотруднику только часть из них */
  warehouses?: StockLocation[];
}

const Employees: React.FC<EmployeesProps> = ({
  employees,
  accounts,
  sales,
  customers,
  onRefresh,
  onAddEmployee,
  onUpdateEmployee,
  onDeleteEmployee,
  onSelectActivity,
  showShop = false,
  warehouses = [],
}) => {
  const [isAdding, setIsAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Form State
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [permissions, setPermissions] = useState<UserPermissions>(() => presetRights('viewer'));
  const [access, setAccess] = useState<{ allowed: string[]; full: string[] }>({ allowed: [], full: [] });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // 💰 Мотивация: процент от прибыли, база расчёта и влияние на прибыль менеджера
  const [profitPercentage, setProfitPercentage] = useState<string>('');
  const [profitBase, setProfitBase] = useState<'CONTRACTS' | 'PAYMENTS' | 'ALL'>('CONTRACTS');
  const [profitReducesManager, setProfitReducesManager] = useState(true);
  const [profitSource, setProfitSource] = useState<'MANAGER' | 'SHARED'>('MANAGER');
  const [profitSince, setProfitSince] = useState<string>('');
  const liveWarehouses = warehouses.filter((w) => !w.isArchived);

  const resetForm = () => {
    setName('');
    setEmail('');
    setPassword('');
    setPermissions(presetRights('viewer'));
    setAccess({ allowed: [], full: [] });
    setError('');
    setProfitPercentage('');
    setProfitBase('CONTRACTS');
    setProfitReducesManager(true);
    setProfitSource('MANAGER');
    setProfitSince('');
    setEditingId(null);
    setIsAdding(false);
  };

  const handleStartEdit = (emp: User) => {
    setName(emp.name);
    setEmail(emp.email);
    setPassword('');
    setPermissions({
      ...employeeRights(emp.permissions),
      version: 2,
      preset: emp.permissions?.preset || 'custom',
      allowedWarehouseIds: emp.permissions?.allowedWarehouseIds?.length
        ? emp.permissions.allowedWarehouseIds
        : undefined,
    });
    setAccess(initialAccess(emp, accounts));
    setProfitPercentage(emp.profitPercentage != null ? String(emp.profitPercentage) : '');
    setProfitBase(emp.profitBase || 'CONTRACTS');
    setProfitReducesManager(emp.profitReducesManager !== false);
    setProfitSource(emp.profitSource === 'SHARED' ? 'SHARED' : 'MANAGER');
    setProfitSince(emp.profitSince || '');

    setEditingId(emp.id);
    setIsAdding(true);
  };

  const handleSubmit = async (close: () => void) => {
    if (saving) return;
    if (
      permissions.canUseShop &&
      permissions.allowedWarehouseIds &&
      !permissions.allowedWarehouseIds.some((id) => liveWarehouses.some((w) => w.id === id))
    ) {
      setError('Выберите склад.');
      return;
    }
    const employeeData = {
      name: name.trim(),
      email: email.trim(),
      permissions,
      allowedInvestorIds: access.allowed,
      fullAccessInvestorIds: access.full.filter((id) => access.allowed.includes(id)),
      // При редактировании очистка процента отключает премию.
      profitPercentage: profitPercentage.trim() === '' ? (editingId ? 0 : null) : Number(profitPercentage),
      profitBase,
      profitReducesManager,
      profitSource,
      // Пусто = сервер проставит сегодняшний день при первом включении процента
      profitSince: profitSince || undefined,
    };

    setSaving(true);
    setError('');
    try {
      if (editingId) {
        const original = employees.find((e) => e.id === editingId);
        if (!original) throw new Error('Сотрудник не найден.');
        await onUpdateEmployee({ ...original, ...employeeData, ...(password ? { password } : {}) });
      } else await onAddEmployee({ ...employeeData, password });
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Проверьте соединение.');
    } finally {
      setSaving(false);
    }
  };
  const formSnapshot = JSON.stringify({
    name,
    email,
    password,
    permissions,
    access,
    profitPercentage,
    profitBase,
    profitReducesManager,
    profitSource,
    profitSince,
  });
  const [openedWith, setOpenedWith] = useState('');
  useEffect(() => {
    if (isAdding) setOpenedWith(formSnapshot);
  }, [isAdding, editingId]);
  const formDirty = isAdding && formSnapshot !== openedWith;

  const handleDelete = async (id: string) => {
    if (await appConfirm('Удалить сотрудника?')) {
      try {
        await onDeleteEmployee(id);
      } catch {
        alert('Не удалось удалить сотрудника.');
      }
    }
  };

  const toggleBlock = async (emp: User) => {
    if (
      !(await appConfirm({
        title: emp.blocked ? 'Разблокировать сотрудника?' : 'Заблокировать сотрудника?',
        message: emp.blocked ? 'Он сможет войти снова.' : 'Все активные сеансы завершатся.',
        confirmLabel: emp.blocked ? 'Разблокировать' : 'Заблокировать',
        destructive: !emp.blocked,
      }))
    )
      return;
    try {
      await api.teamActions({ kind: emp.blocked ? 'resume' : 'suspend', id: emp.id });
      await onRefresh();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Ошибка сохранения.');
    }
  };
  return (
    <div className="space-y-4 pb-20 animate-fade-in">
      <header className="flex justify-between items-center">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 dark:text-white">Сотрудники</h2>
        </div>
        {!isAdding && (
          <button
            onClick={() => setIsAdding(true)}
            className="inline-flex items-center gap-1 bg-indigo-600 text-white px-3 py-2 rounded-xl text-sm font-medium"
          >
            {ICONS.AddSmall} Добавить
          </button>
        )}
      </header>

      {isAdding && (
        <GlassSheet
          title={editingId ? 'Сотрудник' : 'Добавление'}
          subtitle={error ? <span className="text-red-500">{error}</span> : presets[permissions.preset || 'custom']}
          onClose={resetForm}
          cancelLabel="Отмена"
          action={{
            label: saving ? 'Сохраняю…' : editingId ? 'Сохранить' : 'Добавить',
            submit: true,
            disabled:
              saving || !name.trim() || !email.trim() || (!editingId && !password) || (!!editingId && !formDirty),
          }}
          onSubmit={handleSubmit}
          confirmClose={() =>
            saving
              ? false
              : !formDirty ||
                appConfirm({
                  title: editingId ? 'Закрыть без сохранения?' : 'Не добавлять сотрудника?',
                  message: 'Введённые данные пропадут.',
                  confirmLabel: 'Закрыть',
                  cancelLabel: 'Остаться',
                  destructive: true,
                })
          }
        >
          <div className="space-y-3 text-slate-800 dark:text-white">
            <Fold icon={CircleUserRound} label="Вход" summary={email} initial={!editingId}>
              <SheetField label="Имя и фамилия">
                <input
                  className={sheetInputClass}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  autoCapitalize="words"
                  enterKeyHint="next"
                  placeholder="Анна Петрова"
                  required
                />
              </SheetField>
              <SheetField label="Email">
                <input
                  className={sheetInputClass}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  enterKeyHint="next"
                  placeholder="anna@example.com"
                  required
                />
              </SheetField>
              <SheetField label={editingId ? 'Новый пароль' : 'Пароль'}>
                <input
                  className={`${sheetInputClass} ${password ? 'font-mono' : ''}`}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  type="password"
                  minLength={6}
                  autoComplete="new-password"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder={editingId ? 'Не менять' : 'Минимум 6 символов'}
                  required={!editingId}
                />
              </SheetField>
            </Fold>
            <EmployeeAccess
              employeeId={editingId}
              accounts={accounts}
              customers={customers}
              sales={sales}
              permissions={permissions}
              setPermissions={setPermissions}
              allowed={access.allowed}
              full={access.full}
              setAccess={setAccess}
              warehouses={liveWarehouses}
              showShop={showShop}
            />
            <Fold
              icon={BadgePercent}
              label="Премия"
              summary={Number(profitPercentage) > 0 ? profitPercentage + ' %' : 'Нет'}
            >
              <SheetField label="Процент">
                <span className="flex items-baseline gap-1">
                  <input
                    className={`${sheetInputClass} w-24`}
                    value={profitPercentage}
                    onChange={(e) => setProfitPercentage(e.target.value)}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max="100"
                    step="0.1"
                    placeholder="0"
                  />
                  <span className="text-[16px] text-slate-400">%</span>
                </span>
              </SheetField>
              {Number(profitPercentage) > 0 && (
                <>
                  <SheetField label="Начислять за">
                    <select
                      className={sheetInputClass}
                      value={profitBase}
                      onChange={(e) => setProfitBase(e.target.value as typeof profitBase)}
                    >
                      <option value="CONTRACTS">Свои договоры</option>
                      <option value="PAYMENTS">Принятые платежи</option>
                      <option value="ALL">Всю прибыль</option>
                    </select>
                  </SheetField>
                  <SheetField label="Источник">
                    <SheetSegmented
                      value={profitSource}
                      onChange={setProfitSource}
                      options={[
                        { id: 'MANAGER', label: 'Моя доля' },
                        { id: 'SHARED', label: 'Общая прибыль' },
                      ]}
                    />
                  </SheetField>
                  <SheetField label="Начислять с" hint={profitSince ? undefined : 'По умолчанию с сегодняшнего дня'}>
                    <input
                      type="date"
                      className={sheetInputClass}
                      value={profitSince}
                      onChange={(e) => setProfitSince(e.target.value)}
                    />
                  </SheetField>
                  <SheetToggle
                    size="sm"
                    label="Сразу уменьшать мою прибыль"
                    checked={profitReducesManager}
                    onChange={setProfitReducesManager}
                  />
                </>
              )}
            </Fold>
          </div>
        </GlassSheet>
      )}

      <TeamLog employees={employees} accounts={accounts} onRefresh={onRefresh} />
      <div className="grid gap-4">
        {employees.length === 0 && (
          <div className="text-center py-10 text-slate-400 dark:text-slate-500">Нет сотрудников</div>
        )}
        {employees.map((emp) => (
          // Кнопки справа от имени, метки строкой под ним: колонкой справа они
          // вместе с длинным email не помещались в ширину телефона.
          // min-w-0 обязателен: элемент сетки не сжимается уже своего содержимого,
          // и длинный email растягивал карточку за край экрана — обрезка не срабатывала.
          <div
            key={emp.id}
            className="min-w-0 bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm"
          >
            <div className="flex items-start gap-3">
              <div className="w-12 h-12 shrink-0 bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 rounded-full flex items-center justify-center font-bold text-lg">
                {emp.name.charAt(0)}
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="font-bold text-slate-800 dark:text-white truncate">{emp.name}</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{emp.email}</p>
              </div>
              <div className="flex shrink-0 -mr-1.5 -mt-1">
                <button
                  onClick={() => onSelectActivity(emp.id)}
                  title="Активность"
                  aria-label="Активность"
                  className="p-2 text-slate-400 hover:text-emerald-600 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg"
                >
                  {ICONS.Stats}
                </button>
                <button
                  onClick={() => handleStartEdit(emp)}
                  title="Изменить"
                  aria-label="Изменить"
                  className="p-2 text-slate-400 hover:text-indigo-600 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg"
                >
                  {ICONS.Edit}
                </button>
                <button
                  onClick={() => handleDelete(emp.id)}
                  title="Удалить"
                  aria-label="Удалить"
                  className="p-2 text-slate-400 hover:text-red-600 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg"
                >
                  {ICONS.Delete}
                </button>
              </div>
            </div>

            <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className={emp.blocked ? 'text-rose-500' : 'text-indigo-600 dark:text-blue-300'}>
                  {emp.blocked ? 'Заблокирован' : presets[emp.permissions?.preset || 'custom']}
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  Счетов {initialAccess(emp, accounts).allowed.length}
                </span>
              </div>
              <button
                className="flex items-center gap-1.5 px-2 py-2 rounded-lg text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                onClick={() => toggleBlock(emp)}
              >
                {emp.blocked ? <LockKeyholeOpen size={14} /> : <LockKeyhole size={14} />}
                {emp.blocked ? 'Разблокировать' : 'Заблокировать'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default Employees;
