import type { Account, Investor } from '../types';
import { poolTime } from '../shared/profit.js';

// Остаток денежных вложений. Возврат сначала уменьшает собственные взносы,
// затем реинвестированную прибыль. Последующие пополнения учитываются заново.
export function poolCashContributed(account: Account, investor: Investor, now = Date.now()) {
  const reinvestments = new Set((account.poolAccounting?.reinvestments || [])
    .filter(r => r.investorId === investor.id).map(r => r.id));
  let contributed = 0;
  for (const period of investor.investmentPeriods?.length ? investor.investmentPeriods : [investor]) {
    if (poolTime(period.joinedDate) > now) continue;
    const changes = 'capitalChanges' in period ? period.capitalChanges || [] : [];
    let remaining = Math.max(0, period.initialAmount - changes.reduce((sum, c) => sum + c.delta, 0));
    const events = changes.filter(c => poolTime(c.date) <= now
      && !reinvestments.has(c.sourceId || '') && !c.sourceId?.startsWith('loss_'))
      .sort((a, b) => poolTime(a.date) - poolTime(b.date));
    for (const event of events) remaining = Math.max(0, Math.round((remaining + event.delta) * 100) / 100);
    contributed += remaining;
  }
  return Math.round(contributed * 100) / 100;
}
