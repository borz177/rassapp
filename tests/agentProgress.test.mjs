import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const compiled = await build({
  entryPoints: ['src/agentProgress.ts'], bundle: true, format: 'esm', write: false,
});
const { initialAgentStep, canPreviewStep } = await import(
  'data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64')
);

test('Подсказки и вопросы о клиенте получают понятный статус по смыслу', () => {
  for (const [text, label] of [
    ['Покажи договоры клиента', 'Смотрю договоры…'],
    ['Найди клиента Иванова', 'Ищу клиента…'],
    ['Отправь договор клиенту', 'Готовлю документ…'],
    ['Прими платёж 1000', 'Проверяю платёж…'],
    ['Запомни наценку 20%', 'Проверяю настройки…'],
    ['Покажи договор №34', 'Смотрю договор…'],
    ['Покажи всех клиентов', 'Смотрю список клиентов…'],
    ['История сообщений клиента', 'Смотрю историю общения…'],
    ['Покажи просроченные договоры', 'Смотрю просрочки…'],
    ['Какие платежи сегодня и завтра?', 'Смотрю платежи…'],
    ['А следующий платёж?', 'Смотрю график платежей…'],
    ['Кто должен больше всех?', 'Проверяю задолженность…'],
    ['Кто обещал оплатить?', 'Проверяю обещания…'],
    ['Расчёт капитала', 'Считаю капитал…'],
    ['Остаток по активным счетам', 'Смотрю остатки по счетам…'],
    ['Сколько я получил в этом месяце?', 'Смотрю платежи…'],
    ['ПРИБЫЛЬ по договорам', 'Считаю прибыль…'],
    ['Как идут дела?', 'Собираю сводку…'],
    ['Проверь учёт', 'Проверяю записи учёта…'],
    ['проверь в ЧС', 'Проверяю чёрный список…'],
  ]) assert.equal(initialAgentStep({ text }), label, text);
});

test('Для текущей карточки, выбора и вложений статус не раскрывает данные запроса', () => {
  assert.equal(initialAgentStep({text:'Показать сводку'}, 'sales'), 'Смотрю договор…');
  assert.equal(initialAgentStep({text:'Показать сводку'}, 'customers'), 'Смотрю карточку клиента…');
  assert.equal(initialAgentStep({text:'Иванов', note:'docpick:secret:0'}), 'Смотрю договор…');
  assert.equal(initialAgentStep({note:'paypick:secret:2'}), 'Проверяю платёж…');
  assert.equal(initialAgentStep({text:'Оформи договор',images:['private']}), 'Читаю фото…');
  assert.equal(initialAgentStep({audio:{}}), 'Слушаю голосовое…');
  assert.equal(initialAgentStep({text:'123456789',note:'private'}), 'Думаю…');
});

test('Время на чтение статуса даём только для ответов без операций и без остановки', () => {
  assert.ok(canPreviewStep([], false));
  assert.ok(canPreviewStep([{kind:'choices'}, {kind:'report'}], false));
  assert.equal(canPreviewStep([], true), false);
  for (const kind of ['done','confirm','contract_form','send_doc','delete_contract','unknown'])
    assert.equal(canPreviewStep([{kind:'choices'}, {kind}], false), false, kind);
});
