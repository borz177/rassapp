import React,{useEffect,useRef,useState} from 'react';
import {Copy,ExternalLink,FileText,Link2,LoaderCircle,MessageCircle,RefreshCw,ShieldCheck,XCircle} from 'lucide-react';
import GlassSheet from './GlassSheet';
import PortalPaymentMethodsEditor from './PortalPaymentMethodsEditor';
import {portalPaymentMethods,validatePortalPaymentMethods} from '../shared/portalPayments.js';
import {appConfirm} from '../src/dialogs';
import {toast} from '../src/toast';
import {sessionOwnerId} from '../services/offlineStorage';
import {customerPortalApi} from '../services/customerPortal';
import type {CustomerPortalOwner,PortalPaymentMethod} from '../src/customerPortal';
import {portalDate} from '../src/customerPortal';
import {contractPdfFile,type PrintContractContext} from './contractPrint';
import {portalDocumentSource} from '../shared/portalDocumentSource.js';
import {normalizePhoneForWhatsApp} from '../src/utils';
import type {Customer} from '../types';
const button='inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition disabled:opacity-50';
export default function CustomerPortalSheet({customer,context,onClose}:{customer:Customer;context:Omit<PrintContractContext,'sale'>;onClose:()=>void}){
 const [status,setStatus]=useState<CustomerPortalOwner|null>(null),[busy,setBusy]=useState(''),[error,setError]=useState(''),[editing,setEditing]=useState(false);
 const [commonMethods,setCommonMethods]=useState<PortalPaymentMethod[]>([]),[personalMethods,setPersonalMethods]=useState<PortalPaymentMethod[]>([]),[individual,setIndividual]=useState(false),[sellerPhone,setSellerPhone]=useState(''),[progress,setProgress]=useState('');
 const alive=useRef(true),locked=useRef(false),owner=useRef(sessionOwnerId());
 const current=()=>alive.current&&owner.current===sessionOwnerId();
 const reload=async()=>{const result=await customerPortalApi.status(customer.id);if(current()){setStatus(result);setIndividual(result.paymentOverride.enabled);setCommonMethods(portalPaymentMethods(result.settings) as PortalPaymentMethod[]);setPersonalMethods(portalPaymentMethods(result.paymentOverride) as PortalPaymentMethod[]);setSellerPhone(result.settings.sellerPhone||context.appSettings?.sellerPhone||context.user?.phone||'');}return result;};
 useEffect(()=>{alive.current=true;setBusy('load');void reload().catch(e=>{if(current())setError(e.message);}).finally(()=>{if(current())setBusy('');});return()=>{alive.current=false;};},[customer.id]);
 const action=async(key:string,run:()=>Promise<void>)=>{if(locked.current)return;locked.current=true;setBusy(key);setError('');try{await run();}catch(e:any){if(current())setError(e.message||'Не удалось обновить кабинет.');}finally{locked.current=false;if(current()){setBusy('');setProgress('');}}};
 const publish=async()=>{
  const sales=context.sales.filter(s=>s.customerId===customer.id&&s.type==='INSTALLMENT'&&['ACTIVE','COMPLETED'].includes(s.status));
  for(let i=0;i<sales.length;i++){
   if(!current())return;setProgress(`Документы: ${i+1} из ${sales.length}`);
   const sale=sales[i],file=await contractPdfFile({...context,sale},'contract');if(!current())return;
   await customerPortalApi.publish(customer.id,sale.id,file.blob,portalDocumentSource(sale,customer,context.appSettings||{}),file.number||'');
  }
 };
 const selectRequisites=(own:boolean)=>{
  if(!status||individual===own)return;setIndividual(own);
  if(own&&!personalMethods.length)setPersonalMethods(commonMethods.map(method=>({...method})));
 };
 const saveRequisites=()=>action('settings',async()=>{
  const paymentMethods=validatePortalPaymentMethods(individual?personalMethods:commonMethods) as PortalPaymentMethod[];
  if(individual)await customerPortalApi.requisites(customer.id,{enabled:true,paymentMethods});
  else{
   await customerPortalApi.settings({paymentMethods,sellerPhone});
   if(status?.paymentOverride.enabled)await customerPortalApi.requisites(customer.id,{enabled:false});
  }
  if(current()){await reload();setEditing(false);toast.success('Реквизиты сохранены');}
 });
 const create=()=>action('create',async()=>{await customerPortalApi.issue(customer.id);if(!current())return;await reload();await publish();if(current()){await reload();toast.success('Кабинет клиента готов');}});
 const rotate=()=>action('rotate',async()=>{if(!await appConfirm({title:'Заменить ссылку?',message:'Прежняя ссылка перестанет открываться. Новую нужно передать клиенту.',confirmLabel:'Заменить',cancelLabel:'Отмена'}))return;if(!current())return;await customerPortalApi.issue(customer.id,true);if(current()){await reload();toast.success('Ссылка заменена');}});
 const revoke=()=>action('revoke',async()=>{if(!await appConfirm({title:'Закрыть доступ?',message:'Клиент больше не сможет открыть кабинет по этой ссылке.',confirmLabel:'Закрыть доступ',cancelLabel:'Отмена'}))return;if(!current())return;await customerPortalApi.revoke(customer.id);if(current()){await reload();toast.success('Доступ закрыт');}});
 const share=()=>action('share',async()=>{
  const phone=normalizePhoneForWhatsApp(customer.phone);if(!phone)throw new Error('Добавьте телефон клиента или скопируйте ссылку.');
  if(!await appConfirm({title:'Открыть WhatsApp?',message:`Откроется чат с клиентом «${customer.name}» и ссылкой на его рассрочки. Сообщение нужно отправить в чате.`,confirmLabel:'Открыть чат',cancelLabel:'Отмена'}))return;
  if(!current()||!status?.active||!status.url)return;const latest=status;
  const text=`Ваши рассрочки\n\nОстаток долга, график платежей и документы — в личном кабинете:\n${latest.url}`;
  window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`,'_blank','noopener,noreferrer');
 });
 const copy=()=>action('copy',async()=>{if(!current()||!status?.active||!status.url)return;try{await navigator.clipboard.writeText(status.url);toast.success('Ссылка скопирована');}catch{throw new Error('Не удалось скопировать автоматически. Выделите ссылку и скопируйте её.');}});
 return <GlassSheet onClose={onClose} confirmClose={()=>!locked.current} title="Кабинет клиента" subtitle={customer.name}>
  <div className="space-y-4 p-4 sm:p-5">
   {error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
   {busy&&<div role="status" className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400"><LoaderCircle size={17} className="animate-spin"/>{progress||(busy==='load'?'Получаем сведения…':'Подготавливаем кабинет…')}</div>}
   <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">Одна ссылка на текущие и будущие рассрочки этого клиента: остатки, график, договоры и подтверждения оплат. Доступ без входа, ссылку можно отозвать.</p>
   {status?.active&&status.url?<>
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-900/50"><div className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100"><ShieldCheck size={17}/>Доступ открыт</div><p className="mt-1 text-xs text-slate-500">До {portalDate(status.expiresAt||'')}</p><p className="mt-3 break-all text-xs text-slate-600 dark:text-slate-300">{status.url}</p></div>
    <div className="grid grid-cols-2 gap-2"><button type="button" disabled={!!busy} onClick={()=>void copy()} className={button+' bg-indigo-600 text-white'}><Copy size={17}/>Копировать</button><button type="button" disabled={!!busy} onClick={()=>void share()} className={button+' bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-100'}><MessageCircle size={17}/>WhatsApp</button></div>
    <a href={status.url} target="_blank" rel="noopener noreferrer" className={button+' w-full text-slate-600 dark:text-slate-300'}><ExternalLink size={16}/>Посмотреть кабинет</a>
   </>:status&&<button type="button" disabled={!!busy} onClick={()=>void create()} className={button+' w-full bg-indigo-600 text-white'}><Link2 size={17}/>Создать ссылку</button>}
   {status&&<div className="rounded-xl border border-slate-200 p-4 dark:border-slate-700"><div className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-white"><FileText size={17}/>Договоры<span className="ml-auto text-xs font-normal text-slate-500">{status.documents.ready} из {status.documents.total}</span></div><p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">Остатки и оплаты обновляются из учёта. Если менялись договор или оплаты, обновите PDF-копии.</p><button type="button" disabled={!!busy} onClick={()=>void action('publish',async()=>{await publish();if(current()){await reload();toast.success('Документы обновлены');}})} className={button+' mt-3 w-full bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-100'}><RefreshCw size={16}/>Обновить договоры</button></div>}
   {status&&<section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
    <button type="button" aria-expanded={editing} onClick={()=>setEditing(v=>!v)} className="flex min-h-12 w-full items-center justify-between gap-2 px-4 text-left text-sm font-semibold text-slate-800 dark:text-slate-100">Реквизиты для оплаты<span className="text-xs font-normal text-slate-500">{editing?'Свернуть':status.paymentOverride.enabled?'Индивидуальные':'Общие'}</span></button>
    {editing&&<div className="space-y-4 border-t border-slate-100 p-4 dark:border-slate-700">
     <div role="group" aria-label="Реквизиты клиента" className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">{[false,true].map(own=><button key={String(own)} type="button" disabled={!!busy} aria-pressed={individual===own} onClick={()=>selectRequisites(own)} className={'min-h-10 rounded-lg px-3 text-sm font-medium '+(individual===own?'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white':'text-slate-500 dark:text-slate-400')}>{own?'Для клиента':'Общие'}</button>)}</div>
     <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">{individual?'Видны только этому клиенту во всех его рассрочках.':'Общие для ваших клиентов. Индивидуальные реквизиты других клиентов сохранятся.'}</p>
     {!individual&&<label className="block text-xs text-slate-500 dark:text-slate-400">WhatsApp продавца<input disabled={!!busy} value={sellerPhone} onChange={e=>setSellerPhone(e.target.value)} maxLength={30} type="tel" className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white"/></label>}
     <div key={individual?'personal':'common'}><PortalPaymentMethodsEditor value={individual?personalMethods:commonMethods} onChange={individual?setPersonalMethods:setCommonMethods} disabled={!!busy}/></div>
     <p className="text-xs text-slate-500 dark:text-slate-400">Клиент выберет банк и скопирует реквизиты.</p>
     <button type="button" disabled={!!busy} onClick={()=>void saveRequisites()} className={button+' w-full bg-indigo-600 text-white'}>{individual?'Сохранить для клиента':'Использовать общие'}</button>
    </div>}
   </section>}
   {status?.active&&<div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 dark:border-slate-700"><button type="button" disabled={!!busy} onClick={()=>void rotate()} className={button+' text-slate-500 dark:text-slate-400'}><RefreshCw size={16}/>Заменить ссылку</button><button type="button" disabled={!!busy} onClick={()=>void revoke()} className={button+' text-red-600 dark:text-red-400'}><XCircle size={16}/>Закрыть доступ</button></div>}
  </div>
 </GlassSheet>;
}
