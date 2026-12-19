/**
 * Что прокручивается у основных разделов (Главная, Клиенты…).
 *
 * В iOS PWA и на широком экране в приложении для Mac это <main>.
 * В остальных случаях прокручивается само окно.
 */
export const rootScroller = (): HTMLElement | null => {
  if (typeof document === 'undefined') return null;
  const classes = document.documentElement.classList;
  if (classes.contains('ios-standalone')) return document.querySelector<HTMLElement>('main.shell-main');
  if (!classes.contains('shell-floating')) return null;
  const main = document.querySelector<HTMLElement>('main.shell-main');
  // На узком окне (телефонная раскладка) карточки нет — листается окно
  return main && getComputedStyle(main).overflowY === 'auto' ? main : null;
};

export const rootScrollTop = (): number => rootScroller()?.scrollTop ?? window.scrollY;

export const rootScrollTo = (y: number): void => {
  const el = rootScroller();
  if (el) el.scrollTop = y;
  else window.scrollTo(0, y);
};
