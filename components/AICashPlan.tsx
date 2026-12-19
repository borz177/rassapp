import React,{useMemo,useState} from 'react';
import GlassSheet,{SheetField,sheetInputClass} from './GlassSheet';
import {agentCashPlan,purchaseForecast,type CashSource} from '../src/agentCashPlan';

const rub=(n:number)=>n.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';
export default function AICashPlan({source,onClose,initialId,reserve=0,purchase=0}:{purchase?:number;source:CashSource;onClose:()=>void;initialId?:string;reserve?:number}){
  const accounts=source.accounts.filter(a=>!a.isArchived&&a.type!=='SHARED');
  const [id,setId]=useState(initialId??(accounts.length===1?accounts[0].id:''));
  const [days,setDays]=useState(30);
  const [hold,setHold]=useState(String(reserve||''));
  const [buy,setBuy]=useState(String(purchase||''));
  const [other,setOther]=useState('');
  const plan=useMemo(()=>{
    try{return {data:agentCashPlan(source,id,days)};}catch(e:any){return {error:e.message};}
  },[source,id,days]);
  const p=plan.data;
  const forecast=p?purchaseForecast(p,Number(hold),Number(other),Number(buy.replace(',','.'))):null;
  const left=forecast?.now??0;
  const line=(label:string,value:number)=><div key={label} className="flex justify-between gap-3 py-2 text-sm"><span>{label}</span><strong className="whitespace-nowrap tabular-nums">{rub(value)}</strong></div>;
  return <GlassSheet title="Свободные деньги" onClose={onClose}>
    <div className="space-y-4 text-slate-800 dark:text-slate-100">
      <SheetField label="Счёт"><select className={sheetInputClass} value={id} onChange={e=>setId(e.target.value)}>
        <option value="">Выберите счёт</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
      </select></SheetField>
      {id&&plan.error&&<p role="alert">{plan.error}</p>}
      {p&&forecast&&<>
        <div>{line('В кассе',p.cash)}{line('К выплате инвесторам',p.payouts)}</div>
        <div className="grid grid-cols-2 gap-3">
          <SheetField label="Резерв, ₽"><input type="text" inputMode="numeric" maxLength={12} placeholder="0" value={hold} onChange={e=>setHold(e.target.value.replace(/\D/g,''))} className={sheetInputClass}/></SheetField>
          <SheetField label="Обязательства, ₽"><input type="text" inputMode="numeric" maxLength={12} placeholder="0" value={other} onChange={e=>setOther(e.target.value.replace(/\D/g,''))} className={sheetInputClass}/></SheetField>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">Укажите предстоящие расходы и возвраты вложений, которые ещё не списаны. Начисленная прибыль инвесторов уже учтена.</p>
        <SheetField label="Планируемый закуп, ₽"><input className={sheetInputClass} inputMode="decimal" placeholder="0" value={buy}
          onChange={e=>{const v=e.target.value.replace(/\s/g,'');if(/^(?:\d{1,12}(?:[.,]\d{0,2})?)?$/.test(v))setBuy(v);}}/></SheetField>
        <div className="rounded-2xl bg-violet-50 dark:bg-violet-950 p-4">
          <p className="text-sm">{left<0?'Не хватает сейчас с учётом резерва':Number(buy)?'Свободно после закупа и выплат':'Ориентир на закуп сейчас'}</p>
          <strong className={`text-2xl tabular-nums ${left<0?'text-rose-600 dark:text-rose-300':''}`}>{rub(Math.abs(left))}</strong>
          {left<0&&Number(buy)>0&&<p className="mt-1 text-sm">На закуп сейчас доступно {rub(Math.max(0,forecast.free))}</p>}
        </div>
        <div className="flex gap-2">{[7,14,30].map(n=><button type="button" key={n} aria-pressed={n===days} className="flex-1 rounded-xl p-2 text-sm bg-slate-100 dark:bg-slate-800 aria-pressed:bg-violet-600 dark:aria-pressed:bg-violet-600 aria-pressed:text-white" onClick={()=>setDays(n)}>{n} дней</button>)}</div>
        <div>{line('Ожидается по графику',p.scheduled)}{line('Из них возврат закупа',p.principal)}</div>
        <h4 className="text-sm font-semibold">Остаток после выплат к {p.end.split('-').reverse().join('.')}</h4>
        <div className="divide-y divide-slate-200 dark:divide-slate-700">{forecast.scenarios.map(({pct,amount})=>line('Поступит '+pct+'%',amount))}</div>
        <p className="text-xs text-slate-500 dark:text-slate-400">По данным кассы. Будущая прибыль и просрочки исключены. Отрицательное значение означает нехватку средств. Сценарии предполагают одинаковую долю оплаты каждого платежа без других закупов.</p>
      </>}
    </div>
  </GlassSheet>;
}
