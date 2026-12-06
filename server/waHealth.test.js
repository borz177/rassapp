const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { startWaHealth } = require('./waHealth');
const { waField } = require('./waTransport');

function fixture() {
  const row = { user_id: 'owner', wuz_id: 'same-device', phone: '79000000000', health_state: 'ok', health_since: new Date(), health_notified_at: null };
  const session = { id: 'same-device', jid: '79000000000:1@s.whatsapp.net', loggedIn: true, connected: true };
  const calls = [], notifications = [], admins = [];
  let available = true, list = [session];
  const pool = { query: async (sql, args) => {
    if (sql.includes('FROM wa_builtin b JOIN users')) return { rows: [{ ...row }] };
    if (sql.startsWith('UPDATE wa_builtin SET health_state')) { if (row.health_state !== args[1]) row.health_since = new Date(); row.health_state = args[1]; return { rows: [] }; }
    if (sql.startsWith('UPDATE wa_builtin SET health_notified_at')) { row.health_notified_at = new Date(); return { rows: [] }; }
    if (sql.startsWith('UPDATE wa_builtin SET health_since')) { row.health_since = new Date(); return { rows: [] }; }
    throw Error('Unexpected query: ' + sql);
  } };
  const monitor = startWaHealth({ pool, notifyUser: async (id, info) => notifications.push({ id, info }), notifyAdmins: async (title, body) => admins.push({ title, body }),
    waTransport: { builtinAvailable: () => true, getBuiltin: async id => { assert.equal(id, 'owner'); return { token: 'SAME-KEY' }; },
      builtin: { sessions: async () => { if (!available) throw Error('synthetic outage'); return list; }, connect: async token => calls.push(token), updateStatus: async () => ({ ok: true, at: new Date().toISOString() }) } },
  });
  return { row, session, monitor, calls, notifications, admins, offline: () => available = false, online: () => available = true, missing: () => list = [] };
}
test('здоровая сессия не переподключается и не меняет устройство', async () => {
  const f = fixture(); try { await f.monitor.check(); await f.monitor.check(); assert.deepEqual(f.calls, []); assert.equal(f.notifications.length, 0); assert.equal(f.row.health_state, 'ok'); } finally { f.monitor.stop(); }
});
test('потеря сокета при сохранённой привязке восстанавливается с тем же ключом', async () => {
  const f = fixture(); try {
    f.session.connected = false; await f.monitor.check(); assert.deepEqual(f.calls, ['SAME-KEY']); assert.equal(f.row.health_state, 'reconnecting');
    f.session.connected = true; await f.monitor.check(); assert.equal(f.row.health_state, 'ok'); assert.equal(f.notifications.length, 0);
  } finally { f.monitor.stop(); }
});
test('длительный обрыв не выдаётся за удалённую привязку и не пересоздаёт сессию', async () => {
  const f = fixture(); try {
    f.session.connected = false; await f.monitor.check(); await f.monitor.check(); await f.monitor.check();
    assert.deepEqual(f.calls, ['SAME-KEY']); assert.equal(f.notifications.length, 1); assert.equal(f.notifications[0].info.linked, true);
  } finally { f.monitor.stop(); }
});
test('отсутствующая в сервисе сессия не создаётся заново автоматически', async () => {
  const f = fixture(); try {
    f.missing(); await f.monitor.check(); await f.monitor.check(); assert.deepEqual(f.calls, []); assert.equal(f.notifications.length, 1);
  } finally { f.monitor.stop(); }
});
test('недоступность сервиса вызывает одну тревогу и одно сообщение о восстановлении', async () => {
  const f = fixture(); try {
    f.offline(); await f.monitor.check(); await f.monitor.check(); await f.monitor.check(); assert.equal(f.admins.length, 1);
    f.online(); await f.monitor.check(); assert.equal(f.admins.length, 2); assert.equal(f.calls.length, 0);
  } finally { f.monitor.stop(); }
});
function connectionHelpers(st, qr = null) {
  const text = fs.readFileSync(require.resolve('./index'), 'utf8');
  const source = text.slice(text.indexOf('const ensureBuiltinConnected ='), text.indexOf('const waBuiltinError ='));
  const calls = [];
  const sandbox = { waField, waSleep: async () => {}, waTransport: {
    ensureBuiltinSession: async user => { calls.push(['reuse', user]); return { token: 'SAME-KEY', wuz_id: 'same-device' }; },
    builtin: { status: async token => { assert.equal(token, 'SAME-KEY'); return st; }, connect: async token => calls.push(['connect', token]), qr: async () => ({ QRCode: qr }) },
  }, result: null };
  vm.runInNewContext(source + '\nresult={ensureBuiltinConnected,fetchBuiltinQr,freshBuiltinSession};', sandbox);
  return { ...sandbox.result, calls };
}
test('повторное открытие подключения повторно использует существующую сессию', async () => {
  const h = connectionHelpers({ LoggedIn: true, Connected: true });
  const s = await h.freshBuiltinSession('owner'); await h.ensureBuiltinConnected(s.token);
  assert.equal(s.token, 'SAME-KEY'); assert.deepEqual(h.calls, [['reuse', 'owner']]);
});
test('отсутствующий QR после привязки не разрывает соединение', async () => {
  const h = connectionHelpers({ LoggedIn: true, Connected: true });
  assert.equal(await h.fetchBuiltinQr('SAME-KEY'), null); assert.deepEqual(h.calls, []);
});
test('временный обрыв QR-канала восстанавливает прежнее устройство', async () => {
  const h = connectionHelpers({ LoggedIn: false, Connected: false });
  await h.fetchBuiltinQr('SAME-KEY'); assert(h.calls.every(c => c[0] === 'connect' && c[1] === 'SAME-KEY'));
});
test('тумблер успешных WhatsApp-отправок не скрывает неподтверждённую отправку', async () => {
  const text = fs.readFileSync(require.resolve('./index'), 'utf8');
  const source = text.slice(text.indexOf('const createNotification ='), text.indexOf('// 📣 Рассылки администратора.'));
  const writes = [];
  const settings = { enabled: true, pushEnabled: false, events: { whatsappSent: false } };
  const sandbox = { result: null, console, NOTIFICATION_DEFAULT_SETTINGS: {}, NOTIFICATION_EVENT_TOGGLE_KEYS: { WHATSAPP_SENT: 'whatsappSent' },
    sendPushToUser: async () => { throw Error('Push disabled in fixture'); },
    pool: { query: async (sql, args) => sql.includes('SELECT data FROM data_items') ? { rows: [{ data: { notifications: settings } }] } : (writes.push(args), { rows: [] }) },
  };
  vm.runInNewContext(source + '\nresult=createNotification;', sandbox);
  await sandbox.result('owner','WHATSAPP_SENT','sent','sent'); assert.equal(writes.length,0);
  await sandbox.result('owner','WHATSAPP_SENT','unknown','unknown',{reason:'wa_queue_result'}); assert.equal(writes.length,1);
  settings.enabled=false;
  await sandbox.result('owner','WHATSAPP_SENT','unknown','unknown',{reason:'wa_queue_result'}); assert.equal(writes.length,1);
});
