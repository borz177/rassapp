import React,{useEffect,useRef,useState} from 'react';
import {Paperclip,ImagePlus,File,FileDown,X,LoaderCircle} from 'lucide-react';
import {api} from '../services/api';
import {saveFile} from '../src/contractPdf';
import {supportFilesError,supportFileSize,type SupportAttachment} from '../src/supportAttachments';
import ModalPortal from './ModalPortal';

export function useSupportDraft(scope:string){
 const [files,setFiles]=useState<File[]>([]),[error,setError]=useState('');
 const current=useRef(files);current.current=files;
 const retry=useRef<{signature:string;id:string}|null>(null);
 const clear=()=>{current.current=[];setFiles([]);setError('');retry.current=null;};
 useEffect(()=>{clear();},[scope]);
 const add=(incoming:File[])=>{
  const next=[...current.current];for(const file of incoming)if(!next.some(f=>f.name===file.name&&f.size===file.size&&f.lastModified===file.lastModified&&f.type===file.type))next.push(file);
  const message=supportFilesError(next);if(message){setError(message);return;}
  retry.current=null;current.current=next;setFiles(next);setError('');
 };
 return {files,error,setError,clear,add,remove:(index:number)=>{const next=current.current.filter((_,i)=>i!==index);current.current=next;setFiles(next);setError('');retry.current=null;},
  requestId:(text:string)=>{const signature=JSON.stringify([scope,text]);if(retry.current?.signature!==signature)retry.current={signature,id:crypto.randomUUID()};return retry.current.id;},
  onPaste:(e:React.ClipboardEvent)=>{if(e.clipboardData.files.length){add(Array.from(e.clipboardData.files));if(!e.clipboardData.getData('text'))e.preventDefault();}},
 };
}
type Draft=ReturnType<typeof useSupportDraft>;
export const SupportFilePicker:React.FC<{draft:Draft;disabled?:boolean;label?:string}>=({draft,disabled,label})=>{
 const [open,setOpen]=useState(false),root=useRef<HTMLDivElement>(null),image=useRef<HTMLInputElement>(null),file=useRef<HTMLInputElement>(null);
 useEffect(()=>{if(!open)return;const away=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))setOpen(false);};const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopPropagation();setOpen(false);}};document.addEventListener('pointerdown',away);document.addEventListener('keydown',esc,true);return()=>{document.removeEventListener('pointerdown',away);document.removeEventListener('keydown',esc,true);};},[open]);
 const pick=(event:React.ChangeEvent<HTMLInputElement>)=>{draft.add(Array.from(event.target.files||[]));event.target.value='';};
 return <div className="relative shrink-0" ref={root}>
  <button type="button" disabled={disabled} title="Прикрепить фото или файл" aria-label="Прикрепить фото или файл" aria-expanded={open} aria-haspopup="menu" onClick={()=>setOpen(v=>!v)}
   className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-slate-200 px-2.5 text-sm text-slate-500 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"><Paperclip size={20}/>{label}</button>
  {open&&!disabled&&<div role="menu" aria-label="Вложение" className="absolute bottom-full left-0 z-20 mb-2 w-52 rounded-2xl border border-slate-200 bg-white p-1.5 text-slate-800 shadow-xl dark:border-slate-600 dark:bg-slate-800 dark:text-white">
   <button type="button" role="menuitem" onClick={()=>{setOpen(false);image.current?.click();}} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-sm hover:bg-slate-100 dark:hover:bg-slate-700"><ImagePlus size={18}/>Фото</button>
   <button type="button" role="menuitem" onClick={()=>{setOpen(false);file.current?.click();}} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-sm hover:bg-slate-100 dark:hover:bg-slate-700"><File size={18}/>Файл</button>
   <p className="px-3 pb-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">До 5 файлов · каждый до 10 МБ</p>
  </div>}
  <input ref={image} aria-label="Выбрать фото" type="file" accept="image/*" multiple className="hidden" onChange={pick} disabled={disabled}/>
  <input ref={file} aria-label="Выбрать файл" type="file" multiple className="hidden" onChange={pick} disabled={disabled}/>
 </div>;
};
const DraftPreview:React.FC<{file:File}>=({file})=>{
 const [url,setUrl]=useState(''),[failed,setFailed]=useState(false);
 useEffect(()=>{if(!/^image\/(jpeg|png|gif|webp)$/.test(file.type))return;const value=URL.createObjectURL(file);setUrl(value);setFailed(false);return()=>URL.revokeObjectURL(value);},[file]);
 return url&&!failed?<img src={url} alt="" className="size-12 shrink-0 rounded-lg object-cover" onError={()=>setFailed(true)}/>:<span className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-slate-200 text-slate-500 dark:bg-slate-700 dark:text-slate-300"><File size={21}/></span>;
};
export const SupportFileDrafts:React.FC<{draft:Draft;disabled?:boolean}>=({draft,disabled})=><>
 {draft.files.length>0&&<div aria-label="Выбранные файлы" className="mb-2 flex max-h-44 flex-wrap gap-2 overflow-y-auto">{draft.files.map((file,index)=><div key={file.name+file.lastModified+index} className="flex w-full min-w-0 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-slate-700 dark:bg-slate-900">
  <DraftPreview file={file}/><span className="min-w-0 flex-1"><span className="block truncate text-xs font-medium text-slate-800 dark:text-slate-200">{file.name}</span><span className="text-[11px] text-slate-500 dark:text-slate-400">{supportFileSize(file.size)}</span></span>
  <button type="button" aria-label={'Убрать '+file.name} disabled={disabled} onClick={()=>draft.remove(index)} className="flex size-10 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200 disabled:opacity-50 dark:hover:bg-slate-700"><X size={17}/></button>
 </div>)}</div>}
 {disabled&&draft.files.length>0&&<p role="status" className="mb-2 text-xs text-slate-500 dark:text-slate-400">Отправляем вложения…</p>}
 {draft.error&&<p role="alert" className="mb-2 text-xs text-rose-600 dark:text-rose-400">{draft.error}</p>}
</>;
const Attachment:React.FC<{file:SupportAttachment;own:boolean}>=({file,own})=>{
 const [url,setUrl]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[opened,setOpened]=useState(false),[retry,setRetry]=useState(0);
 const imageRef=useRef<HTMLButtonElement>(null);
 const [near,setNear]=useState(false);
 useEffect(()=>{if(!file.isImage)return;if(typeof IntersectionObserver==='undefined'){setNear(true);return;}const observer=new IntersectionObserver(rows=>{if(rows.some(row=>row.isIntersecting)){setNear(true);observer.disconnect();}},{rootMargin:'200px'});if(imageRef.current)observer.observe(imageRef.current);return()=>observer.disconnect();},[file.id,file.isImage]);
 const alive=useRef(true);useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 useEffect(()=>{if(!file.isImage||!near)return;const controller=new AbortController();let active=true,objectUrl='';setError('');
  api.support.attachment(file.id,controller.signal).then(blob=>{if(active){objectUrl=URL.createObjectURL(blob);setUrl(objectUrl);}}).catch(e=>{if(active)setError(e.message||'Не удалось загрузить фото.');});
  return()=>{active=false;controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
 },[file.id,file.isImage,near,retry]);
 useEffect(()=>{if(!opened)return;const close=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopPropagation();setOpened(false);}};document.addEventListener('keydown',close,true);return()=>document.removeEventListener('keydown',close,true);},[opened]);
 const download=async()=>{if(busy)return;setBusy(true);setError('');try{const blob=await api.support.attachment(file.id);if(alive.current)await saveFile(blob,file.name,blob.type);}catch(e){if(alive.current)setError(e instanceof Error?e.message:'Не удалось скачать файл.');}finally{if(alive.current)setBusy(false);}};
 return <div className="min-w-0">
  {file.isImage?<button ref={imageRef} type="button" disabled={!url} aria-label={'Открыть фото '+file.name} onClick={()=>setOpened(true)} className="flex h-40 min-w-[140px] w-full sm:h-48 items-center justify-center overflow-hidden rounded-xl bg-black/10">
   {url?<img src={url} alt={file.name} loading="lazy" className="max-h-full w-full object-contain"/>:error?<File size={20}/>:<LoaderCircle size={20} className="animate-spin"/>}
  </button>:<button type="button" disabled={busy} onClick={()=>void download()} className={`flex min-h-14 w-full min-w-0 items-center gap-2 rounded-xl border p-2.5 text-left ${own?'border-white/20 bg-white/10 text-white':'border-slate-200 bg-white/60 text-slate-800 dark:border-slate-600 dark:bg-slate-800/60 dark:text-slate-100'}`}>
   {busy?<LoaderCircle size={20} className="shrink-0 animate-spin"/>:<FileDown size={20} className="shrink-0"/>}<span className="min-w-0"><span className="block break-words text-xs font-semibold">{file.name}</span><span className="mt-0.5 block text-[11px] opacity-70">{busy?'Загружаем…':supportFileSize(file.size)}</span></span>
  </button>}
  {error&&<button type="button" onClick={()=>file.isImage?setRetry(v=>v+1):void download()} className={`mt-1 text-left text-xs ${own?'text-white':'text-rose-600 dark:text-rose-300'}`}>{error} Повторить</button>}
  {opened&&url&&<ModalPortal onClose={()=>setOpened(false)}><div role="dialog" aria-modal="true" aria-label={file.name} className="fixed inset-0 z-[10100] flex flex-col bg-slate-950/95 p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] text-white" onClick={e=>e.stopPropagation()}>
   <div className="flex items-center gap-2"><p className="min-w-0 flex-1 truncate text-sm">{file.name}</p><button type="button" disabled={busy} aria-label="Скачать фото" onClick={()=>void download()} className="flex size-11 items-center justify-center rounded-full hover:bg-white/10"><FileDown size={20}/></button><button type="button" aria-label="Закрыть фото" onClick={()=>setOpened(false)} className="flex size-11 items-center justify-center rounded-full hover:bg-white/10"><X size={22}/></button></div>
   {error&&<p role="alert" className="py-2 text-sm text-rose-300">{error}</p>}
   <div className="flex min-h-0 flex-1 items-center justify-center" onClick={()=>setOpened(false)}><img src={url} alt={file.name} className="max-h-full max-w-full object-contain" onClick={e=>e.stopPropagation()}/></div>
  </div></ModalPortal>}
 </div>;
};
export const SupportMessageFiles:React.FC<{files?:SupportAttachment[];own:boolean}>=({files,own})=>!files?.length?null:<div className="mb-1 min-w-0 space-y-2">{files.map(file=><Attachment key={file.id} file={file} own={own}/>)}</div>;
