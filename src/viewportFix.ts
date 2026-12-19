const isIOS = () =>
  /iP(hone|ad|od)/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const isStandalone = () =>
  (navigator as Navigator & { standalone?: boolean }).standalone === true
  || window.matchMedia?.('(display-mode: standalone)').matches;

const editing = () => {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

/**
 * В iOS PWA после возврата WebKit может восстановить прокрутку документа
 * отдельно от закреплённых слоёв. У приложения теперь одна рамка, а список
 * и открытая карточка прокручиваются внутри неё (см. index.css, rootScroll).
 * Результат прокрутки документа к полю ввода можно убрать, не двигая их.
 */
export function installViewportFix() {
  if (typeof window === 'undefined' || !isIOS() || !isStandalone() || location.protocol === 'capacitor:') return;
  const root = document.documentElement;
  if (root.classList.contains('ios-standalone')) return;
  root.classList.add('ios-standalone');

  let frame = 0;
  let settle = 0;
  const restore = () => {
    const vv = window.visualViewport;
    if (document.hidden || editing() || (vv && vv.scale !== 1)) return;
    // Вход, публичные страницы и просмотр документа по ссылке листаются окном.
    if (!document.querySelector('.shell-root > main.shell-main')) return;
    if (window.scrollY || window.scrollX || vv?.offsetTop) {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
  };

  const resume = () => {
    cancelAnimationFrame(frame);
    window.clearTimeout(settle);
    if (document.hidden) return;
    frame = requestAnimationFrame(restore);
    // Восстановление окна и завершение анимации клавиатуры могут прийти
    // позже первого видимого кадра, в том числе без события resize.
    settle = window.setTimeout(restore, 350);
  };
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('pageshow', resume);
  window.addEventListener('orientationchange', resume);
  window.addEventListener('focusout', resume);
  window.visualViewport?.addEventListener('resize', resume);
  // Иногда WebKit восстанавливает старую позицию уже после pageshow.
  // Прокрутка main и карточек на window не всплывает.
  window.addEventListener('scroll', () => {
    if (!document.hidden && !editing() && (window.scrollY || window.scrollX) && document.querySelector('main.shell-main')) {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(restore);
    }
  }, { passive: true });
}
