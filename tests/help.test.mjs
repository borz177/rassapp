import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const compiled = await build({
  stdin: { contents: "export * from './src/helpArticles'; export * from './src/helpSearch'", resolveDir: process.cwd() },
  bundle: true, format: 'esm', write: false, logLevel: 'silent',
});
const { HELP_ARTICLES, HELP_SECTIONS, searchHelp } = await import(
  'data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].contents).toString('base64')
);

test('Старые ссылки /help остаются рабочими, темы и шаги не дублируются', () => {
  const ids = new Set(HELP_ARTICLES.map(a => a.id));
  assert.equal(ids.size, HELP_ARTICLES.length);
  for (const id of ['start','customer','sale','payment','whatsapp','investors','employees','warehouse','reports']) {
    assert.ok(ids.has(id), '#' + id);
  }
  for (const a of HELP_ARTICLES) {
    assert.ok(HELP_SECTIONS[a.section], a.id);
    assert.ok(a.steps.length && a.steps.every(s => s.title && s.text && s.image && s.focus >= 0 && s.focus <= 100), a.id);
    assert.equal(new Set(a.steps.map(s => s.image)).size, a.steps.length, a.id);
    assert.equal(new Set(a.faq.map(f => f.q)).size, a.faq.length, a.id);
  }
});

test('Все снимки инструкций и ответов — локальные WebP', async () => {
  const sources = new Set(HELP_ARTICLES.flatMap(a => [...a.steps, ...a.faq]).map(s => s.image).filter(Boolean));
  sources.add('/guide/steps/lesson-cover.webp');
  for (const src of sources) {
    assert.match(src, /^\/guide\/steps\/[a-z-]+\.webp$/);
    const bytes = await readFile('public' + src);
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', src);
  }
});

test('Поиск ведёт к нужной теме или прямо к действию', () => {
  for (const [query, id, title] of [
    ['ОТЧЕТЫ', 'reports'], ['ватсап', 'whatsapp'], ['как добавить клиента', 'customer'],
    ['как оформить договор', 'sale'], ['подпись продавца', 'signature', /свою подпись/],
    ['как отправить договор на подпись', 'signature', /Отправьте договор/],
    ['подключить ватсап', 'whatsapp', /Подключите/], ['обещал оплатить', 'records', /результат/],
    ['реквизиты', 'portal', /реквизиты/], ['выплата инвестору', 'investors', /выплату/],
  ]) {
    const [hit] = searchHelp(query);
    assert.equal(hit?.article.id, id, query);
    assert.equal(hit.faq, undefined, query);
    if (title) assert.match(hit.article.steps[hit.step].title, title, query);
  }
});

test('Вопрос из поиска открывает конкретный ответ', () => {
  for (const [query, match] of [
    ['как изменить платеж', /исправить или удалить платёж/], ['с двух счетов', /закуп с нескольких/],
    ['скидка', /досрочно/], ['темная тема', /тёмную тему/], ['история платежей', /историю платежей/],
  ]) {
    const [hit] = searchHelp(query);
    assert.match(hit.article.faq[hit.faq].q, match, query);
  }
  for (const q of ['', '   ', '???', 'неизвестноеслово']) assert.deepEqual(searchHelp(q), []);
});
