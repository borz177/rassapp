import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, CalendarDays, ChartColumn, CloudDownload, ChevronDown, ChevronRight,
  CircleHelp, FilePenLine, FileText, Headphones, Landmark, Link2, ListChecks, Maximize2,
  MessageCircle, MessagesSquare, Package, Receipt, Search, Users, UserRoundPlus, Wallet, X,
  ZoomIn, ZoomOut, type LucideIcon,
} from 'lucide-react';
import { HELP_ARTICLES, HELP_SECTIONS, type HelpArticle } from '../src/helpArticles';
import { searchHelp, type HelpMatch } from '../src/helpSearch';
import { useBackInterceptor } from './transitions/PagePush';
import './Help.css';

const icons: Record<string, LucideIcon> = {
  expense: Receipt, calendar: CalendarDays, backup: CloudDownload,
  start: Wallet, customer: UserRoundPlus, sale: FileText, payment: Landmark, records: MessagesSquare,
  signature: FilePenLine, portal: Link2, whatsapp: MessageCircle, assistant: ListChecks,
  reports: ChartColumn, warehouse: Package, investors: Landmark, employees: Users,
};
const sections = Object.entries(HELP_SECTIONS).map(([id, title]) => ({
  id, title, articles: HELP_ARTICLES.filter(article => article.section === id),
}));

interface HelpProps {
  initialArticle?: string;
  onSupport?: () => void;
  standalone?: boolean;
  embedded?: boolean;
}

type Preview = { src: string; caption: string; focus?: number };

function fromLink(link: string): HelpMatch | null {
  const [id, part] = link.replace(/^#/, '').split('/');
  const article = HELP_ARTICLES.find(a => a.id === id);
  if (!article) return null;
  if (part?.startsWith('q')) {
    const faq = Number(part.slice(1)) - 1;
    if (article.faq[faq]) return { article, step: 0, faq };
  }
  const index = Number(part) - 1;
  return { article, step: article.steps[index] ? index : 0 };
}

function linkFor({ article, step, faq }: HelpMatch) {
  const part = faq !== undefined ? '/q' + (faq + 1) : step ? '/' + (step + 1) : '';
  return '#' + article.id + part;
}

export function isHelpTarget(key: string) {
  const page = fromLink(key);
  return !!page && linkFor(page) === '#' + key;
}

function ScreenPreview({ preview, close }: { preview: Preview; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  const viewer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = viewer.current;
    if (box && expanded) {
      box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2;
      box.scrollTop = (box.scrollHeight - box.clientHeight) * (preview.focus ?? 50) / 100;
    }
  }, [expanded, preview]);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const Zoom = expanded ? ZoomOut : ZoomIn;
  return createPortal(
    <dialog ref={dialog} className="guide-dialog" aria-label={preview.caption}
      onCancel={e => { e.preventDefault(); close(); }}>
      <div className="flex items-center gap-3 py-2 px-4">
        <span className="text-sm font-semibold flex-1">{preview.caption}</span>
        <button type="button" aria-label={expanded ? 'Уменьшить' : 'Увеличить'} className="p-3 rounded-full bg-white/10" onClick={() => setExpanded(v => !v)}>
          <Zoom size={21}/>
        </button>
        <button type="button" aria-label="Закрыть снимок" className="p-3 rounded-full bg-white/10" onClick={close}><X size={21}/></button>
      </div>
      <div ref={viewer} className="guide-lightbox" onClick={e => { if (e.target === e.currentTarget) close(); }}>
        <button type="button" className={expanded ? 'is-zoomed' : ''} onClick={() => setExpanded(v => !v)}
          aria-label={expanded ? 'Показать целиком' : 'Увеличить снимок'}>
          <img src={preview.src} alt={preview.caption}/>
        </button>
      </div>
    </dialog>, document.body,
  );
}

const Topic: React.FC<{
  match: HelpMatch; open: (match: HelpMatch) => void; number?: number; result?: boolean;
}> = ({ match, open, number, result }) => {
  const { article, step, faq } = match;
  const Icon = faq !== undefined ? CircleHelp : icons[article.id];
  const title = faq !== undefined ? article.faq[faq].q : article.title;
  const description = faq !== undefined ? article.title : result
    ? `Шаг ${step + 1} · ${article.steps[step].title}` : article.summary;
  return (
    <button type="button" className="guide-topic" onClick={() => open(match)}>
      <span className="guide-icon">{number ?? <Icon size={21} strokeWidth={1.8}/>}</span>
      <span className="flex-1 min-w-0">
        <span className="block font-semibold text-[15px] leading-snug">{title}</span>
        <span className="block text-[13px] mt-0.5 leading-snug guide-muted">{description}</span>
      </span>
      <ChevronRight size={17} className="text-slate-400 shrink-0" aria-hidden/>
    </button>
  );
};

function Catalog({ query, setQuery, open }: {
  query: string; setQuery: (q: string) => void; open: (match: HelpMatch) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const results = query.trim() ? searchHelp(query) : null;
  const clear = () => { setQuery(''); input.current?.focus(); };
  return (
    <>
      <div className="guide-main-head">
        <h1>Обучение</h1>
        <div className="guide-search">
          <Search size={19} aria-hidden className="shrink-0 text-slate-400"/>
          <input ref={input} type="search" aria-label="Поиск по обучению" placeholder="Поиск по темам и вопросам"
            value={query} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && results?.length) open(results[0]); }}
            className="min-w-0 flex-1 bg-transparent outline-none text-base placeholder:text-slate-400"/>
          {query && <button type="button" aria-label="Очистить поиск" className="p-3 guide-muted" onClick={clear}><X size={18}/></button>}
        </div>
      </div>
      {results ? (
        <section>
          <h2 className="mb-3" role="status">{results.length ? `Найдено · ${results.length}` : 'Ничего не найдено'}</h2>
          {results.length ? (
            <div className="guide-grid guide-results">
              {results.map(m => <Topic key={linkFor(m)} match={m} open={open} result/>)}
            </div>
          ) : (
            <div className="text-sm">
              <p className="guide-muted">Попробуйте одно слово или выберите тему.</p>
              <div className="flex flex-wrap gap-2 mt-4">
                {['Платёж', 'Подпись', 'WhatsApp'].map(word =>
                  <button type="button" key={word} className="guide-secondary" onClick={() => setQuery(word)}>{word}</button>)}
              </div>
              <button type="button" className="guide-link mt-3" onClick={clear}>Все темы</button>
            </div>
          )}
        </section>
      ) : sections.map(({ id, title, articles }) => {
        const first = id === 'first';
        return (
          <section key={id} className={first ? 'guide-start' : ''}>
            <h2 className="mb-3">{title}</h2>
            <div className={first ? "guide-grid" : "guide-grid guide-category"}>
              {articles.map((article, i) => <Topic key={article.id} match={{ article, step: 0 }} number={first ? i + 1 : undefined} open={open}/>)}
            </div>
            {first && <div className="guide-phone" aria-hidden="true">
              <img src="/guide/steps/lesson-cover.webp" width="390" height="844" alt="" loading="lazy"/>
            </div>}
          </section>
        );
      })}
    </>
  );
}

// На компьютере пункты из «Ещё» находятся в боковом меню.
function Instruction({ text }: { text: string }) {
  const mobilePrefix = '«Ещё» → ';
  const [start, rest] = text.split(mobilePrefix);
  if (!rest) return <>{text}</>;
  return <>{start}<span className="md:hidden">{mobilePrefix}</span>{rest}</>;
}

function Lesson({ match, go, back, preview, selectQuestion, searching }: {
  searching: boolean;
  match: HelpMatch; go: (match: HelpMatch) => void; back: () => void;
  preview: (image: Preview) => void; selectQuestion: (index?: number) => void;
}) {
  const { article, step, faq } = match;
  const { steps } = article;
  const current = steps[step];
  const atEnd = step === steps.length - 1;
  const course = sections[0].articles;
  const next = !searching && article.section === 'first' ? course[course.indexOf(article) + 1] : undefined;
  const showStep = (index: number) => go({ article, step: index });

  return (
    <>
      <button type="button" className="guide-link" onClick={back}><ArrowLeft size={17}/> {searching ? 'К результатам' : 'Все темы'}</button>
      <div className="guide-lesson-head">
        <h1>{article.title}</h1>
        <span className="text-sm font-medium guide-muted whitespace-nowrap">Шаг {step + 1} из {steps.length}</span>
      </div>
      <div className="guide-lesson">
        <div className="guide-instructions">
          <div className="guide-progress">
            {steps.map((item, i) => (
              <button type="button" key={item.image} aria-current={i === step ? 'step' : undefined}
                aria-label={`Шаг ${i + 1}. ${item.title}`} className={i <= step ? 'is-filled' : ''} onClick={() => showStep(i)} />
            ))}
          </div>
          <ol>
            {steps.map((item, i) => (
              <li className={i === step ? 'is-current' : ''} key={item.image}>
                <button type="button" className="guide-step" aria-current={i === step ? 'step' : undefined} onClick={() => showStep(i)}>
                  <span className="guide-number">{i + 1}</span>
                  <span>{item.title}</span>
                </button>
                {i === step && <div className="guide-text" aria-live="polite">
                  <p><Instruction text={current.text}/></p>
                  {current.note && <p className="guide-note">{current.note}</p>}
                </div>}
              </li>
            ))}
          </ol>
          <div className="guide-nav">
            {step > 0 && <button type="button" className="guide-secondary" onClick={() => showStep(step - 1)}>
              <ArrowLeft size={17}/> Назад
            </button>}
            <button type="button" className="guide-next" onClick={() => {
              if (!atEnd) showStep(step + 1);
              else if (next) go({ article: next, step: 0 });
              else back();
            }}>{!atEnd ? 'Дальше' : next ? next.title : searching ? 'К результатам' : 'К темам'} <ArrowRight size={17} className="shrink-0"/></button>
          </div>
        </div>
        <button type="button" className="guide-screen" onClick={() => preview({ src: current.image, caption: current.title, focus: current.focus })}
          aria-label={`Увеличить снимок. ${current.title}`}>
          <img key={current.image} width="390" height="844" style={{ objectPosition: '50% ' + current.focus + '%' }} src={current.image} alt={current.title}/>
          <span><Maximize2 size={16} aria-hidden/> Увеличить</span>
        </button>
      </div>
      <section className="guide-questions">
        <h2 className="mb-3">Частые вопросы</h2>
        {article.faq.map(({ q, a, image }, i) => (
          <div key={q} data-question={i}>
            <button type="button" aria-expanded={faq === i} onClick={() => selectQuestion(faq === i ? undefined : i)}>
              {q}<ChevronDown size={18} className={`shrink-0 guide-muted transition-transform ${faq === i ? 'rotate-180' : ''}`}/>
            </button>
            {faq === i && <div className="pb-4">
              <p className="text-[15px] leading-relaxed"><Instruction text={a}/></p>
              {image && <button type="button" className="guide-link mt-1" onClick={() => preview({ src: image, caption: q })}>
                <Maximize2 size={15}/> Показать на экране
              </button>}
            </div>}
          </div>
        ))}
      </section>
    </>
  );
}

const Help: React.FC<HelpProps> = ({ initialArticle, onSupport, standalone, embedded }) => {
  const root = useRef<HTMLDivElement>(null);
  const listPosition = useRef(0);
  const fromCatalog = useRef(false);
  const scrollOnChange = useRef(true);
  const [page, setPage] = useState(() => fromLink(initialArticle || (standalone ? window.location.hash : '')));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [query, setQuery] = useState('');
  const scroller = () => embedded ? root.current?.closest('.overflow-y-auto')
    : root.current?.closest('.page-push-layer') ?? document.scrollingElement;

  function navigate(target: HelpMatch | null, options: { fromHistory?: boolean; keepScroll?: boolean } = {}) {
    if (!page && target) listPosition.current = scroller()?.scrollTop ?? 0;
    if (standalone && !options.fromHistory) {
      const url = window.location.pathname + window.location.search + (target ? linkFor(target) : '');
      // У браузера один переход на тему. Перелистывание шагов не засоряет историю.
      if (!target && page && fromCatalog.current) {
        window.history.back();
        return;
      }
      if (target && !page) {
        fromCatalog.current = true;
        window.history.pushState(null, '', url);
      } else window.history.replaceState(null, '', url);
    }
    if (!target) fromCatalog.current = false;
    scrollOnChange.current = !options.keepScroll;
    setPreview(null);
    setPage(target);
  }

  useBackInterceptor(!standalone && !embedded && !!page && !preview, () => navigate(null));
  useBackInterceptor(!standalone && !!preview, () => setPreview(null));

  useEffect(() => {
    if (!standalone) return;
    const onHash = () => navigate(fromLink(window.location.hash), { fromHistory: true });
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [standalone, !!page]);

  useLayoutEffect(() => {
    if (standalone) document.title = page ? page.article.title + ' — Обучение FinUchet' : 'Обучение — FinUchet';
    if (!scrollOnChange.current) return;
    if (page?.faq !== undefined) {
      const question = root.current?.querySelector(`[data-question="${page.faq}"]`);
      question?.scrollIntoView({ block: 'center' });
      question?.querySelector('button')?.focus({ preventScroll: true });
    } else {
      const el = scroller();
      if (el) el.scrollTop = page ? 0 : listPosition.current;
    }
  }, [page, standalone]);

  return (
    <div className={`guide ${standalone ? 'guide-public' : ''}`} ref={root}>
      {standalone && <div className="guide-brand">
        <a href="/" className="inline-flex items-center gap-2 font-bold text-lg tracking-tight">
          <span className="guide-brand-icon"><BookOpen size={18}/></span>FinUchet
        </a>
        <a href="/" className="guide-link">Открыть <span className="guide-brand-extra">приложение</span> <ArrowUpRight size={16}/></a>
      </div>}
      {page ? <Lesson searching={!!query.trim()} match={page} go={navigate} back={() => navigate(null)} preview={setPreview}
        selectQuestion={faq => navigate({ ...page, faq }, { keepScroll: true })}/>
        : <Catalog query={query} setQuery={setQuery} open={navigate}/>}
      {onSupport && <footer className="guide-support">
        <span className="guide-muted">Не нашли ответ?</span>
        <button type="button" onClick={onSupport} className="guide-link"><Headphones size={17}/> Написать в поддержку</button>
      </footer>}
      {preview && <ScreenPreview preview={preview} close={() => setPreview(null)}/>}
    </div>
  );
};

export default Help;
