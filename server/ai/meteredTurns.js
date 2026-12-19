// Единица лимита — ответ на один запрос пользователя. Модель может не
// вызываться совсем или вызвать несколько инструментов за один ответ.
const reject = (status, message, code) => {
  throw Object.assign(new Error(message), { status, code });
};

async function recordUsage(db, userId, month, trial, counted, usage = {}) {
  await db.query(
    `INSERT INTO ai_assistant_usage (user_id, month, requests, prompt_tokens, completion_tokens, cost_usd, cached_tokens)
     VALUES ($1, $2, $6, $3, $4, $5, $7)
     ON CONFLICT (user_id, month) DO UPDATE SET requests = ai_assistant_usage.requests + EXCLUDED.requests,
       prompt_tokens = ai_assistant_usage.prompt_tokens + EXCLUDED.prompt_tokens,
       cached_tokens = ai_assistant_usage.cached_tokens + EXCLUDED.cached_tokens,
       completion_tokens = ai_assistant_usage.completion_tokens + EXCLUDED.completion_tokens,
       cost_usd = ai_assistant_usage.cost_usd + EXCLUDED.cost_usd`,
    [
      userId,
      month,
      usage.prompt || 0,
      usage.completion || 0,
      usage.cost || 0,
      counted ? 1 : 0,
      usage.cached || 0,
    ]
  );
  if (trial && counted) {
    await db.query('UPDATE users SET ai_trial_used = ai_trial_used + 1 WHERE id = $1', [userId]);
  }
}

function createMeteredTurns({
  pool,
  state,
  month = () => require('./collections').mskDay().slice(0, 7),
  conversations,
}) {
  const authorize = async (userId, st) => {
    if (!st?.allowedRole) reject(403, 'Агент доступен владельцу аккаунта.');
    if (!st.consent) reject(403, 'Нужно согласие на обработку данных агентом.', 'AI_CONSENT_REQUIRED');
    const me = (await pool.query('SELECT id, name, role, blocked FROM users WHERE id = $1', [userId]))
      .rows[0];
    if (!me || me.blocked) reject(403, 'Аккаунт недоступен.');
    return me;
  };
  return async (args, answer) => {
    const { userId } = args;
    // Даже для повтора проверяем доступ, но не требуем ещё одного запроса из лимита.
    const initial = args.verifiedState || (await state(userId));
    const me = await authorize(userId, initial);
    let save, day;
    const execute = async (input) => {
      // Для владельца может выполняться только один ai_turn. После захвата
      // перечитываем остаток — параллельный запрос мог только что завершиться.
      const period = month();
      const st = conversations ? await state(userId) : initial;
      if (!st?.allowedRole || !st.consent) reject(403, 'Нет доступа к агенту.');
      if (!(st.left > 0)) reject(402, 'Запросы к агенту закончились.', 'AI_LIMIT');
      const out = await answer({ ...input, me, verifiedState: st });
      if (out.limitReached) reject(402, 'Запросы к агенту закончились.', 'AI_LIMIT');
      const { usage, dayData, ...response } = out;
      // Полный список клиентов нужен только открытому экрану. В истории
      // сохраняем короткий ответ, без копии документов и контактов дня.
      day = dayData;
      const counted =
        (!out.cancelled && out.responseOutcome !== 'service_unavailable') ||
        !!out.actions?.some((a) => a.kind === 'done' && a.ok);
      save = (db) => recordUsage(db, userId, period, st.trial, counted, usage);
      return { ...response, left: Math.max(0, st.left - Number(counted)) };
    };
    if (!conversations) {
      const result = await execute(args);
      await save(pool);
      return { ...result, ...(day && { dayData: day }) };
    }
    const result = await conversations.run(args, execute, (db) => save(db));
    if (result.replayed) return { ...result, left: (await state(userId)).left };
    return day ? { ...result, dayData: day } : result;
  };
}
module.exports = { createMeteredTurns };
