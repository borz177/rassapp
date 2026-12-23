import { canEmployee } from '../shared/employeeAccess';
import React,{useEffect,useId,useRef,useState} from 'react';
import { CheckCircle2, ChevronDown, Copy, Download, FileSignature, LoaderCircle, Send, XCircle } from 'lucide-react';
import { contractSigningApi } from '../services/contractSigning';
import { contractDocument,contractPdfFile,type PrintContractContext } from './contractPrint';
import { signingSource,stableSigningJson,signingSendMode,guarantorSigningEnabled } from '../shared/contractSigning.js';
import { signingLabel,signingSendState,type SigningRequest,type SigningChatShare } from '../src/contractSigning';
import { appConfirm } from '../src/dialogs';
import SigningChatConfirmation from './SigningChatConfirmation';
import {useContractSigningStatus} from '../src/hooks/useContractSigningStatus';
import {sessionOwnerId} from '../services/offlineStorage';
const button='inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold disabled:opacity-45';
export default function ContractSigningPanel({context,prepare,readOnly=false,autoCreate=false,autoOpenChat=false,collapsible=false,onBusyChange,onOpenDetails}:{context:PrintContractContext;prepare?:()=>Promise<{blob:Blob;number:string}>;readOnly?:boolean;autoCreate?:boolean;autoOpenChat?:boolean;collapsible?:boolean;onBusyChange?:(pending:boolean)=>void;onOpenDetails?:(hasRequest:boolean)=>void}){
  const {sale,user,appSettings}=context,customer=context.customers.find(c=>c.id===sale.customerId);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [expanded,setExpanded]=useState(false),detailsId=useId();
  const [chatShare,setChatShare]=useState<(SigningChatShare&{requestId:string;signerRole?:'buyer'|'guarantor'})|null>(null);
  const prepared=useRef<{blob:Blob;number:string;source:unknown;operationKey:string}|null>(null);
  const automaticAction=useRef<(()=>void)|null>(null),autoStarted=useRef(false),actionBusy=useRef(false);
  const sourceKey=stableSigningJson(signingSource(sale,customer,appSettings));
  const status=useContractSigningStatus(sale.id,sourceKey,user?.id||'',user?.role!=='investor'&&canEmployee(user,'documents'));
  const items=status.items||[],loading=status.loading,loadError=status.error,setItems=status.setItems,refresh=status.refresh;
  const latest=items[0],canWrite=!readOnly&&user?.role!=='investor'&&canEmployee(user,'documents')&&canEmployee(user,'whatsapp')&&
    (canEmployee(user,'createContract')||canEmployee(user,'editContract'));
  useEffect(()=>{
    const changed=(event:Event)=>{const id=(event as CustomEvent).detail?.requestId;if(user?.id===sessionOwnerId()&&items.some(item=>item.id===id)){
      setNotice('Доступна обновлённая подписанная версия. Откройте файл ещё раз, чтобы увидеть её.');void refresh();
    }};
    window.addEventListener('contract-signing-document-updated',changed);return()=>window.removeEventListener('contract-signing-document-updated',changed);
  },[items,user?.id]);

  const manualMode=signingSendMode(appSettings)==='manual';
  useEffect(()=>{
    if(chatShare&&latest&&(latest.id!==chatShare.requestId||latest.status!=='pending'||!latest.current||latest.parties?.find(p=>p.signerRole===(chatShare.signerRole||'buyer'))?.status==='signed'))setChatShare(null);
  },[chatShare,latest?.id,latest?.status,latest?.current]);
  const canCreate=!latest||latest.status!=='signed'||!latest.current;
  const automaticStart=canWrite&&((autoCreate&&!manualMode&&!items.length)||(autoOpenChat&&manualMode&&canCreate));
  const pending=busy||(automaticStart&&!autoStarted.current&&!loadError&&!error);
  useEffect(()=>{onBusyChange?.(pending);},[pending,onBusyChange]);
  useEffect(()=>{
    if(automaticStart&&!loading&&!loadError&&!autoStarted.current&&automaticAction.current){autoStarted.current=true;automaticAction.current();}
  },[automaticStart,loading,loadError]);
  useEffect(()=>{prepared.current=null;},[sourceKey,sale.id]);
  if(user?.role==='investor'||!canEmployee(user,'documents'))return null;
  const action=async(fn:()=>Promise<void>)=>{if(actionBusy.current)return;actionBusy.current=true;setBusy(true);setError('');setNotice('');try{await fn();}catch(e:any){setError(e.message||'Не удалось выполнить действие.');}finally{actionBusy.current=false;setBusy(false);}};
  const createRequest=async(sendWhatsApp:boolean)=>{
    const session=sessionOwnerId();
    if(!session||session!==user?.id)throw new Error('Аккаунт изменился. Откройте сохранённый договор заново.');
    if(!prepared.current){
      const source=JSON.parse(stableSigningJson(signingSource(sale,customer,appSettings)));
      const frozenContext:PrintContractContext={...context,sale:structuredClone(sale),
        appSettings:appSettings?structuredClone(appSettings):undefined,user:user?structuredClone(user):user,
        customers:context.customers.map(item=>item.id===sale.customerId?structuredClone(item):item)};
      let file;if(prepare)file=await prepare();else{const number=contractDocument(frozenContext).number;if(!number)throw new Error('Номер договора пока недоступен. Дождитесь синхронизации.');file={...await contractPdfFile(frozenContext,'contract'),number};}
      prepared.current={blob:file.blob,number:file.number,source,operationKey:crypto.randomUUID()};
    }
    if(sessionOwnerId()!==session)throw new Error('Аккаунт изменился. Откройте сохранённый договор заново.');
    const request=await contractSigningApi.create(sale.id,{...prepared.current,sendWhatsApp});
    if(sessionOwnerId()!==session)throw new Error('Аккаунт изменился. Откройте сохранённый договор заново.');
    setItems([request,...items.filter(i=>i.id!==request.id).map(i=>i.status==='pending'?{...i,status:'revoked' as const}:i)]);
    window.dispatchEvent(new Event('contract-signing-changed'));
    prepared.current=null;setNotice(request.parties&&request.parties.length>1?'Ссылки для покупателя и поручителя созданы.':request.delivery?.status==='queued'?'Ссылка сохранена в очереди WhatsApp.':'Персональная ссылка создана.');
    return request;
  };
  const create=()=>action(async()=>{
    if(latest&&latest.status==='pending'){
      if(!await appConfirm('Создать новую ссылку? Предыдущая неподписанная ссылка перестанет работать.'))return;
      prepared.current=null;
    }
    await createRequest(!manualMode&&!!appSettings?.whatsapp?.enabled);
  });
  const openChat=(role:'buyer'|'guarantor'='buyer')=>action(async()=>{
    const request=latest?.status==='pending'&&latest.current?latest:await createRequest(false);
    const share=await contractSigningApi.share(request.id,role);
    setChatShare({...share,requestId:request.id,signerRole:role});setNotice('Текст и ссылка подготовлены. Сообщение нужно отправить в WhatsApp.');
  });
  const startCreate=()=>manualMode&&!(latest?.parties&&latest.parties.length>1)?openChat():create();
  automaticAction.current=()=>{void startCreate();};
  const copy=()=>action(async()=>{if(!latest?.url)return;await navigator.clipboard.writeText(latest.url);setNotice('Ссылка скопирована.');});
  const delivery=latest?.delivery;
  const deliveryText=delivery?.status==='sent'?'Ссылка передана в WhatsApp.':delivery?.status==='queued'||delivery?.status==='sending'?'Ссылка в очереди WhatsApp.':delivery?.status==='unknown'?'Результат отправки не подтверждён. Проверьте чат перед повтором.':delivery?.message||'';
  const unavailable=!!loadError&&status.items===null;
  if(onOpenDetails){
    const deliveryState=signingSendState(latest,manualMode,guarantorSigningEnabled(appSettings));
    const state=pending?'sending':deliveryState==='idle'&&(error||loadError)?'check':deliveryState;
    const label={idle:'Отправить на подпись',sending:'Отправляется…',sent:'Отправлено',signed:'Подписано',ready:'Ссылка готова',check:'Проверить отправку',failed:'Не удалось отправить',partial:'Отправлено частично'}[state];
    return <button type="button" onClick={()=>onOpenDetails(!!latest)} disabled={pending||!customer||!canWrite}
      aria-busy={state==='sending'} aria-label={'Подпись клиента: '+label}
      className="btn-press flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-3 font-bold text-white disabled:cursor-progress disabled:opacity-70">
      {state==='sending'?<LoaderCircle size={18} className="animate-spin" aria-hidden="true"/>:['sent','signed'].includes(state)?<CheckCircle2 size={18} aria-hidden="true"/>:<FileSignature size={18} aria-hidden="true"/>}
      <span role="status" aria-live="polite">{label}</span>
    </button>;
  }
  const badge=(latest||collapsible)&&<span className={'rounded-full px-2.5 py-1 text-xs font-semibold '+(unavailable?'bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300':latest?.status==='signed'&&latest.current?'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300':'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-200')}>{loading?'Проверяем…':unavailable?'Не удалось проверить':<>{latest?.status==='signed'&&latest.current&&<CheckCircle2 size={12} className="mr-1 inline"/>}{latest?signingLabel(latest):'Не отправлен'}</>}</span>;
  return <section aria-label="Электронное подписание договора" className={'rounded-2xl border border-slate-200 bg-white text-left dark:border-slate-700 dark:bg-slate-800'+(collapsible?'':' space-y-3 p-4')}>
    {collapsible?<button type="button" aria-expanded={expanded} aria-controls={detailsId} disabled={busy} onClick={()=>setExpanded(value=>!value)} className="flex min-h-14 w-full items-center gap-3 rounded-2xl p-4 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500">
      <FileSignature size={18} className="shrink-0 text-slate-500 dark:text-slate-400"/>
      <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1"><span className="text-sm font-semibold text-slate-800 dark:text-slate-100">{latest?.parties&&latest.parties.length>1?'Подписи договора':'Подпись клиента'}</span>{badge}</span>
      <ChevronDown size={17} className={'shrink-0 text-slate-400 transition-transform '+(expanded?'rotate-180':'')}/>
    </button>:<div className="flex flex-wrap items-center justify-between gap-2"><h3 className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100"><FileSignature size={17}/>{latest?.parties&&latest.parties.length>1?'Подписи договора':'Подпись клиента'}</h3>{badge}</div>}
    <div id={detailsId} hidden={collapsible&&!expanded} className={'space-y-3'+(collapsible?' border-t border-slate-100 p-4 dark:border-slate-700':'')}>
    {loading?<p className="text-xs text-slate-500">Проверяем подпись…</p>:!latest&&!error?<p className="text-sm text-slate-500 dark:text-slate-400">Клиент откроет сохранённый PDF по ссылке и поставит подпись пальцем, без SMS и регистрации.</p>:null}
    {(error||loadError)&&<p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error||(status.items!==null?'Не удалось обновить подпись. Показаны последние полученные сведения. '+loadError:loadError)}</p>}
    {notice&&<p role="status" className="text-sm text-blue-700 dark:text-blue-300">{notice}</p>}
    {latest&&<div className="space-y-2 text-xs text-slate-500 dark:text-slate-400"><p>Версия {latest.version}{latest.signedAt?' · '+new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Moscow'}).format(new Date(latest.signedAt))+' МСК':''}</p>{latest.status==='signed'?<p>Подписано по персональной ссылке.</p>:latest.status==='pending'?<p>Ссылка действует до {new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Moscow'}).format(new Date(latest.expiresAt))} МСК.</p>:null}{!manualMode&&deliveryText&&!(latest.parties&&latest.parties.length>1)&&<p>{deliveryText}</p>}{latest?.hasGuarantor&&!latest.parties?.some(p=>p.signerRole==='guarantor')&&<p className="text-amber-700 dark:text-amber-300">Эта отметка относится только к клиенту. Подпись поручителя она не подтверждает.</p>}</div>}
    {latest?.parties&&latest.parties.length>1&&<div className="grid gap-3 sm:grid-cols-2">{latest.parties.map(p=><div key={p.signerRole} className="rounded-xl border border-slate-200 p-3 dark:border-slate-600 space-y-2">
      <div className="flex items-center justify-between gap-2"><span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{p.signerRole==='guarantor'?'Поручитель':'Покупатель'}</span><span className={'text-xs font-semibold '+(p.status==='signed'?'text-emerald-700 dark:text-emerald-300':'text-slate-600 dark:text-slate-300')}>{p.status==='signed'?'Подписано':p.status==='pending'?'Ожидает подписи':p.status==='expired'?'Ссылка истекла':p.status==='revoked'?'Ссылка отозвана':'Условия изменились'}</span></div>
      <p className="text-sm font-medium text-slate-800 dark:text-slate-100 break-words">{p.signerName}</p>
      {p.signedAt&&<p className="text-xs text-slate-500 dark:text-slate-400">{new Date(p.signedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</p>}
      {p.delivery&&p.status==='pending'&&<p className="text-xs text-slate-500 dark:text-slate-400">{p.delivery.status==='sent'?'Ссылка передана в WhatsApp.':['queued','sending'].includes(p.delivery.status)?'Ссылка в очереди WhatsApp.':p.delivery.status==='unknown'?'Результат отправки не подтверждён. Проверьте чат.':p.delivery.message}</p>}
      {p.status==='pending'&&<div className="flex flex-wrap gap-1">
        <button type="button" className={button+' text-blue-700 dark:text-blue-300'} disabled={busy||!p.url} onClick={()=>action(async()=>{await navigator.clipboard.writeText(p.url!);setNotice('Ссылка '+(p.signerRole==='guarantor'?'поручителя':'покупателя')+' скопирована.');})}><Copy size={14}/>Ссылка</button>
        {canWrite&&<button type="button" className={button+' text-blue-700 dark:text-blue-300'} disabled={busy} onClick={()=>openChat(p.signerRole)}>Чат WhatsApp</button>}
        {canWrite&&!manualMode&&(p.signerRole==='buyer'||guarantorSigningEnabled(appSettings))&&appSettings?.whatsapp?.enabled&&(!p.delivery||['failed','skipped','enqueue_failed','not_connected'].includes(p.delivery.status))&&<button type="button" className={button+' text-blue-700 dark:text-blue-300'} disabled={busy} onClick={()=>action(async()=>{await contractSigningApi.send(latest.id,p.signerRole);await refresh();})}><Send size={14}/>Отправить</button>}
        {canWrite&&<button type="button" className={button+' text-slate-500 dark:text-slate-400'} disabled={busy} onClick={()=>action(async()=>{if(await appConfirm(p.signerRole==='guarantor'?'Отозвать неподписанную ссылку поручителя?':'Отозвать неподписанные ссылки этой версии договора?')){await contractSigningApi.revoke(latest.id,p.signerRole);await refresh();}})}>Отозвать</button>}
      </div>}
    </div>)}</div>}
    <div className="flex flex-wrap gap-2">
      {canWrite&&!loading&&canCreate&&<button type="button" className={button+' bg-blue-600 text-white'} disabled={busy||!customer} onClick={startCreate}>{busy?<LoaderCircle size={16} className="animate-spin"/>:<FileSignature size={16}/>} {manualMode&&latest?.status==='pending'&&!(latest?.parties&&latest.parties.length>1)?'Открыть чат WhatsApp':!manualMode&&latest?'Создать новую ссылку':'Отправить на подпись'}</button>}
      {manualMode&&canWrite&&latest?.status==='pending'&&<button type="button" className={button+' bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200'} disabled={busy} onClick={create}>Создать новую ссылку</button>}
      {latest?.status==='pending'&&latest.url&&!(latest.parties&&latest.parties.length>1)&&<><button type="button" className={button+' bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200'} disabled={busy} onClick={copy}><Copy size={15}/>Ссылка</button>{canWrite&&!manualMode&&appSettings?.whatsapp?.enabled&&(!delivery||['failed','skipped','enqueue_failed','not_connected'].includes(delivery.status))&&<button type="button" className={button+' bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200'} disabled={busy} onClick={()=>action(async()=>{const result=await contractSigningApi.send(latest.id);setItems(items.map(item=>item.id===latest.id?{...item,delivery:result.delivery}:item));await refresh();})}><Send size={15}/>{delivery?'Повторить отправку':'WhatsApp'}</button>}{canWrite&&<button type="button" className={button+' text-slate-500'} disabled={busy} onClick={()=>action(async()=>{if(await appConfirm('Отозвать ссылку? Клиент больше не сможет подписать по ней договор.')){await contractSigningApi.revoke(latest.id);setItems(items.map(item=>item.id===latest.id?{...item,status:'revoked'}:item));await refresh();}})}><XCircle size={15}/>Отозвать</button>}</>}
      {(latest?.status==='signed'||latest?.hasSignatures)&&<button type="button" className={button+' bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200'} disabled={busy} onClick={()=>action(()=>contractSigningApi.download(latest.id,true,latest.signedSha256))}><Download size={15}/>{latest.parties&&latest.parties.length>1?'Договор с подписями':'Договор с подписью'}</button>}
    </div>
    {items.some((item,index)=>index>0&&(item.status==='signed'||item.hasSignatures))&&<details className="text-xs text-slate-500 dark:text-slate-400"><summary className="cursor-pointer py-2">Подписанные версии</summary><div className="space-y-2">{items.filter((item,index)=>index>0&&(item.status==='signed'||item.hasSignatures)).map(item=><button type="button" key={item.id} disabled={busy} className="block min-h-11 text-blue-600 dark:text-blue-400" onClick={()=>action(()=>contractSigningApi.download(item.id,true,item.signedSha256))}>Версия {item.version} · скачать сохранённый PDF</button>)}</div></details>}
    </div>
    {chatShare&&<SigningChatConfirmation share={chatShare} onClose={()=>setChatShare(null)}/>}
  </section>;
}
