import React, { useCallback, useEffect, useState } from 'react';
import { prefersReducedMotion } from '../src/easing';

// Учитываем уже прошедшее время запроса. Ответ сразу доступен истории и следующему
// сообщению, только его появление на экране синхронизируем с анимацией.
const STEP_MS = 950;

export function useReplyIntro() {
  const [intro, setIntro] = useState<{ id: string; until: number } | null>(null);
  const showStep = useCallback((id: string, startedAt: number) => {
    const until = startedAt + STEP_MS;
    if (until > performance.now() && !document.hidden && !prefersReducedMotion()) {
      setIntro({ id, until });
    }
  }, []);
  useEffect(() => {
    if (!intro) return;
    const end = () => setIntro(current => current === intro ? null : current);
    const timer = window.setTimeout(end, intro.until - performance.now());
    document.addEventListener('visibilitychange', end);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', end);
    };
  }, [intro]);
  return [intro?.id, showStep] as const;
}

export default function AIProgress({ label, elapsed = 0 }: { label: string; elapsed?: number }) {
  return (
    <div role="status" aria-live="polite" aria-atomic="true"
         className="ai-answer-in flex min-h-11 w-fit max-w-full items-center gap-2.5 px-1.5 py-2 text-sm text-slate-600 dark:text-slate-300">
      <span aria-hidden="true" className="ai-working size-2.5 shrink-0 rounded-full bg-violet-600 dark:bg-violet-400" />
      <span key={label} className="ai-answer-in min-w-0 [overflow-wrap:anywhere]">
        <span className="ai-working-text">{label}</span>
      </span>
      {elapsed >= 4 && <span aria-hidden className="shrink-0 text-xs tabular-nums text-slate-500 dark:text-slate-400">{elapsed} с</span>}
    </div>
  );
}
