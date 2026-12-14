import React from 'react';
import type { Account, Investor } from '../types';
import { poolCashContributed } from '../src/poolCashContributed';
import { formatCurrency } from '../src/utils';

export default function PoolCashContributed({ account, investor, showCents = true, field = false }: {
  account: Account; investor: Investor; showCents?: boolean; field?: boolean;
}) {
  return <div className={field ? undefined : 'flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm'}>
    <span className={field ? 'text-xs text-slate-400 uppercase' : 'text-slate-600 dark:text-slate-300'}>
      Вложено
    </span>
    <strong className={'font-semibold tabular-nums ' + (field ? 'block text-slate-700 dark:text-slate-300' : '')}>{formatCurrency(poolCashContributed(account, investor), showCents)} ₽</strong>
  </div>;
}
