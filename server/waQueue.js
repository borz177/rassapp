const crypto = require('crypto');
const { WA_DAY_SQL, waClock } = require('./waDates');
const { markReminderPayments } = require('./waReminderStore');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const TERMINAL = new Set(['sent', 'failed', 'skipped', 'unknown']);
const dailyLimitFor = age => age < 3 ? 40 : age < 7 ? 100 : 250;
const fingerprint = value => crypto.createHash('sha256').update(value).digest('hex');

/** Постоянная очередь и журнал результата. Блокировка PostgreSQL общая для API,
 * cron и всех процессов. Сессии WhatsApp, их ключи и привязка здесь не меняются.
 * sending после аварии становится unknown: повторять неоднозначную отправку нельзя. */
function createWaQueue({ pool, resolveSettings, prepare, deliver, now = Date.now, pause = sleep,
  paceMs = () => 4000 + crypto.randomInt(5001), concurrency = 4, onTerminal }) {
  let ready, timer, stopped = false;
  const active = new Map();
  const schemaReady = async db => {
    const table = (await db.query("SELECT to_regclass('wa_queue_schema') AS relation")).rows[0];
    return !!table.relation && (await db.query('SELECT 1 FROM wa_queue_schema WHERE version=1')).rowCount > 0;
  };
  const ensure = () => ready ||= (async () => {
    if (await schemaReady(pool)) return;
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      await db.query('SELECT pg_advisory_xact_lock(1843200,1)');
      if (await schemaReady(db)) { await db.query('COMMIT'); return; }
      await db.query(`CREATE TABLE IF NOT EXISTS wa_queue_schema (version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
      await db.query(`CREATE TABLE IF NOT EXISTS wa_daily (
        user_id TEXT NOT NULL,day DATE NOT NULL,provider TEXT,sent INTEGER NOT NULL DEFAULT 0,
        failed INTEGER NOT NULL DEFAULT 0,skipped INTEGER NOT NULL DEFAULT 0,last_at TIMESTAMPTZ,last_error TEXT,
        PRIMARY KEY(user_id,day))`);
      await db.query(`CREATE TABLE IF NOT EXISTS wa_outbox (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, provider TEXT NOT NULL, kind TEXT NOT NULL,
        operation_key TEXT NOT NULL, phone TEXT NOT NULL, payload JSONB,
        reminder JSONB, message_id TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'queued',
        reason TEXT, attempts INTEGER NOT NULL DEFAULT 0, reserved_day DATE,
        not_before TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(user_id, operation_key)
      )`);
      await db.query(`CREATE INDEX IF NOT EXISTS wa_outbox_ready ON wa_outbox(not_before,created_at)
        WHERE state = 'queued'`);
      await db.query(`CREATE INDEX IF NOT EXISTS wa_outbox_active_user ON wa_outbox(user_id,created_at,id)
        WHERE state IN ('queued','sending')`);
      await db.query(`CREATE TABLE IF NOT EXISTS wa_sender_state (
        user_id TEXT PRIMARY KEY, last_dispatch_at TIMESTAMPTZ
      )`);
      await db.query(`ALTER TABLE wa_daily ADD COLUMN IF NOT EXISTS reserved INTEGER NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS uncertain INTEGER NOT NULL DEFAULT 0`);
      await db.query('INSERT INTO wa_queue_schema(version) VALUES(1) ON CONFLICT DO NOTHING');
      await db.query('COMMIT');
    } catch (e) { await db.query('ROLLBACK').catch(() => {}); throw e; }
    finally { db.release(); }
  })().catch(e => { ready = null; throw e; });

  const result = row => ({ ok: row.state === 'sent', queued: !TERMINAL.has(row.state),
    unknown: row.state === 'unknown', skipped: row.state === 'skipped',
    reason: row.reason || null, jobId: row.id, state: row.state });

  async function enqueue({ userId, provider, kind, phone, payload, operationKey, reminder, expiresAt }) {
    await ensure();
    // У старых клиентов нет Idempotency-Key. Одинаковая отправка в течение суток
    // считается повтором; новый явный ключ позволяет отдельное действие пользователя.
    const key = fingerprint(operationKey || `${waClock(now()).day}:${provider}:${kind}:${phone}:${fingerprint(JSON.stringify(payload))}`);
    const id = crypto.randomUUID();
    const { rows } = await pool.query(`INSERT INTO wa_outbox
      (id,user_id,provider,kind,operation_key,phone,payload,reminder,message_id,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(user_id,operation_key)
      DO UPDATE SET operation_key = wa_outbox.operation_key RETURNING *`,
    [id, userId, provider, kind, key, phone, JSON.stringify(payload), reminder ? JSON.stringify(reminder) : null,
      crypto.randomBytes(16).toString('hex').toUpperCase(), expiresAt || new Date(now() + 15 * 60000)]);
    return { ...result(rows[0]), duplicate: rows[0].id !== id };
  }

  async function transact(db, fn) {
    await db.query('BEGIN');
    try { const r = await fn(); await db.query('COMMIT'); return r; }
    catch (e) { await db.query('ROLLBACK').catch(() => {}); throw e; }
  }

  async function finish(db, row, state, reason = null, messageId = null) {
    const finished = await transact(db, async () => {
      const { rows } = await db.query(`UPDATE wa_outbox SET state=$2,reason=$3,payload=NULL,
        message_id=COALESCE($4,message_id),updated_at=NOW()
        WHERE id=$1 AND state NOT IN ('sent','failed','skipped','unknown') RETURNING *`, [row.id, state, reason, messageId]);
      if (!rows.length) return;
      const current = rows[0];
      // Резерв привязан к дню начала отправки: ответ после полуночи не меняет другой день.
      await db.query(`INSERT INTO wa_daily (user_id,day,provider,sent,failed,skipped,uncertain,last_at,last_error)
        VALUES($1,COALESCE($2::date,${WA_DAY_SQL}),$3,$4,$5,$6,$7,NOW(),$8)
        ON CONFLICT(user_id,day) DO UPDATE SET provider=EXCLUDED.provider,
          sent=wa_daily.sent+EXCLUDED.sent,failed=wa_daily.failed+EXCLUDED.failed,
          skipped=wa_daily.skipped+EXCLUDED.skipped,uncertain=wa_daily.uncertain+EXCLUDED.uncertain,
          reserved=GREATEST(0,wa_daily.reserved-$9),last_at=NOW(),
          last_error=COALESCE(EXCLUDED.last_error,wa_daily.last_error)`,
      [row.user_id, current.reserved_day, row.provider, state === 'sent' ? 1 : 0,
        state === 'failed' ? 1 : 0, state === 'skipped' ? 1 : 0, state === 'unknown' ? 1 : 0,
        reason, current.reserved_day ? 1 : 0]);
      if (state === 'sent') await markReminderPayments(db, row.user_id, current.reminder);
      if (current.reserved_day) await db.query(`UPDATE wa_sender_state SET last_dispatch_at=NOW() WHERE user_id=$1`, [row.user_id]);
      return current;
    });
    if (finished && onTerminal) try { await onTerminal(finished, row.payload?.agentContract?.id, row.payload?.agentContract?.boundReceipt===true); }
    catch (e) { console.error('WA notification:', e.code || e.message); }
  }

  async function recover(db, userId) {
    const { rows } = await db.query("SELECT * FROM wa_outbox WHERE user_id=$1 AND state='sending'", [userId]);
    for (const row of rows) await finish(db, row, 'unknown', 'Результат отправки не подтверждён после остановки процесса; повтор отключён');
  }

  async function processUser(userId) {
    await ensure();
    const db = await pool.connect();
    let locked = false;
    try {
      const { rows } = await db.query("SELECT pg_try_advisory_lock(1843201,hashtext($1)) AS locked", [userId]);
      if (!rows[0].locked) return;
      locked = true;
      await recover(db, userId);
      // Одна отправка за захват: у остальных номеров тоже есть очередь.
      const job = (await db.query(`SELECT * FROM wa_outbox WHERE user_id=$1 AND state='queued'
        ORDER BY created_at,id LIMIT 1`, [userId])).rows[0];
      if (!job || new Date(job.not_before).getTime() > now()) return;
      if (new Date(job.expires_at).getTime() <= now()) return finish(db, job, 'skipped', 'Истёк срок актуальности сообщения');
      const settings = await resolveSettings(job.user_id);
      if (!settings?.enabled || (settings.provider === 'builtin' ? 'builtin' : 'greenapi') !== job.provider)
        return finish(db, job, 'skipped', 'Отправка выключена или способ подключения изменён');
      const preparation = await prepare(job, settings);
      if (preparation?.skip) return finish(db, job, 'skipped', preparation.skip);
      if (preparation?.retry) {
        await db.query(`UPDATE wa_outbox SET not_before=NOW()+INTERVAL '30 seconds',reason=$2,
          updated_at=NOW() WHERE id=$1`, [job.id, preparation.retry]);
        return;
      }
      const last = (await db.query('SELECT last_dispatch_at FROM wa_sender_state WHERE user_id=$1', [userId])).rows[0];
      const spacing = job.provider === 'builtin' ? paceMs() : 1500;
      const wait = (last?.last_dispatch_at ? new Date(last.last_dispatch_at).getTime() : 0) + spacing - now();
      if (wait > 0) await pause(wait);
      if (new Date(job.expires_at).getTime() <= now()) return finish(db, job, 'skipped', 'Истёк срок актуальности сообщения');
      const reserved = await transact(db, async () => {
        await db.query(`INSERT INTO wa_daily(user_id,day,provider) VALUES($1,${WA_DAY_SQL},$2)
          ON CONFLICT(user_id,day) DO NOTHING`, [userId, job.provider]);
        const quota = (await db.query(`SELECT sent,reserved,uncertain FROM wa_daily WHERE user_id=$1
          AND day=${WA_DAY_SQL} FOR UPDATE`, [userId])).rows[0];
        const age = preparation?.createdAt ? (now() - new Date(preparation.createdAt).getTime()) / 86400000 : 0;
        if (job.provider === 'builtin' && quota.sent + quota.reserved + quota.uncertain >= dailyLimitFor(age)) return false;
        await db.query(`UPDATE wa_daily SET reserved=reserved+1 WHERE user_id=$1 AND day=${WA_DAY_SQL}`, [userId]);
        await db.query(`UPDATE wa_outbox SET state='sending',reserved_day=${WA_DAY_SQL},attempts=attempts+1,
          payload=$2,reminder=COALESCE($3,reminder),phone=$4,reason=NULL,updated_at=NOW() WHERE id=$1`,
        [job.id, JSON.stringify(job.payload), preparation?.reminder ? JSON.stringify(preparation.reminder) : null, job.phone]);
        await db.query(`INSERT INTO wa_sender_state(user_id,last_dispatch_at) VALUES($1,NOW())
          ON CONFLICT(user_id) DO UPDATE SET last_dispatch_at=EXCLUDED.last_dispatch_at`, [userId]);
        return true;
      });
      if (!reserved) return finish(db, job, 'skipped', 'Дневной лимит отправки исчерпан');
      try {
        const accepted = await deliver(job, settings, preparation);
        if (accepted) await finish(db, job, 'sent', null, typeof accepted === 'string' ? accepted : null);
        else await finish(db, job, 'unknown', 'Сервис не подтвердил отправку; повтор отключён');
      } catch (e) {
        const status = e.response?.status;
        const definiteFailure = status >= 400 && status < 500 && status !== 408;
        await finish(db, job, definiteFailure ? 'failed' : 'unknown',
          definiteFailure ? `Сервис отклонил отправку: HTTP ${status}` : 'Ответ на отправку потерян; проверьте сообщение перед повтором');
      }
    } finally {
      let releaseError;
      if (locked) try { await db.query('SELECT pg_advisory_unlock(1843201,hashtext($1))', [userId]); }
      catch (e) { releaseError = e; }
      db.release(releaseError);
    }
  }

  async function drain() {
    if (stopped) return;
    await ensure();
    const { rows } = await pool.query(`SELECT user_id FROM (
      SELECT DISTINCT ON(user_id) user_id,state,not_before,created_at FROM wa_outbox
      WHERE state IN ('queued','sending') ORDER BY user_id,created_at,id
      ) heads LEFT JOIN wa_sender_state sender USING(user_id)
      WHERE state='sending' OR not_before<=NOW()
      ORDER BY COALESCE(sender.last_dispatch_at,'epoch'::timestamptz),created_at LIMIT $1`, [concurrency * 3]);
    for (const { user_id: id } of rows) {
      if (active.size >= concurrency) break;
      if (active.has(id)) continue;
      const work = processUser(id).catch(e => console.error('WA queue:', e.code || e.message))
        .finally(() => active.delete(id));
      active.set(id, work);
      // Map сохраняет обещание для корректной остановки перед закрытием pool.
    }
  }

  async function wait(id, userId, maxMs = 20000) {
    const deadline = now() + maxMs;
    do {
      const row = (await pool.query('SELECT * FROM wa_outbox WHERE id=$1 AND user_id=$2', [id, userId])).rows[0];
      if (!row) throw new Error('Сообщение не найдено');
      if (TERMINAL.has(row.state) || now() >= deadline) return result(row);
      await drain();
      await pause(250);
    } while (true);
  }
  function start() {
    if (timer) return;
    stopped = false;
    const tick = () => drain().catch(e => console.error('WA queue:', e.code || e.message));
    timer = setInterval(tick, 2000); timer.unref?.(); tick();
  }
  async function stop() {
    stopped = true; clearInterval(timer); timer = null;
    await Promise.allSettled([...active.values()]);
  }
  return { ensure, enqueue, wait, drain, start, stop, processUser };
}
module.exports = { createWaQueue, dailyLimitFor, fingerprint };
