const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseImport } = require('./bulkImport');

const name = 'Иванов Иван Иванович';

test('массовое добавление без даты: причины через пробелы и два столбца Excel', () => {
  for (const separator of [' ', '\t', '\t\t', ' — ', ' - ']) {
    const rows = parseImport({ text: `${name}${separator}Длительная просрочка\nПетров Пётр Петрович${separator}Неисполнение обязательств` });
    assert.deepEqual(rows, [
      { number: 1, name, birthYear: null, reason: 'overdue', reasonDetails: undefined },
      { number: 2, name: 'Петров Пётр Петрович', birthYear: null, reason: 'unfulfilled', reasonDetails: undefined },
    ], separator);
  }
});

test('без даты можно передать только ФИО с общей причиной или отдельное описание', () => {
  for (const text of [name, `${name}\t`, `${name}\t\t`, `${name} —`, `${name}\t—`]) {
    assert.deepEqual(parseImport({ text, defaultReason: 'overdue' })[0],
      { number: 1, name, birthYear: null, reason: 'overdue', reasonDetails: undefined });
  }
  for (const separator of ['\t', '\t\t', ' — ', ' - ']) {
    assert.deepEqual(parseImport({ text: `${name}${separator}Синтетическое описание 123` })[0],
      { number: 1, name, birthYear: null, reason: 'other', reasonDetails: 'Синтетическое описание 123' });
  }
  assert.equal(parseImport({ text: `${name} overdue` })[0].reason, 'overdue');
  assert.equal(parseImport({ text: `${name}   Длительная   просрочка` })[0].reason, 'overdue');
});

test('смешанный список сохраняет даты и годы, пустой столбец даты допустим', () => {
  const rows = parseImport({ text: `ФИО\tДата рождения\tПричина\r\n${name} Длительная просрочка\r\nПетров Пётр Петрович 17.04.1988 Неисполнение обязательств\r\nСидоров Сидор Сидорович\t1990\tДлительная просрочка\r\nПримеров Пример Примерович\t—\tДлительная просрочка` });
  assert.ok(rows.every(row => !row.error));
  assert.deepEqual(rows.map(row => [row.birthYear, row.birthDate]), [[null, undefined], [1988, '1988-04-17'], [1990, undefined], [null, undefined]]);
  assert.deepEqual(rows.map(row => row.number), [2, 3, 4, 5]);
});

test('неверная дата и отсутствующая причина по-прежнему требуют исправления', () => {
  for (const value of ['31.02.1991', '1991-13-01', '123', 'дата неизвестна']) {
    const row = parseImport({ text: `${name}\t${value}\tДлительная просрочка` })[0];
    assert.ok(row.error, value);
  }
  assert.ok(parseImport({ text: name })[0].error);
  assert.ok(parseImport({ text: `${name} Другая причина` })[0].error);
  assert.ok(parseImport({ text: `${name}\t\t\tДлительная просрочка` })[0].error);
});
