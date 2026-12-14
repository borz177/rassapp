import React from 'react';
import TabPill from './TabPill';

export default function GlassTabs({
  label,
  labels,
  second,
  onChange,
  badge,
}: {
  label: string;
  labels: [string, string];
  second: boolean;
  onChange: (second: boolean) => void;
  badge?: number;
}) {
  // Отступ дорожки равен p-1.5. Размытие остаётся на подвижной капсуле.
  return (
    <div
      role="group"
      aria-label={label}
      className="glass-tabs relative flex p-1.5 rounded-[28px] bg-white/60 dark:bg-slate-800/60 border border-white/70 dark:border-slate-700 shadow-sm"
    >
      <TabPill index={second ? 1 : 0} count={2} pad={6} />
      {labels.map((text, i) => (
        <button
          key={text}
          type="button"
          aria-pressed={second === !!i}
          onClick={() => onChange(!!i)}
          className={
            'relative z-10 min-w-0 flex-1 py-3 text-sm font-bold rounded-xl transition-colors duration-300 ' +
            (second === !!i ? 'text-indigo-600 dark:text-indigo-300' : 'text-slate-500 hover:text-indigo-600')
          }
        >
          {text}
          {i === 1 && !!badge && (
            <span className="absolute -top-1 -right-1 w-5 h-5 bg-rose-500 text-white text-[10px] rounded-full flex items-center justify-center border-2 border-white dark:border-slate-800 shadow-sm">
              {badge}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
