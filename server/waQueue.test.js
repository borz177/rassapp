const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { Pool } = require('pg');
const { createWaQueue } = require('./waQueue');
const { WA_DAY_SQL, waClock, reminderDue } = require('./waDates');
const { buildReminderPlans } = require('./waReminderPlan');

// Никаких .env и production: только отдельная схема локального PostgreSQL.
const connectionString = process.env.WA_QUEUE_TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5434/finuchet';
const target = new URL(connectionString);
assert(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname), 'WhatsApp tests require a local database');
const schema = `wa_test_${process.pid}_${crypto.randomBytes(5).toString('hex')}`;
let admin, pool, service, transportFactory, calls, state, sentBodies, loseAck, inspectSend;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const baseSettings = { enabled: true, provider: 'builtin' };
const queues = [];
function queue(overrides = {}) {
  const q = createWaQueue({ pool, resolveSettings: async () => baseSettings,
    prepare: async () => ({ createdAt: '2020-01-01' }), deliver: async () => 'TEST-ACK', paceMs: () => 0, ...overrides });
  queues.push(q); return q;
}
const add = (q, userId = 'owner', options = {}) => q.enqueue({ userId, provider: 'builtin', kind: 'text', phone: '79000000000', payload: { message: crypto.randomUUID() }, ...options });
const status = async id => (await pool.query('SELECT * FROM wa_outbox WHERE id=$1', [id])).rows[0];
const counts = async id => (await pool.query(`SELECT * FROM wa_daily WHERE user_id=$1 AND day=${WA_DAY_SQL}`, [id])).rows[0];

before(async () => {
  admin = new Pool({ connectionString });
  await admin.query(`CREATE SCHEMA ${schema}`);
  pool = new Pool({ connectionString, options: `-c search_path=${schema}`, max: 14 });
  await pool.query(`CREATE TABLE data_items (id TEXT,user_id TEXT,type TEXT,data JSONB,updated_at TIMESTAMPTZ DEFAULT NOW(),PRIMARY KEY(id,user_id))`);
  await pool.query(`CREATE TABLE users (id TEXT PRIMARY KEY,whatsapp_settings JSONB)`);
  await queue().ensure();
  service = http.createServer(async (req, res) => {
    calls.push(`${req.method} ${req.url}`);
    let body = ''; for await (const chunk of req) body += chunk;
    res.setHeader('content-type', 'application/json');
    const data = body ? JSON.parse(body) : {};
    if (req.url === '/admin/users' && req.method === 'POST') return res.end(JSON.stringify({ data: { id: 'TEST-SESSION' } }));
    if (req.url === '/session/status') return res.end(JSON.stringify({ data: state }));
    if (req.url === '/user/check') return res.end(JSON.stringify({ data: { Users: [{ IsInWhatsapp: true }] } }));
    if (req.url.startsWith('/chat/send/')) {
      sentBodies.push(data);
      if (inspectSend) await inspectSend(data);
      if (loseAck) { req.socket.destroy(); return; }
      return res.end(JSON.stringify({ data: { Id: data.Id || 'TEST-ACK' } }));
    }
    if (req.url === '/chat/presence') return res.end(JSON.stringify({ data: {} }));
    res.statusCode = 404; res.end(JSON.stringify({ error: 'Unexpected test request' }));
  });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  process.env.WA_BUILTIN_URL = `http://127.0.0.1:${service.address().port}`;
  process.env.WA_BUILTIN_ADMIN_TOKEN = 'TEST-ONLY-ADMIN';
  process.env.WA_TOKEN_KEY = 'TEST-ONLY-ENCRYPTION';
  transportFactory = require('./waTransport').createWaTransport;
  await transportFactory(pool).ensureTable();
});
beforeEach(async () => {
  for (const q of queues) await q.stop();
  queues.length = 0;
  await pool.query('TRUNCATE wa_outbox,wa_sender_state,wa_daily,wa_builtin,data_items,users');
  calls = []; sentBodies = [];
  loseAck = false;
  inspectSend = null;
  state = { LoggedIn: true, Connected: true, Jid: '79000000000:1@s.whatsapp.net' };
});
after(async () => {
  for (const q of queues) await q.stop();
  await new Promise(resolve => service?.close(resolve));
  await pool?.end();
  if (admin) { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); }
});

test('повторная постановка из двух процессов создаёт ровно одно задание', async () => {
  const first = queue(), second = queue();
  const results = await Promise.all([add(first, 'owner', { operationKey: 'same-action' }), add(second, 'owner', { operationKey: 'same-action' })]);
  assert.equal(results[0].jobId, results[1].jobId);
  assert.equal((await pool.query('SELECT COUNT(*)::int n FROM wa_outbox')).rows[0].n, 1);
});
test('запуск следующего процесса не блокирует рабочую таблицу дневных лимитов', async () => {
  const db = await pool.connect();
  let init;
  try {
    await db.query('BEGIN'); await db.query('LOCK TABLE wa_daily IN ROW EXCLUSIVE MODE');
    init = queue().ensure();
    assert.equal(await Promise.race([init.then(() => 'ready'), sleep(500).then(() => 'blocked')]), 'ready');
  } finally { await db.query('ROLLBACK'); db.release(); await init; }
});
test('два процесса не отправляют одновременно с одного номера', async () => {
  let release, entered, simultaneous = 0, peak = 0;
  const started = new Promise(resolve => entered = resolve), block = new Promise(resolve => release = resolve);
  const deliver = async () => { simultaneous++; peak = Math.max(peak, simultaneous); entered(); await block; simultaneous--; return 'ACK'; };
  const first = queue({ deliver }), second = queue({ deliver });
  await add(first); await add(first);
  const work = first.processUser('owner');
  try { await started; await second.processUser('owner'); assert.equal(peak, 1); }
  finally { release(); await work; }
  await second.processUser('owner');
  assert.equal((await counts('owner')).sent, 2);
});
test('разные номера работают параллельно', async () => {
  let n = 0, peak = 0;
  const q = queue({ deliver: async () => { peak = Math.max(peak, ++n); await sleep(20); n--; return 'ACK'; } });
  await add(q, 'a'); await add(q, 'b'); await Promise.all([q.processUser('a'), q.processUser('b')]);
  assert.equal(peak, 2);
});
test('при остатке один лимит 250 не превышается двумя процессами', async () => {
  let delivered = 0; const deliver = async () => { delivered++; return 'ACK'; };
  const first = queue({ deliver }), second = queue({ deliver });
  await first.ensure();
  await pool.query(`INSERT INTO wa_daily(user_id,day,sent) VALUES('owner',${WA_DAY_SQL},249)`);
  const a = await add(first), b = await add(first);
  await Promise.all([first.processUser('owner'), second.processUser('owner')]);
  await first.processUser('owner');
  assert.equal(delivered, 1); assert.equal((await counts('owner')).sent, 250);
  assert.equal((await counts('owner')).reserved, 0);
  assert.deepEqual([(await status(a.jobId)).state, (await status(b.jobId)).state].sort(), ['sent', 'skipped']);
});
test('после неоднозначного таймаута повтор отключён, резерв учитывается в лимите', async () => {
  let delivered = 0;
  const q = queue({ deliver: async () => { delivered++; throw Object.assign(new Error('ACK lost'), { code: 'ECONNABORTED' }); } });
  const a = await add(q, 'owner', { operationKey: 'one-message' }); await q.processUser('owner');
  const again = await add(q, 'owner', { operationKey: 'one-message' }); await q.processUser('owner');
  assert.equal(again.state, 'unknown'); assert(again.duplicate); assert.equal(delivered, 1);
  const day = await counts('owner'); assert.equal(day.uncertain, 1); assert.equal(day.reserved, 0); assert.equal(day.sent, 0);
  assert.equal((await status(a.jobId)).payload, null);
});
test('потерянный процесс в sending не вызывает повторную отправку', async () => {
  let delivered = 0; const q = queue({ deliver: async () => { delivered++; return 'ACK'; } });
  const a = await add(q);
  await pool.query(`INSERT INTO wa_daily(user_id,day,reserved) VALUES('owner',${WA_DAY_SQL},1)`);
  await pool.query(`UPDATE wa_outbox SET state='sending',reserved_day=${WA_DAY_SQL} WHERE id=$1`, [a.jobId]);
  const restarted = queue({ deliver: async () => { delivered++; return 'ACK'; } });
  await restarted.processUser('owner');
  assert.equal(delivered, 0); assert.equal((await status(a.jobId)).state, 'unknown');
  assert.equal((await counts('owner')).uncertain, 1); assert.equal((await counts('owner')).reserved, 0);
});
test('постоянная очередь переживает перезапуск до начала отправки', async () => {
  const initial = queue(); const a = await add(initial); await initial.stop();
  const restarted = queue(); await restarted.processUser('owner'); assert.equal((await status(a.jobId)).state, 'sent');
});
test('неподтверждённое сообщение занимает дневной лимит; 400 освобождает резерв', async () => {
  let delivered = 0; const q = queue({ deliver: async () => { delivered++; throw { response: { status: 400 } }; } });
  await q.ensure(); await pool.query(`INSERT INTO wa_daily(user_id,day,sent) VALUES('owner',${WA_DAY_SQL},249)`);
  const a = await add(q); await q.processUser('owner');
  assert.equal((await status(a.jobId)).state, 'failed'); assert.equal((await counts('owner')).reserved, 0);
  await pool.query(`UPDATE wa_daily SET uncertain=1 WHERE user_id='owner'`);
  const b = await add(q); await q.processUser('owner'); assert.equal((await status(b.jobId)).state, 'skipped'); assert.equal(delivered, 1);
});
test('тексты и документы используют одну постоянную паузу после отправки', async () => {
  const requested = [];
  const q = queue({ paceMs: () => 5000, pause: async ms => requested.push(ms) });
  await add(q); await q.processUser('owner');
  const restarted = queue({ paceMs: () => 5000, pause: async ms => requested.push(ms) });
  await add(restarted, 'owner', { kind: 'document', payload: { fileName: 'test.pdf', base64: 'c3R1Yg==' } });
  await restarted.processUser('owner');
  assert.equal(requested.length, 1); assert(requested[0] > 4500);
});
test('истёкшее сообщение и выключенная интеграция не отправляются', async () => {
  let delivered = 0; const q = queue({ resolveSettings: async () => ({ enabled: false, provider: 'builtin' }), deliver: async () => { delivered++; } });
  const a = await add(q, 'off'), b = await add(q, 'expired', { expiresAt: new Date(Date.now() - 1000) });
  await q.processUser('off'); await q.processUser('expired');
  assert.equal(delivered, 0); assert.equal((await status(a.jobId)).state, 'skipped'); assert.equal((await status(b.jobId)).state, 'skipped');
});
test('ожидающий восстановления номер не блокирует остальные головы очереди', async () => {
  const q = queue({ prepare: async job => job.user_id.startsWith('lost') ? { retry: 'offline' } : { createdAt: '2020-01-01' } });
  for (let i = 0; i < 13; i++) { await add(q, 'lost' + i); await q.processUser('lost' + i); }
  const good = await add(q, 'online'); await q.drain(); await q.stop();
  assert.equal((await status(good.jobId)).state, 'sent');
});
test('отметка напоминания сохраняет параллельную оплату, изменения и чужие договоры', async () => {
  const day = waClock().day;
  const original = { remainingAmount: 12000, notes: 'old', paymentPlan: [{ id: 'plan', amount: 12000 }] };
  await pool.query(`INSERT INTO data_items(id,user_id,type,data) VALUES('sale','owner','sales',$1),('sale','other','sales',$1)`, [original]);
  const q = queue({ deliver: async () => {
    await pool.query(`UPDATE data_items SET data=data || jsonb_build_object('remainingAmount',9000,'notes','new',
      'paymentPlan',(data->'paymentPlan') || '[{"id":"actual-payment","amount":3000,"isPaid":true,"isRealPayment":true}]'::jsonb)
      WHERE user_id='owner'`);
    return 'ACK';
  } });
  await add(q, 'owner', { reminder: { day, refs: [{ saleId: 'sale', paymentId: 'plan' }, { saleId: 'deleted', paymentId: 'plan' }] } });
  await q.processUser('owner');
  const mine = (await pool.query("SELECT data FROM data_items WHERE user_id='owner'")).rows[0].data;
  assert.equal(mine.remainingAmount, 9000); assert.equal(mine.notes, 'new'); assert.equal(mine.paymentPlan.length, 2);
  assert.equal(mine.paymentPlan[0].lastNotificationDay, day);
  assert.equal(mine.paymentPlan[1].lastNotificationDay, undefined);
  assert.deepEqual((await pool.query("SELECT data FROM data_items WHERE user_id='other'")).rows[0].data, original);
});
test('ошибка учёта после HTTP не приводит к повторной доставке', async () => {
  let n = 0;
  const q = queue({ deliver: async () => { n++; return 'ACK'; } });
  const a = await add(q);
  await pool.query(`CREATE FUNCTION reject_wa_finish() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.state='sent' THEN RAISE EXCEPTION 'synthetic write failure'; END IF; RETURN NEW; END $$`);
  await pool.query(`CREATE TRIGGER reject_wa_finish BEFORE UPDATE ON wa_outbox FOR EACH ROW EXECUTE FUNCTION reject_wa_finish()`);
  try { await q.processUser('owner'); assert.equal((await status(a.jobId)).state, 'unknown'); assert.equal(n, 1); }
  finally { await pool.query('DROP TRIGGER reject_wa_finish ON wa_outbox'); await pool.query('DROP FUNCTION reject_wa_finish()'); }
});
test('транспорт: открытие существующей сессии сохраняет ключ и не вызывает logout', async () => {
  await pool.query("INSERT INTO wa_builtin(user_id,token,wuz_id,phone) VALUES('owner','TEST-EXISTING-KEY','existing','79000000000')");
  const t = transportFactory(pool);
  const [a, b] = await Promise.all([t.ensureBuiltinSession('owner'), t.ensureBuiltinSession('owner')]);
  assert.equal(a.token, 'TEST-EXISTING-KEY'); assert.equal(b.token, a.token);
  assert.equal(calls.length, 0);
});
test('транспорт: два параллельных подключения создают одну сессию', async () => {
  const first = transportFactory(pool), second = transportFactory(pool);
  const [a, b] = await Promise.all([first.ensureBuiltinSession('owner'), second.ensureBuiltinSession('owner')]);
  assert.equal(a.token, b.token); assert.equal(calls.filter(c => c === 'POST /admin/users').length, 1);
  assert.equal((await pool.query('SELECT COUNT(*)::int n FROM wa_builtin')).rows[0].n, 1);
});
test('транспорт: пропавшая связь не считается потерей привязки и не удаляет устройство', async () => {
  await pool.query("INSERT INTO wa_builtin(user_id,token,wuz_id,phone) VALUES('owner','TEST-EXISTING-KEY','existing','79000000000')");
  state.Connected = false;
  const t = transportFactory(pool);
  assert.equal(await t.getState('owner', baseSettings), 'reconnecting');
  assert.equal((await t.ensureBuiltinSession('owner')).token, 'TEST-EXISTING-KEY');
  assert(!calls.some(c => /logout|disconnect|DELETE/.test(c)));
});
test('транспорт: оплаченный после постановки договор не получает устаревшее напоминание', async () => {
  await pool.query("INSERT INTO users(id,whatsapp_settings) VALUES('owner',$1)", [baseSettings]);
  await pool.query("INSERT INTO wa_builtin(user_id,token,wuz_id,phone) VALUES('owner','TEST-EXISTING-KEY','existing','79000000000')");
  await pool.query(`INSERT INTO data_items(id,user_id,type,data) VALUES('sale','owner','sales',$1),('client','owner','customers',$2)`, [
    { id: 'sale', customerId: 'client', status: 'ACTIVE', productName: 'Test', paymentPlan: [{ id: 'plan', date: waClock().day, amount: 1000 }, { id: 'paid', date: waClock().day, amount: 1000, isPaid: true, isRealPayment: true }] },
    { id: 'client', name: 'Test', phone: '79000000000' },
  ]);
  const t = transportFactory(pool, { enqueueOnly: true });
  const job = await t.sendText('owner', baseSettings, '79000000000', 'old amount', '', { reminder: { day: waClock().day, customerId: 'client', refs: [{ saleId: 'sale', paymentId: 'plan' }] } });
  t.startQueue();
  try { for (let i = 0; i < 100; i++) { if ((await status(job.jobId)).state !== 'queued') break; await sleep(20); } }
  finally { await t.stopQueue(); }
  assert.equal((await status(job.jobId)).state, 'skipped'); assert.equal(sentBodies.length, 0);
});
test('транспорт: реальный локальный HTTP принимает документ один раз и подтверждает его Id', async () => {
  await pool.query("INSERT INTO users(id,whatsapp_settings) VALUES('owner',$1)", [baseSettings]);
  await pool.query("INSERT INTO wa_builtin(user_id,token,wuz_id,phone,created_at) VALUES('owner','TEST-EXISTING-KEY','existing','79000000000','2020-01-01')");
  const t = transportFactory(pool);
  const first = await t.sendDocument('owner', '79000000000', 'c3R1Yg==', 'test.pdf');
  const again = await t.sendDocument('owner', '79000000000', 'c3R1Yg==', 'test.pdf');
  assert(first.ok && again.ok && again.duplicate);
  assert.equal(sentBodies.length, 1); assert(sentBodies[0].Id);
  assert.equal((await counts('owner')).sent, 1);
  assert(!calls.some(c => /logout|disconnect|DELETE/.test(c)));
});
test('транспорт: потерянный ответ локального HTTP не повторяется после принятия документа', async () => {
  await pool.query("INSERT INTO users(id,whatsapp_settings) VALUES('owner',$1)", [baseSettings]);
  await pool.query("INSERT INTO wa_builtin(user_id,token,wuz_id,phone,created_at) VALUES('owner','TEST-EXISTING-KEY','existing','79000000000','2020-01-01')");
  loseAck = true;
  const t = transportFactory(pool);
  const first = await t.sendDocument('owner', '79000000000', 'c3R1Yg==', 'test.pdf');
  const again = await t.sendDocument('owner', '79000000000', 'c3R1Yg==', 'test.pdf');
  assert(first.unknown && again.unknown); assert.equal(sentBodies.length, 1);
  assert.equal((await counts('owner')).uncertain, 1);
});
test('московский день и догоняющее расписание не зависят от TZ процесса', () => {
  assert.equal(waClock(Date.parse('2026-12-03T21:00:00Z')).day, '2026-12-04');
  assert(reminderDue('10:00', Date.parse('2026-12-04T07:06:00Z')));
  assert(!reminderDue('10:00', Date.parse('2026-12-04T06:59:00Z')));
  assert(reminderDue('10:30', Date.parse('2026-12-04T09:00:00Z')));
  assert(!reminderDue('25:99', Date.now()));
});
test('старые и новые отметки не вызывают повторную рассылку при обновлении', () => {
  const at = Date.parse('2026-12-04T10:00:00+03:00');
  const client = { id: 'client', name: 'Test', phone: '79000000000' };
  const sale = { id: 'sale', customerId: 'client', productName: 'Test', status: 'ACTIVE', paymentPlan: [{ id: 'p', date: '2026-12-04', amount: 1000, lastNotificationDate: '2026-12-03' }] };
  assert.equal(Object.keys(buildReminderPlans([sale], [client], baseSettings, at)).length, 0);
  sale.paymentPlan[0].lastNotificationDay = '2026-12-04';
  assert.equal(Object.keys(buildReminderPlans([sale], [client], baseSettings, at)).length, 0);
  sale.paymentPlan[0].lastNotificationDay = '2026-12-03';
  assert(buildReminderPlans([sale], [client], baseSettings, at).client.hasTrigger);
});
test('плохой номер в автоматической рассылке учитывается один раз за день', async () => {
  const day = waClock().day;
  await pool.query("INSERT INTO users(id,whatsapp_settings) VALUES('owner',$1)", [baseSettings]);
  await pool.query(`INSERT INTO data_items(id,user_id,type,data) VALUES('sale','owner','sales',$1),('client','owner','customers',$2)`, [
    { id: 'sale', customerId: 'client', status: 'ACTIVE', productName: 'Test', paymentPlan: [{ id: 'p', date: day, amount: 1000 }] },
    { id: 'client', name: 'Test', phone: 'bad-number' },
  ]);
  const t = transportFactory(pool, { enqueueOnly: true });
  const options = { operationKey: `auto:${day}:client`, reminder: { day, customerId: 'client', refs: [{ saleId: 'sale', paymentId: 'p' }] } };
  const first = await t.sendText('owner', baseSettings, 'bad-number', 'test', '', options);
  const again = await t.sendText('owner', baseSettings, 'bad-number', 'test', '', options);
  assert(again.duplicate); assert.equal(first.jobId, again.jobId);
  t.startQueue();
  try { for (let i=0;i<100;i++) { if ((await status(first.jobId)).state !== 'queued') break; await sleep(20); } }
  finally { await t.stopQueue(); }
  assert.equal((await counts('owner')).skipped, 1); assert.equal(sentBodies.length, 0);
});
test('ссылка подписи раскрывается только HTTP-сервису и не записывается в очередь',async()=>{
  await pool.query("INSERT INTO users(id,whatsapp_settings)VALUES('owner',$1)",[baseSettings]);
  await pool.query("INSERT INTO wa_builtin(user_id,token,wuz_id,created_at)VALUES('owner','TEST-EXISTING-KEY','existing','2020-01-01')");
  const secret='https://synthetic.test/sign#SECRET-ONLY-FOR-HTTP';let checked=false;
  inspectSend=async body=>{
    const saved=(await pool.query("SELECT payload,state FROM wa_outbox WHERE user_id='owner'")).rows[0];
    assert.equal(body.Body,secret);assert.equal(saved.state,'sending');assert(!JSON.stringify(saved.payload).includes('SECRET'));checked=true;
  };
  const t=transportFactory(pool,{prepareSigning:async(owner,id)=>{assert.equal(owner,'owner');assert.equal(id,'synthetic-request');return {message:secret};}});
  const result=await t.sendText('owner',baseSettings,'79000000000','Договор готов к подписанию.','',{signingRequestId:'synthetic-request'});
  await t.stopQueue();assert.equal(result.ok,true);assert(checked);
});
test('отозванная ссылка подписи не отправляется из сохранённой очереди',async()=>{
  await pool.query("INSERT INTO users(id,whatsapp_settings)VALUES('owner',$1)",[baseSettings]);
  const t=transportFactory(pool,{prepareSigning:async()=>({skip:'Ссылка отозвана'})});
  const result=await t.sendText('owner',baseSettings,'79000000000','Договор готов к подписанию.','',{signingRequestId:'revoked'});
  await t.stopQueue();assert.equal(result.skipped,true);assert.equal(sentBodies.length,0);
});

async function agentDocument(){
  const delivery=require('./ai/contractDelivery');
  const outbox=require('./ai/contractOutbox');
  const ledger=require('./ai/clientActions').createClientActions(pool);
  await ledger.ready();
  await pool.query("INSERT INTO users(id,whatsapp_settings) VALUES('owner',$1)",[baseSettings]);
  await pool.query("INSERT INTO wa_builtin(user_id,token,wuz_id,phone,created_at) VALUES('owner','TEST-EXISTING-KEY','existing','79000000000','2020-01-01')");
  const customer={id:'cust',name:'Тестовый Клиент',phone:'+7 (900) 123-45-67'};
  const sale={id:'sale',customerId:'cust',productName:'Телефон',status:'ACTIVE',totalAmount:1000};
  for(const [type,item] of [['customers',customer],['sales',sale]])
    await pool.query("INSERT INTO data_items(id,user_id,type,data) VALUES($1,'owner',$2,$3)",[item.id,type,item]);
  const action=delivery.card(sale,customer);
  await pool.query("INSERT INTO ai_client_actions(id,user_id,kind,payload,status) VALUES($1,'owner','send_doc',$2,'running')",[action.id,action]);
  const onQueueResult=(job,id)=>outbox.record(pool,job.user_id,id,outbox.outcome(job));
  const options={onQueueResult,allowAgentContract:async owner=>owner==='owner'};
  const dispatch=wa=>outbox.send({pool,wa,userId:'owner',id:action.id,base64:Buffer.from('%PDF-1.4\n%%EOF').toString('base64'),fileName:'Договор.pdf'});
  return {dispatch,options,action,ledger};
}
test('агент отправляет договор на номер из карточки один раз при двух нажатиях, только после подтверждения транспорта',async()=>{
  const {dispatch,options,action,ledger}=await agentDocument();
  const wa=transportFactory(pool,options);
  try{
    const results=await Promise.all([dispatch(wa),dispatch(wa)]);
    assert.ok(results.some(r=>r.ok&&!r.queued),JSON.stringify(results));
    assert.equal(sentBodies.length,1);assert.equal(sentBodies[0].Phone,'79001234567');
    assert.equal(sentBodies[0].FileName,'Договор.pdf');
    assert.match(sentBodies[0].Document,/^data:application\/pdf;base64,/);
    assert.equal((await ledger.claim('owner',action.id)).result.ok,true);
    assert.equal((await dispatch(wa)).ok,true);
    assert.equal(sentBodies.length,1);
  }finally{await wa.stopQueue();}
});
test('агент не отправляет договор при потере сессии WhatsApp',async()=>{
  const {dispatch,options}=await agentDocument();
  state={LoggedIn:false,Connected:false};
  const wa=transportFactory(pool,options);
  try{
    const r=await dispatch(wa);assert.equal(r.ok,false);assert.match(r.text,/Подключите WhatsApp/);
    assert.equal(sentBodies.length,0);
  }finally{await wa.stopQueue();}
});
test('агент не выдаёт потерянный ответ WhatsApp за отправку и не отправляет повторно',async()=>{
  const {dispatch,options}=await agentDocument();
  loseAck=true;
  const wa=transportFactory(pool,options);
  try{
    const first=await dispatch(wa);const repeat=await dispatch(wa);
    assert.equal(first.uncertain,true);assert.equal(repeat.uncertain,true);
    assert.match(first.text,/не подтвердил/);assert.equal(sentBodies.length,1);
  }finally{await wa.stopQueue();}
});
test('очередь повторно сверяет получателя перед отправкой и сообщает об изменении в чат',async()=>{
  const {dispatch,options,ledger,action}=await agentDocument();
  const enqueue=transportFactory(pool,{...options,enqueueOnly:true});
  const worker=transportFactory(pool,options);
  try{
    const first=await dispatch(enqueue);
    assert.equal(first.queued,true);
    await pool.query("UPDATE data_items SET data=jsonb_set(data,'{phone}',to_jsonb('79001112233'::text)) WHERE id='cust'");
    worker.startQueue();
    for(let i=0;i<60 && (await ledger.claim('owner',action.id)).result.queued;i++)await sleep(100);
    const result=(await ledger.claim('owner',action.id)).result;
    assert.equal(result.ok,false);assert.match(result.text,/изменились/);
    assert.equal(sentBodies.length,0);
  }finally{await worker.stopQueue();await enqueue.stopQueue();}
});

test('агент для Green API отправляет именно PDF и требует idMessage',async t=>{
  const {dispatch,options}=await agentDocument();
  const settings={enabled:true,provider:'greenapi',idInstance:'123456',apiTokenInstance:'fake-local'};
  await pool.query("UPDATE users SET whatsapp_settings=$1 WHERE id='owner'",[settings]);
  const axios=require('axios');
  const uploads=[];
  t.mock.method(axios,'get',async()=>({data:{stateInstance:'authorized'}}));
  t.mock.method(axios,'post',async(url,form,opts)=>{
    uploads.push({url,form,opts});
    return {data:{idMessage:'mock-green-accepted'}};
  });
  const wa=transportFactory(pool,options);
  try{
    const result=await dispatch(wa);
    assert.equal(result.ok,true,result.text);assert.equal(uploads.length,1);
    const {url,form,opts}=uploads[0];
    assert.match(url,/\/sendFileByUpload\//);assert.equal(opts.maxRedirects,0);
    assert.equal(form.get('chatId'),'79001234567@c.us');
    assert.equal(form.get('file').type,'application/pdf');
    assert.match(await form.get('file').text(),/^%PDF-/);
  }finally{await wa.stopQueue();}
});
