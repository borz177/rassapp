const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createAssistantRunner } = require('./runAssistant');
const { createConversations } = require('./conversations');

const url = process.env.DATABASE_URL;
const local = url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
test('Лимит агента · один запрос на ответ в общей истории', { skip: !local }, async (t) => {
  const { Pool } = require('pg');
  const admin = new Pool({ connectionString: url });
  const schema = 'quota_' + randomUUID().replace(/-/g, '');
  let pool;
  try {
    await admin.query('CREATE SCHEMA ' + schema);
    pool = new Pool({ connectionString: url, options: '-c search_path=' + schema });
    await pool.query(`
      CREATE TABLE users(id text PRIMARY KEY, name text, role text DEFAULT 'manager', blocked boolean DEFAULT false,
        ai_trial_used int NOT NULL DEFAULT 0);
      CREATE TABLE data_items(id text PRIMARY KEY,user_id text,type text,data jsonb);
      CREATE TABLE ai_assistant_usage(user_id text,month text,requests int,prompt_tokens bigint,completion_tokens bigint,
        cost_usd numeric,cached_tokens bigint,PRIMARY KEY(user_id,month));
      INSERT INTO users(id) VALUES ('trial'),('plan'),('parallel'),('rollback');
    `);
    const conversations = createConversations(pool);
    const month = () => '2026-12';
    const counters = async (id) =>
      (
        await pool.query(
          `SELECT ai_trial_used AS trial,coalesce(requests,0) AS used,
      coalesce(prompt_tokens,0)::int AS tokens FROM users u LEFT JOIN ai_assistant_usage a ON a.user_id=u.id AND month=$2
      WHERE u.id=$1`,
          [id, month()]
        )
      ).rows[0];
    const state = async (id) => {
      const c = await counters(id),
        trial = id !== 'plan';
      return {
        trial,
        allowedRole: true,
        consent: true,
        settings: {},
        left: trial ? 1 - c.trial : 3 - c.used,
      };
    };
    let reads = 0,
      model = 0;
    const run = createAssistantRunner({
      pool,
      conversations,
      state,
      month,
      subscriptionState: async () => ({ expired: false }),
      loadMyDay: async () => {
        reads++;
        return {
          items: [
            { id: 'one', name: 'Частные данные', late: 45, daysLate: 10, commitment: 1 },
            { id: 'two', late: 30, daysLate: 4 },
          ],
          totals: { due: { amount: 50 }, late: { amount: 75 }, promised: { amount: 20 } },
        };
      },
      assistant: {
        reply: async ({ text }) => {
          model++;
          if (text === 'Ошибка') throw Error('test failure');
          if (text === 'Стоп') return { cancelled: true, actions: [] };
          if (text === 'Недоступен')
            return { responseOutcome: 'service_unavailable', reply: 'Сервис временно недоступен.' };
          return {
            reply: 'Ответ',
            usage: { prompt: 64, completion: 5, cached: 21, cost: 0.0001 },
            actions: [],
          };
        },
      },
    });
    const quick = (userId, requestId) => ({ userId, requestId, text: 'Мой день', quickView: 'day' });
    await t.test('Пробный запрос, повтор с нулевым остатком и запрет новой работы', async () => {
      const a = quick('trial', 'one');
      const first = await run(a);
      assert.equal(first.left, 0);
      assert.equal(first.dayData.items.length, 2);
      const again = await run(a);
      assert.equal(again.replayed, true);
      assert.equal(again.left, 0);
      assert.doesNotMatch(JSON.stringify(again), /Частные данные/);
      await assert.rejects(run({ ...a, quickView: 'cash' }), { code: 'AI_REQUEST_CONFLICT' });
      await assert.rejects(run(quick('trial', 'two')), { code: 'AI_LIMIT' });
      await assert.rejects(run({ userId: 'trial', requestId: 'three', text: 'Задача' }), {
        code: 'AI_LIMIT',
      });
      assert.equal(reads, 1);
      assert.equal(model, 0);
      assert.deepEqual(await counters('trial'), { trial: 1, used: 1, tokens: 0 });
      assert.equal((await conversations.list('trial')).messages.length, 2);
    });
    await t.test('Единый месячный лимит для быстрых и обычных, стоимость модели отдельно', async () => {
      const ask = (text, extra) => run({ userId: 'plan', requestId: randomUUID(), text, ...extra });
      await assert.rejects(ask('Ошибка'), /test failure/);
      assert.equal((await ask('Стоп')).left, 3);
      assert.equal((await ask('Недоступен')).left, 3);
      assert.equal((await ask('Закуп 1000', { quickView: 'cash' })).left, 2);
      assert.equal((await ask('Задача')).left, 1);
      const last = await run({
        ...quick('plan', 'last'),
        dayFilter: { ids: ['one'], days: 5, promises: true },
      });
      assert.equal(last.left, 0);
      assert.match(last.reply, /45 ₽/);
      assert.doesNotMatch(last.reply, /75 ₽/);
      await assert.rejects(run({ ...quick('plan', 'last'), dayFilter: { ids: [] } }), {
        code: 'AI_REQUEST_CONFLICT',
      });
      await assert.rejects(ask('Ещё'), { code: 'AI_LIMIT' });
      assert.deepEqual(await counters('plan'), { trial: 0, used: 3, tokens: 64 });
    });
    await t.test('Два устройства не могут потратить последний запрос дважды', async () => {
      const result = await Promise.allSettled([run(quick('parallel', 'a')), run(quick('parallel', 'b'))]);
      assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1);
      assert.ok(['AI_LIMIT', 'AI_BUSY'].includes(result.find((r) => r.status === 'rejected').reason.code));
      assert.deepEqual(await counters('parallel'), { trial: 1, used: 1, tokens: 0 });
    });
    await t.test('Ошибка сохранения пробного лимита откатывает и месячную запись, и ответ', async () => {
      await pool.query("ALTER TABLE users ADD CHECK(id <> 'rollback' OR ai_trial_used=0)");
      await assert.rejects(run(quick('rollback', 'failure')), { code: '23514' });
      assert.deepEqual(await counters('rollback'), { trial: 0, used: 0, tokens: 0 });
      const { rows } = await pool.query("SELECT status,result FROM ai_turns WHERE user_id='rollback'");
      assert.deepEqual(rows, [{ status: 'failed', result: null }]);
    });
  } finally {
    await pool?.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  }
});
