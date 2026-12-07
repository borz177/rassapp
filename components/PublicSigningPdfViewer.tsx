import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, LoaderCircle, Maximize, Minus, Plus } from 'lucide-react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker&url';

GlobalWorkerOptions.workerSrc = workerUrl;
const control = 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-200 disabled:opacity-35 dark:text-slate-200 dark:hover:bg-slate-700';

/** Показывает проверенные байты PDF локально: весь лист по умолчанию, увеличение — по желанию. */
export default function PublicSigningPdfViewer({ blob, number }: { blob: Blob; number: string }) {
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1), [zoom, setZoom] = useState(1);
  const [error, setError] = useState(''), [rendering, setRendering] = useState(true);
  const [painted, setPainted] = useState<{ blob: Blob; page: number } | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 }), [size, setSize] = useState({ width: 0, height: 0 });
  const area = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), renderTask = useRef<RenderTask | null>(null);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const measure = () => setBox(previous => previous.width === el.clientWidth && previous.height === el.clientHeight
      ? previous : { width: el.clientWidth, height: el.clientHeight });
    const observer = new ResizeObserver(measure); observer.observe(el); measure();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let live = true, task: ReturnType<typeof getDocument> | undefined;
    setDocument(null); setPage(1); setZoom(1); setError(''); setRendering(true);
    void (async () => {
      try {
        // Передаём только уже проверенный PDF, без URL, токена или стороннего сервиса.
        const data = new Uint8Array(await blob.arrayBuffer());
        if (!live) return;
        task = getDocument({ data, useSystemFonts: true, useWorkerFetch: false, useWasm: false, enableXfa: false, maxImageSize: 16_000_000 });
        const pdf = await task.promise;
        if (pdf.numPages < 1 || pdf.numPages > 30) throw new Error('Unsupported page count');
        if (live) setDocument(pdf);
      } catch {
        void task?.destroy().catch(() => {});
        if (live) { setError('Просмотр недоступен в этом браузере. Откройте PDF отдельно над документом.'); setRendering(false); }
      }
    })();
    return () => { live = false; void task?.destroy().catch(() => {}); };
  }, [blob]);

  useEffect(() => {
    if (!document || !box.width || !box.height || !canvas.current) return;
    let live = true, task: RenderTask | undefined;
    const buffer = window.document.createElement('canvas');
    setRendering(true);
    void (async () => {
      try {
        const previous = renderTask.current;
        previous?.cancel();
        if (previous) await previous.promise.catch(() => {});
        if (!live) return;
        const pdfPage = await document.getPage(page);
        if (!live || !canvas.current) return;
        const natural = pdfPage.getViewport({ scale: 1 });
        const fit = Math.min(Math.max(1, box.width - 24) / natural.width, Math.max(1, box.height - 24) / natural.height);
        const width = natural.width * fit * zoom, height = natural.height * fit * zoom;
        // Ограничиваем память на небольших телефонах даже при максимальном увеличении.
        const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(5_000_000 / (width * height)));
        const el = canvas.current, viewport = pdfPage.getViewport({ scale: fit * zoom * ratio });
        // Перерисовываем в буфер: при resize/увеличении прежний лист остаётся видимым.
        buffer.width = Math.ceil(viewport.width); buffer.height = Math.ceil(viewport.height);
        task = pdfPage.render({ canvas: buffer, viewport, background: '#ffffff' });
        renderTask.current = task;
        await task.promise;
        if (!live || canvas.current !== el) return;
        const context = el.getContext('2d');
        if (!context) throw new Error('Canvas unavailable');
        el.width = buffer.width; el.height = buffer.height;
        context.drawImage(buffer, 0, 0);
        setSize({ width, height }); setPainted({ blob, page }); setError('');
      } catch (e: any) {
        if (live && e?.name !== 'RenderingCancelledException') setError('Не удалось показать страницу. Откройте PDF отдельно над документом.');
      } finally { buffer.width = 1; buffer.height = 1; if (live) setRendering(false); }
    })();
    return () => { live = false; task?.cancel(); };
  }, [document, blob, page, zoom, box.width, box.height]);

  const reset = () => { setZoom(1); area.current?.scrollTo(0, 0); };
  const changePage = (next: number) => { setPage(next); reset(); };
  return <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700">
    <div className="flex flex-wrap items-center justify-between gap-1 border-b border-slate-200 bg-slate-100 p-1.5 dark:border-slate-700 dark:bg-slate-800">
      <div className="flex items-center" aria-label="Страницы договора">
        {document && document.numPages > 1 && <button type="button" className={control} disabled={page === 1} aria-label="Предыдущая страница" onClick={() => changePage(page - 1)}><ChevronLeft size={18}/></button>}
        <span className="px-2 text-xs font-medium text-slate-600 dark:text-slate-300">{document ? `${page} / ${document.numPages}` : 'PDF'}</span>
        {document && document.numPages > 1 && <button type="button" className={control} disabled={page === document.numPages} aria-label="Следующая страница" onClick={() => changePage(page + 1)}><ChevronRight size={18}/></button>}
      </div>
      <div className="flex items-center" aria-label="Масштаб договора">
        <button type="button" className={control} disabled={!document || zoom <= 1} aria-label="Уменьшить договор" onClick={() => setZoom(value => Math.max(1, value - .5))}><Minus size={18}/></button>
        <output className="min-w-14 text-center text-xs text-slate-600 dark:text-slate-300">{zoom === 1 ? 'Весь лист' : `${Math.round(zoom * 100)}%`}</output>
        <button type="button" className={control} disabled={!document || zoom >= 4} aria-label="Увеличить договор" onClick={() => setZoom(value => Math.min(4, value + .5))}><Plus size={18}/></button>
        <button type="button" className={control} disabled={!document || zoom === 1} aria-label="Показать весь лист" title="Весь лист" onClick={reset}><Maximize size={17}/></button>
      </div>
    </div>
    {/* svh не меняется при скрытии адресной строки: обычный свайп не меняет масштаб PDF. */}
    <div ref={area} className="relative h-[56svh] max-h-[34rem] min-h-64 overflow-auto overscroll-contain bg-slate-200 dark:bg-slate-950" aria-busy={rendering}>
      {error ? <p role="status" className="p-5 text-sm leading-relaxed text-slate-700 dark:text-slate-200">{error}</p> : <>
        <div className="flex items-center justify-center p-3" style={{ width: Math.max(box.width, size.width + 24), minHeight: Math.max(box.height, size.height + 24) }}>
          <canvas ref={canvas} role="img" aria-label={`Договор ${number}, страница ${page}${document ? ' из ' + document.numPages : ''}`} className="block shrink-0 bg-white shadow-sm" style={{ width: size.width, height: size.height, visibility: painted?.blob === blob ? 'visible' : 'hidden' }}/>
        </div>
        {rendering && (painted?.blob !== blob || painted?.page !== page) && <div role="status" className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-200/75 text-sm text-slate-700 dark:bg-slate-950/75 dark:text-slate-200"><LoaderCircle size={20} className="mr-2 animate-spin"/>Подготавливаем просмотр…</div>}
      </>}
    </div>
    <p className="border-t border-slate-200 bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">{zoom === 1 ? 'Весь лист показан целиком. Нажмите «+», чтобы прочитать крупнее.' : 'Можно прокручивать документ. Кнопка «Весь лист» вернёт исходный масштаб.'}</p>
  </div>;
}
