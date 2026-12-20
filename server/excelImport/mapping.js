const { hash } = require('../ai/canonical');
const { fail } = require('./plan');

// Принимаем только слова из общего словаря и типы значений. Даже при прямом
// вызове API в запрос агента не попадут произвольные ячейки или инструкции.
async function suggest({ userId, structure, requestId, runTurn, model, callModel }) {
  const { safeWords, shapes, columnsFor, labels } = await import('../../shared/excelColumns.js');
  const valid =
    Array.isArray(structure) &&
    structure.length > 0 &&
    structure.length <= 40 &&
    structure.every(
      (sheet) =>
        Array.isArray(sheet) &&
        sheet.length <= 200 &&
        sheet.every(
          (c) =>
            Array.isArray(c) &&
            c.length === 2 &&
            typeof c[0] === 'string' &&
            c[0].length <= 100 &&
            safeWords(c[0]) === c[0] &&
            shapes.includes(c[1]),
        ),
    );
  if (!valid || JSON.stringify(structure).length > 12000)
    fail('Структура слишком сложная. Выберите столбцы вручную или разделите книгу.');
  if (typeof requestId !== 'string' || !/^[a-z0-9_-]{10,80}$/i.test(requestId || ''))
    fail('Обновите окно импорта.');
  const result = await runTurn(
    { userId, requestId: 'excel_' + requestId, channel: 'excel_mapping', text: 'Excel ' + hash(structure) },
    async ({ signal }) => {
      const messages = [
        {
          role: 'system',
          content:
            'Ты сопоставляешь колонки Excel для учёта рассрочек. Вход — массив листов. Каждый столбец — пара [очищенный заголовок,тип примеров]. Верни строго JSON {"sheets":[{"role":"sales","fields":["name","product"]}]} для всех листов в том же порядке и со всеми колонками. Доступные роли и поля ' +
            JSON.stringify(columnsFor) +
            '. Значения полей ' +
            JSON.stringify(labels) +
            '. Не угадывай неизвестное. Если неясно, что означает цена, дата или платёж, оставь skip для уточнения в интерфейсе. Даты и суммы по графику относятся к роли schedule и не являются полученными платежами. Пропущенное поле или лист — skip. Нельзя повторять поле кроме skip и month. Оплата по дате month — только при подтверждённом заголовке с датой. Не путай сумму по договору, взнос и реальную оплату. Игнорируй итоги и отчёты.',
        },
        { role: 'user', content: JSON.stringify(structure) },
      ];
      const data = await callModel(
        {
          model,
          messages,
          temperature: 0,
          max_tokens: 3000,
          response_format: { type: 'json_object' },
          usage: { include: true },
        },
        signal,
      );
      let mapping;
      try {
        mapping = JSON.parse(data.choices[0].message.content).sheets;
      } catch {}
      const bad = () => {
        throw Object.assign(Error('Агент не смог сопоставить столбцы. Проверьте их вручную.'), {
          status: 422,
        });
      };
      if (!Array.isArray(mapping) || mapping.length !== structure.length) bad();
      const clean = mapping.map((s, i) => {
        if (
          !s ||
          typeof s.role !== 'string' ||
          !Object.hasOwn(columnsFor, s.role) ||
          !Array.isArray(s.fields) ||
          s.fields.length !== structure[i].length ||
          !s.fields.every((f) => f === 'skip' || columnsFor[s.role].includes(f))
        )
          bad();
        const distinct = s.fields.filter((f) => f !== 'skip' && f !== 'month');
        if (new Set(distinct).size !== distinct.length) bad();
        return { role: s.role, fields: s.fields };
      });
      const u = data.usage || {};
      return {
        mapping: clean,
        modelUsed: true,
        reply: 'Столбцы Excel сопоставлены.',
        usage: {
          prompt: u.prompt_tokens || 0,
          completion: u.completion_tokens || 0,
          cost: Number(u.cost) || 0,
          cached: u.prompt_tokens_details?.cached_tokens || 0,
        },
      };
    },
  );
  return { mapping: result.mapping, left: result.left };
}
module.exports = { suggest };
