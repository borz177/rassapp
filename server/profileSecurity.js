const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const fail = (status, msg, code) => Object.assign(new Error(msg), { status, code });
const passwordError = password => {
  if (typeof password !== 'string' || password.length < 8) return 'Используйте не менее 8 символов.';
  if (Buffer.byteLength(password, 'utf8') > 72) return 'Пароль слишком длинный. Сократите его.';
  if (/^\d+$/.test(password) || /^(.)\1+$/u.test(password)) return 'Добавьте в пароль разные буквы и цифры.';
  return null;
};

async function ensureProfileSecurityTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS profile_password_codes (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    challenge_id TEXT NOT NULL,
    email TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    sent_at TIMESTAMPTZ NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  )`);
}

function createProfileHandlers({ pool, sendEmail, secret, emailReady = () => true, now = () => Date.now() }) {
  if (!secret) throw new Error('Profile security requires a signing secret');
  const digest = (userId, challengeId, code) => crypto.createHmac('sha256', secret)
    .update(JSON.stringify([userId, challengeId, code])).digest('hex');
  const withTransaction = async fn => {
    const client = await pool.connect();
    try { await client.query('BEGIN'); const result = await fn(client); await client.query('COMMIT'); return result; }
    catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
    finally { client.release(); }
  };
  const actor = async (client, id) => {
    if (!id) throw fail(401, 'Войдите в аккаунт заново.');
    const row = (await client.query('SELECT id,email,password,blocked FROM users WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!row) throw fail(401, 'Войдите в аккаунт заново.');
    if (row.blocked) throw fail(403, 'Аккаунт заблокирован.');
    return row;
  };
  const route = fn => async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { const result = await fn(req); res.status(result.status || 200).json(result.body); }
    catch (e) {
      if (!e.status) console.error('Profile security:', e.message);
      res.status(e.status || 500).json({ code: e.code, msg: e.status ? e.message : 'Не удалось выполнить действие. Попробуйте ещё раз.' });
    }
  };
  return {
    update: route(async req => {
      const { name, phone } = req.body || {};
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 160
        || typeof phone !== 'string' || phone.trim().length > 40
        || (phone.trim() && (!/^[+\d\s()\-]+$/.test(phone) || phone.replace(/\D/g, '').length < 10 || phone.replace(/\D/g, '').length > 15))) {
        throw fail(400, 'Проверьте имя и телефон.');
      }
      if (Object.keys(req.body).some(key => !['name', 'phone'].includes(key))) throw fail(400, 'Можно изменить только имя и телефон.');
      return withTransaction(async client => {
        await actor(client, req.user?.id);
        const row = (await client.query('UPDATE users SET name=$2,phone=$3,updated_at=NOW() WHERE id=$1 RETURNING id,name,phone', [req.user.id, name.trim(), phone.trim() || null])).rows[0];
        return { body: { ...row, phone: row.phone || '' } };
      });
    }),
    sendCode: route(async req => {
      if (!emailReady()) throw fail(503, 'Отправка писем временно недоступна. Попробуйте позже.');
      const code = String(crypto.randomInt(100000, 1000000)), challengeId = crypto.randomUUID();
      const issued = await withTransaction(async client => {
        const user = await actor(client, req.user?.id);
        if (!user.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email)) throw fail(400, 'У аккаунта не указана почта. Обратитесь в поддержку.');
        const previous = (await client.query('SELECT sent_at FROM profile_password_codes WHERE user_id=$1', [user.id])).rows[0];
        const retryAt = previous ? new Date(previous.sent_at).getTime() + RESEND_MS : 0;
        if (retryAt > now()) return { status: 429, body: { msg: 'Повторный код можно запросить через минуту.', retryAt: new Date(retryAt).toISOString() } };
        const sentAt = new Date(now()), expiresAt = new Date(now() + CODE_TTL_MS);
        await client.query(`INSERT INTO profile_password_codes(user_id,challenge_id,email,code_hash,expires_at,sent_at,attempts)
          VALUES($1,$2,$3,$4,$5,$6,0) ON CONFLICT(user_id) DO UPDATE SET challenge_id=$2,email=$3,code_hash=$4,expires_at=$5,sent_at=$6,attempts=0`,
        [user.id, challengeId, user.email, digest(user.id, challengeId, code), expiresAt, sentAt]);
        return { email: user.email, body: { expiresAt: expiresAt.toISOString(), retryAt: new Date(sentAt.getTime() + RESEND_MS).toISOString() } };
      });
      if (issued.status) return issued;
      let sent = false;
      try {
        sent = await sendEmail(issued.email, 'Код смены пароля — FinUchet',
          `Код для смены пароля: ${code}. Действует 10 минут. Никому не сообщайте код. Если вы не запрашивали смену пароля, не вводите его.`,
          `<div style="font-family:Arial,sans-serif;max-width:440px;margin:auto;padding:28px;color:#0f172a"><h2>Смена пароля</h2><p>Введите код в профиле FinUchet:</p><p style="font-size:32px;font-weight:700;letter-spacing:6px;padding:20px;background:#f1f5f9;border-radius:12px">${code}</p><p>Код действует 10 минут. Никому не сообщайте его.</p><p style="color:#64748b">Если вы не запрашивали смену пароля, проигнорируйте письмо.</p></div>`);
      } catch { /* SMTP error is reported without exposing delivery internals. */ }
      if (!sent) {
        await pool.query('DELETE FROM profile_password_codes WHERE user_id=$1 AND challenge_id=$2', [req.user.id, challengeId]);
        throw fail(502, 'Не удалось отправить код. Попробуйте ещё раз.');
      }
      return { body: issued.body };
    }),
    changePassword: route(async req => {
      const { code, newPassword, currentPassword } = req.body || {};
      const problem = passwordError(newPassword);
      if (problem) throw fail(400, problem, 'WEAK_PASSWORD');
      // Старые сборки могут отправлять текущий пароль; новый интерфейс использует код.
      const legacy = code === undefined && typeof currentPassword === 'string';
      if (!legacy && (typeof code !== 'string' || !/^\d{6}$/.test(code))) throw fail(400, 'Введите шесть цифр из письма.', 'INVALID_CODE');
      return withTransaction(async client => {
        const user = await actor(client, req.user?.id);
        if (legacy) {
          if (Buffer.byteLength(currentPassword, 'utf8') > 72 || !await bcrypt.compare(currentPassword, user.password)) throw fail(400, 'Неверный текущий пароль.', 'WRONG_CURRENT_PASSWORD');
        } else {
          const record = (await client.query('SELECT * FROM profile_password_codes WHERE user_id=$1 FOR UPDATE', [user.id])).rows[0];
          if (!record) throw fail(400, 'Сначала запросите код на почту.', 'CODE_REQUIRED');
          if (record.email !== user.email || new Date(record.expires_at).getTime() <= now()) throw fail(400, 'Срок действия кода вышел. Запросите новый.', 'CODE_EXPIRED');
          if (record.attempts >= MAX_ATTEMPTS) throw fail(429, 'Попытки закончились. Запросите новый код.', 'CODE_LOCKED');
          const actual = Buffer.from(digest(user.id, record.challenge_id, code), 'hex'), expected = Buffer.from(record.code_hash, 'hex');
          if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
            await client.query('UPDATE profile_password_codes SET attempts=attempts+1 WHERE user_id=$1', [user.id]);
            // Не бросаем исключение: счётчик неверных попыток должен сохраниться.
            return { status: 400, body: { code: 'INVALID_CODE', msg: 'Код не подходит. Проверьте письмо.' } };
          }
        }
        const hashed = await bcrypt.hash(newPassword, 10);
        await client.query('UPDATE users SET password=$2,updated_at=NOW() WHERE id=$1', [user.id, hashed]);
        await client.query('DELETE FROM profile_password_codes WHERE user_id=$1', [user.id]);
        return { body: { success: true } };
      });
    }),
  };
}

// Старый общий endpoint управления пользователями не должен обходить проверку почты.
function guardSelfCredentials(req, res, next) {
  const { action, userData } = req.body || {};
  if (action === 'update' && userData?.id === req.user?.id
    && (userData.email !== undefined || userData.password !== undefined)) {
    return res.status(400).json({ msg: 'Для смены пароля используйте раздел «Мой профиль». Почту аккаунта изменить нельзя.' });
  }
  next();
}

module.exports = { createProfileHandlers, ensureProfileSecurityTable, passwordError, guardSelfCredentials };
