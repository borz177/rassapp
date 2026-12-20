// Консервативная связь строк. Даже неверная дата оплаты не позволяет
// оставить договор без этой оплаты. Никаких списков разрешённых id от клиента.
const { normalizePhone } = require('../phone-utils');
const norm = (v) =>
  String(v ?? '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/gu, ' ');
function independentRows(rows, issues) {
  const edges = new Map(),
    parents = rows.map((_, i) => i);
  const root = (i) => {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]];
      i = parents[i];
    }
    return i;
  };
  const failed = new Set(issues.map((e) => e.sheet + '_' + e.line));
  const keys = rows.map(({ values: v }) =>
    [
      ['r', norm(v.ref)],
      ['p', normalizePhone(String(v.phone ?? '')).phone],
      ['n', norm(v.name)],
    ]
      .filter(([, v]) => v)
      .map(([k, v]) => k + ':' + v)
  );
  // Совпадение имени связывает даже однофамильцев. Безопаснее оставить
  // лишнюю строку на проверку, чем перенести часть связанных операций.
  const sales = new Set();
  for (const [i, row] of rows.entries()) {
    if (row.role === 'sales') for (const k of keys[i]) sales.add(k);
    for (const k of keys[i]) {
      if (edges.has(k)) parents[root(i)] = root(edges.get(k));
      else edges.set(k, i);
    }
  }
  const rejected = new Set();
  for (const [i, row] of rows.entries()) {
    if (!failed.has(row.sheet + '_' + row.line)) continue;
    if (['payments', 'schedule'].includes(row.role) && !keys[i].some((k) => sales.has(k))) return null;
    rejected.add(root(i));
  }
  const safe = rows.filter((_, i) => !rejected.has(root(i)));
  if (!safe.length || safe.length === rows.length) return null;
  return {
    safe,
    skipped: rows
      .filter((_, i) => rejected.has(root(i)))
      .map(({ sheet, line, role }) => ({ sheet, line, role })),
  };
}
module.exports = { independentRows };
