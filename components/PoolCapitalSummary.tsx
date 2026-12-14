import React from 'react';
import type { Account, Investor } from '../types';
import { poolDay, poolTime } from '../shared/profit.js';
import { formatCurrency } from '../src/utils';

const money = (value: number) => formatCurrency(value, true) + ' ₽';

export default function PoolCapitalSummary({account, investor}: {
    account: Account; investor: Investor;
}) {
    const transfers = new Set(account.poolAccounting?.reinvestments.map(r => r.id));
    const history = (investor.investmentPeriods?.length ? investor.investmentPeriods : [investor]).flatMap(period => {
        const changes = 'capitalChanges' in period ? period.capitalChanges || [] : [];
        const opening = period.initialAmount - changes.reduce((sum, c) => sum + c.delta, 0);
        return [{ date: period.joinedDate, delta: opening, label: 'При входе' },
            ...changes.map(c => ({ date: c.date, delta: c.delta, label: c.sourceId && transfers.has(c.sourceId)
                ? 'Реинвестирование' : c.delta > 0 ? 'Пополнение' : 'Уменьшение' }))];
    }).filter(r => Math.abs(r.delta) >= .005).sort((a,b) => poolTime(b.date) - poolTime(a.date));
    return <>
        {!!history.length && <details>
            <summary className="cursor-pointer py-1 font-medium">История капитала</summary>
            <div className="max-h-56 overflow-y-auto">{history.map((r,index) =>
                <div key={index} className="flex flex-wrap items-center justify-between gap-1 py-2">
                    <span>{r.label}<small className="block text-slate-500">{poolDay(r.date).split('-').reverse().join('.')}</small></span>
                    <span className="tabular-nums">{r.delta > 0 ? '+' : ''}{money(r.delta)}</span>
                </div>)}</div>
        </details>}
    </>;
}
