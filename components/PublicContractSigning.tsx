import React,{lazy,Suspense,useEffect,useMemo,useState,useRef} from 'react';
import { CheckCircle2, FileText, Download, ShieldCheck, ChevronLeft, LoaderCircle, ArrowRight, ExternalLink } from 'lucide-react';
import SignaturePad from './SignaturePad';
import { createPublicSigningApi } from '../src/publicSigningApi';
import type { SigningRequest, SignatureStrokes } from '../src/contractSigning';
import { signingConsent } from '../shared/contractSigning.js';
import { isSigningToken } from '../shared/signingLink.js';
const PdfViewer=lazy(()=>import('./PublicSigningPdfViewer'));
const primaryColor=' bg-[#2563eb] text-white hover:bg-[#1d4ed8]';
const button='inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold disabled:opacity-45';
// Ошибка необязательного просмотра не должна скрывать ссылку PDF и подписание.
class PdfPreviewBoundary extends React.Component<{children:React.ReactNode},{failed:boolean}>{
  declare props:{children:React.ReactNode};
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed?<p role="status" className="py-5 text-sm text-slate-700 dark:text-slate-200">Просмотр недоступен в этом браузере. Откройте PDF отдельно над документом.</p>:this.props.children;}
}
export default function PublicContractSigning(){
  const [token]=useState(()=>location.hash.slice(1));
  const api=useMemo(()=>createPublicSigningApi(token),[token]);
  const [pdfBlob,setPdfBlob]=useState<Blob|null>(null);
  const [info,setInfo]=useState<SigningRequest|null>(null),[url,setUrl]=useState(''),[nonce,setNonce]=useState('');
  const [stage,setStage]=useState<'document'|'signature'|'done'>('document'),[consent,setConsent]=useState(false),[strokes,setStrokes]=useState<SignatureStrokes>([]);
  const [signatureAspectRatio,setSignatureAspectRatio]=useState<number|undefined>();
  const [busy,setBusy]=useState(true),[error,setError]=useState('');
  const activeUrl=useRef('');
  const replaceUrl=(next:string)=>{if(activeUrl.current)URL.revokeObjectURL(activeUrl.current);activeUrl.current=next;setUrl(next);};
  useEffect(()=>()=>{if(activeUrl.current)URL.revokeObjectURL(activeUrl.current);},[]);
  const verifiedPdf=async(initial:SigningRequest,signed:boolean)=>{
    let data=initial;
    for(let attempt=0;attempt<3;attempt++){
      const pdf=await api.pdf(signed);
      if(pdf.hash===(signed?data.signedSha256:data.originalSha256))return {data,pdf};
      if(!signed)break;
      // Вторая сторона могла подписать между ответом и скачиванием общей копии.
      data=await api.info();
      if(pdf.hash===data.signedSha256)return {data,pdf};
    }
    throw new Error('Не удалось проверить сохранённый PDF. Обновите страницу для получения актуальной копии.');
  };

  useEffect(()=>{
    let live=true,created='';
    const load=async()=>{
      if(!isSigningToken(token))throw new Error('В ссылке нет доступа к договору. Откройте полное сообщение продавца.');
      const initial=await api.info(),{data,pdf}=await verifiedPdf(initial,initial.status==='signed');
      created=URL.createObjectURL(pdf.blob);if(live){setPdfBlob(pdf.blob);setInfo(data);replaceUrl(created);if(data.status==='signed')setStage('done');}else URL.revokeObjectURL(created);
    };
    load().catch(e=>{if(live)setError(e.message||'Не удалось открыть договор.');}).finally(()=>{if(live)setBusy(false);});
    return()=>{live=false;if(created)URL.revokeObjectURL(created);};
  },[api,token]);
  const advance=async()=>{if(!info||!url||busy)return;setBusy(true);setError('');try{const result=await api.review(info.originalSha256);setNonce(result.nonce);setStage('signature');}catch(e:any){setError(e.message);}finally{setBusy(false);}};
  const sign=async()=>{
    if(!info||!consent||!strokes.length||busy||!nonce)return;
    setBusy(true);setError('');
    try{
      const signed=await api.sign({nonce,documentHash:info.originalSha256,strokes,signatureAspectRatio});
      setInfo(signed);setStage('done');setNonce('');setStrokes([]);
      replaceUrl('');setPdfBlob(null);
      // Подписанный PDF — подпись в поле покупателя и лист подтверждения.
      const {data,pdf}=await verifiedPdf(signed,true);setInfo(data);
      replaceUrl(URL.createObjectURL(pdf.blob));
    }catch(e:any){setError(e.message||'Не удалось сохранить подпись.');}finally{setBusy(false);}
  };
  useEffect(()=>{window.scrollTo({top:0});document.getElementById('signing-stage-heading')?.focus({preventScroll:true});},[stage]);
  const signedAt=info?.signedAt?new Intl.DateTimeFormat('ru-RU',{dateStyle:'long',timeStyle:'short',timeZone:'Europe/Moscow'}).format(new Date(info.signedAt)):'';
  return <main className="min-h-dvh bg-slate-50 px-3 py-4 text-slate-900 sm:px-4 sm:py-8 dark:bg-slate-950 dark:text-slate-100">
    <div className="mx-auto max-w-3xl space-y-4">
      <header className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100"><FileText size={22} className="text-[#2563eb] dark:text-blue-300"/>FinUchet</span>
        <span className="text-xs text-slate-600 dark:text-slate-300">Подписание договора</span>
      </header>
      <section className="min-w-0 overflow-hidden rounded-3xl border border-slate-200 bg-[#ffffff] shadow-sm dark:border-slate-700 dark:bg-[#0f172a]">
        <div className="space-y-3 border-b border-slate-200 px-4 py-4 sm:px-6 dark:border-slate-700">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">{info?'Договор '+info.number:'Договор рассрочки'}</h1>
            {info&&<span className={'rounded-full px-3 py-1 text-xs font-semibold '+(stage==='done'?'bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200':'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200')}>{stage==='done'?'Подписано':'Ожидает подписи'}</span>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 break-words text-sm text-slate-600 dark:text-slate-300">{info?.companyName||'Персональная ссылка на документ'}</p>
            {info&&stage==='document'&&<button type="button" className={button+primaryColor+' w-full sm:w-auto'} disabled={busy||!url} onClick={advance}>
              {busy?<LoaderCircle size={17} className="animate-spin"/>:<ArrowRight size={17}/>}Перейти к подписи
            </button>}
          </div>
        </div>
        <div className="space-y-4 px-3 py-4 sm:px-6 sm:py-5">
          {busy&&!info&&<div role="status" className="flex items-center gap-2 py-10 text-sm text-slate-600 dark:text-slate-300"><LoaderCircle className="animate-spin" size={18}/>Открываем сохранённый документ…</div>}
          {error&&<div role="alert" className="space-y-3 rounded-xl bg-rose-50 p-4 text-sm text-rose-800 dark:bg-rose-950 dark:text-rose-200"><p>{error}</p><button className="min-h-11 underline" type="button" onClick={()=>location.reload()}>Обновить страницу</button></div>}
          {info&&stage==='document'&&<>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">Проверьте договор и график платежей</h2>
              <a className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-[#1d4ed8] dark:text-slate-200" href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"><ExternalLink size={16}/>Открыть PDF отдельно</a>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">{info.signerRole==='guarantor'?'Поручитель':'Покупатель'}: {info.signerName||info.customerName} · версия {info.version}</p>
            {pdfBlob&&<PdfPreviewBoundary><Suspense fallback={<div role="status" className="flex min-h-64 items-center justify-center gap-2 text-sm text-slate-600 dark:text-slate-300"><LoaderCircle size={18} className="animate-spin"/>Подготавливаем просмотр…</div>}><PdfViewer blob={pdfBlob} number={info.number}/></Suspense></PdfPreviewBoundary>}
          </>}
          {info&&stage==='signature'&&<>
            <button type="button" className="flex min-h-11 items-center gap-1 text-sm font-medium text-[#1d4ed8] dark:text-slate-200" onClick={()=>setStage('document')} disabled={busy}><ChevronLeft size={17}/>Вернуться к договору</button>
            <div><h2 id="signing-stage-heading" tabIndex={-1} className="text-lg font-semibold text-slate-900 outline-none dark:text-white">{info.signerRole==='guarantor'?'Подпишите договор как поручитель':'Подпишите договор'}</h2><p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{info.signerName||info.customerName} · договор {info.number} · версия {info.version}</p></div>
            <SignaturePad value={strokes} onChange={(value,ratio)=>{setStrokes(value);setSignatureAspectRatio(ratio);}} disabled={busy}/>
            <label className="flex cursor-pointer items-start gap-3 py-2 text-sm leading-relaxed text-slate-700 dark:text-slate-200"><input className="mt-0.5 h-5 w-5 shrink-0 accent-[#2563eb]" type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/><span>{signingConsent(info.signerRole)}</span></label>
            <button className={button+primaryColor+' w-full'} type="button" disabled={busy||!consent||strokes.reduce((n,s)=>n+s.length,0)<6} onClick={sign}>{busy?<LoaderCircle size={18} className="animate-spin"/>:<ShieldCheck size={18}/>} {busy?'Сохраняем подпись…':'Подписать договор'}</button>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">Подтверждение относится к показанной версии PDF. Перед нажатием проверьте документ и свою подпись.</p>
          </>}
          {info&&stage==='done'&&<>
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-300"><CheckCircle2 size={30}/></div>
            <div><h2 id="signing-stage-heading" tabIndex={-1} className="text-xl font-bold text-slate-900 outline-none dark:text-white">{info.completed===false?'Ваша подпись сохранена':'Договор подписан'}</h2><p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Подпись сохранена. {signedAt&&signedAt+' МСК.'}</p></div>
            <dl className="grid gap-4 border-y border-slate-200 py-4 text-sm sm:grid-cols-2 dark:border-slate-700"><div><dt className="text-slate-600 dark:text-slate-300">{info.signerRole==='guarantor'?'Поручитель':'Покупатель'}</dt><dd className="mt-1 font-medium text-slate-900 dark:text-slate-100">{info.signerName||info.customerName}</dd></div><div><dt className="text-slate-600 dark:text-slate-300">Документ</dt><dd className="mt-1 font-medium text-slate-900 dark:text-slate-100">{info.number} · версия {info.version}</dd></div></dl>
            {info.completed===false&&<p className="text-sm text-slate-600 dark:text-slate-300">{info.otherPartyStatus==='revoked'?'Ссылка второй стороны отозвана.':info.otherPartyStatus==='expired'?'Срок ссылки второй стороны истёк.':'Договор ожидает подписи '+(info.signerRole==='guarantor'?'покупателя':'поручителя')+'.'} Можно скачать копию с уже поставленной подписью.</p>}
            {!info.current&&<p className="text-sm text-amber-800 dark:text-amber-200">Это ранее подписанная версия. Текущие условия договора могли измениться.</p>}
            {url?<a className={button+primaryColor+' w-full'} href={url} download="Договор с подтверждением подписи.pdf" referrerPolicy="no-referrer"><Download size={18}/>Скачать договор с подписью</a>:<p role="status" className="text-sm text-slate-600 dark:text-slate-300">{busy?'Подготавливаем подписанную копию…':'Обновите страницу для получения подписанной копии.'}</p>}
          </>}
        </div>
      </section>
      <p className="text-center text-xs text-slate-600 dark:text-slate-300">Персональная ссылка. Не пересылайте её другим людям.</p>
    </div>
  </main>;
}
