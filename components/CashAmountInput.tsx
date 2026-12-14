import React, {useLayoutEffect, useRef} from 'react';
import {formatCurrency} from '../src/utils';

/** Отображение суммы отделено от точного значения подтверждаемой операции. */
export default function CashAmountInput({value,showCents,onChange,label}: {
  value:string;showCents:boolean;onChange:(value:string)=>void;label:string;
}) {
  const input=useRef<HTMLInputElement>(null);
  const cursor=useRef<number|null>(null);
  const normalized=value.replace(/\s/g,'').replace('.',',');
  const [whole,fraction]=normalized.split(',');
  const display=!showCents && normalized && Number.isFinite(Number(normalized.replace(',','.')))
    ? formatCurrency(Number(normalized.replace(',','.')),false)
    : whole.replace(/\B(?=(\d{3})+(?!\d))/g,'\u00a0')+(showCents && fraction!==undefined?','+fraction:'');
  useLayoutEffect(()=>{
    if(cursor.current===null || !input.current)return;
    let position=0,count=0;
    while(position<display.length && count<cursor.current){
      if(!/\s/.test(display[position]))count++;
      position++;
    }
    input.current.setSelectionRange(position,position);
    cursor.current=null;
  });
  return <input ref={input} aria-label={label} inputMode={showCents?'decimal':'numeric'} placeholder="0"
    value={display} onFocus={e=>e.target.select()}
    className="min-w-0 flex-1 bg-transparent text-2xl font-semibold tabular-nums outline-none"
    onChange={e=>{
      const raw=e.target.value.replace(/\s/g,'').replace('.',',');
      if(!/^\d*([,]\d{0,2})?$/.test(raw))return;
      const next=showCents?raw:raw.split(',')[0];
      cursor.current=e.target.value.slice(0,e.target.selectionStart??0).replace(/\s/g,'').length;
      onChange(next);
    }}/>;
}
