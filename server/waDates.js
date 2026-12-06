// Единые календарные сутки рассылки и лимита, независимо от TZ Node и PostgreSQL.
const WA_TIME_ZONE = 'Europe/Moscow';
const WA_DAY_SQL = "(NOW() AT TIME ZONE 'Europe/Moscow')::date";
const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: WA_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function waClock(at = Date.now()) {
  const parts = Object.fromEntries(formatter.formatToParts(new Date(at)).map(p => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}
function reminderDue(time, at = Date.now()) {
  const match = /^(\d{2}):(\d{2})$/.exec(time || '10:00');
  if (!match || +match[1] > 23 || +match[2] > 59) return false;
  return waClock(at).minutes >= +match[1] * 60 + +match[2];
}
const endOfWaDay = day => new Date(`${day}T23:59:59.999+03:00`);
module.exports = { WA_DAY_SQL, WA_TIME_ZONE, waClock, reminderDue, endOfWaDay };
