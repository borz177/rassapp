import * as XLSX from 'xlsx';
import { guess, asDate, normalize, isSummary } from '../shared/excelColumns.js';
import type { Sheet } from './excelImport';
import { calendarLayout } from './excelCalendar';

export function readWorkbook(buffer: ArrayBuffer): Sheet[] {
  const view = new DataView(buffer);
  if (buffer.byteLength < 8 || buffer.byteLength > 15 * 1024 * 1024)
    throw Error('Проверьте файл Excel. Размер до 15 МБ.');
  const zip = view.getUint32(0) === 0x504b0304;
  if (!zip && view.getUint32(0) !== 0xd0cf11e0) throw Error('Выберите книгу .xls или .xlsx.');
  if (zip) {
    // Проверяем суммарный распакованный размер по центральному каталогу до чтения.
    let p = buffer.byteLength - 22;
    while (p >= 0 && p > buffer.byteLength - 65558 && view.getUint32(p) !== 0x504b0506) p--;
    if (p < 0 || view.getUint32(p) !== 0x504b0506) throw Error('Архив Excel повреждён.');
    const n = view.getUint16(p + 10, true);
    let at = view.getUint32(p + 16, true),
      size = 0;
    for (let i = 0; i < n; i++) {
      if (at + 46 > p || view.getUint32(at) !== 0x504b0102) throw Error('Проверьте структуру файла.');
      size += view.getUint32(at + 24, true);
      if (size > 80 * 1024 * 1024) throw Error('Разделите большую книгу на несколько файлов.');
      at +=
        46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
  }
  const book = XLSX.read(buffer, {
    type: 'array',
    cellHTML: false,
    cellNF: true,
    cellFormula: true,
    cellText: false,
    sheetRows: 25002,
  });
  const sheets: Sheet[] = [];
  let cells = 0;
  for (const [index, name] of book.SheetNames.entries()) {
    const s = book.Sheets[name];
    if (!s?.['!ref']) continue;
    const range = XLSX.utils.decode_range(s['!fullref'] || s['!ref']);
    // Excel включает в !ref и пустые оформленные столбцы. Ограничения
    // применяем к реальным данным, не обрезая ни одной заполненной ячейки.
    let width = 0;
    for (const address of Object.keys(s)) {
      if (address.startsWith('!')) continue;
      const cell = s[address];
      if (!cell.f && (cell.v == null || cell.v === '') && cell.t !== 'e') continue;
      const { c, r } = XLSX.utils.decode_cell(address);
      width = Math.max(width, c + 1);
      range.s.r = Math.min(range.s.r, r);
      range.e.r = Math.max(range.e.r, r);
    }
    if (range.e.r > 24999 || width > 200 || (cells += (range.e.r + 1) * width) > 800000)
      throw Error('Уберите лишние строки и столбцы или разделите книгу.');
    if (!width) continue;
    const rows: Sheet['rows'] = [];
    const formulaOnly = new Set<number>();
    for (let r = range.s.r; r <= range.e.r; r++) {
      const values: (string | number)[] = [];
      let allFormulas = true;
      for (let c = 0; c < width; c++) {
        const cell = s[XLSX.utils.encode_cell({ r, c })];
        let value = cell?.v ?? '';
        if (cell?.t === 'e' || (cell?.f && cell.v == null)) value = '#ОШИБКА!';
        else if (typeof value === 'number' && cell.z && XLSX.SSF.is_date(cell.z)) {
          const d = XLSX.SSF.parse_date_code(value, { date1904: !!book.Workbook?.WBProps?.date1904 });
          value = d ? asDate(`${d.d}.${d.m}.${d.y}`) || '#ОШИБКА!' : '#ОШИБКА!';
        } else if (typeof value === 'number' && /^0(?:\.0+)?%$/.test(cell.z || ''))
          value = String(Math.round(value * 1e8) / 1e6) + '%';
        else if (typeof value === 'number' && /^00+$/.test(cell.z || ''))
          value = XLSX.SSF.format(cell.z, value);
        else if (typeof value !== 'number') value = String(value).trim();
        if (typeof value === 'string' && value.length > 4000)
          throw Error(`Слишком длинный текст в строке ${r + 1}.`);
        if (value !== '' && !cell?.f) allFormulas = false;
        values.push(value);
      }
      if (allFormulas) formulaOnly.add(r + 1);
      if (values.some((v) => v !== '')) rows.push({ line: r + 1, values });
    }
    if (!rows.length) continue;
    const hidden = !!book.Workbook?.Sheets?.[index]?.Hidden;
    const rowIndex = new Map(rows.map((r) => [r.line, r]));
    const merges = s['!merges'] || [];
    if (merges.length > 25000) throw Error('Слишком много объединённых ячеек.');
    const merged = new Map<number, typeof merges>();
    let spans = 0;
    for (const m of merges) {
      if ((spans += (m.e.r - m.s.r + 1) * (m.e.c - m.s.c + 1)) > 800000 || m.e.c > 199 || m.e.r > 24999)
        throw Error('Проверьте объединённые ячейки.');
      if (!merged.has(m.s.r + 1)) merged.set(m.s.r + 1, []);
      merged.get(m.s.r + 1)!.push(m);
      // Объединённые подписи шапки и клиента, без переноса сумм и дат вниз.
      if (m.s.c === m.e.c) {
        const cell = s[XLSX.utils.encode_cell(m.s)];
        if (!cell || cell.f || typeof cell.v !== 'string' || asDate(cell.v) || !/^\p{L}/u.test(cell.v.trim()))
          continue;
        const anchor = rowIndex.get(m.s.r + 1);
        if (!anchor) continue;
        for (let r = m.s.r; r <= m.e.r; r++) {
          const row = rowIndex.get(r + 1);
          if (!row) continue;
          if (row.values[m.s.c] === '') row.values[m.s.c] = cell.v.trim();
          if (row.values[m.s.c] === cell.v.trim()) (row.group ??= {})[m.s.c] = m.s.r + 1;
        }
      }
    }
    const layouts = rows.slice(0, 30).map((r) => calendarLayout(r.values));
    const header = layouts.findIndex(Boolean);
    const calendar = layouts[header];
    const headings = rows[1]?.values.map(normalize) || [];
    const summary =
      normalize(name) === 'отчет' && headings.slice(0, 4).join('|') === 'расход|доход|остаток|итого оплачено';
    const mirror =
      normalize(name) === 'накладная' &&
      headings.includes('фио') &&
      headings.includes('оплата за январь 1') &&
      headings.includes('итого оплачено') &&
      rows.slice(2).every((r) => formulaOnly.has(r.line));
    const base = {
      name,
      sourceName: name,
      sheetNumber: index + 1,
      hidden,
      date1904: !!book.Workbook?.WBProps?.date1904,
    };
    if (calendar) {
      // Заготовленные формулы дохода, остатка и итога ниже последнего договора.
      const titles = rows[header].values.map(normalize);
      const data = rows.filter(
        (r, i) =>
          i <= header ||
          !formulaOnly.has(r.line) ||
          r.values.some(
            (v, j) => v !== '' && (v !== 0 || !['доход', 'остаток', 'итого оплачено'].includes(titles[j]))
          )
      );
      sheets.push({
        ...base,
        ...calendar,
        role: hidden ? 'skip' : 'sales',
        rows: data,
        header,
        omitted: rows.length - data.length,
      });
      continue;
    }
    if (summary || mirror) {
      sheets.push({
        ...base,
        role: 'skip',
        header: 1,
        fields: headings.map(() => 'skip'),
        auxiliary: summary ? 'Сводный отчёт' : 'Копия по формулам',
        rows: rows.slice(0, 2),
      });
      continue;
    }
    const parts = splitTables(rows, merged, name);
    if (parts.length + sheets.length > 200) throw Error('Слишком много таблиц. Разделите книгу.');
    for (const [part, n] of parts.map((p, i) => [p, i] as const)) {
      const { role, fields } = guess(part.rows[part.header].values);
      sheets.push({
        ...part,
        ...base,
        name: parts.length === 1 ? name : name + ' · ' + (n + 1),
        part: parts.length > 1 ? n + 1 : undefined,
        role: hidden ? 'skip' : (role as Sheet['role']),
        fields,
      });
    }
  }
  if (!sheets.length) throw Error('В книге нет заполненных листов.');
  if (sheets.length > 200) throw Error('Слишком много таблиц. Разделите книгу.');
  return sheets;
}

type Rows = Sheet['rows'];
function headerScore(values: Rows[number]['values']) {
  if (values.some((v) => typeof v === 'number' || (!asDate(v) && /^\+?\d[\d ()₽.,-]*$/.test(String(v)))))
    return 0;
  return new Set(guess(values).fields.filter((f) => f !== 'skip' && f !== 'month')).size;
}
function splitTables(rows: Rows, merged: Map<number, XLSX.Range[]>, name: string) {
  const sections: { rows: Rows; header: number; omitted: number }[] = [];
  // Разделитель соседних таблиц должен быть пуст по всей высоте данных.
  const width = rows[0].values.length;
  const live = Array.from({ length: width }, (_, c) => rows.some((r) => r.values[c] !== ''));
  const cuts = [0];
  const independent = (values: Rows[number]['values']) =>
    headerScore(values) >= 2 && guess(values).fields.some((f) => ['ref', 'name'].includes(f));
  for (let i = 1; i < width - 1; i++) {
    if (live[i] || !live[i + 1]) continue;
    if (
      rows
        .slice(0, 30)
        .some((r) => independent(r.values.slice(cuts.at(-1), i)) && independent(r.values.slice(i + 1)))
    )
      cuts.push(i + 1);
  }
  for (const [j, c] of cuts.entries()) {
    const slice = rows
      .map((r) => ({
        ...r,
        ...(r.group && {
          group: Object.fromEntries(Object.entries(r.group).map(([k, v]) => [Number(k) - c, v])),
        }),
        values: r.values.slice(c, cuts[j + 1] ? cuts[j + 1] - 1 : width),
      }))
      .filter((r) => r.values.some((v) => v !== ''));
    if (!slice.length) continue;
    // Объединяем подписи «Цена / закупа», «Поручитель 2 / телефон».
    for (let i = 1; i < slice.length; i++) {
      const prev = slice[i - 1],
        row = slice[i];
      if (
        row.line !== prev.line + 1 ||
        !merged.has(prev.line) ||
        row.values.some((v) => typeof v === 'number' || asDate(v))
      )
        continue;
      const top = prev.values.slice();
      for (const m of merged.get(prev.line)!) {
        if (m.s.c < c || m.e.c >= c + top.length || m.s.r !== m.e.r) continue;
        top.fill(top[m.s.c - c], m.s.c - c, m.e.c - c + 1);
      }
      const joined = row.values.map((v, k) => {
        const combined = String(top[k] || '') + ' ' + v;
        return v && guess(['Клиент', 'Срок', combined]).fields[2] !== 'skip' ? combined.trim() : v || top[k];
      });
      if (
        headerScore(joined) >= 2 &&
        headerScore(joined) >= headerScore(prev.values) &&
        (headerScore(joined) > headerScore(row.values) ||
          joined.some((v, k) => v !== row.values[k] && /поручител|паспорт/i.test(String(v))))
      ) {
        row.values = joined;
        prev.values = prev.values.map(() => '');
      }
    }
    const scores = slice.map((r) => headerScore(r.values));
    const max = Math.max(...scores.slice(0, 30));
    const best = scores.indexOf(max);
    const first =
      isSummary(slice[0].values.map(normalize)) || max < 2
        ? 0
        : slice.slice(0, best).some((r) => r.values.some((v) => typeof v === 'number' || asDate(v)))
        ? scores.findIndex((n) => n >= 2)
        : best;
    const starts = [first];
    for (let i = first + 1; i < slice.length; i++) {
      if (scores[i] < 2 || isSummary(slice[first].values.map(normalize))) continue;
      const hdr = slice[i].values;
      const recognized = guess(hdr).fields;
      if (
        hdr.every((v, k) => !v || normalize(v) === normalize(slice[starts.at(-1)!].values[k])) ||
        (recognized.some((f) => ['ref', 'name', 'phone', 'scheduleDate', 'date', 'start'].includes(f)) &&
          hdr.every(
            (v, k) =>
              !v || recognized[k] !== 'skip' || ['сумма', 'дата', 'цена', '№', 'номер'].includes(normalize(v))
          ))
      ) {
        starts.push(i);
      }
    }
    for (const [i, start] of starts.entries()) {
      const header = i === 0 ? first : 0;
      const group = slice.slice(i === 0 ? 0 : start, starts[i + 1] ?? slice.length);
      const hdr = group[header];
      if (
        /^(график|план платежей|план выплат|schedule)( |$)/.test(normalize(name)) &&
        guess(hdr.values).role === 'payments'
      ) {
        const mapped = guess(hdr.values).fields;
        hdr.values = hdr.values.map((v, k) =>
          mapped[k] === 'amount' ? 'Сумма по графику' : mapped[k] === 'date' ? 'Дата по графику' : v
        );
      }
      const clean = group.filter((r, k) => {
        if (k <= header) return true;
        const values = r.values.filter((v) => v !== '');
        return (
          !(
            values.length === 1 &&
            (/^[-–—=*_\s]+$/.test(String(values[0])) ||
              /^(итог[ои]?|всего|к договорам|к платежам|назад|на главную|меню)$/.test(normalize(values[0])))
          ) &&
          !(
            /^(итого|всего|итог|общая сумма)$/.test(normalize(values[0])) &&
            values.slice(1).every((v) => typeof v === 'number')
          )
        );
      });
      if (clean.length <= header + 1 && starts.length > 1) continue;
      const last = sections.at(-1);
      if (
        i > 0 &&
        last &&
        JSON.stringify(last.rows[last.header].values.map(normalize)) ===
          JSON.stringify(hdr.values.map(normalize))
      ) {
        last.rows.push(...clean.slice(header + 1));
        last.omitted += group.length - clean.length + 1;
      } else sections.push({ rows: clean, header, omitted: group.length - clean.length });
    }
  }
  return sections;
}
