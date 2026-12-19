import React from 'react';
import type {AIAction} from './AIActionCard';
import {aiWorkflowStatus} from '../src/aiWorkflowStatus';

export default function AIWorkflowStatus({actions,onNext,onBalance}:{actions:AIAction[];onNext:(id:string)=>void;onBalance:()=>void}){
  const steps=aiWorkflowStatus(actions);
  if(steps.length<2)return null;
  const next=steps.find(s=>s.status==='Нужна проверка')||steps.find(s=>s.status==='Ждёт подтверждения')||steps.find(s=>s.status==='Ждёт отправки');
  const money=actions.some(a=>(a.kind==='confirm'||a.kind==='done')&&['create_payment','record_payments','create_expense','create_income'].includes(a.tool));
  return <div aria-label="Итог задачи" className="ai-response-card rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm dark:border-slate-700 dark:bg-slate-800">
    <div className="mb-2 flex justify-between font-semibold"><span>Ход задачи</span><span>{steps.filter(s=>s.status==='Выполнено').length} из {steps.length}</span></div>
    <table className="w-full table-fixed text-left"><tbody>{steps.map(step=>
      <tr key={step.id} className="border-t border-slate-100 dark:border-slate-700">
        <th className="w-1/2 py-2 pr-2 font-medium"><button type="button" onClick={()=>onNext(step.id)} className="text-left break-words">{step.title}</button></th>
        <td className={'py-2 text-right text-xs '+(step.status==='Выполнено'?'text-emerald-700 dark:text-emerald-400':step.status==='Нужна проверка'?'text-amber-600 dark:text-amber-400':'text-slate-500 dark:text-slate-400')}>{step.status}</td>
      </tr>)}</tbody></table>
    <div className="flex flex-wrap gap-2 pt-1 text-xs font-semibold text-violet-700 dark:text-violet-300">
      {next&&<button onClick={()=>onNext(next.id)} className="rounded-lg bg-violet-50 px-3 py-2 dark:bg-violet-950">{next.status==='Нужна проверка'?'Проверить':'Продолжить'} · {next.title}</button>}
      {money&&<button onClick={onBalance} className="px-2 py-2">Остатки счетов</button>}
    </div>
  </div>;
}
