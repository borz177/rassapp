const { publicationDate } = require('./telegramArchive');

// Одна дата для карточки и счётчика: исходная публикация, а при её отсутствии —
// фактическая публикация в базе. Дата импорта не подменяет дату публикации в базе.
function displayedPublication(row, data) {
  const sourceDate = data?.telegramSource && !data.telegramSource.dateFromImport
    ? publicationDate(data.telegramSource.publishedAt) : null;
  return sourceDate || row.published_at || undefined;
}

// Заполняем метаданные существующих записей один раз, небольшими порциями.
// Это позволяет считать дату SQL-запросом без расшифровки всей базы при каждом
// открытии страницы. Содержимое записей и фактическую дату публикации не меняем.
async function backfillPublicationDates(pool, vault) {
  let after = '';
  for (;;) {
    const { rows } = await pool.query(`SELECT id,payload FROM client_watchlist_entries
      WHERE displayed_published_at IS NULL AND published_at IS NOT NULL AND id>$1
      ORDER BY id LIMIT 500`, [after]);
    if (!rows.length) return;
    const values = [];
    for (const row of rows) {
      try {
        const data = row.payload ? vault.decrypt(row.id, 'entry', row.payload) : null;
        values.push({ id: row.id, payload: row.payload, source_date: displayedPublication({}, data) || null });
      } catch (e) { if (e.status !== 503) throw e; }
    }
    if (values.length) await pool.query(`UPDATE client_watchlist_entries e
      SET displayed_published_at=COALESCE(v.source_date,e.published_at)
      FROM jsonb_to_recordset($1::jsonb) AS v(id text,payload jsonb,source_date timestamptz)
      WHERE e.id=v.id AND e.displayed_published_at IS NULL
        AND e.payload IS NOT DISTINCT FROM v.payload`, [JSON.stringify(values)]);
    after = rows[rows.length - 1].id;
  }
}

module.exports = { displayedPublication, backfillPublicationDates };
