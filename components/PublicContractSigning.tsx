import React,{useEffect,useMemo,useState,useRef} from 'react';
import { CheckCircle2, FileText, Download, ShieldCheck, ChevronLeft, LoaderCircle } from 'lucide-react';
import SignaturePad from './SignaturePad';
import { createPublicSigningApi } from '../src/publicSigningApi';
import type { SigningRequest, SignatureStrokes } from '../src/contractSigning';
import { SIGNING_CONSENT } from '../shared/contractSigning.js';
const button='inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold disabled:opacity-45';
export default function PublicContractSigning(){
  const [token]=useState(()=>location.hash.slice(1));
  const api=useMemo(()=>createPublicSigningApi(token),[token]);
  const [info,setInfo]=useState<SigningRequest|null>(null),[url,setUrl]=useState(''),[nonce,setNonce]=useState('');
  const [stage,setStage]=useState<'document'|'signature'|'done'>('document'),[consent,setConsent]=useState(false),[strokes,setStrokes]=useState<SignatureStrokes>([]);
  const [busy,setBusy]=useState(true),[error,setError]=useState('');
  const activeUrl=useRef('');
  const replaceUrl=(next:string)=>{if(activeUrl.current)URL.revokeObjectURL(activeUrl.current);activeUrl.current=next;setUrl(next);};
  useEffect(()=>()=>{if(activeUrl.current)URL.revokeObjectURL(activeUrl.current);},[]);
  useEffect(()=>{
    let live=true,created='';
    const load=async()=>{
      if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new Error('В ссылке нет доступа к договору. Откройте полное сообщение продавца.');
      const data=await api.info(),pdf=await api.pdf(data.status==='signed');
      if(pdf.hash!==(data.status==='signed'?data.signedSha256:data.originalSha256))throw new Error('Не удалось проверить сохранённый PDF. Не подписывайте его и обратитесь к продавцу.');
      created=URL.createObjectURL(pdf.blob);if(live){setInfo(data);replaceUrl(created);if(data.status==='signed')setStage('done');}else URL.revokeObjectURL(created);
    };
    load().catch(e=>{if(live)setError(e.message||'Не удалось открыть договор.');}).finally(()=>{if(live)setBusy(false);});
    return()=>{live=false;if(created)URL.revokeObjectURL(created);};
  },[api,token]);
  const advance=async()=>{if(!info||!url||busy)return;setBusy(true);setError('');try{const result=await api.review(info.originalSha256);setNonce(result.nonce);setStage('signature');}catch(e:any){setError(e.message);}finally{setBusy(false);}};
  const sign=async()=>{
    if(!info||!consent||!strokes.length||busy||!nonce)return;
    setBusy(true);setError('');
    try{
      const signed=await api.sign({nonce,documentHash:info.originalSha256,strokes});
      setInfo(signed);setStage('done');setNonce('');setStrokes([]);
      replaceUrl('');
      // Подписанный PDF — сохранённые исходные страницы плюс лист подтверждения.
      const pdf=await api.pdf(true);if(pdf.hash!==signed.signedSha256)throw new Error('Подпись сохранена, но копию PDF не удалось проверить. Обновите страницу для скачивания.');
      replaceUrl(URL.createObjectURL(pdf.blob));
    }catch(e:any){setError(e.message||'Не удалось сохранить подпись.');}finally{setBusy(false);}
  };
  const signedAt=info?.signedAt?new Intl.DateTimeFormat('ru-RU',{dateStyle:'long',timeStyle:'short',timeZone:'Europe/Moscow'}).format(new Date(info.signedAt)):'';
  return <main className="min-h-dvh bg-slate-50 px-4 py-6 text-slate-900 sm:py-10 dark:bg-slate-950 dark:text-slate-100"><div className="mx-auto max-w-3xl space-y-5"><header className="flex items-center justify-between gap-4"><span className="flex items-center gap-2 font-semibold"><FileText size={22} className="text-blue-600"/>FinUchet</span><span className="text-xs text-slate-500 dark:text-slate-400">Подписание договора</span></header>
    <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"><div className="space-y-2 border-b border-slate-100 px-5 py-6 sm:px-7 dark:border-slate-800"><div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-xl font-bold">{info?'Договор '+info.number:'Договор рассрочки'}</h1>{info&&<span className={'rounded-full px-3 py-1 text-xs font-semibold '+(stage==='done'?'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300':'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300')}>{stage==='done'?'Подписано':'Ожидает подписи'}</span>}</div><p className="text-sm text-slate-500 dark:text-slate-400">{info?.companyName||'Персональная ссылка на документ'}</p></div>
      <div className="space-y-5 px-5 py-6 sm:px-7">
        {busy&&!info&&<div role="status" className="flex items-center gap-2 py-10 text-sm text-slate-500"><LoaderCircle className="animate-spin" size={18}/>Открываем сохранённый документ…</div>}
        {error&&<div role="alert" className="space-y-3 rounded-xl bg-rose-50 p-4 text-sm text-rose-800 dark:bg-rose-950 dark:text-rose-200"><p>{error}</p><button className="underline" type="button" onClick={()=>location.reload()}>Обновить страницу</button></div>}
        {info&&stage==='document'&&<><div><h2 className="font-semibold">Проверьте договор и график платежей</h2><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{info.customerName} · версия {info.version}</p></div><iframe title={'Договор '+info.number} src={url} className="h-[55dvh] min-h-72 w-full rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-700"/><div className="flex flex-wrap gap-3"><a className={button+' border border-slate-200 dark:border-slate-700'} href={url} target="_blank" rel="noopener noreferrer"><FileText size={17}/>Открыть PDF отдельно</a><button type="button" className={button+' flex-1 bg-blue-600 text-white'} disabled={busy||!url} onClick={advance}>{busy?<LoaderCircle size={17} className="animate-spin"/>:null}Перейти к подписи</button></div></>}
        {info&&stage==='signature'&&<><button type="button" className="flex min-h-11 items-center gap-1 text-sm text-blue-600 dark:text-blue-400" onClick={()=>setStage('document')} disabled={busy}><ChevronLeft size={17}/>Вернуться к договору</button><div><h2 className="text-lg font-semibold">Подпишите договор</h2><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{info.customerName} · договор {info.number} · версия {info.version}</p></div><SignaturePad value={strokes} onChange={setStrokes} disabled={busy}/><label className="flex cursor-pointer items-start gap-3 py-2 text-sm"><input className="mt-0.5 h-5 w-5 shrink-0 accent-blue-600" type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/><span>{SIGNING_CONSENT}</span></label><button className={button+' w-full bg-blue-600 text-white'} type="button" disabled={busy||!consent||strokes.reduce((n,s)=>n+s.length,0)<6} onClick={sign}>{busy?<LoaderCircle size={18} className="animate-spin"/>:<ShieldCheck size={18}/>} {busy?'Сохраняем подпись…':'Подписать договор'}</button><p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">Подтверждение относится к показанной версии PDF. Перед нажатием проверьте документ и свою подпись.</p></>}
        {info&&stage==='done'&&<><div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400"><CheckCircle2 size={30}/></div><div><h2 className="text-xl font-bold">Договор подписан</h2><p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Подпись сохранена. {signedAt&&signedAt+' МСК.'}</p></div><dl className="grid gap-4 border-y border-slate-100 py-4 text-sm sm:grid-cols-2 dark:border-slate-800"><div><dt className="text-slate-500">Клиент</dt><dd className="mt-1 font-medium">{info.customerName}</dd></div><div><dt className="text-slate-500">Документ</dt><dd className="mt-1 font-medium">{info.number} · версия {info.version}</dd></div></dl>{!info.current&&<p className="text-sm text-amber-700 dark:text-amber-300">Это ранее подписанная версия. Текущие условия договора могли измениться.</p>}{url?<a className={button+' w-full bg-blue-600 text-white'} href={url} download="Договор с подтверждением подписи.pdf"><Download size={18}/>Скачать договор с подписью</a>:<p role="status" className="text-sm text-slate-500">{busy?'Подготавливаем подписанную копию…':'Обновите страницу для получения подписанной копии.'}</p>}</>}
      </div>
    </section><p className="text-center text-xs text-slate-500 dark:text-slate-400">Персональная ссылка. Не пересылайте её другим людям.</p>
  </div></main>;
}
