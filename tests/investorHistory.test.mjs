import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/investorHistory.ts'],
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { isInvestorDeposit, isInvestorPayout } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
);

const pool = { id: 'pool', type: 'POOL', poolMemberIds: ['i1', 'i10', 'i2'] };
const deposit = (customerId, productName = 'Начальный депозит') =>
  ({ accountId: pool.id, type: 'CASH', customerId, productName });
const payout = (investorId, payoutType) =>
  ({ accountId: pool.id, investorId, payoutType, category: 'Выплата инвестора' });

test('Взносы в пуле разделены по точному ID, включая импорт, повторный вход и ручной приход', () => {
  const sales = [
    deposit('system_deposit_i10'),
    deposit('system_deposit_i1', 'Вложение в общий пул'),
    deposit('i1', 'Пополнение от инвестора'),
    deposit('system_deposit_i1', 'Повторный вход'),
    deposit('system_income', 'Депозит инвестора'),
    deposit('system_deposit'),
    { ...deposit('i1'), type: 'INSTALLMENT' },
    { ...deposit('system_deposit_i1'), accountId: 'other' },
  ];
  const own = id => sales.filter(s => isInvestorDeposit(s, pool, id));
  assert.deepEqual(own('i1'), sales.slice(1, 4));
  assert.deepEqual(own('i10'), [sales[0]]);
  assert.deepEqual(own('i2'), []);
});

test('Выплаты прибыли и возвраты вложений в пуле требуют получателя и совпадения счёта', () => {
  const expenses = [
    payout('i1', 'PROFIT'),
    { ...payout('i1', 'INVESTMENT'), category: 'Возврат вложения' },
    payout('i10', 'PROFIT'),
    payout('i10', 'INVESTMENT'),
    payout(undefined, 'PROFIT'),
    payout('', 'INVESTMENT'),
    { ...payout('i1', 'PROFIT'), accountId: 'other' },
    { ...payout('i1'), category: 'Прочие' },
  ];
  const own = id => expenses.filter(e => isInvestorPayout(e, pool, id));
  assert.deepEqual(own('i1'), expenses.slice(0, 2));
  assert.deepEqual(own('i10'), expenses.slice(2, 4));
  assert.deepEqual(own('i2'), []);
});

test('На личном счёте остаются старые записи без ID инвестора', () => {
  const account = { id: 'solo', type: 'INVESTOR', ownerId: 'i1' };
  const sale = { ...deposit('system_income'), accountId: account.id };
  const expense = { accountId: account.id, category: 'Investment Return' };
  assert.ok(isInvestorDeposit(sale, account, 'i1'));
  assert.ok(isInvestorPayout(expense, account, 'i1'));
  assert.ok(!isInvestorPayout({ ...expense, investorId: 'i10' }, account, 'i1'));
});
