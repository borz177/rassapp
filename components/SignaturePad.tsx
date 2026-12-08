import React,{useEffect,useRef} from 'react';
import { RotateCcw } from 'lucide-react';
import type { SignatureStrokes } from '../src/contractSigning';
export default function SignaturePad({value,onChange,disabled=false}:{value:SignatureStrokes;onChange:(value:SignatureStrokes,aspectRatio?:number)=>void;disabled?:boolean}){
  const canvas=useRef<HTMLCanvasElement>(null),strokes=useRef(value),drawing=useRef(false),pointer=useRef<number|null>(null);
  const paint=()=>{
    const el=canvas.current;if(!el)return;const ctx=el.getContext('2d');if(!ctx)return;
    const rect=el.getBoundingClientRect(),ratio=Math.min(devicePixelRatio||1,2);
    if(el.width!==Math.round(rect.width*ratio)||el.height!==Math.round(rect.height*ratio)){el.width=Math.round(rect.width*ratio);el.height=Math.round(rect.height*ratio);}
    ctx.clearRect(0,0,el.width,el.height);ctx.strokeStyle='#172033';ctx.lineWidth=2.2*ratio;ctx.lineCap='round';ctx.lineJoin='round';
    for(const stroke of strokes.current){if(stroke.length<2)continue;ctx.beginPath();stroke.forEach((point,index)=>{const x=point[0]*el.width,y=point[1]*el.height;index?ctx.lineTo(x,y):ctx.moveTo(x,y);});ctx.stroke();}
  };
  useEffect(()=>{strokes.current=value;paint();},[value]);
  useEffect(()=>{const observer=new ResizeObserver(paint);if(canvas.current)observer.observe(canvas.current);return()=>observer.disconnect();},[]);
  const point=(event:React.PointerEvent<HTMLCanvasElement>)=>{const r=event.currentTarget.getBoundingClientRect();return [Math.max(0,Math.min(1,(event.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(event.clientY-r.top)/r.height))];};
  const end=(event:React.PointerEvent<HTMLCanvasElement>)=>{
    if(pointer.current!==event.pointerId)return;drawing.current=false;pointer.current=null;
    strokes.current=strokes.current.filter(stroke=>stroke.length>1);const rect=event.currentTarget.getBoundingClientRect();onChange(strokes.current.map(stroke=>stroke.map(p=>[...p])),rect.width/rect.height);paint();
  };
  return <div className="space-y-2"><div className="flex items-center justify-between gap-3"><span className="text-sm font-semibold text-slate-800 dark:text-slate-100">Ваша подпись</span><button type="button" disabled={disabled||!value.length} onClick={()=>{strokes.current=[];onChange([]);paint();}} className="inline-flex min-h-11 items-center gap-1.5 text-sm text-slate-600 dark:text-slate-300 disabled:opacity-40"><RotateCcw size={14}/>Очистить</button></div><canvas ref={canvas} aria-label="Нарисуйте подпись пальцем или мышью" role="img" className="block h-40 w-full touch-none rounded-2xl border border-slate-300 bg-white" onPointerDown={event=>{if(disabled||event.button!==0||drawing.current||strokes.current.length>=60)return;event.preventDefault();drawing.current=true;pointer.current=event.pointerId;strokes.current=[...strokes.current,[point(event)]];event.currentTarget.setPointerCapture(event.pointerId);}}
    onPointerMove={event=>{if(!drawing.current||pointer.current!==event.pointerId||disabled)return;event.preventDefault();const count=strokes.current.reduce((n,s)=>n+s.length,0);if(count>=2900)return;const stroke=strokes.current[strokes.current.length-1],next=point(event),last=stroke[stroke.length-1];if(Math.hypot(next[0]-last[0],next[1]-last[1])<.002)return;stroke.push(next);paint();}} onPointerUp={end} onPointerCancel={end}/><p className="text-xs text-slate-500 dark:text-slate-400">Поставьте подпись пальцем или мышью. Можно очистить поле и повторить.</p></div>;
}
