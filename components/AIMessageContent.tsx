import React from 'react';
import { aiMessageBlocks } from '../src/aiMessageBlocks';
const inline = (text: string) => text.split(/(\*\*[^*]+\*\*)/g).map((part, i) => /^\*\*[^*]+\*\*$/.test(part)
  ? <strong key={i}>{part.slice(2, -2)}</strong> : <React.Fragment key={i}>{part.replace(/\*\*/g, '')}</React.Fragment>);

/** Только текст и безопасная разметка: HTML из названий и ответов не исполняется. */
export default function AIMessageContent({ text, omitLines = [] }: { text: string; omitLines?: string[] }) {
  return <div className="min-w-0 space-y-2 whitespace-normal">
    {aiMessageBlocks(text).map((block, index) => {
      if(index<6&&block.kind==='text'&&omitLines.includes(block.text))return null;
      if (block.kind === 'heading') return <h4 key={index} className="pt-1 text-[15px] font-semibold text-slate-900 dark:text-white">{inline(block.text)}</h4>;
      if (block.kind === 'list') return <ul key={index} className="space-y-1">{block.items.map((item, i) => <li key={i} className="flex gap-2"><span className="shrink-0 text-slate-400" aria-hidden="true">•</span><span>{inline(item)}</span></li>)}</ul>;
      if (block.kind === 'text') return <p key={index} className="leading-relaxed">{inline(block.text)}</p>;
      return <div key={index} className="my-3 min-w-0">
        <div role="region" aria-label="Таблица отчёта" tabIndex={0} className="max-w-full overflow-x-auto overscroll-x-contain rounded-xl border border-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 dark:border-slate-600">
          <table className={`w-full border-collapse text-[13px] leading-relaxed ${block.headers.length > 3 ? 'min-w-[540px]' : ''}`}>
            <caption className="sr-only">Отчёт по данным учёта</caption>
            <thead className="bg-slate-50 dark:bg-slate-900/50"><tr>{block.headers.map((header, i) => <th key={i} scope="col" className={`px-3 py-2.5 text-xs font-medium text-slate-500 dark:text-slate-400 ${block.right[i] ? 'text-right' : 'text-left'}`}>{inline(header)}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">{block.rows.map((row, i) => {
              const total = /^(итого|всего)(?:$|\s|:)/iu.test(row[0].replace(/\*\*/g, ''));
              return <tr key={i} className={total ? 'bg-slate-50 font-semibold dark:bg-slate-900/40' : 'bg-white/40 dark:bg-slate-800/40'}>{row.map((cell, j) => <td key={j} className={`px-3 py-2.5 align-top text-slate-900 dark:text-white ${block.right[j] ? 'whitespace-nowrap text-right font-medium tabular-nums' : 'min-w-28 max-w-80 [overflow-wrap:anywhere] text-left'}`}>{inline(cell)}</td>)}</tr>;
            })}</tbody>
          </table>
        </div>
        {block.headers.length > 3 && <p className="mt-1.5 text-[11px] text-slate-400 sm:hidden">Проведите по таблице, чтобы увидеть все столбцы</p>}
      </div>;
    })}
  </div>;
}
