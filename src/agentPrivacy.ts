// Кэш чата не должен становиться второй базой документов.
export function chatCopy<T>(data: T): T {
  return JSON.parse(JSON.stringify(data, (key, value) => {
    if (/passport|address|birthDate|Photo$|^images$|thumbnail/i.test(key)) return undefined;
    if (key === 'image') return value ? 'stripped' : undefined;
    if (value?.kind === 'contract_form' && !value.saved && /passport|address|birthDate|_guarantorPhoto/i.test(JSON.stringify(value.draft)))
      return { ...value, privateExpired: true, auto: false };
    if (typeof value !== 'string' || !/^(text|heard|reply|summary|result|note)$/.test(key)) return value;
    return value.replace(/;\s*(?:паспорт|дата рождения)\s+[^;\n]*(?:;[^\n]*)?/giu,'; личные данные скрыты')
      .replace(/data:image\/[^\s]+/gi,'[фото]')
      .replace(/(?<!\d)\d{2}\s?\d{2}[\s№-]*\d{6}(?!\d)/g,'•••• ••••••')
      .replace(/((?:паспорт[а-я]*|серия|серии|номер паспорта)\D{0,12})(?:\d{6}|\d{2}\s?\d{2})(?!\d)/giu,'$1••••')
      .replace(/(сер(?:ия|ии)\s*[:№-]?\s*••••[,\s]*(?:номер|№)\s*[:№-]?\s*)\d{6}/giu,'$1••••••');
  }));
}

export function clearAgentCache() {
  try {
    for (const key of Object.keys(localStorage))
      if (/^finuchet_ai_(chat|thread)_/.test(key)) localStorage.removeItem(key);
  } catch { /* Хранилище недоступно */ }
}
