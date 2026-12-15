/** Только короткие запросы просмотра из открытой сводки. Остальное получает агент. */
export function myDayDetailsRequest(text: string, people: { id: string; name: string }[]): string[] | null {
  const normalize = (value: string) => value.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е').replace(/[?!.,:]/g, '').replace(/\s+/g, ' ').trim();
  const query = normalize(text);
  if (/^(?:покажи |покажите )?(?:просрочки|просрочку|должников)$/.test(query)
    || /^(?:кто просрочил|у кого просрочка|какие просрочки)$/.test(query)) return [];
  const match = query.match(/^(?:покажи |покажите |какая |какие )?просроч(?:ка|ки|ку)(?: у| по)? (.+)$/)
    || query.match(/^(?:а )?у (.+?) (?:какая |есть )?просроч(?:ка|ки)$/);
  if (!match) return null;
  const words = match[1].split(' ');
  if (words.some(word => word.length < 3)) return null;
  const nameForms = (name: string) => [name,
    /[ая]$/.test(name) ? name.slice(0, -1) + (name.endsWith('я') ? 'и' : 'ы')
      : /[йь]$/.test(name) ? name.slice(0, -1) + 'я' : name + 'а'];
  const matches = people.filter(person => words.every(word => normalize(person.name).split(' ').some(name => nameForms(name).includes(word))));
  return matches.length ? matches.map(person => person.id) : null;
}
