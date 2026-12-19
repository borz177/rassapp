// Считаем только признаки затруднений. В приложение уходят фиксированные
// названия тем и счётчики, без фрагментов вопросов и идентификаторов.
const topics = {
  payments: 'Платежи',
  contracts: 'Договоры',
  clients: 'Клиенты',
  reports: 'Отчёты и счета',
  messages: 'Напоминания',
  other: 'Другие',
};

async function dialogueReport(pool) {
  const { rows } = await pool.query(`
    WITH turns AS (
      SELECT t.user_id, t.thread_id, t.id, t.created_at,
        t.result#>>'{actions,0,kind}' AS kind,
        coalesce(t.result#>>'{actions,0,tool}',t.result#>>'{workContext,task,name}') AS tool,
        trim(regexp_replace(translate(lower(left(coalesce(nullif(t.result->>'heard',''), t.question),4000)),
          'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯё','абвгдеежзийклмнопрстуфхцчшщъыьэюяе'),
          '[[:space:]!?.,:;]+',' ','g')) AS q,
        EXISTS (
          SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t.result->'actions')='array'
            THEN t.result->'actions' ELSE '[]'::jsonb END) card
          LEFT JOIN ai_actions a ON a.user_id=t.user_id AND a.id=card->>'id'
          LEFT JOIN ai_client_actions c ON c.user_id=t.user_id AND c.id=card->>'id'
          WHERE a.status='pending' AND a.expires_at <= now()
            OR (card->>'kind' IN ('contract_form','send_doc','delete_contract','reschedule')
              AND coalesce(card->>'id','')<>'' AND coalesce(card->>'auto','false')<>'true'
              AND c.id IS NULL AND a.id IS NULL AND t.created_at <= now()-interval '15 minutes')
        ) AS unfinished
      FROM ai_turns t WHERE t.created_at >= now()-interval '30 days' AND t.status='done' AND t.channel='app'
    ), signals AS (
      SELECT CASE
          WHEN kind IN ('contract_form','delete_contract','reschedule') OR tool IN ('prepare_contract','update_contract','list_contracts') THEN 'contracts'
          WHEN tool IN ('send_reminder','send_collection_message') OR q ~ 'напом|уведомлен' THEN 'messages'
          WHEN tool IN ('create_payment','list_payments','delete_payment') OR q ~ 'платеж|оплат|заплат|взнос|чек|поступлен|просроч|погаш|внес' THEN 'payments'
          WHEN q ~ 'договор|рассроч|подпис|оформ|закуп' THEN 'contracts'
          WHEN tool IN ('customer_overview','update_customer','create_customer') OR q ~ 'клиент|покупател|поручител|должник' THEN 'clients'
          WHEN tool IN ('create_expense','create_income','get_summary','monthly_report','account_movements','investor_profit')
            OR q ~ 'отчет|прибыл|учет|касс|выруч|сводк|расход|доход|инвест|счет|баланс|заработ|денег|деньг|финанс|мой день|итоги дня' THEN 'reports'
          ELSE 'other' END AS topic,
        length(q)>=8 AND q ~ '[а-яa-z]' AND q NOT IN (
          '(голосовое сообщение)','(фотография)','спасибо большое','продолжай','продолжить',
          'покажи еще','еще раз','подтверждаю','отправь еще','здравствуйте')
          AND created_at - lag(created_at) OVER (PARTITION BY user_id,thread_id,q ORDER BY created_at,id)
            <= interval '10 minutes' AS repeated,
        lead(created_at) OVER thread - created_at <= interval '10 minutes'
          AND lead(q) OVER thread ~ '^(нет )?((это |ты )?(не то|не так|неверно|неправильно|ошибся|ошиблась)|я (имел|имела) в виду|я (спрашивал|спрашивала|просил|просила) (о|про)|исправь (сумму|ответ|расчет)|не [0-9 ]+ а [0-9]+)( |$)' AS corrected,
        unfinished
      FROM turns WINDOW thread AS (PARTITION BY user_id,thread_id ORDER BY created_at,id)
    )
    SELECT topic, count(*)::int AS total,
      count(*) FILTER(WHERE repeated)::int AS repeated,
      count(*) FILTER(WHERE corrected)::int AS corrected,
      count(*) FILTER(WHERE unfinished)::int AS unfinished
    FROM signals GROUP BY topic ORDER BY total DESC, topic
  `);
  return rows.map(({ topic, total, repeated, corrected, unfinished }) => ({
    label: topics[topic],
    total,
    repeated,
    corrected,
    unfinished,
  }));
}
module.exports = { dialogueReport };
