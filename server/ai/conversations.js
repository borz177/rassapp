const privateDraft=require('./privateDraft');
const { randomUUID } = require('node:crypto');
const { hash } = require('./canonical');
const { createClientActions, paymentReceiptState } = require('./clientActions');
const { AsyncLocalStorage } = require('node:async_hooks');
const turnContext = new AsyncLocalStorage();
const createConversations = pool => {
  const actionStore = require('./actionStore').createActionStore(pool);
  const clientActions = createClientActions(pool);
  const memory = require('./memory').createMemory(pool);
  let initialized;
  const ready = () => initialized ||= pool.query(`
    CREATE TABLE IF NOT EXISTS ai_threads(user_id TEXT PRIMARY KEY,id TEXT NOT NULL,updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS ai_turns(
      user_id TEXT NOT NULL,id TEXT NOT NULL,thread_id TEXT NOT NULL,input_hash TEXT NOT NULL,
      question TEXT NOT NULL,channel TEXT NOT NULL,status TEXT NOT NULL,step TEXT,
      result JSONB,created_at TIMESTAMPTZ DEFAULT NOW(),updated_at TIMESTAMPTZ DEFAULT NOW(),PRIMARY KEY(user_id,id)
    );
    CREATE INDEX IF NOT EXISTS ai_turns_thread ON ai_turns(user_id,thread_id,created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS ai_turns_running_owner ON ai_turns(user_id) WHERE status='running';
    ALTER TABLE ai_turns ADD COLUMN IF NOT EXISTS feedback TEXT;
    ALTER TABLE ai_turns ADD COLUMN IF NOT EXISTS feedback_at TIMESTAMPTZ;
    ALTER TABLE ai_turns ADD COLUMN IF NOT EXISTS plan JSONB NOT NULL DEFAULT '[]';
  `).catch(e => { initialized = null; throw e; });
  const thread = async userId => {
    await ready();
    return (await pool.query(`INSERT INTO ai_threads(user_id,id) VALUES($1,$2)
      ON CONFLICT(user_id) DO UPDATE SET user_id=EXCLUDED.user_id RETURNING id`, [userId, randomUUID()])).rows[0].id;
  };
  const rows = async (userId, threadId) => (await pool.query(`SELECT * FROM (SELECT * FROM ai_turns WHERE user_id=$1 AND thread_id=$2 AND channel<>'excel_mapping' ORDER BY created_at DESC LIMIT 40) t ORDER BY created_at`, [userId,threadId])).rows.map(row=>({...row,question:privateDraft.maskText(row.question),result:privateDraft.restore(userId,threadId,row.id,row.result)}));
  const history = async (userId, threadId) => {
    const finished = (await rows(userId,threadId)).filter(r => ['done','failed'].includes(r.status) && r.result?.watchlistRequest !== true);
    const past = finished.filter(r => r.status === 'done');
    const ids = [...new Set(past.flatMap(r => [
      ...(r.result?.actions || []).map(a => a.id),
      ...(r.result?.workflowContext?.actionIds || []),
      r.result?.workContext?.draftActionId,
      r.result?.documentStatusContext?.actionId,
    ]).filter(id=>typeof id==='string' && id.length<=120))];
    const turnIds = [...new Set(finished.flatMap(r=>[r.id,r.result?.workflowContext?.turnId]).filter(id=>typeof id==='string' && id.length<=120))];
    await actionStore.ready();
    await clientActions.ready();
    // У прервавшегося ответа карточка могла ещё не попасть в result. Ищем
    // проведённые операции и по turnId, всегда в пределах владельца и ветки.
    const ledger = new Map((await pool.query("SELECT id,status,result,undo_result,payload->>'turnId' AS turn_id FROM ai_actions WHERE user_id=$1 AND (id=ANY($2::text[]) OR payload->>'turnId'=ANY($3::text[]))",[userId,ids,turnIds])).rows.map(a=>[a.id,a]));
    for (const entry of ledger.values()) if (entry.result?.receiptId) ids.push(entry.result.receiptId);
    const clients = await clientActions.forHistory(userId,ids);
    const note = a => {
      const record = ledger.get(a.id) || clients.get(a.id);
      if (record?.status === 'done' && a.tool === 'create_payment' && record.result?.receiptId) {
        const doc=clients.get(record.result.receiptId);
        const status=doc?.status==='done' ? (doc.result?.queued?'Чек в очереди WhatsApp.':'Чек отправлен в WhatsApp.')
          : doc?.status==='failed' ? 'Чек не отправлен.' : 'Отправка чека пока не подтверждена.';
        return `[Выполнено: ${record.result.text || a.title}. ${status} Повторно не отправлять.]`;
      }
      if(record?.status==='done'&&record.result?.queued)return '[Принято в очередь WhatsApp. Отправка клиенту ещё не подтверждена. Повторно не отправлять.]';
      if (record?.status === 'done') return `[Выполнено: ${record.result?.text || a.title}${record.result?.saleId ? `; договор ${record.result.saleId}` : ''}]`;
      if (record?.status === 'undone') return `[Отменено: ${record.undo_result?.text || a.title}]`;
      if (record && record.status !== 'pending') return `[Не повторять без проверки: ${a.title}; состояние ${record.status}]`;
      if (a.kind === 'accounting_audit') return `[Сверка учёта: отчёт ${a.report?.id}; ${a.report?.scope?.label || 'Счета'}; ${a.report?.summary || ''}. Это проверка записей, финансовые операции не выполнялись.]`;
      if (a.kind === 'contract_form') return `[Черновик договора: ${JSON.stringify(a.draft)}]`;
      if (a.kind === 'choices') return `[Варианты: ${JSON.stringify(a.options)}]`;
      if (a.kind === 'confirm') return `[Ждёт подтверждения: ${a.summary}]`;
      return '';
    };
    const messages=past.flatMap(r => [
      { role:'user', text:[r.question,r.result?.heard].filter(Boolean).join('\n') },
      { role:'assistant',text:[r.result?.reply || '',...(r.result?.actions || []).map(note)].filter(Boolean).join('\n'), ...(r.result?.passportDocuments?.length?{passportDocuments:r.result.passportDocuments}:{}) },
    ]).slice(-12);
    // Уточнения могут вытеснить первое фото из короткой переписки. Паспортные
    // поля берём из последнего распознавания в этой беседе, без самого фото.
    const passportState=[...past].reverse().find(r=>Array.isArray(r.result?.passportDocuments));
    if(passportState&&messages.length)messages[messages.length-1].passportDocuments=passportState.result.passportDocuments;
    const working = [...past].reverse().find(r=>r.result?.workContext !== undefined);
    if (!messages.length && finished.length) messages.push({role:'assistant',text:'Предыдущий запрос прервался. Результат нужно проверить.'});
    if (working && messages.length) {
      const state = structuredClone(working.result.workContext);
      const record = state?.draftActionId && clients.get(state.draftActionId);
      // После сохранения/неопределённого результата прежний черновик нельзя
      // незаметно превратить в ещё один договор.
      if (record && record.status !== 'pending') {
        delete state.draft; delete state.missing; delete state.draftActionId;
        if (state.task?.name === 'prepare_contract') delete state.task;
      }
      messages[messages.length-1].workContext = state;
    }
    const latest = finished.at(-1);
    if (latest && messages.length) {
      // Только последний ответ этой ветки. Старый фильтр нельзя переносить
      // на новую тему или принимать из присланной клиентом истории.
      if (latest.status === 'done' && latest.result?.reviewContext) {
        messages.at(-1).reviewContext = latest.result.reviewContext;
      }
      if(latest.status==='done'&&latest.channel==='app'){
        const at=new Date(latest.created_at).getTime();
        const cards=latest.result?.actions?.filter(a=>a.kind==='send_doc'&&a.doc==='contract')||[];
        // Повторный вопрос о статусе читает журнал исходной отправки. Время выбора не продлеваем.
        const documentStatus=cards.length===1
          ? {actionId:cards[0].id,saleId:cards[0].saleId,at}
          : latest.result?.documentStatusContext;
        // Через короткое отступление к отчёту можно вернуться к клиенту.
        // Не восстанавливаем разрешение на отправку, выбор платежа или данные черновика.
        let earlierClient;
        for(const turn of finished.slice(-6).reverse()){
          if(turn.channel!=='app'||turn.status!=='done')break;
          const ctx=turn.result?.clientContext;
          if(ctx){
            if(turn!==latest && ctx.customerId && !ctx.selectedPayment && !ctx.payments)
              earlierClient={at:new Date(turn.created_at).getTime(),client:{customerId:ctx.customerId,
                contractId:ctx.contractId,view:ctx.view,contracts:ctx.contracts}};
            break;
          }
          if(turn.result?.documentContext || turn.result?.actions?.some(a=>a.kind!=='choices') ||
            !(turn.result?.reviewContext || turn.result?.reportContext || turn.result?.breakdownContext))break;
        }
        messages.at(-1).previousTurn={id:latest.id,at,earlierClient,client:latest.result?.clientContext,
          activeDraft:latest.result?.workContext?.task?.name==='prepare_contract' && !!latest.result?.workContext?.draft && !latest.result.privateExpired,
          document:latest.result?.documentContext,documentStatus,
          paymentSelection:latest.result?.paymentSelection,paymentTask:latest.result?.paymentTask,
          previousDocument:documentStatus?.saleId,contractStatus:documentStatus?clients.get(documentStatus.actionId):undefined,
          breakdown:latest.result?.breakdownContext,
          summary:latest.result?.reportContext && latest.result?.workContext?.financial?.tool==='get_summary'
            ? latest.result.workContext.financial : undefined};
      }
      const sourceId = latest.result?.workflowContext?.turnId || latest.id;
      const source = finished.find(r=>r.id===sourceId)
        || (await pool.query('SELECT status,result,created_at FROM ai_turns WHERE user_id=$1 AND thread_id=$2 AND id=$3',[userId,threadId,sourceId])).rows[0]
        || {status:'failed'};
      const records = [...ledger.values()].filter(r=>r.turn_id === sourceId);
      const cards = source.result?.actions || [];
      records.push(...cards.map(a=>clients.get(a.id) || ledger.get(a.id)).filter(Boolean));
      records.push(...(latest.result?.workflowContext?.actionIds || []).map(id=>clients.get(id) || ledger.get(id)).filter(Boolean));
      const uncertain = records.some(r=>['executing','undoing','uncertain','running'].includes(r.status));
      const steps=require('./workflowResults').stepsFor(cards,records);
      const fresh=source.created_at&&Date.now()-new Date(source.created_at).getTime()<15*60*1000;
      const resumable=fresh&&!uncertain?cards.filter(a=>a.kind==='send_doc'&&steps.some(s=>s.id===a.id&&s.status==='pending'))
        .map(a=>({...a,auto:false,...(a.dependsOn?{paymentConfirmed:true}:{}),
          expiresAt:new Date(new Date(source.created_at).getTime()+15*60*1000).toISOString()})):[];
      messages[messages.length-1].workflowContext = {
        turnId:sourceId,steps,resumable,expired:!fresh,queued:steps.some(s=>s.status==='queued'),
        actionIds:[...new Set([...cards.map(a=>a.id),...records.map(r=>r.id)])],
        status:source.status,
        uncertain,
        done:records.some(r=>r.status==='done'),
        failed:records.some(r=>r.status==='failed'),
        stale:records.some(r=>['stale','cancelled','undone'].includes(r.status)),
        pending:records.some(r=>r.status==='pending') || steps.some(s=>s.status==='pending'||s.status==='waiting_payment'),
      };
    }
    return messages;
  };
  const list = async userId => {
    const threadId = await thread(userId);
    const [list, focus] = await Promise.all([rows(userId, threadId), memory.visibleFocus(userId, threadId)]);
    const history = { threadId, focus, messages: list.flatMap(r => [
      { id: r.id, role: 'user', text: r.question, ...(r.result?.heard ? { heard: r.result.heard } : {}), note: r.channel === 'alice' ? 'Запрос с колонки Алиса' : undefined },
      { id: `reply_${r.id}`, role: 'assistant', ...(r.channel==='app'&&r.status==='done'&&Date.now()-new Date(r.created_at).getTime()<30*86400000?{rating:r.feedback||null}:{}), ...(r.result?.reportContext?{reportContext:r.result.reportContext}:{}), text: r.result?.reply || (r.status === 'running' ? `Задача выполняется: ${r.step || 'обработка запроса'}` : 'Запрос прервался. Проверьте журнал действий перед повтором.'),
        actions: (r.result?.actions || []).map(a => ({ ...a, auto: false })), workflow: { id: r.id, status: r.status, step: r.step, plan: r.plan }, error: r.status === 'failed' },
    ]) };
    const ids = history.messages.flatMap(m => (m.actions || []).map(a => a.id));
    if (!ids.length) return history;
    // Запрашиваем именно карточки видимых сообщений. В общем журнале только
    // 100 последних действий, и квитанция может оказаться за его пределами.
    const ledger = new Map();
    let pending = ids;
    while (pending.length) {
      const entries = await actionStore.list(userId,pending);
      for (const entry of entries) ledger.set(entry.id,entry);
      pending = entries.map(e=>e.result?.replacement?.id).filter(id=>id && !ledger.has(id));
    }
    for (const entry of ledger.values()) if (entry.result?.receiptId) ids.push(entry.result.receiptId);
    const clientLedger = await clientActions.forHistory(userId,ids);
    for (const message of history.messages) for (const action of message.actions || []) {
      const client = clientLedger.get(action.id);
      if (client) {
        if (client.kind === 'contract_form') Object.assign(action,{state:client.status==='done'?'saved':'failed',result:client.result?.text || 'Операция уже начата. Проверьте результат.',saved:client.status==='done'?client.result:undefined});
        else if(client.status==='cancelled' && client.kind==='send_doc')Object.assign(action,{state:'cancelled'});
        else if(client.status==='running' && client.kind==='send_doc' && Date.now()-new Date(client.updated_at).getTime()<120000)
          Object.assign(action,{state:'busy'});
        else Object.assign(action,{state:client.status==='done'?'done':'error',...(client.kind==='send_doc'?{needsReview:client.status!=='done',queued:!!client.result?.queued}:{}),result:client.result?.text || 'Операция уже начата. Проверьте результат.'});
      }
      let entry = ledger.get(action.id);
      const seen=new Set();
      while(entry?.result?.replacement && !seen.has(action.id)){
        seen.add(action.id);
        Object.assign(action,entry.result.replacement);
        entry=ledger.get(action.id);
      }
      if (!entry) continue;
      if (entry.status==='done' && entry.tool==='create_payment' && entry.result?.receiptId) {
        const id=entry.result.receiptId;
        Object.assign(action,paymentReceiptState(id,clientLedger.get(id)));
      }
      if (entry.status === 'done') Object.assign(action, { state: 'done', result: entry.result?.text, queued:!!entry.result?.queued, undoable: entry.result?.undoable });
      else if (entry.status === 'undone') Object.assign(action, { state: 'undone', undoResult: entry.undo_result?.text, undoable: false });
      else if (['failed','stale','uncertain','cancelled'].includes(entry.status)) Object.assign(action, { state: 'error', result: entry.result?.text || 'Действие недоступно. Проверьте журнал операций.', undoable: false });
    }
    return history;
  };
  const run = async (args, execute, persist) => {
    await ready();
    const id = String(args.requestId || randomUUID()).slice(0, 120);
    const inputHash = hash({ ...(args.quickView ? {quickView:args.quickView,dayFilter:args.dayFilter||null} : {}), ...(args.screen?{screen:args.screen}:{}), text: args.text || '', image: args.image || null, images: args.images || null, audio: args.audio || null, mode: args.mode || 'confirm', channel: args.channel || 'app', ...(args.channel === 'accounting_audit' ? { auditScope: args.auditScope || null } : {}), ...(args.auditReportId ? { auditReportId: args.auditReportId } : {}) });
    {
      await pool.query("UPDATE ai_turns SET status='failed',step='Нужна проверка результата' WHERE user_id=$1 AND status='running' AND updated_at<NOW()-INTERVAL '10 minutes'",[args.userId]);
      const previous = (await pool.query('SELECT * FROM ai_turns WHERE user_id=$1 AND id=$2', [args.userId,id])).rows[0];
      if (previous) {
        if (previous.input_hash !== inputHash) throw Object.assign(new Error('Этот запрос уже использован с другими данными.'), { status: 409, code: 'AI_REQUEST_CONFLICT' });
        if (previous.status === 'done') {
          const active = await thread(args.userId);
          return { ...privateDraft.restore(args.userId,previous.thread_id,id,previous.result), replayed: true, ...(active === previous.thread_id ? { focus: await memory.visibleFocus(args.userId, active) } : {}) };
        }
        throw Object.assign(new Error('Предыдущий запуск прервался или ещё выполняется. Проверьте журнал действий перед повтором.'), { status: 409, code: 'AI_REQUEST_UNCERTAIN' });
      }
      let threadId = await thread(args.userId);
      const claim = await pool.connect();
      try {
        await claim.query('BEGIN');
        threadId = (await claim.query('SELECT id FROM ai_threads WHERE user_id=$1 FOR UPDATE',[args.userId])).rows[0].id;
        await claim.query(`INSERT INTO ai_turns(user_id,id,thread_id,input_hash,question,channel,status) VALUES($1,$2,$3,$4,$5,$6,'running')`, [args.userId,id,threadId,inputHash,privateDraft.maskText(String(args.text || (args.audio ? '(Голосовое сообщение)' : args.image || args.images?.length ? '(Фотография)' : '')).slice(0,4000)),args.channel || 'app']);
        await claim.query('COMMIT');
      } catch (e) { await claim.query('ROLLBACK'); if (e.code === '23505') throw Object.assign(new Error('Предыдущий запрос ещё выполняется. Дождитесь ответа.'), { status: 409, code: 'AI_BUSY' }); throw e; }
      finally { claim.release(); }
      const past = args.channel==='excel_mapping' ? [] : await history(args.userId,threadId);
      try {
        const media = args.images?.length ? args.images : args.image ? [args.image] : [];
        const deadline = AbortSignal.timeout(180000);
        const result = await turnContext.run({ id, userId: args.userId, threadId, mediaHash: media.length ? hash(media) : null }, () => execute({ ...args, signal: args.signal ? AbortSignal.any([args.signal,deadline]) : deadline,
          // Старые клиенты передают локальную историю. Новые используют общую.
          history: args.sharedHistory ? past : (args.history || []),
          previousTurn: args.sharedHistory ? past.at(-1)?.previousTurn : undefined,
          previousReview: args.sharedHistory ? past.at(-1)?.reviewContext : undefined,
          onStep: step => { args.onStep?.(step); void pool.query("UPDATE ai_turns SET step=$3,updated_at=NOW() WHERE user_id=$1 AND id=$2 AND status='running'", [args.userId,id,String(step).slice(0,200)]).catch(() => {}); },
        }));
        const out = { ...result, requestId: id, threadId };
        // Списание и готовый ответ фиксируются вместе. Не держим транзакцию
        // во время генерации и не списываем повторно при потере связи.
        const db = await pool.connect();
        try {
          await db.query('BEGIN');
          const saved = await db.query(
            "UPDATE ai_turns SET status='done',result=$3,step=$4,updated_at=NOW() WHERE user_id=$1 AND id=$2 AND status='running'",
            [args.userId,id,JSON.stringify(privateDraft.remember(args.userId,threadId,id,out)),
             ({verified_report:'Отчёт получен',partial:'Частичный результат',service_unavailable:'Сервис ответов недоступен'})[out.responseOutcome] || 'Завершено']);
          if (saved.rowCount !== 1) throw Object.assign(new Error('Запрос уже завершён.'), {status:409});
          if (persist) await persist(db);
          await db.query('COMMIT');
        } catch (e) {
          await db.query('ROLLBACK');
          throw e;
        } finally { db.release(); }
        return { ...out, focus: await memory.visibleFocus(args.userId, threadId).catch(()=>null) };
      } catch (e) {
        if(e.code==='AI_LIMIT'){
          await pool.query("DELETE FROM ai_turns WHERE user_id=$1 AND id=$2 AND status='running'",[args.userId,id]);
          throw e;
        }
        await pool.query("UPDATE ai_turns SET status='failed',step='Нужна проверка результата',updated_at=NOW() WHERE user_id=$1 AND id=$2", [args.userId,id]).catch(() => {});
        throw e;
      }
    }
  };
  const clear = async (userId, archive = false) => {
    await ready();
    const db = await pool.connect();
    let previousThread;
    try {
      await db.query('BEGIN');
      previousThread = (await db.query('SELECT id FROM ai_threads WHERE user_id=$1 FOR UPDATE',[userId])).rows[0]?.id;
      if ((await db.query("SELECT id FROM ai_turns WHERE user_id=$1 AND status='running'",[userId])).rowCount) throw new Error('Дождитесь завершения запроса.');
      if (!archive) await db.query('DELETE FROM ai_turns WHERE user_id=$1',[userId]);
      await db.query('UPDATE ai_threads SET id=$2,updated_at=NOW() WHERE user_id=$1',[userId,randomUUID()]);
      await db.query('COMMIT');
    } catch (e) { await db.query('ROLLBACK'); throw e; }
    finally { db.release(); }
    // Память разговора привязана к ветке: новая ветка и так начинается с нуля, старую убираем
    privateDraft.clear(userId);
    if (!previousThread) return;
    await memory.clear(userId, previousThread).catch(e => console.warn('AI: память разговора не очищена:', e.message));
  };
  const setPlan = async (userId, steps) => {
    const current = turnContext.getStore();
    if (!current || current.userId !== userId) throw new Error('Нет активной задачи.');
    if (!Array.isArray(steps) || !steps.length || steps.length > 10) throw new Error('План должен содержать от 1 до 10 шагов.');
    const plan = steps.map(s => ({ title: String(s.title || '').slice(0,180), status: ['pending','done','blocked'].includes(s.status) ? s.status : 'pending' }));
    if (plan.some(s => !s.title)) throw new Error('У каждого шага должно быть название.');
    await ready();
    await pool.query('UPDATE ai_turns SET plan=$3,updated_at=NOW() WHERE user_id=$1 AND id=$2',[userId,current.id,JSON.stringify(plan)]);
    return { plan, note: 'План сохранён. Отметка шага не доказывает проведение операции; результат записи проверяется по журналу действий.' };
  };
  const task = async (userId, id) => {
    await ready();
    const row = (await pool.query(`SELECT id,question,status,step,plan,result FROM ai_turns WHERE user_id=$1
      AND ($2::text IS NULL OR id=$2) AND id<>$3 AND channel<>'excel_mapping' AND result->>'watchlistRequest' IS DISTINCT FROM 'true'
      ORDER BY created_at DESC LIMIT 1`,[userId,id || null,turnContext.getStore()?.id || ''])).rows[0];
    if (!row) return { found: false };
    const actions = (await pool.query(`SELECT id,status,result,payload->>'summary' AS summary FROM ai_actions WHERE user_id=$1 AND payload->>'turnId'=$2 ORDER BY created_at`,[userId,row.id])).rows;
    return { ...row, actions, note: 'Выполненные действия не повторять. executing, undoing, uncertain требуют проверки записи, а не повторного выполнения. Продолжать только невыполненные шаги по просьбе владельца.' };
  };
  return { ready, thread, history, list, run, clear, setPlan, task };
};
module.exports = { createConversations, turnContext };
