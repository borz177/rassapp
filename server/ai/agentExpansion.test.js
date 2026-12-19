const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hash } = require('./canonical');
const correction = require('./correctPayment');
const { eveningReport, createEvening } = require('./evening');
const detail = require('./breakdown');
const feedback = require('./answerFeedback');
const { randomUUID } = require('node:crypto');
const day = '2026-12-18';
const loan = {
  id: 's',
  customerId: 'customer',
  productName: 'Телефон',
  accountId: 'a',
  type: 'INSTALLMENT',
  status: 'ACTIVE',
  buyPrice: 80000,
  totalAmount: 100000,
  startDate: day,
  remainingAmount: 90000,
  downPayment: 0,
  paymentPlan: [
    { id: 'plan', date: day, amount: 50000, isRealPayment: false, isPaid: false },
    { id: 'plan2', date: '2026-12-19', amount: 50000, isRealPayment: false, isPaid: false },
    { id: 'p', date: day, amount: 10000, isRealPayment: true, isPaid: true, saleId: 's' },
  ],
};
const data = {
  sales: [loan],
  customers: [{ id: 'customer', name: 'Магомед Тестов', phone: '70000001234' }],
  accounts: [
    { id: 'a', name: 'Касса', type: 'MAIN' },
    { id: 'b', name: 'Склад', type: 'MAIN' },
  ],
  investors: [],
  expenses: [],
  settings: [],
  customerRecords: [],
};
test('Итоги дня · предоплата, старый долг, сумма сверх плана и скидка учитываются отдельно', () => {
  const a = eveningReport(data, day);
  assert.equal(a.plan, 50000);
  assert.equal(a.paid, 10000);
  assert.equal(a.left, 40000);
  assert.equal(a.profit, 2000);
  assert.equal(a.tomorrow, 50000);
  const s = structuredClone(loan);
  s.paymentPlan[0].date = '2026-12-15';
  s.paymentPlan[1].date = day;
  s.paymentPlan.push({ ...s.paymentPlan[2], id: 'prev', date: '2026-12-17', amount: 45000 });
  s.remainingAmount = 45000;
  const b = eveningReport({ ...data, sales: [s] }, day);
  assert.equal(b.plan, 50000);
  assert.equal(b.paid, 5000);
  assert.equal(b.received, 10000);
  s.paymentPlan[3].amount = 60000;
  s.remainingAmount = 30000;
  const c = eveningReport({ ...data, sales: [s] }, day);
  assert.equal(c.plan, 40000);
  assert.equal(c.paid, 10000);
  s.paymentPlan[2].discountAmount = 30000;
  s.remainingAmount = 0;
  s.status = 'COMPLETED';
  const d = eveningReport({ ...data, sales: [s] }, day);
  assert.equal(d.discount, 30000);
  assert.equal(d.left, 0);
});
test('В итогах обещания со сроком сегодня не считаются нарушенными, оплативший клиент уходит из очереди', () => {
  const p = {
    id: 'pr',
    sale_id: 's',
    customer_id: 'customer',
    status: 'active',
    amount: 3000,
    due_date: day,
    created_at: day,
    priorPaymentIds: ['p'],
  };
  const waiting = eveningReport({ ...data, promises: [p] }, day);
  assert.match(waiting.text, /Ждём сегодня/);
  assert.doesNotMatch(waiting.text, /Срок прошёл/);
  const unpaid = eveningReport({ ...data, promises: [{ ...p, due_date: '2026-12-17' }] }, day);
  assert.match(unpaid.text, /Срок прошёл/);
  const paid = eveningReport({ ...data, promises: [{ ...p, priorPaymentIds: [] }] }, day);
  assert.doesNotMatch(paid.text, /Магомед|Ждём сегодня/);
});
test('Исправление не создаёт платёж, блокирует переплату, скидку, неясную единицу и изменение договора', () => {
  const args = {
    paymentId: 'p',
    contractId: 's',
    customerId: 'customer',
    before: 10000,
    amount: 15000,
    version: hash(loan),
  };
  const r = correction.change(loan, args);
  assert.equal(r.updated.remainingAmount, 85000);
  assert.deepEqual(r.updated.paymentPlan.at(-1), { ...loan.paymentPlan.at(-1), amount: 15000 });
  for (const amount of [0, 10000, 100001, NaN, 1.111])
    assert.equal(correction.change(loan, { ...args, amount }).ok, false);
  assert.equal(correction.change(r.updated, args).ok, false);
  const discounted = structuredClone(loan);
  discounted.paymentPlan[2].discountAmount = 100;
  assert.equal(correction.change(discounted, { ...args, version: hash(discounted) }).ok, false);
  assert.equal(correction.intent('Я ошибся, он оплатил 15, а не 10 тысяч').amount, undefined);
  assert.equal(correction.intent('Прими 15000'), null);
  assert.equal(correction.intent('Исправь расход на 15000'), null);
  assert.equal(correction.intent('Исправь платёж на 15 000 ₽').amount, 15000);
});
test('Расшифровка сумм учитывает долю совместного закупа, условия и исходный договор', async () => {
  const split = {
    ...loan,
    funding: [
      { accountId: 'a', amount: 60000 },
      { accountId: 'b', amount: 20000 },
    ],
  };
  const source = { ...data, sales: [split] };
  const db = {
    query: async (sql, [owner, types]) => {
      assert.equal(owner, 'owner');
      assert.match(sql, /user_id=\$1/);
      return { rows: types.flatMap((type) => source[type].map((data) => ({ type, data }))) };
    },
  };
  const review = { day, weekly: false, accountId: 'b', view: 'profit' };
  const query = detail.request('Показать договоры', { at: Date.now() }, review);
  const r = await detail.answer(db, 'owner', query);
  assert.match(r.reply, /500 ₽/);
  assert.match(r.reply, /2\s500 ₽/);
  assert.doesNotMatch(r.reply, /10\s000 ₽/);
  assert.equal(r.actions[1].options[0].ref, 'report-sale:s');
  assert.match((await detail.answer(db, 'owner', { ...query, accountId: 'private' })).reply, /недоступен/);
  const direct = await detail.answer(db, 'owner', detail.request('Почему прибыль 125 000 ₽?', null, null, day));
  assert.match(direct.reply, /не совпадает/);
  assert.match(direct.reply, /2\s000 ₽/);
  assert.equal(detail.request('Переведи по счетам', null, null), null);
  assert.equal(detail.request('Расшифруй сумму', null, null).metric, undefined);
  source.retailSales = [];
  const cash = await detail.answer(db, 'owner', detail.request('Расшифруй остаток в кассе', null, null, day));
  assert.match(cash.reply, /10\s000 ₽/);
  source.accounts[1] = { id: 'b', type: 'INVESTOR', ownerId: 'i', name: 'Второй' };
  source.investors.push({ id: 'i', name: 'Участник', profitPercentage: 60, initialAmount: 100000 });
  const inv = await detail.answer(db, 'owner', detail.request('По инвесторам', { at: Date.now() }, review));
  assert.match(inv.reply, /Участник\s*\|\s*300 ₽/);
  assert.doesNotMatch(inv.reply, /2\s000 ₽/);
});
test('Все разрешённые сценарии оценок проходят на обезличенных примерах', async () => {
  for (const [key, t] of Object.entries(feedback.tests)) assert.equal(await t.run(), true, key);
});

const url = process.env.DATABASE_URL;
const local = url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
test('Расширения агента · изолированная база и синтетические данные', { skip: !local }, async (t) => {
  const { Pool } = require('pg');
  const admin = new Pool({ connectionString: url }),
    schema = 'agent_' + randomUUID().replace(/-/g, '');
  let pool;
  try {
    await admin.query('CREATE SCHEMA ' + schema);
    pool = new Pool({ connectionString: url, options: '-c search_path=' + schema });
    await pool.query(`CREATE TABLE ai_assistant_usage(user_id text,month text,requests int,prompt_tokens bigint,completion_tokens bigint,cost_usd numeric,cached_tokens bigint,PRIMARY KEY(user_id,month));
      CREATE TABLE users(id text PRIMARY KEY,name text,role text,blocked boolean DEFAULT false,
      ai_settings jsonb,ai_consent_at timestamptz DEFAULT NOW(),ai_trial_used int,ai_subscription jsonb,subscription jsonb);
      CREATE TABLE data_items(id text PRIMARY KEY,user_id text,type text,data jsonb,updated_at timestamptz DEFAULT NOW());
      INSERT INTO users(id,name,role,ai_settings) VALUES('owner','Тест','manager','{"eveningDigest":true,"eveningHour":20}'),('other','Другой','manager','{}')`);
    for (const [type, items] of Object.entries(data))
      for (const item of items)
        await pool.query("INSERT INTO data_items(id,user_id,type,data) VALUES($1,'owner',$2,$3)", [
          item.id,
          type,
          item,
        ]);
    const conversations = require('./conversations').createConversations(pool);
    const assistant = require('./assistant').createAssistant({
      pool,
      jwt: require('jsonwebtoken'),
      jwtSecret: 'test',
      port: 0,
    });
    const state = async () => ({ allowedRole: true, consent: true, left: 20, settings:{} });
    const runner = require('./runAssistant').createAssistantRunner({
      pool,
      assistant,
      state,
      conversations,
      subscriptionState: async () => ({ expired: false }),
    });
    const ask = (text) =>
      runner({ userId: 'owner', requestId: randomUUID(), mode: 'auto', sharedHistory: true, text });
    const get = async () => (await pool.query("SELECT data FROM data_items WHERE id='s'")).rows[0].data;
    await t.test('Расписание по Москве · повторный тик не создаёт второе уведомление', async () => {
      const notifications = [];
      const evening = createEvening({
        pool,
        allowed: () => true,
        aiPlans: {},
        aiTrialRequests: 10,
        createNotification: async (...a) => notifications.push(a),
      });
      await evening.tick(new Date(day + 'T16:59Z'));
      assert.equal(notifications.length, 0);
      await Promise.all([evening.tick(new Date(day + 'T17:00Z')), evening.tick(new Date(day + 'T17:00Z'))]);
      await evening.tick(new Date(day + 'T17:01Z'));
      assert.equal(notifications.length, 1);
      assert.doesNotMatch(JSON.stringify(notifications), /₽|Магомед/);
      assert.match(
        (await pool.query("SELECT ai_settings FROM users WHERE id='owner'")).rows[0].ai_settings.eveningReport
          .text,
        /2\s000 ₽/
      );
      assert.match((await ask('Итоги дня')).reply, /Итоги дня/);
    });
    await t.test('Однофамильцы · выбор сохраняется по идентификатору, чужая запись недоступна', async () => {
      const add = (owner, id, name) =>
        pool.query("INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,'customers',$3)", [
          id,
          owner,
          { id, name },
        ]);
      await add('owner', 'extra', 'Магомед Другой');
      await add('other', 'hidden', 'Магомед Закрытый');
      try {
        const history = await ask('Покажи историю платежей Магомеда');
        const selected=history.actions[0].options.find(o=>o.description.includes('Тестов'));
        const payments=await ask(selected.label);
        assert.match(payments.reply,/История оплат/);
        assert.match(payments.reply,/10\s000 ₽/);
        assert.equal(payments.modelUsed,false);
        const pick = await ask('Покажи рассрочки Магомеда');
        const options = pick.actions[0].options;
        assert.equal(options.length, 2);
        assert.doesNotMatch(JSON.stringify(pick), /Закрытый/);
        const label = options.find((o) => o.description.includes('Тестов')).label;
        await pool.query("DELETE FROM data_items WHERE id='extra'");
        assert.match((await ask(label)).reply, /Телефон/);
      } finally {
        await pool.query("DELETE FROM data_items WHERE id IN ('extra','hidden')");
      }
    });
    await t.test('В выбранной карточке запросы ограничены текущим клиентом и договором',async()=>{
      const scope={kind:'sales',id:'s',customerId:'customer'};
      const onScreen=(text,screen=scope,userId='owner')=>runner({userId,requestId:randomUUID(),screen,sharedHistory:true,text});
      const history=await onScreen('История оплат');
      assert.match(history.reply,/10\s000 ₽/);
      assert.equal(history.clientContext.contractId,'s');
      assert.doesNotMatch(JSON.stringify(history.actions),/Выбрать платёж|Подготовь сообщение|Все рассрочки/);
      assert.match((await onScreen('А сколько осталось?')).reply,/90\s000 ₽/);
      assert.match((await onScreen('История оплат',{...scope,customerId:'wrong'})).reply,/недоступна/);
      assert.match((await onScreen('История оплат',scope,'other')).reply,/недоступна/);
      assert.match((await onScreen('Долг Магомеда')).reply,/Сбросить/);
      assert.match((await onScreen('Когда последний раз платил?',{kind:'customers',id:'customer'})).reply,/18\.12\.2026/);
      assert.deepEqual(await get(),loan);
    });
    await t.test('Разговорный запрос, отвлечение на отчёт и возврат к клиенту без записи',async()=>{
      assert.match((await ask('Магомед скок должен?')).reply,/90\s000 ₽/);
      assert.match((await ask('Когда последний раз платил?')).reply,/18\.12\.2026/);
      assert.match((await ask('Что он обещал?')).reply,/обещаний/);
      assert.match((await ask('А просрочка?')).reply,/просроч/i);
      const report=await ask('Как идут дела?');
      assert.ok(report.reviewContext,report.reply);
      assert.match((await ask('А сколько он должен?')).reply,/90\s000 ₽/);
      await ask('Как идут дела?');
      assert.match((await ask('Вернёмся к клиенту, когда последний раз платил?')).reply,/18\.12\.2026/);
      const draft=await ask('Подготовь ему сообщение');
      assert.match(draft.reply,/не отправлено/);
      assert.ok(draft.actions.every(a=>a.kind==='choices'));
      assert.deepEqual(await get(),loan);
    });
    await t.test('Продолжение по клиенту и ручное подтверждение исправления в режиме Авто', async () => {
      const list = await ask('Покажи рассрочки Магомеда');
      assert.match(list.reply, /Телефон/);
      assert.match((await ask('А сколько он уже выплатил?')).reply, /10\s000 ₽/);
      assert.match((await ask('Когда последний раз платил?')).reply, /18\.12\.2026/);
      assert.match((await ask('А что он обещал?')).reply, /обещаний/);
      const draft = await ask('Подготовь ему сообщение');
      assert.match(draft.reply, /не отправлено/);
      assert.ok(draft.actions.every((a) => a.kind === 'choices'));
      assert.equal((await ask('Выбрать платёж')).actions[0].options[0].label, 'Платёж №1');
      assert.match((await ask('Платёж №1')).reply, /Исправь/);
      const preview = await ask('Я ошибся, он оплатил 15 тысяч, а не 10');
      assert.equal(preview.actions[0]?.kind, 'confirm', preview.reply);
      assert.match(preview.reply, /85\s000 ₽/);
      const id = preview.actions[0].id;
      assert.deepEqual(await get(), loan);
      assert.equal((await assistant.confirmAction('other', id)).ok, false);
      const saved = await assistant.confirmAction('owner', id);
      assert.ok(saved.ok, saved.text);
      await assistant.confirmAction('owner', id);
      assert.equal((await get()).remainingAmount, 85000);
      assert.equal((await get()).paymentPlan.length, 3);
    });
    await t.test('После платежа агент берёт его из журнала, устаревшее подтверждение не проходит', async () => {
      const before = await get();
      await conversations.run(
        { userId: 'owner', requestId: randomUUID(), sharedHistory: true, text: 'Оплата' },
        async () => {
          const id = randomUUID();
          await assistant.actionStore.prepare(id, {
            userId: 'owner',
            tool: 'create_payment',
            args: { contractId: 's', amount: before.paymentPlan.at(-1).amount },
          });
          await assistant.actionStore.run('owner', id, async () => {
            await assistant.actionStore.rememberUndo(id, { ref: 'p', userId: 'owner', tool: 'create_payment' });
            return { ok: true };
          });
          return { reply: 'Записано', actions: [{ id, kind: 'done', tool: 'create_payment', ok: true }] };
        }
      );
      const r = await ask('Исправь платёж на 12 000');
      assert.equal(r.actions[0]?.kind, 'confirm', r.reply);
      await pool.query('UPDATE data_items SET data=data||\'{"productName":"обновлено"}\' WHERE id=\'s\'');
      assert.equal((await assistant.confirmAction('owner', r.actions[0].id)).ok, false);
      assert.equal((await get()).remainingAmount, before.remainingAmount);
    });
    await t.test('Одна оценка на ответ, защита чужой ветки, агрегаты и одобрение проверки', async () => {
      const ratings = feedback.createFeedback(pool, conversations);
      const start = await ask('Как идут дела?');
      const second = await ask('Прибыль');
      assert.equal(await ratings.rate('other', start.requestId, 'good'), false);
      assert.equal(await ratings.rate('owner', start.requestId, 'лишний текст'), false);
      for (const v of ['good', 'amount', 'amount'])
        assert.equal(await ratings.rate('owner', start.requestId, v), true);
      assert.equal((await ratings.report()).checks.length, 0);
      assert.equal(await ratings.rate('owner', second.requestId, 'amount'), true);
      assert.equal((await conversations.list('owner')).messages.at(-1).rating, 'amount');
      assert.equal(await ratings.approve('constructor'), false);
      assert.equal(await ratings.approve('money'), true);
      await ratings.replay();
      const report = await ratings.report();
      assert.equal(report.checks[0].passed, true);
      assert.equal(report.checks[0].count, 2);
      assert.doesNotMatch(JSON.stringify(report), /Магомед|owner|Телефон/);
      const details = await ask('Показать договоры');
      assert.match(details.reply, /Телефон|обновлено|Итого/);
      await conversations.clear('owner', true);
      assert.equal(await ratings.rate('owner', second.requestId, 'good'), false);
    });
    await t.test('Дневная сводка использует лимит, предыдущий счёт сохраняется между запросами',async()=>{
      await conversations.clear('owner', true);
      const first=await ask('Сколько было платежей сегодня по счёту Касса?');
      assert.equal(first.modelUsed,false);
      assert.equal(first.workContext.financial.accountId,'a');
      const yesterday=await ask('А селхана?');
      assert.equal(yesterday.modelUsed,false);
      assert.equal(yesterday.workContext.financial.accountId,'a');
      assert.equal(yesterday.workContext.financial.metric,'paymentCount');
      const {mskDay,addDays}=require('./collections');
      assert.equal(yesterday.workContext.financial.to,addDays(mskDay(),-1));
      assert.equal(yesterday.left,19);
    });
    await t.test('Предпочтения требуют подтверждения даже в автоматическом режиме', async () => {
      const current = async () => (await pool.query("SELECT ai_settings FROM users WHERE id='owner'")).rows[0].ai_settings;
      const before = await current();
      const request = await ask('Нет, отвечай короче');
      assert.match(request.reply, /Запомнить/);
      const card = request.actions[0];
      assert.equal(card.tool, 'save_rule');
      assert.equal(card.kind, 'confirm');
      assert.equal((await assistant.confirmAction('other', card.id)).ok, false);
      assert.deepEqual(await current(), before);
      const stale = await ask('Запомни, показывай суммы в таблице');
      assert.equal((await assistant.confirmAction('owner', card.id)).ok, true);
      assert.equal((await assistant.confirmAction('owner', stale.actions[0].id)).ok, false);
      assert.deepEqual((await current()).rules, {short:true});
      const updated = await ask('Дальше показывай суммы в таблице');
      assert.equal((await assistant.confirmAction('owner', updated.actions[0].id)).ok, true);
      assert.deepEqual((await current()).rules, {short:true,tables:true});
    });
    await t.test('Сводка админки разделяет владельцев, беседы, таймауты и отмены', async () => {
      const {dialogueReport} = require('./dialogueQuality');
      await require('./clientActions').createClientActions(pool).ready();
      const before = await dialogueReport(pool);
      const counts = rows => ['total','repeated','corrected','unfinished'].map(k => rows.reduce((a,r)=>a+r[k],0));
      const question = 'Сколько платежей у Магомеда?';
      const insert = (id,minutes,q,actions=[],owner='one',thread='test') => pool.query(`
        INSERT INTO ai_turns (user_id,id,thread_id,input_hash,question,channel,status,result,created_at)
        VALUES ($1,$2,$3,'hash',$4,'app','done',$5,now()-$6*interval '1 minute')`,
        [owner,id,thread,q,{actions},minutes]);
      await pool.query(`INSERT INTO ai_actions(id,user_id,payload,status,expires_at) VALUES
        ('lost','one','{}','pending',now()-interval '10 minutes'),
        ('valid','one','{}','pending',now()+interval '10 minutes'),
        ('done','one','{}','done',now()-interval '10 minutes');
        INSERT INTO ai_client_actions(id,user_id,kind,payload,status) VALUES ('cancel','one','send_doc','{}','cancelled')`);
      await insert('first',60,question,[{id:'lost',kind:'confirm'}]);
      await insert('other',59,question,[],'two');
      await insert('new',59,question,[],'one','different');
      await insert('repeat',58,'СКОЛЬКО  платежей у Магомеда!',[{id:'done',kind:'confirm'}]);
      await insert('correction',57,'Нет, я имел в виду вчера', [{id:'cancel',kind:'send_doc'}]);
      await insert('late',40,question,[{id:'expired',kind:'send_doc'}]);
      await insert('pending',3,'Покажи договоры',[{id:'new',kind:'send_doc'},{id:'valid',kind:'confirm'}]);
      const rows = await dialogueReport(pool);
      assert.deepEqual(counts(rows).map((n,i)=>n-counts(before)[i]),[7,1,1,2]);
      assert.ok(rows.some(r=>r.label==='Платежи' && r.corrected>=1 && r.unfinished>=2));
      assert.doesNotMatch(JSON.stringify(rows),/Магомед|owner|cancel|вчера|different/);
    });
  } finally {
    if (pool) await pool.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  }
});
