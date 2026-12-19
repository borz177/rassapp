import React, { useCallback, useEffect, useState } from 'react';
import { prefersReducedMotion } from '../src/easing';
import AIOrb from './AIOrb';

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
    <div className="ai-msg-in flex items-start gap-2">
      <AIOrb size={28} className="mt-1" />
      <div role="status" className="flex min-w-0 items-center gap-1.5 rounded-3xl rounded-bl-lg border border-slate-200/80 bg-white px-4 py-3 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
        <span className="ai-dot size-2 shrink-0 rounded-full bg-violet-500" />
        <span className="ai-dot size-2 shrink-0 rounded-full bg-violet-500" />
        <span className="ai-dot size-2 shrink-0 rounded-full bg-violet-500" />
        <span key={label} className="ai-answer-in ml-1.5">{label}</span>
        {elapsed >= 4 && <span aria-hidden className="ml-1 shrink-0 text-xs tabular-nums text-slate-400">· {elapsed} с</span>}
      </div>
    </div>
  );
}
