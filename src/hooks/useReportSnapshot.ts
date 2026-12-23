import { useEffect, useMemo, useState } from 'react';
import { buildReportSnapshot, type ReportSnapshot } from '../reportSnapshot';
import type { ReportInput } from '../reportData';

interface Result {
  request: ReportInput;
  value: ReportSnapshot | null;
}

// На небольших базах сам запуск worker дороже расчёта.
function needsWorker({ sales, expenses, accounts }: ReportInput) {
  if (sales.length >= 150 || expenses.length >= 1500) return true;
  if (accounts.some(a => a.type === 'POOL') && sales.length >= 40) return true;
  return sales.reduce((n, s) => n + (s.paymentPlan?.length || 0), 0) > 1500;
}

export function useReportSnapshot(request: ReportInput | null) {
  const [result, setResult] = useState<Result | null>(null);
  const [attempt, setAttempt] = useState(0);
  const background = useMemo(() => request && needsWorker(request), [request]);
  const immediate = useMemo(() => {
    if (!request || background) return null;
    try { return buildReportSnapshot(request); } catch { return null; }
  }, [request, background, attempt]);

  useEffect(() => {
    if (!request || !background) return;
    let live = true;
    let worker: Worker | undefined;
    const finish = (value: ReportSnapshot | null) => {
      if (!live) return;
      live = false;
      worker?.terminate();
      setResult({ request, value });
    };
    // Старые WebView могут запрещать модульные workers. Формулы те же.
    const fallback = () => {
      if (!live) return;
      try { finish(buildReportSnapshot(request)); } catch { finish(null); }
    };
    const timer = window.setTimeout(() => {
      try {
        worker = new Worker(new URL('../report.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = e => finish(e.data);
        worker.onerror = e => { e.preventDefault(); fallback(); };
        worker.onmessageerror = fallback;
        worker.postMessage(request);
      } catch {
        fallback();
      }
    }, 0);
    return () => {
      live = false;
      window.clearTimeout(timer);
      worker?.terminate();
    };
  }, [request, background, attempt]);

  // При смене счёта или периода прежние цифры не должны попасть в экран или экспорт.
  const value = !request ? undefined : !background ? immediate :
    result?.request === request ? result.value : undefined;
  return { snapshot: value, retry: () => { setResult(null); setAttempt(n => n + 1); } };
}
