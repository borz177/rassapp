const P = require('./policy');
const { importBirthDate } = require('./bulkImport');

function submissionIdentity(body, source) {
  if (body.publishBirthDate !== undefined && typeof body.publishBirthDate !== 'boolean')
    throw P.problem(400, 'Проверьте данные для публикации даты рождения.');
  if (body.syncCustomer !== undefined && typeof body.syncCustomer !== 'boolean')
    throw P.problem(400, 'Проверьте настройку сохранения в базе клиентов.');
  if (body.identity === undefined) {
    if (body.syncCustomer || body.publishBirthDate) throw P.problem(400, 'Проверьте данные клиента перед сохранением.');
    return null; // Совместимость с прежними версиями формы.
  }
  if (!body.identity || typeof body.identity !== 'object' || Array.isArray(body.identity))
    throw P.problem(400, 'Проверьте данные для чёрного списка.');
  const raw = body.identity.birthDate;
  if (typeof raw !== 'string' || raw.length > 32) throw P.problem(400, 'Проверьте дату рождения.');
  const name = P.fullName(body.identity.name), birth = importBirthDate(raw.trim());
  let customerBirthDate = birth.birthDate || '';
  if (body.syncCustomer && birth.birthYear && !birth.birthDate) {
    // Не придумываем день и месяц по одному году и не стираем известную дату.
    if (P.identity({ name: source.name, birthDate: source.birthDate }).birthYear !== birth.birthYear)
      throw P.problem(400, 'Для сохранения в базе клиентов укажите полную дату рождения или очистите поле. Только год можно сохранить в ЧС.');
    customerBirthDate = source.birthDate;
  }
  return { name, birthYear: birth.birthYear, birthDate: birth.birthDate, customerBirthDate };
}

module.exports = { submissionIdentity };
