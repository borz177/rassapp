// Другому участнику не раскрываем имена из сохранённого расчёта месяца.
function poolAccountForViewer(account, viewer) {
    if (viewer.role === 'investor' && account.ownerId && (account.reinvestPlan || account.cashEntries)) {
        const {reinvestPlan, cashEntries, ...visible} = account;
        return {...visible, cashEntries:(cashEntries || []).filter(r=>r.investorId===viewer.id)};
    }
    if (!account.poolAccounting && !account.poolRequests)
        return account;
    const copy = structuredClone(account);
    if (copy.poolAccounting)
        delete copy.poolAccounting.requests;
    delete copy.poolRequests;
    if (viewer.role === 'investor') {
        if (copy.poolAccounting?.profitTransfers)
            copy.poolAccounting.profitTransfers = copy.poolAccounting.profitTransfers.filter(r => r.investorId === viewer.id);
        if (copy.poolAccounting?.reinvestments)
            copy.poolAccounting.reinvestments = copy.poolAccounting.reinvestments.filter(r => !r.fromManager || r.investorId === viewer.id);
        const hideOtherDates = row => {
            if (row.investorId === viewer.id) return;
            delete row.previousDate;
            delete row.entryDate;
        };
        (copy.poolAccounting?.entryDateAdjustments || []).forEach(hideOtherDates);
        for (const month of copy.poolAccounting?.closed || []) {
            for (const row of month.shares || [])
                if (row.investorId !== viewer.id)
                    row.name = 'Участник пула';
            (month.entryDateAdjustments || []).forEach(hideOtherDates);
        }
    }
    return copy;
}
module.exports = { poolAccountForViewer };
