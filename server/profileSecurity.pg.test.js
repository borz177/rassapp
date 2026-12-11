const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const { createProfileHandlers, ensureProfileSecurityTable } = require('./profileSecurity');
const connectionString = process.env.PROFILE_TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5434/finuchet';
assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(connectionString).hostname), 'Only a local synthetic database is allowed');
let admin, pool, schema, handlers, time, mailOK, mailReady, mails, hash;
const password = 'New-safe-2026!';
const finance = { totalAmount: 120000, remainingAmount: 90000, paymentPlan: [{ amount: 10000, isPaid: true }], funding: [{ accountId: 'main', amount: 90000 }] };
before(async () => {
  admin = new Pool({ connectionString }); schema = 'profile_test_' + crypto.randomBytes(8).toString('hex');
  await admin.query(`CREATE SCHEMA ${schema}`);
  pool = new Pool({ connectionString, options: `-c search_path=${schema}`, max: 8 });
  await pool.query(`CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT,password TEXT,blocked BOOLEAN DEFAULT FALSE,name TEXT,phone TEXT,role TEXT,subscription JSONB,updated_at TIMESTAMPTZ DEFAULT NOW());CREATE TABLE data_items(id TEXT PRIMARY KEY,data JSONB)`);
  await ensureProfileSecurityTable(pool); await ensureProfileSecurityTable(pool);
  hash = await bcrypt.hash('Old-safe-2026!', 10);
  handlers = createProfileHandlers({ pool, secret: 'synthetic-only-secret', now: () => time, emailReady: () => mailReady,
    sendEmail: async (email, subject, text, html) => { mails.push({ email, subject, text, html, code: text.match(/\b\d{6}\b/)[0] }); return mailOK; } });
});
after(async () => { if (pool) await pool.end(); if (schema) await admin.query(`DROP SCHEMA ${schema} CASCADE`); if (admin) await admin.end(); });
beforeEach(async () => {
  time = Date.parse('2026-12-10T12:00:00Z'); mailOK = true; mailReady = true; mails = [];
  await pool.query('DELETE FROM profile_password_codes;DELETE FROM users;DELETE FROM data_items');
  for (const id of ['owner', 'other', 'employee']) await pool.query("INSERT INTO users(id,email,password,name,phone,role,subscription) VALUES($1,$2,$3,$4,'79000000000',$5,'{\"plan\":\"BUSINESS\"}')", [id, `${id}@example.test`, hash, id, id === 'employee' ? 'employee' : 'manager']);
  await pool.query('INSERT INTO data_items VALUES($1,$2)', ['financial-sentinel', finance]);
});
afterEach(async () => { assert.deepEqual((await pool.query('SELECT data FROM data_items')).rows, [{ data: finance }]); });
const call = async (action, body = {}, user = { id: 'owner', role: 'manager' }) => {
  const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await handlers[action]({ user, body }, res); return res;
};
const codeRow = async (id = 'owner') => (await pool.query('SELECT * FROM profile_password_codes WHERE user_id=$1', [id])).rows[0];
const userRow = async (id = 'owner') => (await pool.query('SELECT * FROM users WHERE id=$1', [id])).rows[0];
const issue = async () => { const r = await call('sendCode'); assert.equal(r.statusCode, 200); return mails.at(-1).code; };

test('код идёт только на сохранённую почту; в базе HMAC, в ответе нет кода; срок 10 минут', async () => {
  const r = await call('sendCode', { email: 'attacker@example.test', userId: 'other' });
  assert.equal(r.statusCode, 200); assert.equal(mails[0].email, 'owner@example.test');
  assert(!JSON.stringify(r.body).includes(mails[0].code)); const row = await codeRow(); assert.equal(row.code_hash.length, 64); assert(!row.code_hash.includes(mails[0].code));
  assert.equal(new Date(row.expires_at).getTime() - time, 600000); assert.equal(new Date(r.body.retryAt).getTime() - time, 60000); assert.equal(r.headers['Cache-Control'], 'no-store');
});
test('два одновременных запроса кода отправляют одно письмо; повтор доступен через минуту', async () => {
  const results = await Promise.all([call('sendCode'), call('sendCode')]); assert.deepEqual(results.map(r => r.statusCode).sort(), [200, 429]); assert.equal(mails.length, 1);
  time += 60000; assert.equal((await call('sendCode')).statusCode, 200); assert.equal(mails.length, 2);
});
test('код меняет только пароль своего аккаунта; повторно использовать его нельзя', async () => {
  const before = await userRow(), other = await userRow('other'), code = await issue();
  const r = await call('changePassword', { code, newPassword: password, userId: 'other', email: 'other@example.test' }); assert.equal(r.statusCode, 200);
  const after = await userRow(); assert(await bcrypt.compare(password, after.password)); assert(!await bcrypt.compare('Old-safe-2026!', after.password));
  const omit = row => { const { password, updated_at, ...rest } = row; return rest; }; assert.deepEqual(omit(before), omit(after)); assert.deepEqual(await userRow('other'), other); assert(!await codeRow());
  assert.equal((await call('changePassword', { code, newPassword: 'Another-safe-2026!' })).statusCode, 400);
});
test('две одновременные смены с одним кодом: ровно одна проходит', async () => {
  const code = await issue(); const results = await Promise.all([call('changePassword', { code, newPassword: password }), call('changePassword', { code, newPassword: password })]);
  assert.deepEqual(results.map(r => r.statusCode).sort(), [200, 400]);
});
test('неверные коды учитываются атомарно; после пяти попыток правильный код заблокирован', async () => {
  const code = await issue(); const results = await Promise.all(Array.from({ length: 5 }, () => call('changePassword', { code: '000000', newPassword: password })));
  assert(results.every(r => r.statusCode === 400)); assert.equal((await codeRow()).attempts, 5);
  assert.equal((await call('changePassword', { code, newPassword: password })).statusCode, 429); assert.equal((await userRow()).password, hash);
  time += 60000; const replacement = await issue(); assert.equal((await codeRow()).attempts, 0); assert.equal((await call('changePassword', { code: replacement, newPassword: password })).statusCode, 200);
});
test('истёкший код, подмена почты и код другого пользователя отклоняются', async () => {
  let code = await issue(); time += 600000; assert.equal((await call('changePassword', { code, newPassword: password })).body.code, 'CODE_EXPIRED');
  code = await issue(); await pool.query("UPDATE users SET email='changed@example.test' WHERE id='owner'"); assert.equal((await call('changePassword', { code, newPassword: password })).body.code, 'CODE_EXPIRED');
  assert.equal((await call('changePassword', { code, newPassword: password }, { id: 'other' })).body.code, 'CODE_REQUIRED'); assert.equal((await userRow()).password, hash);
});
test('слабый/слишком длинный пароль и неверный формат кода не расходуют правильный код', async () => {
  const code = await issue(); for (const newPassword of ['', null, 17, 'short', '123456789', 'aaaaaaaa', 'a'.repeat(73), 'я'.repeat(37)]) assert.equal((await call('changePassword', { code, newPassword })).statusCode, 400);
  for (const bad of [12, null, [], {}, '12345', 'abcdef', '1234567']) assert.equal((await call('changePassword', { code: bad, newPassword: password })).statusCode, 400);
  assert.equal((await codeRow()).attempts, 0); assert.equal((await userRow()).password, hash);
});
test('без SMTP или при отказе почты успех не возвращается; неотправленный код удалён', async () => {
  mailReady = false; assert.equal((await call('sendCode')).statusCode, 503); assert(!await codeRow()); assert.equal(mails.length, 0);
  mailReady = true; mailOK = false; assert.equal((await call('sendCode')).statusCode, 502); assert(!await codeRow()); assert.equal((await userRow()).password, hash);
});
test('без пользователя и при блокировке нельзя менять профиль/пароль и отправлять код', async () => {
  for (const action of ['update', 'sendCode', 'changePassword']) {
    const body = action === 'update' ? { name: 'Имя', phone: '' } : { code: '123456', newPassword: password };
    assert.equal((await call(action, body, null)).statusCode, 401);
    assert.equal((await call(action, body, {})).statusCode, 401);
  }
  await pool.query("UPDATE users SET blocked=true WHERE id='owner'");
  for (const [action, body] of [['update', { name: 'Имя', phone: '' }], ['sendCode', {}], ['changePassword', { code: '123456', newPassword: password }]]) assert.equal((await call(action, body)).statusCode, 403);
});
test('личные данные: обрезка пробелов, очистка телефона, сотрудник меняет свой профиль', async () => {
  const r = await call('update', { name: '  Новое имя  ', phone: '' }); assert.deepEqual(r.body, { id: 'owner', name: 'Новое имя', phone: '' }); assert.equal((await userRow()).phone, null); assert.equal((await userRow()).password, hash);
  const e = await call('update', { name: 'Сотрудник', phone: '+7 (900) 000-00-11' }, { id: 'employee', role: 'employee', managerId: 'owner' }); assert.equal(e.statusCode, 200); assert.equal((await userRow('employee')).name, 'Сотрудник'); assert.equal((await userRow()).name, 'Новое имя');
});
test('личные данные не позволяют подменить аккаунт/почту/роль/пароль или прислать мусор', async () => {
  for (const body of [{ name: '', phone: '' }, { name: 'а'.repeat(161), phone: '' }, { name: 'Имя', phone: '123' }, { name: 'Имя', phone: 'phone' }, { name: 'Имя', phone: 79000000000 }, ...['email', 'password', 'role', 'id', 'remainingAmount'].map(key => ({ name: 'Имя', phone: '', [key]: 'other' }))]) assert.equal((await call('update', body)).statusCode, 400);
  assert.equal((await userRow()).name, 'owner'); assert.equal((await userRow()).password, hash);
});
test('старые клиенты могут сменить пароль с правильным текущим; неверный отклонён', async () => {
  assert.equal((await call('changePassword', { currentPassword: 'wrong', newPassword: password })).body.code, 'WRONG_CURRENT_PASSWORD'); assert.equal((await userRow()).password, hash);
  assert.equal((await call('changePassword', { currentPassword: 'Old-safe-2026!', newPassword: password })).statusCode, 200); assert(await bcrypt.compare(password, (await userRow()).password));
});
test('ошибка обновления откатывает транзакцию и сохраняет действующий код', async () => {
  const code = await issue(), failingPool = { connect: async () => {
    const client = await pool.connect(); return { release: () => client.release(), query: (sql, args) => { if (sql.startsWith('UPDATE users SET password')) throw Error('Synthetic database outage'); return client.query(sql, args); } };
  } };
  const broken = createProfileHandlers({ pool: failingPool, secret: 'synthetic-only-secret', now: () => time, sendEmail: async () => true });
  const res = { statusCode: 200, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; } };
  await broken.changePassword({ user: { id: 'owner' }, body: { code, newPassword: password } }, res); assert.equal(res.statusCode, 500); assert.equal((await userRow()).password, hash); assert(await codeRow());
});

test('старый общий endpoint не позволяет обойти проверку, но управление сотрудником остаётся', () => {
  const { guardSelfCredentials } = require('./profileSecurity');
  for (const patch of [{ password: 'attacker' }, { email: 'attacker@example.test' }, { password: null }, { email: null }]) {
    let next = false; const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    guardSelfCredentials({ user: { id: 'owner' }, body: { action: 'update', userData: { id: 'owner', ...patch } } }, res, () => { next = true; });
    assert.equal(res.statusCode, 400); assert.equal(next, false);
  }
  for (const body of [{ action: 'update', userData: { id: 'owner', name: 'Имя', phone: '' } }, { action: 'update', userData: { id: 'employee', password: 'New-safe-2026!', email: 'employee@example.test' } }, { action: 'create', userData: { password: 'New-safe-2026!' } }]) {
    let next = false; guardSelfCredentials({ user: { id: 'owner' }, body }, {}, () => { next = true; }); assert(next);
  }
});
