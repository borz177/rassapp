import React,{useEffect,useRef,useState} from 'react';
import {PenLine,Pencil,Trash2} from 'lucide-react';
import type {AppSettings} from '../types';
import GlassSheet,{SheetToggle} from './GlassSheet';
import SignaturePad from './SignaturePad';
import SettingsDisclosure from './SettingsDisclosure';
import {appConfirm} from '../src/dialogs';
import {contractSigningApi,type SellerSignatureResult} from '../services/contractSigning';
import {normalizeSellerSignature,sellerSignatureSvg} from '../shared/sellerSignature.js';

export default function SellerSignatureCard({appSettings,canManage,ownerId,disabled=false,onSaved}:{appSettings:AppSettings;canManage:boolean;ownerId?:string;disabled?:boolean;onSaved:(result:SellerSignatureResult)=>void}){
  const [current,setCurrent]=useState<SellerSignatureResult>(()=>canManage&&appSettings.sellerSignatureOwnerId!==ownerId?{signature:null,revision:0,ownerId:''}:{signature:appSettings.sellerSignature||null,revision:appSettings.sellerSignatureRevision||0,ownerId:appSettings.sellerSignatureOwnerId||''});
  const [loading,setLoading]=useState(canManage),[busy,setBusy]=useState(false),[error,setError]=useState(''),[editing,setEditing]=useState(false);
  const [strokes,setStrokes]=useState<number[][][]>([]),[ratio,setRatio]=useState(3),[editorError,setEditorError]=useState('');
  const live=useRef(true),lock=useRef(false),saved=useRef(onSaved);saved.current=onSaved;
  const currentRef=useRef(current);currentRef.current=current;
  const accept=(result:SellerSignatureResult)=>{if(live.current&&(result.ownerId!==currentRef.current.ownerId||result.revision>=currentRef.current.revision)){currentRef.current=result;setCurrent(result);saved.current(result);}};
  const refresh=async()=>{setLoading(true);setError('');try{accept(await contractSigningApi.sellerSignature());}catch(e:any){if(live.current)setError(e.message);}finally{if(live.current)setLoading(false);}};
  useEffect(()=>{live.current=true;if(canManage)void refresh();return()=>{live.current=false;};},[canManage]);
  useEffect(()=>{if((!canManage||appSettings.sellerSignatureOwnerId===ownerId)&&(appSettings.sellerSignatureRevision||0)>current.revision)setCurrent({signature:appSettings.sellerSignature||null,revision:appSettings.sellerSignatureRevision||0,ownerId:appSettings.sellerSignatureOwnerId||''});},[appSettings.sellerSignatureRevision]);
  const persist=async(signature:AppSettings['sellerSignature'])=>{
    if(lock.current||disabled||loading)return false;lock.current=true;setBusy(true);setError('');setEditorError('');
    try{accept(await contractSigningApi.saveSellerSignature(signature,current.revision));return true;}
    catch(e:any){
      // При потере ответа сначала читаем результат: сервер мог уже сохранить подпись.
      try{
        const fresh=await contractSigningApi.sellerSignature();accept(fresh);
        const same=(value:AppSettings['sellerSignature'])=>value?JSON.stringify({strokes:value.strokes,aspectRatio:value.aspectRatio,enabled:value.enabled}):'null';
        if(e.status!==409&&same(fresh.signature)===same(signature))return true;
      }catch{/* Ошибка остаётся видимой; повторное сохранение требует актуальной версии. */}
      if(live.current){setError(e.message);setEditorError(e.message);}return false;
    }finally{lock.current=false;if(live.current)setBusy(false);}
  };
  const blocked=!canManage||disabled||busy||loading||!current.ownerId;
  let valid=false;try{normalizeSellerSignature({strokes,aspectRatio:ratio,enabled:true});valid=true;}catch{/* Рисунок ещё не закончен. */}
  const preview=sellerSignatureSvg(current.signature?{...current.signature,enabled:true}:null);
  return <SettingsDisclosure title="Моя подпись" summary={loading?'Проверяем подпись…':error?'Ошибка · откройте карточку':current.signature?(current.signature.enabled?'Используется в договорах':'Сохранена · выключена'):'Добавьте подпись продавца'} icon={<PenLine size={18}/>} tone="bg-violet-50 text-violet-600 dark:bg-violet-900/30 dark:text-violet-300">
    <p className="text-sm text-slate-500 dark:text-slate-400">Подпись продавца для печати и PDF.</p>
    {preview&&<div role="img" aria-label="Сохранённая подпись продавца" className="mx-auto h-24 max-w-sm rounded-xl border border-slate-200 bg-white p-3" dangerouslySetInnerHTML={{__html:preview}}/>}
    {current.signature&&<SheetToggle label="Использовать в договорах" checked={current.signature.enabled} disabled={blocked} onChange={enabled=>void persist({...current.signature!,enabled})}/>}
    {error&&<p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
    {loading&&<p role="status" className="text-sm text-slate-500 dark:text-slate-400">Проверяем сохранённую подпись…</p>}
    {canManage&&<div className="flex flex-wrap gap-2"><button type="button" disabled={blocked} onClick={()=>{setStrokes([]);setRatio(3);setEditorError('');setEditing(true);}} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white disabled:opacity-50"><Pencil size={16}/>{current.signature?'Заменить подпись':'Добавить подпись'}</button>
      {current.signature&&<button type="button" disabled={blocked} onClick={async()=>{if(await appConfirm('Удалить подпись продавца? В уже сохранённых документах она останется.'))await persist(null);}} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm text-rose-600 dark:text-rose-300 disabled:opacity-50"><Trash2 size={16}/>Удалить</button>}
      {error&&<button type="button" disabled={busy||loading} onClick={()=>void refresh()} className="min-h-11 px-3 text-sm text-indigo-600 dark:text-indigo-300">Обновить сведения</button>}
    </div>}
    <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">В личном шаблоне выберите поле продавца. Сохранённые PDF не меняются.</p>
    {editing&&<GlassSheet title="Подпись продавца" subtitle="Нарисуйте свою подпись" onClose={()=>setEditing(false)} confirmClose={()=>!busy&&(!strokes.length||appConfirm('Закрыть без сохранения подписи?'))} action={{label:busy?'Сохраняем…':'Сохранить',submit:true,disabled:busy||!valid||blocked}} onSubmit={async close=>{if(valid&&await persist(normalizeSellerSignature({strokes,aspectRatio:ratio,enabled:current.signature?.enabled!==false})))close();}} fit="content" zIndex={10000}>
      <div className="space-y-4 p-4"><SignaturePad value={strokes} onChange={(value,aspect)=>{setStrokes(value);if(aspect)setRatio(aspect);}} disabled={busy}/><p className="text-sm text-slate-600 dark:text-slate-300">Подпись появится в поле продавца.</p>{editorError&&<p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{editorError}</p>}</div>
    </GlassSheet>}
  </SettingsDisclosure>;
}
