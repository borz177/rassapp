import { api } from '../services/api';
import { appConfirm } from './dialogs';

// Только онлайн: подтверждение связано с актуальным расчётом сервера.
const pending = new Set<string>();
export async function undoPoolPayment(accountId: string, saleId: string, paymentId: string) {
    const key = JSON.stringify([accountId, saleId, paymentId]);
    if (pending.has(key)) return null;
    pending.add(key);
    try {
        const input = { saleId, paymentId };
        const preview = await api.poolRequest(accountId, 'preview', { paymentUndo: input });
        const review = preview.paymentUndo;
        if (!review?.fingerprint) throw new Error('Не удалось получить расчёт отмены платежа.');
        const amount = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });
        const negativeBalance = review.rows.some((row: any) => row.availableAfter < 0);
        const accepted = await appConfirm({
            title: 'Удалить платёж из общего пула?',
            message: `В долг клиента вернётся ${amount.format(review.amount + review.discountAmount)}. Деньги на счёте уменьшатся на ${amount.format(review.amount)}.`
                + (review.months.length ? '\n\nЗакрытые месяцы и автоматическое реинвестирование будут пересчитаны. Прибыль участников изменится.' : '\n\nПрибыль участников будет пересчитана.')
                + (negativeBalance ? '\n\nЧасть прибыли уже выплачена или переведена в капитал вручную. Отрицательный остаток будет учтён при следующих начислениях.' : ''),
            confirmLabel: 'Удалить и пересчитать', destructive: true,
        });
        if (!accepted) return null;
        const result = await api.poolRequest(accountId, 'undoPayment', { ...input, confirmed: true, fingerprint: review.fingerprint });
        return result;
    } finally {
        pending.delete(key);
    }
}

export async function deletePoolContract(accountId: string, saleId: string) {
    const key = JSON.stringify([accountId, saleId, 'deleteContract']);
    if (pending.has(key)) return null;
    pending.add(key);
    try {
        const preview = await api.poolRequest(accountId, 'preview', { contractDeletion: { saleId } });
        const review = preview.contractDeletion;
        if (!review?.fingerprint) throw new Error('Не удалось получить расчёт удаления договора.');
        const money = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });
        const accepted = await appConfirm({
            title: 'Удалить договор из пула?',
            message: `Договор «${review.productName}», первый взнос и все его платежи будут удалены. Из учёта поступлений уйдёт ${money.format(review.amount)}.`
                + (review.purchaseAmount ? `\n\nСвязанный закуп на ${money.format(review.purchaseAmount)} будет отменён.` : '')
                + (review.stockQuantity ? ' Товар вернётся на склад.' : '')
                + '\n\nПрибыль участников и автоматическое реинвестирование будут пересчитаны. Проведённые выплаты сохранятся.'
                + (review.rows.some((row: any) => row.availableAfter < 0) ? ' Возникший минус учтётся при следующих начислениях.' : ''),
            confirmLabel: 'Удалить договор', destructive: true,
        });
        if (!accepted) return null;
        return await api.poolRequest(accountId, 'deleteContract', { saleId, confirmed: true, fingerprint: review.fingerprint });
    } finally {
        pending.delete(key);
    }
}
