import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['src/poolCashContributed.ts'], bundle: true,
  platform: 'node', format: 'esm', write: false, logLevel: 'silent' });
const { poolCashContributed } = await import('data:text/javascript;base64,' +
  Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const now = Date.parse('2026-12-13T12:00:00+03:00');
const change = (delta, sourceId, date = '2026-12-01') => ({ delta, sourceId, date });
const period = (initialAmount, capitalChanges = [], joinedDate = '2026-09-01') =>
  ({ initialAmount, capitalChanges, joinedDate });
const account = { poolAccounting: { reinvestments: [
  { id: 'auto', investorId: 'i', amount: 25000 },
  { id: 'manual', investorId: 'i', amount: 65000, managerAmount: 40000 },
] } };

test('первый взнос и пополнение считаются деньгами, обе части реинвестирования исключены', () => {
  const investor = { id: 'i', investmentPeriods: [period(1190000, [
    change(100000, 'deposit'), change(25000, 'auto'), change(65000, 'manual'),
  ])] };
  assert.equal(poolCashContributed(account, investor, now), 1100000);
});

test('возврат уменьшает первоначальную инвестицию, убыток учитывается только в общем капитале', () => {
  const investor = { id: 'i', investmentPeriods: [period(835000, [
    change(25000, 'auto'), change(10000, 'deposit'),
    change(-150000, 'return'), change(-50000, 'loss_x'),
  ])] };
  assert.equal(poolCashContributed(account, investor, now), 860000);
});

test('после полного возврата повторный вход учитывается без старого вложения', () => {
  const investor = { id: 'i', initialAmount: 900000, investmentPeriods: [
    { ...period(0, [change(-1000000, 'return')]), leftPoolDate: '2026-12-02' },
    period(900000, [], '2026-12-03'),
  ] };
  assert.equal(poolCashContributed(account, investor, now), 900000);
});

test('будущие взносы и будущий повторный вход не увеличивают внесённое сегодня', () => {
  const investor = { id: 'i', investmentPeriods: [
    period(1135000, [change(25000, 'auto'), change(10000, 'deposit'), change(100000, 'future', '2027-01-01')]),
    period(500000, [], '2027-02-01'),
  ] };
  assert.equal(poolCashContributed(account, investor, now), 1010000);
});

test('старый формат и копейки поддерживаются', () => {
  assert.equal(poolCashContributed(account, { id: 'i', joinedDate: '2026-09-01', initialAmount: 1234.56 }, now), 1234.56);
  assert.equal(poolCashContributed(account, { id: 'i', investmentPeriods: [period(0)] }, now), 0);
});

test('полный возврат вместе с реинвестированной прибылью обнуляет первоначальную инвестицию', () => {
  const investor = { id: 'i', investmentPeriods: [period(0, [
    change(25000, 'auto'), change(-1025000, 'return'),
  ])] };
  assert.equal(poolCashContributed(account, investor, now), 0);
});

test('пополнение после полного возврата считается заново и не погашает уже возвращённую прибыль', () => {
  const investor = { id: 'i', investmentPeriods: [period(200000, [
    change(65000, 'manual', '2026-12-01'),
    change(-1065000, 'return', '2026-12-02'),
    change(200000, 'new-deposit', '2026-12-03'),
  ])] };
  assert.equal(poolCashContributed(account, investor, now), 200000);
});

test('будущий возврат не уменьшает сегодняшний остаток', () => {
  const investor = { id: 'i', investmentPeriods: [period(700000, [
    change(-100000, 'past-return', '2026-12-01'), change(-200000, 'future-return', '2027-01-01'),
  ])] };
  assert.equal(poolCashContributed(account, investor, now), 900000);
});

test('отмена возврата восстанавливает показатель по оставшемуся журналу', () => {
  const before = { id: 'i', investmentPeriods: [period(825000, [change(25000, 'auto'), change(-200000, 'return')])] };
  const undone = { id: 'i', investmentPeriods: [period(1025000, [change(25000, 'auto')])] };
  assert.equal(poolCashContributed(account, before, now), 800000);
  assert.equal(poolCashContributed(account, undone, now), 1000000);
});
