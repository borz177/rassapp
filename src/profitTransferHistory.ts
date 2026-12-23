import type { Account } from '../types';
import { managerCapitalTransfers, profitTransfers } from '../shared/profit.js';

/** Обе стороны видят одно и то же назначение и дату записи. */
export function profitTransferHistory(account: Account, investorId?: string) {
  const rows = [
    ...profitTransfers(account).map(r => ({ ...r, label:'В прибыль' })),
    ...managerCapitalTransfers(account).map(r => ({
      ...r, label:r.reversalOf ? 'Отмена перевода во вложение' : 'Во вложение',
    })),
  ];
  return rows.filter(r => investorId === undefined || r.investorId === investorId)
    .sort((a,b) => Date.parse(b.date) - Date.parse(a.date));
}
