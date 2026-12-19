// Идентификаторы тем используются в публичных ссылках /help#sale и в ответах поддержки.
export const HELP_SECTIONS = {
  first: 'Первая рассрочка',
  clients: 'Работа с клиентами',
  daily: 'Каждый день',
  finance: 'Касса и отчёты',
  business: 'Управление бизнесом',
};

export interface HelpStep {
  title: string;
  text: string;
  image: string;
  /** Положение подсказки по вертикали для компактного просмотра на телефоне, в процентах. */
  focus: number;
  note?: string;
}

export interface HelpFaq {
  q: string;
  a: string;
  image?: string;
}

export interface HelpArticle {
  id: string;
  section: keyof typeof HELP_SECTIONS;
  title: string;
  summary: string;
  steps: HelpStep[];
  faq: HelpFaq[];
}

export { HELP_ARTICLES } from '../shared/helpArticles.js';
