import React from 'react';
import { CircleCheck, Store, Wallet } from 'lucide-react';
import type { Sale } from '../types';
import { supplierBalance } from '../src/supplierLedger';
import { formatCurrency } from '../src/utils';

interface SupplierPaymentCardProps {
  sale: Sale;
  supplierName?: string;
  showCents?: boolean;
  onPay?: (sale: Sale) => void;
}

export default function SupplierPaymentCard({ sale, supplierName, showCents, onPay }: SupplierPaymentCardProps) {
  if (!sale.supplierId) return null;

  // Только этот договор, без других закупок и общих оплат поставщику.
  const balance = supplierBalance([sale], [], [], [], sale.supplierId);
  const amount = Math.abs(balance);

  return (
    <section aria-label="Расчёты с поставщиком" className="flex flex-col gap-3 rounded-2xl border border-slate-100 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:gap-5 dark:border-slate-700 dark:bg-slate-800">
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-28 items-center gap-3">
          <Store aria-hidden="true" size={20} className="shrink-0 text-slate-400" />
          <div className="min-w-0">
            <h3 className="text-xs text-slate-500 dark:text-slate-400">Поставщик</h3>
            <p className="break-words text-sm font-semibold text-slate-800 dark:text-white">{supplierName || '—'}</p>
          </div>
        </div>
        {balance === 0 ? (
          <span className="ml-auto inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
            <CircleCheck aria-hidden="true" size={16} /> Оплачено
          </span>
        ) : (
          <div className="ml-auto min-w-0 text-right">
            <p className="text-xs text-slate-500 dark:text-slate-400">{balance > 0 ? 'Долг поставщику' : 'Переплата'}</p>
            <p className={`break-words font-bold tabular-nums ${balance > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
              {balance < 0 && '+'}{formatCurrency(amount, amount < 1 || showCents)} ₽
            </p>
          </div>
        )}
      </div>
      {balance > 0 && onPay && (
        <button type="button" onClick={() => onPay(sale)}
          className="flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 active:bg-indigo-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500">
          <Wallet aria-hidden="true" size={17} /> Оплатить поставщику
        </button>
      )}
    </section>
  );
}
