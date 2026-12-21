const crypto = require('node:crypto');
const gzip = require('node:util').promisify(require('node:zlib').gzip);
const gunzip = require('node:util').promisify(require('node:zlib').gunzip);
const { hash } = require('../ai/canonical');
const { accountsFor, planImport, fail, key: normalizeKey } = require('./plan');
const reject = (status, message) => {
  throw Object.assign(Error(message), { status });
};
const conflict = () => reject(409, 'Данные изменились. Выполните сверку заново.');
const types = ['customers', 'sales', 'expenses', 'accounts', 'investors'];

// Проверяем форму запроса до вычисления контрольной суммы и чтения портфеля.
// Не принимаем готовые объекты для БД или список доверенных клиентом id.
function checkInput(input) {
  const valid = (obj, keys) =>
    obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every((k) => keys.includes(k));
  const scalar = (v) => ['number', 'string'].includes(typeof v) && String(v).length <= 4000;
  const flags = [
    'monthly',
    'purchase',
    'repeat',
    'partial',
    'confirmOverdue',
    'confirmFunding',
    'useTransferDate',
  ];
  const settings = ['mode', 'asOf', 'months', 'next', 'paidIncludes'];
  const o = input?.options;
  const bad = () => fail('Проверьте параметры импорта.');
  if (
    !valid(input, ['file', 'rows', 'options']) ||
    (input.file != null && (typeof input.file !== 'string' || input.file.length > 500)) ||
    !Array.isArray(input.rows) ||
    !input.rows.length ||
    input.rows.length > 25000 ||
    !valid(o, [...flags, ...settings, 'accounts', 'shares']) ||
    flags.some((f) => Object.hasOwn(o, f) && typeof o[f] !== 'boolean') ||
    settings.some((f) => Object.hasOwn(o, f) && !scalar(o[f]))
  )
    bad();
  for (const map of [o.accounts, o.shares])
    if (
      map !== undefined &&
      (!map ||
        typeof map !== 'object' ||
        Array.isArray(map) ||
        Object.entries(map).some(([k, v]) => !k.startsWith('account:') || k.length > 1508 || !scalar(v)))
    )
      bad();
  let payments = 0;
  for (const row of input.rows) {
    if (
      !valid(row, ['role', 'sheet', 'line', 'months', 'values', 'group', 'calendar']) ||
      typeof row.role !== 'string' ||
      !Number.isInteger(row.sheet) ||
      !Number.isInteger(row.line) ||
      (row.group != null && !Number.isInteger(row.group)) ||
      !row.values ||
      typeof row.values !== 'object' ||
      Array.isArray(row.values) ||
      !Object.values(row.values).every(scalar) ||
      !Array.isArray(row.months) ||
      row.months.length > 200 ||
      (Object.hasOwn(row, 'calendar') &&
        (row.role !== 'sales' ||
          !Array.isArray(row.calendar) ||
          row.calendar.length > 12 ||
          row.months.length ||
          (payments += row.calendar.length) > 150000 ||
          row.calendar.some(
            (m) =>
              !valid(m, ['month', 'due', 'amount', 'actual']) ||
              !Number.isInteger(m.month) ||
              m.month < 1 ||
              m.month > 12 ||
              typeof m.due !== 'string' ||
              m.due.length > 80 ||
              typeof m.actual !== 'string' ||
              m.actual.length > 80 ||
              !scalar(m.amount) ||
              String(m.amount).length > 80
          ))) ||
      (payments += row.months.length) > 150000 ||
      row.months.some((m) => !valid(m, ['amount', 'date']) || !scalar(m.amount) || !scalar(m.date))
    )
      bad();
  }
}
function createExcelImport({ pool, secret, limits, getEffectivePlan, getInvestorLimitState }) {
  let setup;
  const ready = () =>
    (setup ||= pool
      .query(
        `
    CREATE TABLE IF NOT EXISTS excel_imports(
      id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source_hash text NOT NULL, summary jsonb NOT NULL, inserted jsonb NOT NULL,
      backup bytea,created_at timestamptz NOT NULL DEFAULT now(),undone_at timestamptz);
    CREATE UNIQUE INDEX IF NOT EXISTS excel_import_once ON excel_imports(user_id,source_hash) WHERE undone_at IS NULL;
    CREATE INDEX IF NOT EXISTS excel_import_recent ON excel_imports(user_id,created_at DESC);
  `
      )
      .catch((e) => {
        setup = null;
        throw e;
      }));
  const owner = async (userId, db = pool, lock = false) => {
    const u = (
      await db.query(
        'SELECT role,blocked,subscription FROM users WHERE id=$1' + (lock ? ' FOR UPDATE' : ''),
        [userId]
      )
    ).rows[0];
    if (!u || u.blocked || !['admin', 'manager'].includes(u.role))
      reject(403, 'Импорт доступен владельцу аккаунта.');
    const sub = typeof u.subscription === 'string' ? JSON.parse(u.subscription) : u.subscription;
    const level = u.role === 'admin' ? 'BUSINESS_PRO' : getEffectivePlan(sub);
    const plan = u.role === 'admin' ? { contracts: -1, investors: -1 } : limits[level];
    if (!plan) reject(403, 'Проверьте подписку.');
    return { ...plan, cofund: ['BUSINESS', 'BUSINESS_PRO'].includes(level) };
  };
  const transaction = async (userId, fn) => {
    await ready();
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      await db.query("SET LOCAL lock_timeout='8s'");
      const plan = await owner(userId, db, true);
      const result = await fn(db, plan);
      await db.query('COMMIT');
      return result;
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    } finally {
      db.release();
    }
  };
  // Для предварительной сверки достаточно ключей, статусов и контактов.
  // Повторная загрузка сверяет историю оплат. Документы клиентов и расходы нужны только для резервной копии.
  const current = async (db, userId, lock, refs) => {
    if (lock)
      return (
        await db.query(
          `SELECT type,data FROM data_items WHERE user_id=$1 AND type=ANY($2::text[]) ORDER BY id FOR UPDATE`,
          [userId, types]
        )
      ).rows;
    // Только договоры с номерами из обновлённого файла требуют полного графика.
    return (
      await db.query(
        `SELECT type, CASE
      WHEN type='sales' AND (data->'importInfo'->>'ref') IN (SELECT unnest($3::text[])) THEN data
      WHEN type='sales' THEN jsonb_build_object('id',id,'customerId',data->'customerId','status',data->'status',
            'startDate',data->'startDate','productName',data->'productName','importInfo',data->'importInfo')
      WHEN type='customers' THEN jsonb_build_object('id',id,'name',data->'name','phone',data->'phone','isArchived',data->'isArchived')
      ELSE data END AS data FROM data_items WHERE user_id=$1 AND type=ANY($2::text[]) ORDER BY id`,
        [userId, types.filter((t) => t !== 'expenses'), refs]
      )
    ).rows;
  };
  const latest = async (db, userId) =>
    (
      await db.query(
        `SELECT id,created_at AS created,summary FROM excel_imports
    WHERE user_id=$1 AND undone_at IS NULL AND backup IS NOT NULL ORDER BY created_at DESC LIMIT 1`,
        [userId]
      )
    ).rows[0] || null;
  const history = async (userId, before) => {
    await ready();
    await owner(userId);
    if (before !== undefined && (typeof before !== 'string' || !/^[a-f0-9-]{36}$/.test(before)))
      fail('Проверьте номер переноса.');
    const { rows } = await pool.query(
      `SELECT id,created_at AS created,summary,undone_at AS undone
        FROM excel_imports WHERE user_id=$1 AND ($2::text IS NULL OR (created_at,id) <
          (SELECT created_at,id FROM excel_imports WHERE user_id=$1 AND id=$2))
          ORDER BY created_at DESC,id DESC LIMIT 21`,
      [userId, before ?? null]
    );
    return { items: rows.slice(0, 20), more: rows.length > 20 };
  };
  const info = async (userId) => {
    await ready();
    const [plan, items, access, last] = await Promise.all([
      owner(userId),
      pool.query("SELECT type,data FROM data_items WHERE user_id=$1 AND type IN ('accounts','investors')", [
        userId,
      ]),
      getInvestorLimitState(userId),
      latest(pool, userId),
    ]);
    return {
      accounts: accountsFor(items.rows, access.lockedAccountIds),
      empty: !items.rows.some((i) => i.type === 'accounts'),
      last,
      plan: plan.contracts,
      cofund: plan.cofund,
    };
  };
  const sign = (value) =>
    crypto
      .createHmac('sha256', secret)
      .update('excel-preview-v1:' + hash(value))
      .digest('hex');
  // Сохраняется только одна копия до последнего переноса. Исходная книга,
  // токены и переписка в неё не входят. Ключ отделён по назначению и владельцу.
  const backup = async (userId, batch, items) => {
    const nonce = crypto.randomBytes(12);
    const key = crypto.hkdfSync('sha256', secret, userId, 'excel-backup-v1', 32);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(Buffer.from(batch));
    const data = await gzip(Buffer.from(JSON.stringify(items)));
    return Buffer.concat([nonce, cipher.update(data), cipher.final(), cipher.getAuthTag()]);
  };
  async function prepare(db, userId, input, plan, stamp, batch, lock, locked) {
    const repeat = input?.options?.repeat === true;
    const refs = repeat
      ? [
          ...new Set(
            input.rows
              .filter((row) => row.role === 'sales')
              .map((r) => normalizeKey(r.values.ref))
              .filter(Boolean)
          ),
        ]
      : [];
    const items = await current(db, userId, lock, refs);
    // Доверяем только серверному журналу, а не importInfo из карточки.
    let ledger, pastRefs;
    if (repeat) {
      const audit = await db.query(
        `SELECT DISTINCT ON (e->>'id') e->>'id' AS id,e->>'hash' AS digest,e->>'refHash' AS refhash
          FROM excel_imports h CROSS JOIN LATERAL jsonb_array_elements(h.inserted) e
          WHERE h.user_id=$1 AND undone_at IS NULL AND e->>'type'='sales'
          ORDER BY e->>'id',created_at DESC,h.id DESC`,
        [userId]
      );
      ledger = new Map(audit.rows.map((r) => [r.id, r.digest]));
      pastRefs = new Set(audit.rows.map((r) => r.refhash).filter(Boolean));
    }
    const { records, preview } = await planImport({
      userId,
      input,
      ledger,
      pastRefs,
      items,
      limits: plan,
      locked,
      batch,
      at: new Date(stamp).toISOString(),
    });
    const selected = new Set(
      records
        .filter((r) => r.type === 'sales')
        .flatMap(({ data: s }) => [s.accountId, ...(s.funding || []).map((f) => f.accountId)])
    );
    const owners = items
      .filter((r) => r.type === 'accounts' && selected.has(r.data.id))
      .map(({ data: a }) => [a.id, a.type, a.ownerId, a.partners, a.name]);
    const investorIds = new Set(owners.map((a) => a[2]).filter(Boolean));
    const rates = items
      .filter((r) => r.type === 'investors' && investorIds.has(r.data.id))
      .map(({ data: i }) => [i.id, i.profitPercentage]);
    const digest = sign([userId, batch, stamp, input, records, preview, owners, rates]);
    return { records, items, preview, digest };
  }
  async function preview(userId, input) {
    checkInput(input);
    await ready();
    const plan = await owner(userId);
    const { lockedAccountIds } = await getInvestorLimitState(userId);
    const stamp = Date.now(),
      batch = crypto.randomUUID();
    const p = await prepare(pool, userId, input, plan, stamp, batch, false, lockedAccountIds);
    return { ...p.preview, ...(!p.preview.issues.length && { token: [batch, stamp, p.digest].join('.') }) };
  }
  async function commit(userId, input, token) {
    if (!input || typeof token !== 'string' || !/^([a-f0-9-]{36})\.\d{13}\.[0-9a-f]{64}$/.test(token))
      fail('Сначала проверьте данные.');
    checkInput(input);
    const [batch, time, digest] = token.split('.');
    return transaction(userId, async (db, plan) => {
      const { lockedAccountIds } = await getInvestorLimitState(userId, db);
      const source = hash({ rows: input.rows, options: input.options });
      const saved = (
        await db.query(
          `SELECT id,created_at AS created,summary FROM excel_imports
        WHERE user_id=$1 AND source_hash=$2 AND undone_at IS NULL`,
          [userId, source]
        )
      ).rows[0];
      if (saved) {
        if (saved.id !== batch) reject(409, 'Эти данные уже импортированы.');
        return { ...saved, replayed: true };
      }
      if (Date.now() - Number(time) > 30 * 60000 || Number(time) > Date.now() + 60000) conflict();
      if (
        (await db.query('SELECT 1 FROM excel_imports WHERE user_id=$1 AND id=$2', [userId, batch])).rowCount
      )
        reject(409, 'Этот импорт был отменён. Выполните сверку заново.');
      const p = await prepare(db, userId, input, plan, +time, batch, true, lockedAccountIds);
      if (p.preview.issues.length || p.digest !== digest) conflict();
      const snapshot = await backup(userId, batch, p.items);
      const inserted = p.records.map(({ type, data, beforeHash }) => ({
        id: data.id,
        type,
        hash: hash(data),
        ...(type === 'sales' && data.importInfo?.ref && { refHash: hash([userId, data.importInfo.ref]) }),
        beforeHash,
      }));
      const summary = {
        ...p.preview.summary,
        changes: p.preview.delta,
        excluded: p.preview.partial?.excluded || 0,
        mode: input.options.mode,
        file:
          typeof input.file === 'string'
            ? input.file
                .split(/[\\/]/)
                .pop()
                .replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, '')
                .slice(0, 140)
            : '',
      };
      await db.query('UPDATE excel_imports SET backup=NULL WHERE user_id=$1 AND backup IS NOT NULL', [
        userId,
      ]);
      const result = await db.query(
        `INSERT INTO excel_imports (id,user_id,source_hash,summary,inserted,backup)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING id,created_at AS created,summary`,
        [batch, userId, source, summary, JSON.stringify(inserted), snapshot]
      );
      // Строки уже закрыты FOR UPDATE и повторно сверены. Единственное
      // разрешённое обновление — проверенное добавление новых оплат.
      const updates = p.records.filter((r) => r.beforeHash);
      const inserts = p.records.filter((r) => !r.beforeHash);
      for (let i = 0; i < updates.length; i += 250) await writeSales(db, userId, updates.slice(i, i + 250));
      for (let i = 0; i < inserts.length; i += 250) {
        await db.query(
          `INSERT INTO data_items(id,user_id,type,data)
          SELECT data->>'id',$1,type,data FROM jsonb_to_recordset($2::jsonb) AS t(type text,data jsonb)`,
          [userId, JSON.stringify(inserts.slice(i, i + 250))]
        );
      }
      return result.rows[0];
    });
  }
  async function writeSales(db, userId, records) {
    const result = await db.query(
      `UPDATE data_items item SET data=t.data,updated_at=now()
      FROM jsonb_to_recordset($2::jsonb) AS t(data jsonb)
      WHERE item.user_id=$1 AND item.type='sales' AND item.id=t.data->>'id'`,
      [userId, JSON.stringify(records)]
    );
    if (result.rowCount !== records.length) conflict();
  }
  async function originalSales(db, userId, batch, updates) {
    const data = (
      await db.query('SELECT backup FROM excel_imports WHERE user_id=$1 AND id=$2', [userId, batch])
    ).rows[0].backup;
    const key = crypto.hkdfSync('sha256', secret, userId, 'excel-backup-v1', 32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
    decipher.setAAD(Buffer.from(batch));
    decipher.setAuthTag(data.subarray(-16));
    const bytes = Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]);
    const old = JSON.parse((await gunzip(bytes)).toString('utf8'));
    const records = old.filter((r) => r.type === 'sales' && updates.has(r.data.id));
    if (
      records.length !== updates.size ||
      records.some((r) => updates.get(r.data.id).beforeHash !== hash(r.data))
    )
      conflict();
    return records;
  }
  const undo = (userId, batch) =>
    transaction(userId, async (db) => {
      if (typeof batch !== 'string' || !/^[a-f0-9-]{36}$/.test(batch)) fail('Проверьте номер переноса.');
      const row = (
        await db.query(
          'SELECT inserted,undone_at,backup IS NOT NULL AS active FROM excel_imports WHERE user_id=$1 AND id=$2 FOR UPDATE',
          [userId, batch]
        )
      ).rows[0];
      if (!row) reject(404, 'Перенос не найден.');
      if (row.undone_at) return { ok: true };
      if (!row.active) reject(409, 'Можно отменить только последний перенос.');
      const unchanged = new Map(row.inserted.map((r) => [r.id, r]));
      const changed = () =>
        reject(
          409,
          'После импорта записи изменились или используются. Отмена остановлена, данные сохранены.'
        );
      const items = (
        await db.query('SELECT id,type,data FROM data_items WHERE user_id=$1 ORDER BY id FOR UPDATE', [
          userId,
        ])
      ).rows;
      const ids = row.inserted.filter((r) => !r.beforeHash).map((r) => r.id);
      const updates = new Map(row.inserted.filter((r) => r.beforeHash).map((r) => [r.id, r]));
      const restore = updates.size ? await originalSales(db, userId, batch, updates) : [];
      const removed = new Set(ids);
      const previous = new Map(restore.map((r) => [r.data.id, new Set(r.data.paymentPlan.map((p) => p.id))]));
      for (const item of items)
        if (previous.has(item.id)) {
          if (!Array.isArray(item.data.paymentPlan)) changed();
          for (const p of item.data.paymentPlan) if (!previous.get(item.id).has(p.id)) removed.add(p.id);
        }
      let found = 0;
      const references = (value) =>
        typeof value === 'string'
          ? removed.has(value)
          : value &&
            typeof value === 'object' &&
            Object.entries(value).some(([k, v]) => removed.has(k) || references(v));
      for (const item of items) {
        const old = unchanged.get(item.id);
        if (old) {
          if (old.type !== item.type || old.hash !== hash(item.data)) changed();
          found++;
        } else if (references(item.data)) changed();
      }
      if (found !== unchanged.size) changed();
      for (const [table, field] of [
        ['contract_signing_requests', 'sale_id'],
        ['customer_portal_links', 'customer_id'],
        ['customer_portal_requisites', 'customer_id'],
        ['customer_portal_documents', 'customer_id'],
        ['customer_portal_documents', 'sale_id'],
        ['ai_payment_promises', 'sale_id'],
      ]) {
        if (
          (await db.query('SELECT to_regclass($1) AS table_name', [table])).rows[0].table_name &&
          (
            await db.query(`SELECT 1 FROM ${table} WHERE ${field}=ANY($1::text[]) LIMIT 1`, [
              [...unchanged.keys()],
            ])
          ).rowCount
        )
          changed();
      }
      if (restore.length) await writeSales(db, userId, restore);
      const deleted = await db.query('DELETE FROM data_items WHERE user_id=$1 AND id=ANY($2::text[])', [
        userId,
        ids,
      ]);
      if (deleted.rowCount !== ids.length) changed();
      await db.query('UPDATE excel_imports SET undone_at=now(),backup=NULL WHERE user_id=$1 AND id=$2', [
        userId,
        batch,
      ]);
      return { ok: true };
    });
  return { owner, ready, info, history, preview, commit, undo };
}
module.exports = { createExcelImport };
