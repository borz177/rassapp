// Узкий маршрут исторического порога. Не угадывает смысл «бюджета» и период.
const { wordsToDigits } = require('./ruNumbers');
const choices = { 'Деньги на счетах':'cash', 'Долг клиентов':'debt', 'Получено от клиентов':'collected' };
function thresholdIntent(text, task) {
  const clean = String(text || '').replace(/\s*\[[^\]\r\n]+\]\s*$/u,'').trim();
  if (task?.name === 'balance_threshold_pending' && Object.hasOwn(choices, clean) && Number.isFinite(task.args?.threshold)) {
    return { ...task.args, metric:choices[clean] };
  }
  if (!/^когда\s/iu.test(clean) || !/(?:собрал|достиг|накоп|превыс|стал)/iu.test(clean)) return null;
  const account = clean.match(/\s+по\s+сч[её]ту\s+[«"]?(.+?)[»"]?[?.!]*$/iu);
  const source = account ? clean.slice(0, account.index) : clean;
  // Даты, месяцы и несколько сумм оставляем инструментам с явными параметрами.
  const converted = wordsToDigits(source.replace(/(\p{L})(\d)|(\d)(\p{L})/gu, '$1$3 $2$4'));
  const numbers = [...converted.matchAll(/\d[\d \u00a0]*(?:[.,]\d+)?(?:\s*(?:млн|миллион[а-яё]*|тыс\.?|тысяч[а-яё]*|к)(?!\p{L}))?/giu)];
  if (numbers.length !== 1 || /январ|феврал|март|апрел|ма[йяе]|июн|июл|август|сентябр|октябр|ноябр|декабр|прошл|месяц|год|недел/iu.test(source)) return null;
  const token = numbers[0][0];
  const threshold = Number(token.replace(/[^\d.,]/g,'').replace(',','.')) * (/млн|миллион/iu.test(token) ? 1e6 : /тыс|тысяч|к/iu.test(token) ? 1e3 : 1);
  if (!(threshold > 0 && threshold <= 1e15)) return null;
  const metric = /долг|задолж/iu.test(source) ? 'debt' : /получен|поступлен|собран.*плат|собрал.*клиент/iu.test(source) ? 'collected' : /деньг|остаток.*счет|остаток.*счёт/iu.test(source) ? 'cash' : /бюджет/iu.test(source) ? null : undefined;
  if (metric === undefined) return null;
  return { metric, threshold, ...(account ? {account:account[1].trim().replace(/[»"?.!]+$/u,'')} : {}) };
}
module.exports = {thresholdIntent, thresholdChoices:Object.keys(choices)};
