import {canEmployee} from '../shared/employeeAccess';
import React, { useState } from 'react';
import Sheet from './Sheet';
import { createPortal } from 'react-dom';
import { Edit3, Printer, Trash2, X, MoreVertical, UserX, MessageSquarePlus } from 'lucide-react';
import { Sale, Customer, User, AppSettings } from '../types';
import { printContract } from './contractPrint';

/**
 * Действия по договору в карточке клиента: печать и удаление.
 *
 * Раньше оба действия жили только на экране «Договоры»: чтобы распечатать
 * договор, открытый из карточки клиента, приходилось возвращаться назад и
 * искать его в общем списке. Печатает та же функция, что и там (contractPrint),
 * поэтому бланк получается ровно такой же.
 *
 * Удаление спрашивает подтверждение и показывает отказ здесь же: сервер может
 * не дать удалить договор, по которому уже прошли деньги, и человек должен
 * увидеть причину, а не молчание.
 */

interface SaleActionsMenuProps {
  sale: Sale;
  /** Все договоры — печати нужен номер, он зависит от порядка оформления */
  sales: Sale[];
  customer?: Customer;
  /** Для номера договора учитываем всех клиентов, а не только открытую карточку. */
  customers: Customer[];
  appSettings?: AppSettings;
  user?: User | null;
  contractTemplatesAllowed?: boolean;
  onDeleteSale?: (saleId: string) => void | Promise<void>;
  onEditSale?: (sale: Sale) => void;
  onAddToWatchlist?: () => void;
  onAddCustomerRecord?: () => void;
}

const SaleActionsMenu: React.FC<SaleActionsMenuProps> = ({
  sale, sales, customer, customers, appSettings, user, contractTemplatesAllowed, onDeleteSale, onEditSale, onAddToWatchlist, onAddCustomerRecord,
}) => {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isEmployee = user?.role === 'employee';
  const canDelete = !!onDeleteSale && user?.role !== 'investor' && (canEmployee(user,'deleteContract'));
  const canEdit = !!onEditSale && user?.role !== 'investor' && (canEmployee(user,'editContract'));
  const canAddRecord = !!onAddCustomerRecord && user?.role !== 'investor' && (!isEmployee || !!user?.permissions?.canCreate);

  const print = () => {
    setOpen(false);
    printContract({
      sale, sales,
      customers,
      appSettings, user, contractTemplatesAllowed,
    });
  };

  const remove = async () => {
    if (!onDeleteSale) return;
    setWorking(true);
    setError(null);
    try {
      await onDeleteSale(sale.id);
      setConfirming(false);
    } catch (e: any) {
      if (e?.code === 'CANCELLED') { setConfirming(false); return; }
      // Причина отказа приходит от сервера: по договору есть платежи, долг
      // поставщику или не хватает прав. Показываем её на месте.
      setError(e?.message || 'Не удалось удалить договор');
    } finally {
      setWorking(false);
    }
  };

  const stop = (e: React.MouseEvent) => e.stopPropagation();

  return (
    <>
      <button
        onClick={e => { stop(e); setOpen(true); }}
        aria-label="Действия по договору"
        className="shrink-0 -mr-1 -mt-1 p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
      >
        <MoreVertical size={18} />
      </button>

      {open && <Sheet onClose={() => setOpen(false)} className="sm:max-w-sm overflow-hidden pt-3">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 dark:border-slate-700">
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">Действия</span>
              <button onClick={() => setOpen(false)} className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300" aria-label="Закрыть">
                <X size={20} />
              </button>
            </div>

            <div className="px-4 py-3 bg-slate-50 dark:bg-slate-700/50 border-b border-slate-100 dark:border-slate-700">
              <p className="text-sm font-semibold text-slate-800 dark:text-white truncate">{customer?.name}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{sale.productName}</p>
            </div>

            <div className="py-2">
              {canAddRecord&&<button type="button" onClick={event=>{stop(event);setOpen(false);onAddCustomerRecord();}}
                className="w-full text-left px-4 py-3.5 text-sm text-slate-700 dark:text-slate-300 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
                <span className="text-indigo-500 dark:text-indigo-300"><MessageSquarePlus size={18} aria-hidden="true"/></span><span>Добавить запись</span>
              </button>}
              {canEdit && <button type="button"
                onClick={() => { setOpen(false); onEditSale?.(sale); }}
                className="w-full text-left px-4 py-3.5 text-sm text-slate-700 dark:text-slate-300 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
                <span className="text-slate-500 dark:text-slate-400"><Edit3 size={18}/></span><span>Редактировать</span>
              </button>}
              <button
                onClick={print}
                className="w-full text-left px-4 py-3.5 text-sm text-slate-700 dark:text-slate-300 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
              >
                <span className="text-slate-500 dark:text-slate-400"><Printer size={18} /></span>
                <span>Печать договора</span>
              </button>
              {onAddToWatchlist && customer && !customer.id.startsWith('system_') && <button type="button"
                onClick={e => { stop(e); setOpen(false); onAddToWatchlist(); }}
                className="w-full text-left px-4 py-3.5 text-sm text-slate-700 dark:text-slate-300 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
                <span className="text-slate-500 dark:text-slate-400"><UserX size={18} /></span><span>В чёрный список</span>
              </button>}
            </div>

            {canDelete && (
              <div className="border-t border-slate-100 dark:border-slate-700 py-2">
                <button
                  onClick={() => { setOpen(false); setError(null); setConfirming(true); }}
                  className="w-full text-left px-4 py-3.5 text-sm text-red-600 dark:text-red-400 flex items-center gap-3 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors"
                >
                  <span className="text-red-500 dark:text-red-400"><Trash2 size={18} /></span>
                  <span>Удалить договор</span>
                </button>
              </div>
            )}

            <div className="px-4 pb-4 pt-2">
              <button
                onClick={() => setOpen(false)}
                className="w-full py-3 bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl font-medium text-sm hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors"
              >
                Отмена
              </button>
            </div>
          </Sheet>}

      {confirming && createPortal(
        <div className="fixed inset-0 z-modal flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-fade-in" onClick={stop}>
          <div className="bg-white dark:bg-slate-800 w-full max-w-sm p-6 rounded-2xl shadow-xl animate-scale-in">
            <div className="w-14 h-14 bg-red-500 text-white rounded-2xl flex items-center justify-center mx-auto mb-4">
              <Trash2 size={28} />
            </div>
            <h3 className="text-lg font-bold text-slate-800 dark:text-white text-center mb-1.5">Удалить договор?</h3>
            <p className="text-center text-slate-500 dark:text-slate-400 mb-6 text-sm">
              Все данные о платежах будут удалены. Товар вернётся на склад.
            </p>

            {error && (
              <div className="mb-4 bg-rose-50 dark:bg-rose-900/30 border border-rose-200 dark:border-rose-900/50 rounded-xl p-3 flex gap-2 items-start">
                <span className="text-rose-500 shrink-0 mt-0.5">⛔</span>
                <p className="text-xs text-rose-800 dark:text-rose-300">{error}</p>
              </div>
            )}

            <div className="flex gap-2.5">
              <button
                onClick={() => { setConfirming(false); setError(null); }}
                disabled={working}
                className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-700 rounded-xl font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600 disabled:opacity-50"
              >
                {error ? 'Закрыть' : 'Отмена'}
              </button>
              {!error && (
                <button
                  onClick={remove}
                  disabled={working}
                  className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold disabled:opacity-50"
                >
                  {working ? 'Удаляем…' : 'Удалить'}
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

export default SaleActionsMenu;
