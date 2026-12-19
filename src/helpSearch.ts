import { HELP_ARTICLES, type HelpArticle } from './helpArticles';

export interface HelpMatch {
  article: HelpArticle;
  step: number;
  faq?: number;
}

// Несколько вариантов написания и словоформ для поиска по коротким запросам.
function tokens(value: string): string[] {
  const words = value.toLowerCase().replace(/ё/g, 'е').match(/[а-яa-z0-9]+/g) || [];
  return words.filter(word => !/^(как|где|что|для|мне|в|во|с|на|из|к|по|и|ли|а|у|о|за)$/.test(word))
    .map(word => {
      if (/^(ватс?ап|вотс?ап|вацап|whats|whatsap|whatsapp)/.test(word)) return 'whatsapp';
      if (/^(исправ|измен|поменя|редакт)/.test(word)) return 'измен';
      if (/^(добав|завест|созда)/.test(word)) return 'добав';
      if (/^(подпис|роспис)/.test(word)) return 'подпис';
      if (/^(оплат|платеж)/.test(word)) return 'платеж';
      if (word.startsWith('рассроч')) return 'рассроч';
      if (/^(два|двух|нескольк.*)$/.test(word)) return 'несколько';
      if (word.startsWith('темн')) return 'темн';
      if (/^тем[аыуе]$/.test(word)) return 'тем';
      if (/^выплат/.test(word)) return 'выплат';
      if (word.startsWith('скидк')) return 'скидк';
      if (word.startsWith('досроч')) return 'досроч';
      if (word.startsWith('подключ')) return 'подключ';
      if (word.startsWith('отправ')) return 'отправ';
      if (/^(удали|удален|убрат)/.test(word)) return 'удал';
      if (/^(ексель|эксель|эксел|excel)$/.test(word)) return 'excel';
      if (/^пдф$/.test(word)) return 'pdf';
      return word.length > 4 ? word.replace(/(ами|ого|ить|ать|ять|ия|ов|ем|ом|ах|ам|ой|ую|ы|и|а|у|е|ю|я)$/, '') : word;
    });
}

const index = HELP_ARTICLES.flatMap(article => {
  const title = tokens(article.title);
  const entry = (heading: string, description: string, step: number, faq?: number, topic = false) =>
    ({ article, step, faq, title, topic, heading: tokens(heading), text: tokens(description) });

  return [
    entry(article.title, article.summary, 0, undefined, true),
    ...article.steps.map((s, i) => entry(s.title, [s.text, s.note].join(' '), i)),
    ...article.faq.map((f, i) => entry(f.q, f.a, 0, i)),
  ];
});

export function searchHelp(query: string): HelpMatch[] {
  const terms = [...new Set(tokens(query))];
  if (!terms.length) return [];
  const results: HelpMatch[] = [];
  const seen = new Set<string>();
  const scored = index.map(entry => {
    let score = 0;
    for (const term of terms) {
      const matches = (word: string) => word.startsWith(term);
      if (entry.heading.some(matches)) score += 4;
      else if (entry.text.some(matches)) score += 2;
      else if (entry.title.some(matches)) score += 1;
      else return { entry, score: 0 };
    }
    // Полное совпадение с названием сильнее упоминания в описании.
    const titleHits = terms.filter(term => entry.title.some(w => w.startsWith(term))).length;
    score += entry.topic && titleHits === terms.length ? 3 : titleHits * 0.5;
    return { entry, score };
  }).sort((a, b) => b.score - a.score);

  // Для темы достаточно лучшего шага. Отдельный вопрос открываем сразу с ответом.
  for (const { entry, score } of scored) {
    const { article, step, faq } = entry;
    const key = article.id + (faq === undefined ? '' : '/q' + faq);
    if (!score || seen.has(key)) continue;
    if (faq !== undefined && !terms.some(t => [...entry.heading, ...entry.text].some(w => w.startsWith(t)))) continue;
    results.push({ article, step, faq });
    seen.add(key);
  }
  return results;
}
