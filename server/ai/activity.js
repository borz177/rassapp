// Агрегаты без текста сообщений, телефонов и идентификаторов клиентов.
async function weeklyActivity(pool) {
  return (await pool.query(`WITH period AS (
    SELECT (date_trunc('day',now() AT TIME ZONE 'Europe/Moscow') - interval '6 days') AT TIME ZONE 'Europe/Moscow' AS start_at
  ), visits AS (
    SELECT user_id, count(DISTINCT (created_at AT TIME ZONE 'Europe/Moscow')::date) days
    FROM ai_turns,period WHERE created_at>=start_at AND channel='app' AND status='done' GROUP BY user_id
  ), operations AS (
    SELECT status FROM ai_actions,period WHERE updated_at>=start_at
    UNION ALL SELECT status FROM ai_client_actions,period WHERE updated_at>=start_at
  )
  SELECT count(*)::int AS users, (count(*) FILTER(WHERE days>=2))::int AS returning,
    (SELECT count(*)::int FROM operations WHERE status='done') completed,
    (SELECT count(*)::int FROM operations WHERE status='uncertain') uncertain
  FROM visits`)).rows[0];
}
module.exports={weeklyActivity};
