import React from 'react';
import type {AIAction} from './AIActionCard';
import {aiWorkflowStatus} from '../src/aiWorkflowStatus';
export default function AIWorkflowStatus({actions}:{actions:AIAction[]}){
 const steps=aiWorkflowStatus(actions);if(steps.length<2)return null;
 return <div aria-label="Итог задачи" className="ai-response-card space-y-1.5 rounded-2xl border border-slate-200 bg-white/70 px-3 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-800/70">{steps.map(step=><div key={step.id} className="flex items-start justify-between gap-3"><span className="font-medium text-slate-700 dark:text-slate-200">{step.title}</span><span className={step.status==='Выполнено'?'text-emerald-700 dark:text-emerald-400':'text-slate-500 dark:text-slate-400'}>{step.status}</span></div>)}</div>;
}
