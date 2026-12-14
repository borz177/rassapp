import type { Account } from '../types';
import { poolMonth, poolProfitDisposition, poolTime } from '../shared/profit.js';

function poolDispositionLabel(mode: string, owner: boolean) {
  if (mode === 'REINVEST_ALL') return 'Реинвестировать прибыль с вложений и за управление';
  if (mode === 'REINVEST') return owner ? 'Реинвестировать только прибыль с вложений' : 'Реинвестировать прибыль';
  return 'Оставлять для выплаты';
}

// Для подписи берём ближайшую смену режима. Условия на одну дату могут
// сохраняться повторно, поэтому читаем итоговый режим через тот же код, что и при закрытии.
export function poolDispositionSummary(account: Account, id: string, owner = false, now = Date.now()) {
  const current = poolProfitDisposition(account, id, now);
  const dates = new Set(
    (account.poolAccounting?.terms || [])
      .filter((t) => t.members?.[id] && poolTime(t.date) > now)
      .map((t) => poolTime(t.date))
  );
  for (const date of [...dates].sort((a, b) => a - b)) {
    const mode = poolProfitDisposition(account, id, date);
    if (mode === current) continue;
    const month = poolMonth(date);
    return { month, label: `С ${month.split('-').reverse().join('.')} · ${poolDispositionLabel(mode, owner)}` };
  }
  return { month: undefined, label: poolDispositionLabel(current, owner) };
}
