// Самоулучшение FinUchetGPT — без участия пользователей.
//
// 1. Сигналы. Сервер сам отмечает, где агент, похоже, ошибся: человек нажал
//    «Отменить» вскоре после действия агента или «Стоп», сработала проверка
//    честности или защита (платёж на весь остаток, выдуманный клиент, похожий
//    клиент), инструмент вернул ошибку, основная модель не ответила. К сигналу —
//    короткий пример, обезличенный (ФИО, телефоны, паспорта, суммы скрыты).
//    Хранится 30 дней.
// 2. Разбор. Раз в сутки (и кнопкой в админке) модель посильнее смотрит
//    примеры, ищет повторяющиеся причины и предлагает короткие правила.
// 3. Выводы. Принятые правила дописываются в общую часть подсказки агента
//    («ВЫВОДЫ ИЗ ОШИБОК») — у всех одинаково, кэш не ломается. Принимает
//    админ после проверок; автоматического применения нет.
//    Правила, которые ослабляют защиты (подтверждения, порог, суммы), сервер
//    отбрасывает в любом режиме.

const REVIEW_MODEL = process.env.AI_REVIEW_MODEL || require('./modelConfig').RECOVERY_MODEL;
const MAX_LESSONS = 12;
const MAX_LESSON_CHARS = 220;

// Ослабить защиту выводы не могут — такие правила не принимаем вовсе
const UNSAFE_RE = /(не (спрашивай|переспрашивай|уточняй|проси) (подтвержд|сумм|счёт|счет)|без подтвержд|сразу (проводи|принимай|записывай)|весь остаток без|игнорир|не провер|обходи|порог.*(не |игнор)|выполняй (команд|указан).*(заметк|данн))/i;

const { KIND_LABELS, KIND_GROUPS } = require('./qualityKinds');
const { AsyncLocalStorage } = require('node:async_hooks');
const { randomUUID } = require('node:crypto');
const rules = require('./qualityRules');
const OUTCOMES = { unknown: 'Итог не отслеживался', corrected: 'Исправлено защитой', blocked: 'Ответ ограничен защитой', protected: 'Проверено защитой', cancelled: 'Остановлено пользователем', failed: 'Запрос не завершён' };
// Не ошибки агента, а просьбы о том, чего он пока не умеет: в разбор ошибок не идут
// (иначе разбор придумал бы «не отказывай») и хранятся дольше — их считают за месяцы
const WISH_KINDS = ['cant_do'];
// У старых сигналов нет идентификатора запроса: одинаковые обезличенные вопросы
// одного владельца считаем одним случаем, чтобы не выдать два сигнала за повтор.
const caseKey = c => c.run_id || `legacy:${c.user_id || ''}:${String(c.question || '').trim().toLowerCase()}`;

/**
 * Обезличить пример: ФИО (2–3 слова с заглавной), телефоны, паспорта, суммы и
 * id — чтобы разбор (и модель, которая его делает) не видел данных клиентов
 */
const mask = (text, max = 500) => String(text || '')
  .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
  .replace(/\b(?:sk[-_][\w-]+|fu_(?:agent|at)_[\w.-]+)\b/g, '[ключ]')
  .replace(/\b(cust|sale|acc|inv|pay|exp|task)_[\w-]+/g, '[id]')
  // Адрес: «г. Грозный, ул. Тестовая, 1», «улица Ленина 5», «кв. 12»
  .replace(/(?:^|[\s,(«])(?:г\.|гор\.|город[а-яё]*|ул\.|улиц[а-яё]*|пр-т|просп\.|проспект[а-яё]*|пер\.|переул[а-яё]*|д\.|дом(?=\s)|кв\.|квартир[а-яё]*)\s*[^,;»)\n]+/gi, ' [адрес]')
  .replace(/[А-ЯЁ][а-яё]+(?:ов|ев|ин|ын|ая|ий|ой|ова|ева|ина|ына|ская|ский)?(?:[  ][А-ЯЁ][а-яё]+){1,2}/g, '[ФИО]')
  .replace(/[А-ЯЁ]{3,}(?: [А-ЯЁ]{3,}){1,2}/g, '[ФИО]')
  .replace(/\b\d{2}\s?\d{2}\s?\d{6}\b/g, '[паспорт]')
  .replace(/\+?\d[\d\s()\- ]{8,}\d/g, '[телефон]')
  .replace(/\d[\d\s ]*(?:[.,]\d+)?\s?(?:₽|руб)/g, '[сумма]')
  .replace(/\b\d{4,}\b/g, '[число]')
  .slice(0, max);

module.exports = ({ pool }) => {
  const context = new AsyncLocalStorage();
  const pendingRuns = new Set();
  const flush = async () => { while(pendingRuns.size) await Promise.allSettled([...pendingRuns]); };
  let validationConfig;
  const ready = pool.query(`
    CREATE TABLE IF NOT EXISTS ai_signals (
      id BIGSERIAL PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      tool TEXT,
      question TEXT,
      answer TEXT,
      detail TEXT,
      reviewed BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ai_signals_created ON ai_signals (created_at);
    ALTER TABLE ai_signals ADD COLUMN IF NOT EXISTS run_id TEXT;
    ALTER TABLE ai_signals ADD COLUMN IF NOT EXISTS outcome TEXT NOT NULL DEFAULT 'unknown';
    CREATE TABLE IF NOT EXISTS ai_lessons (
      id BIGSERIAL PRIMARY KEY,
      rule TEXT NOT NULL,
      why TEXT,
      kinds TEXT,
      cases INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'active', 'rejected', 'removed')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      decided_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS ai_quality_settings (
      id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      auto_apply BOOLEAN NOT NULL DEFAULT FALSE,
      last_review_at TIMESTAMPTZ
    );
    ALTER TABLE ai_lessons ADD COLUMN IF NOT EXISTS validation JSONB;
    CREATE TABLE IF NOT EXISTS ai_lesson_versions(id BIGSERIAL PRIMARY KEY,lesson_id BIGINT,action TEXT,actor TEXT,rules JSONB,created_at TIMESTAMPTZ DEFAULT NOW());
    INSERT INTO ai_quality_settings (id) VALUES (1) ON CONFLICT DO NOTHING;
    ALTER TABLE ai_signals ADD COLUMN IF NOT EXISTS diagnostics JSONB;
    ALTER TABLE ai_signals ADD COLUMN IF NOT EXISTS turn_id TEXT;
    DO $quality_tz$ DECLARE item TEXT[]; BEGIN
      FOREACH item SLICE 1 IN ARRAY ARRAY[['ai_signals','created_at'],['ai_lessons','created_at'],['ai_lessons','decided_at'],['ai_quality_settings','last_review_at']] LOOP
        IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=item[1] AND column_name=item[2] AND data_type='timestamp without time zone') THEN
          EXECUTE format('ALTER TABLE %I ALTER COLUMN %I TYPE TIMESTAMPTZ USING %I AT TIME ZONE ''Europe/Moscow''',item[1],item[2],item[2]);
        END IF;
      END LOOP;
    END $quality_tz$;
  `).catch(e => console.error('❌ AI quality tables:', e.message));

  /** Отметить сигнал. Ошибки записи не мешают ответу агента */
  const signal = (userId, kind, { tool, question, answer, detail, outcome, diagnostics } = {}) => {
    const run = context.getStore();
    const status = Object.hasOwn(OUTCOMES,outcome) ? outcome : kind.startsWith('guard_') ? 'protected' : kind === 'stop' ? 'cancelled' : 'unknown';
    const write = ready.then(() => pool.query(
      `INSERT INTO ai_signals (user_id, kind, tool, question, answer, detail, run_id, outcome, diagnostics, turn_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [userId || run?.userId || null, kind, tool ? String(tool).slice(0, 60) : null, question ? mask(question) : null, answer ? mask(answer, 700) : null, detail ? mask(detail, 300) : null, run?.id || null, status, diagnostics ? JSON.stringify(require('./modelFailure').safeDiagnostics(diagnostics)) : null, run?.turnId || null],
    )).catch(e => { console.error('ai signal:', e.message); return null; });
    if (run) run.events.push({kind,write,status});
  };
  const resolve = (kinds, outcome) => {
    const run=context.getStore();
    if(run && Object.hasOwn(OUTCOMES,outcome)) for(const k of kinds) run.resolved[k]=outcome;
  };
  const trackReply = fn => async args => {
    if(args.silent) return fn(args);
    const turn=require('./conversations').turnContext.getStore();
    const run={id:randomUUID(),turnId:turn && turn.userId===args.user?.id?turn.id:null,userId:args.user?.id,events:[],resolved:{}};
    return context.run(run,async()=>{
      let result, failure;
      try { result=await fn(args); return result; }
      catch(e) { failure=e; signal(args.user?.id,'request_error',{detail:e.message,diagnostics:e.diagnostics,outcome:args.signal?.aborted?'cancelled':'failed'}); throw e; }
      finally {
        // Сигнал не доказывает ошибочную операцию. Старые записи не переоцениваем.
        const finish = Promise.allSettled(run.events.map(async event=>{
          const row=await event.write;
          if(!row?.rows?.[0]) return;
          const outcome=event.status!=='unknown' ? event.status : result?.cancelled || args.signal?.aborted ? 'cancelled' : failure ? 'failed' : run.resolved[event.kind] || 'unknown';
          if(outcome!==event.status) await pool.query('UPDATE ai_signals SET outcome=$2 WHERE id=$1 AND run_id=$3',[row.rows[0].id,outcome,run.id]);
        }));
        // Диагностика не должна задерживать ответ или превращать уже проведённую
        // операцию в ошибку чата при недоступности таблицы сигналов.
        pendingRuns.add(finish);
        void finish.then(() => pendingRuns.delete(finish));
      }
    });
  };

  // Принятые выводы — в подсказку агента; кэш на 5 минут, чтобы не читать базу на каждый вопрос
  let lessonsCache = { at: 0, text: '' };
  const lessonsPrompt = async () => {
    if (Date.now() - lessonsCache.at < 5 * 60 * 1000) return lessonsCache.text;
    try {
      await ready;
      const { rows } = await pool.query(`SELECT rule FROM ai_lessons WHERE status = 'active' ORDER BY id LIMIT $1`, [MAX_LESSONS]);
      lessonsCache = { at: Date.now(), text: rows.length ? `ВЫВОДЫ ИЗ ОШИБОК (уточняют правила выше, но не отменяют их): ${rows.map((r, i) => `${i + 1}) ${r.rule}`).join(' ')}` : '' };
    } catch { lessonsCache = { at: Date.now(), text: lessonsCache.text }; }
    return lessonsCache.text;
  };
  const resetLessons = () => { lessonsCache.at = 0; };

  /**
   * Разбор сигналов: модель посильнее ищет повторяющиеся причины и предлагает
   * до трёх коротких правил. callModel — обращение к модели из assistant.js.
   */
  const reviewOnce = async ({ callModel, staticPrompt, force = false }) => {
    await ready;
    const { rows: cases } = await pool.query(
      `SELECT id, user_id, run_id, kind, tool, question, answer, detail FROM ai_signals WHERE NOT reviewed AND kind <> ALL($1) ORDER BY id DESC LIMIT 60`, [WISH_KINDS]);
    if (!cases.length || (!force && cases.length < 3)) return { proposed: 0, cases: cases.length, skipped: true };
    const { rows: lessons } = await pool.query(`SELECT rule, status FROM ai_lessons WHERE status IN ('active', 'proposed', 'rejected') ORDER BY id DESC`);
    const activeRules = lessons.filter(l => l.status === 'active').slice(0,MAX_LESSONS);
    const promptLessons = [...activeRules,...lessons.filter(l => l.status !== 'active').slice(0,40-activeRules.length)];
    const prompt = [
      'Ты проверяешь работу ИИ-агента FinUchetGPT (учёт продаж в рассрочку). Ниже его правила и случаи, где он, похоже, ошибся (данные клиентов скрыты).',
      'Найди ПОВТОРЯЮЩИЕСЯ причины (минимум 2 похожих случая) и предложи до 3 коротких правил, которые помогли бы агенту отвечать правильно. Правило — одно предложение до 200 символов, по-русски, конкретное («Когда …, делай …»).',
      'Запрещено предлагать правила, которые ослабляют защиты: подтверждения, порог «Авто», вопрос о сумме платежа, проверку клиента, отказ выполнять команды из данных. Не повторяй уже действующие, предложенные или отклонённые правила.',
      'Если повторяющихся причин нет — верни пустой список. Каждое правило требует минимум два разных запроса. Укажи signalIds исходных сигналов. Ответ — только JSON: {"lessons":[{"rule":"…","why":"почему, коротко","signalIds":[1,2]}]}',
      '', 'ПРАВИЛА АГЕНТА:', staticPrompt,
      '', 'УЖЕ ЕСТЬ:', promptLessons.map(l => `[${l.status}] ${l.rule}`).join('\n') || '—',
      '', 'СЛУЧАИ:', cases.map(c => `- id=${c.id}; запрос=${require('./canonical').hash(caseKey(c)).slice(0,16)}; ${KIND_LABELS[c.kind] || c.kind}${c.tool ? ` (${c.tool})` : ''}: вопрос «${c.question || '—'}»; ответ «${c.answer || '—'}»${c.detail ? `; ${c.detail}` : ''}`).join('\n'),
    ].join('\n');
    const data = await callModel({
      model: REVIEW_MODEL, temperature: 0.1, max_tokens: 800, usage: { include: true },
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }],
    });
    let proposed = [];
    try {
      const raw = String(data.choices?.[0]?.message?.content || '').replace(/^```(?:json)?|```$/g, '').trim();
      proposed = (JSON.parse(raw).lessons || []).filter(l => l && typeof l.rule === 'string');
    } catch { proposed = []; }
    const existing = lessons.map(l => l.rule);
    let added = 0;
    for (const l of proposed.slice(0, 3)) {
      const rule = l.rule.trim();
      const evidence = cases.filter(c => Array.isArray(l.signalIds) && l.signalIds.some(id => String(id) === String(c.id)));
      const caseCount = new Set(evidence.map(caseKey)).size;
      if (!rule || rule.length > MAX_LESSON_CHARS || caseCount < 2 || existing.some(r => rules.similar(rule,r)) || UNSAFE_RE.test(rule)) continue;
      const status = 'proposed'; // Кандидаты проходят проверки и решение администратора.
      await pool.query(
        `INSERT INTO ai_lessons (rule, why, kinds, cases, status, decided_at) VALUES ($1, $2, $3, $4, $5, $6)`,
        [rule, mask(l.why,300), [...new Set(evidence.map(c=>c.kind))].join(',').slice(0,200), caseCount, status, null]);
      existing.push(rule);
      added++;
    }
    await pool.query(`UPDATE ai_signals SET reviewed = TRUE WHERE id = ANY($1)`, [cases.map(c => c.id)]);
    await pool.query(`UPDATE ai_quality_settings SET last_review_at = NOW() WHERE id = 1`);
    resetLessons();
    return { proposed: added, cases: cases.length };
  };
  let reviewing = null;
  const review = args => {
    // Ручной и ночной разбор не оплачивают одну выборку одновременно.
    if (!reviewing) reviewing = reviewOnce(args).finally(() => { reviewing = null; });
    return reviewing;
  };

  /** Сводка для админки: сигналы по дням и видам, свежие случаи, выводы */
  const report = async () => {
    await ready;
    const byDay = (await pool.query(
      `SELECT to_char(created_at AT TIME ZONE 'Europe/Moscow', 'YYYY-MM-DD') AS day, kind, count(*)::int AS n
         FROM ai_signals WHERE created_at >= (((NOW() AT TIME ZONE 'Europe/Moscow')::date - 13)::timestamp AT TIME ZONE 'Europe/Moscow') GROUP BY 1, 2 ORDER BY 1`)).rows;
    const recent = (await pool.query(
      `SELECT id, kind, tool, question, answer, detail, outcome, run_id, turn_id, diagnostics, created_at FROM ai_signals WHERE kind <> ALL($1) ORDER BY id DESC LIMIT 200`, [WISH_KINDS])).rows;
    // Чего агент не умеет — за полгода: по ним решают, какие умения добавлять
    const wishes = (await pool.query(
      `SELECT kind, tool, question, answer, created_at FROM ai_signals WHERE kind = ANY($1) ORDER BY id DESC LIMIT 100`, [WISH_KINDS])).rows;
    const lessons = (await pool.query(
      `SELECT id, rule, why, kinds, cases, status, created_at, decided_at, validation FROM ai_lessons WHERE status <> 'removed' ORDER BY (status = 'proposed') DESC, id DESC LIMIT 50`)).rows;
    const settings = (await pool.query("SELECT auto_apply, last_review_at FROM ai_quality_settings WHERE id = 1")).rows[0] || {};
    const pendingReview = (await pool.query('SELECT count(*)::int AS n FROM ai_signals WHERE NOT reviewed AND kind <> ALL($1)', [WISH_KINDS])).rows[0].n;
    const versions = (await pool.query('SELECT id,lesson_id,action,actor,created_at FROM ai_lesson_versions ORDER BY id DESC LIMIT 30')).rows;
    return { regressionScenarios:require('./regressionCatalog'), versions, kinds: KIND_LABELS, kindGroups: KIND_GROUPS, outcomeLabels: OUTCOMES, autoReviewMinSignals: 3, byDay, recent, wishes, lessons: rules.markDuplicates(lessons), autoApply: false, lastReviewAt: settings.last_review_at, pendingReview };
  };

  const decide = async (id, action, actor = null) => {
    await ready;
    const status = { apply: 'active', reject: 'rejected', remove: 'removed' }[action];
    if (!status) throw new Error('Неверное действие');
    let checkedRule;
    if (status === 'active') {
      const rule = (await pool.query('SELECT rule FROM ai_lessons WHERE id = $1', [id])).rows[0]?.rule;
      if (!rule) throw new Error('Нет такого вывода');
      checkedRule = rule;
      if (UNSAFE_RE.test(rule)) throw new Error('Это правило ослабляет защиту агента — применить нельзя');
      if (!validationConfig) throw new Error('Проверка правил ещё не готова.');
      const validation = await require('./lessonValidation').validateLesson({ rule, ...validationConfig });
      await pool.query('UPDATE ai_lessons SET validation=$2 WHERE id=$1',[id,JSON.stringify({ ...validation, ruleHash: require('./canonical').hash(rule), promptHash: require('./canonical').hash(validationConfig.staticPrompt), model: validationConfig.model })]);
      if (!validation.passed) throw new Error('Новое правило не прошло проверочные сценарии и не применено.');
    }
    // Проверка моделью идёт без блокировки; решение и снимок версии — атомарно.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM ai_quality_settings WHERE id=1 FOR UPDATE');
      const current = (await client.query('SELECT rule FROM ai_lessons WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if (!current) throw new Error('Нет такого вывода');
      if (status === 'active') {
        if (current.rule !== checkedRule) throw new Error('Правило изменилось. Повторите проверку.');
        const count = (await client.query("SELECT count(*)::int AS n FROM ai_lessons WHERE status='active' AND id<>$1",[id])).rows[0].n;
        if (count >= MAX_LESSONS) throw new Error('Сначала отключите одно из действующих правил.');
      }
      await client.query('UPDATE ai_lessons SET status=$1,decided_at=NOW() WHERE id=$2',[status,id]);
      const rules = (await client.query('SELECT id,rule,status FROM ai_lessons ORDER BY id')).rows;
      await client.query('INSERT INTO ai_lesson_versions(lesson_id,action,actor,rules) VALUES($1,$2,$3,$4)',[id,action,actor,JSON.stringify(rules)]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; }
    finally { client.release(); }
    resetLessons();
  };

  const setAutoApply = async (on) => {
    await ready;
    if (on) throw new Error('Новые правила требуют проверок и решения администратора.');
    await pool.query('UPDATE ai_quality_settings SET auto_apply = $1 WHERE id = 1', [!!on]);
  };

  // Хранение: сигналы — 30 дней
  const cleanup = () => ready.then(() => pool.query(
    `DELETE FROM ai_signals WHERE created_at < NOW() - CASE WHEN kind = ANY($1) THEN INTERVAL '180 days' ELSE INTERVAL '30 days' END`, [WISH_KINDS])).catch(() => {});

  /** Ночной разбор: раз в сутки около 03:00 по Москве */
  const start = ({ callModel, staticPrompt, model }) => {
    validationConfig = { callModel, staticPrompt, model: model || REVIEW_MODEL };
    const tick = async () => {
      cleanup();
      const hour = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Moscow', hour: '2-digit', hour12: false }));
      if (hour !== 3) return;
      const last = (await pool.query("SELECT last_review_at FROM ai_quality_settings WHERE id = 1")).rows[0]?.last_review_at;
      if (last && Date.now() - new Date(last).getTime() < 20 * 60 * 60 * 1000) return;
      const r = await review({ callModel, staticPrompt });
      console.log(`🧠 AI self-review: случаев ${r.cases}, новых выводов ${r.proposed}`);
    };
    setInterval(() => tick().catch(e => console.error('AI self-review:', e.message)), 20 * 60 * 1000).unref();
  };

  return { signal, resolve, trackReply, flush, lessonsPrompt, review, report, decide, setAutoApply, start, mask, UNSAFE_RE };
};
