import React, { useState } from 'react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { api } from '../services/api';

const reasons = [
  ['intent', 'Не понял вопрос'],
  ['amount', 'Ошибка в сумме'],
  ['context', 'Потерял контекст'],
  ['action', 'Не выполнил действие'],
];
export default function AIAnswerRating({
  turnId,
  value,
  onChange,
}: {
  turnId: string;
  value: string | null;
  onChange: (v: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const choose = async (v: string) => {
    if (busy) return;
    setBusy(true);
    setError(false);
    const next = v === value ? null : v;
    try {
      await api.aiAssistant.rate(turnId, next);
      onChange(next);
      setOpen(false);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  const style =
    'rounded-lg p-2 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 aria-pressed:text-violet-600 dark:aria-pressed:text-violet-300';
  return (
    <div role="group" aria-label="Оценка ответа" className="text-xs">
      <div className="flex flex-wrap items-center gap-1">
        <button
          className={style}
          disabled={busy}
          aria-label="Полезный ответ"
          aria-pressed={value === 'good'}
          onClick={() => choose('good')}
        >
          <ThumbsUp size={16} />
        </button>
        <button
          className={style}
          disabled={busy}
          aria-label="Что не так с ответом?"
          aria-expanded={open}
          aria-pressed={!!value && value !== 'good'}
          onClick={() => setOpen(!open)}
        >
          <ThumbsDown size={16} />
        </button>
        <span aria-live="polite" className="text-slate-500 dark:text-slate-400">
          {error
            ? 'Не удалось сохранить оценку'
            : value === 'good'
            ? 'Спасибо за оценку'
            : reasons.find(([k]) => k === value)?.[1]}
        </span>
      </div>
      {open && (
        <div className="flex flex-wrap gap-1.5">
          {reasons.map(([k, label]) => (
            <button
              className={style + ' border border-slate-200 dark:border-slate-700'}
              key={k}
              disabled={busy}
              aria-pressed={value === k}
              onClick={() => choose(k)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
