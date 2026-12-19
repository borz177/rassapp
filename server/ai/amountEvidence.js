// Суммы в тексте модели проверяем в копейках, сохраняя знак. Проценты,
// даты, количества и номера документов сами по себе не считаются деньгами.
const currency =
  /(?<![\d.,])([−-]?\d{1,3}(?:[ \u00a0\u202f]\d{3})+|[−-]?\d+)([.,]\d{1,2})?\s*(?:₽|руб(?:\.|лей|ля|ль)?(?!\p{L}))/giu;
const cents = (v) => Math.round(Number(v) * 100);
const number = (v) =>
  Number(
    v
      .replace(/[ \u00a0\u202f]/g, '')
      .replace(',', '.')
      .replace('−', '-')
  );
const amounts = (text) =>
  [
    ...String(text || '')
      .replace(/\*\*/g, '')
      .matchAll(currency),
  ]
    .map((m) => cents(number(m[1] + (m[2] || ''))))
    .filter(Number.isSafeInteger);
function evidence(raw, strict) {
  const values = [];
  const visit = (v, key = '', depth = 0) => {
    if (depth > 32 || (strict && (v?.error || v?.ok === false))) return;
    if (
      v == null ||
      /^(?:id|.*Id|.*Ids|.*_id|.*_ids|date|.*Date|name|.*Name|phone|.*Phone|note|notes|comment|description|message|error|query|title|label|product|text|email|address|passport.*|createdAt|updatedAt|count|.*Count|page|pages|pageSize|limit|offset|number|.*Number|percent|.*Percent|rate|installments|months|days|.*Days)$/u.test(
        key
      )
    )
      return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item, '', depth + 1);
      return;
    }
    if (typeof v === 'object') {
      for (const [k, item] of Object.entries(v))
        if (!(strict && key === 'meta' && k === 'total')) visit(item, k, depth + 1);
      return;
    }
    if (typeof v === 'number') values.push(cents(v));
    if (typeof v !== 'string') return;
    if (/^[−-]?\d+(?:[.,]\d+)?$/.test(v)) values.push(cents(number(v)));
    else if (strict) values.push(...amounts(v));
    else
      for (const m of v.matchAll(/[−-]?(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[.,]\d+)?/g))
        values.push(cents(number(m[0])));
  };
  if (typeof raw === 'string' && /^[\s]*[\[{]/.test(raw)) {
    try {
      raw = JSON.parse(raw);
    } catch {
      /* текст инструмента мог быть сокращён */
    }
  }
  visit(raw);
  return values.filter(Number.isSafeInteger);
}
function ungroundedAmounts(reply, dataTexts, extra = [], strict = false) {
  const said = [...new Set(amounts(reply))];
  if (!said.length) return [];
  const known = new Set(dataTexts.flatMap((t) => evidence(t, strict)));
  if (!strict) for (const n of extra) known.add(cents(n));
  const unknown = said.filter((n) => {
    if (known.has(n)) return false;
    // Только в пояснениях и черновиках допускаем округление крупных целых сумм.
    if (strict || Math.abs(n) < 100000 || n % 100) return true;
    if (known.has(n - 100) || known.has(n + 100)) return false;
    for (const a of known) if (Math.abs(a) >= 10000 && (known.has(n - a) || known.has(a - n))) return false;
    return true;
  });
  return unknown.map((n) => n / 100);
}
module.exports = { ungroundedAmounts };
