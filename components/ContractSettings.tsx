import React,{useEffect,useState,useRef} from 'react';
import {ChevronLeft,ChevronRight,FileSignature,FileText,MessageCircle} from 'lucide-react';
import type {AppSettings,User} from '../types';
import ContractTemplatePicker from './ContractTemplatePicker';
import SellerSignatureCard from './SellerSignatureCard';
import SettingsDisclosure from './SettingsDisclosure';
import {CONTRACT_TEMPLATES,resolveContractTemplate} from '../src/contractTemplates';
import type {SellerSignatureResult} from '../services/contractSigning';
import {SheetSection,SheetToggle} from './GlassSheet';
import {api} from '../services/api';
import {checkGreenApiConnection} from '../services/whatsapp';
import {formatRuPhone,getSellerPhone} from '../src/utils';
import {signingSendMode} from '../shared/contractSigning.js';

export default function ContractSettings({appSettings,user,contractTemplatesAllowed=true,whatsappAllowed=false,onUpdateSettings,onBack,onOpenIntegrations,onSellerSignatureSaved}:{appSettings:AppSettings;user?:User|null;contractTemplatesAllowed?:boolean;whatsappAllowed?:boolean;onUpdateSettings:(settings:AppSettings,persistFirst?:boolean)=>void|Promise<void>;onBack:()=>void;onOpenIntegrations:()=>void;onSellerSignatureSaved:(result:SellerSignatureResult)=>void}){
  const savingRef=useRef(false);
  const [connection,setConnection]=useState<'checking'|'connected'|'disconnected'>('checking');
  const [saving,setSaving]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const canManage=user?.role==='manager'||user?.role==='admin';
  const mode=signingSendMode(appSettings),wa=appSettings.whatsapp;
  const templateId=resolveContractTemplate(appSettings.contractTemplate,contractTemplatesAllowed);
  const templateName=CONTRACT_TEMPLATES.find(template=>template.id===templateId)?.name||appSettings.customContractTemplates?.find(template=>templateId===`CUSTOM:${template.id}`)?.name||'Договор 1';
  const signingSummary=mode==='manual'?'Вручную через WhatsApp':mode==='off'?'Выключено':connection!=='connected'?'Авто · '+(connection==='checking'?'проверка WhatsApp':'нужен WhatsApp'):appSettings.contractSigning?.autoSendGuarantorWhatsApp?'Авто · покупатель и поручитель':'Авто · покупатель';
  useEffect(()=>{
    let live=true;setConnection('checking');
    const check=async()=>{
      if(!canManage||!whatsappAllowed||!wa?.enabled)return false;
      if(wa.provider==='builtin'){const status=await api.waBuiltin.status();return status.loggedIn&&status.connected!==false;}
      return !!wa.idInstance&&!!wa.apiTokenInstance&&await checkGreenApiConnection(wa.idInstance,wa.apiTokenInstance);
    };
    check().then(ok=>{if(live)setConnection(ok?'connected':'disconnected');}).catch(()=>{if(live)setConnection('disconnected');});
    return()=>{live=false;};
  },[canManage,whatsappAllowed,wa?.enabled,wa?.provider,wa?.idInstance,wa?.apiTokenInstance]);
  const save=async(next:AppSettings,propagate=false)=>{
    if(savingRef.current){if(propagate)throw new Error('Дождитесь сохранения настройки.');return;}savingRef.current=true;setSaving(true);setError('');setNotice('');
    try{await onUpdateSettings(next,true);setNotice('Настройки договора сохранены.');}catch(e:any){setError(e.message||'Не удалось сохранить настройку.');if(propagate)throw e;}finally{savingRef.current=false;setSaving(false);}
  };
  const toggle=(kind:'auto'|'manual'|'guarantor',enabled:boolean)=>{
    if(!canManage)return;
    if(kind==='auto'&&enabled&&connection!=='connected')return;
    const contractSigning={...appSettings.contractSigning,
      ...(kind==='auto'?{autoSendWhatsApp:enabled}:kind==='manual'?{manualShareWhatsApp:enabled}:{autoSendGuarantorWhatsApp:enabled}),
      ...(enabled&&kind==='auto'?{manualShareWhatsApp:false}:enabled&&kind==='manual'?{autoSendWhatsApp:false}:{}),
    };
    void save({...appSettings,contractSigning});
  };
  return <div className="mx-auto max-w-4xl space-y-5 pb-8">
    <header className="flex items-center gap-3"><button type="button" aria-label="Назад к настройкам" onClick={onBack} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"><ChevronLeft/></button><div><h1 className="text-2xl font-bold text-slate-900 dark:text-white">Договоры</h1><p className="text-sm text-slate-500 dark:text-slate-400">Форма, подпись и отправка</p></div></header>
    {error&&<p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
    {notice&&<p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}
    {saving&&<p role="status" className="text-sm text-slate-500 dark:text-slate-400">Сохраняем настройки договора…</p>}
    <SettingsDisclosure title="Печатная форма" summary={templateName} icon={<FileText size={18}/>} tone="bg-sky-50 text-sky-600 dark:bg-sky-900/30 dark:text-sky-300">
      <fieldset disabled={saving} className="min-w-0"><ContractTemplatePicker sellerSignature={appSettings.sellerSignature} allowPaid={contractTemplatesAllowed} value={appSettings.contractTemplate||'MODERN'} companyName={appSettings.companyName||''} sellerPhone={formatRuPhone(getSellerPhone(user,appSettings))} customTemplates={appSettings.customContractTemplates||[]} canManage={user?.role==='manager'||user?.role==='admin'}
        onCustomTemplatesChange={(customContractTemplates,contractTemplate)=>save({...appSettings,customContractTemplates,contractTemplate,legacyContractTemplate:appSettings.contractTemplate==='CLASSIC'?'CLASSIC':appSettings.contractTemplate==='MODERN'?'MODERN':appSettings.legacyContractTemplate||'MODERN'},true)}
        onChange={contractTemplate=>save({...appSettings,contractTemplate,legacyContractTemplate:appSettings.contractTemplate==='CLASSIC'?'CLASSIC':appSettings.contractTemplate==='MODERN'?'MODERN':appSettings.legacyContractTemplate||'MODERN'})}/></fieldset>
    </SettingsDisclosure>
    <div key={user?.id}><SellerSignatureCard ownerId={user?.id} appSettings={appSettings} canManage={canManage} disabled={saving} onSaved={onSellerSignatureSaved}/></div>
    <SettingsDisclosure title="Электронное подписание" summary={signingSummary} icon={<FileSignature size={18}/>} tone="bg-indigo-50 text-indigo-600 dark:bg-slate-700 dark:text-sky-300">
      <SheetSection hint="Только для новых договоров.">
        <SheetToggle label="Автоматически отправлять на подпись" description="Ссылка в WhatsApp сразу после оформления." checked={mode==='auto'} onChange={enabled=>toggle('auto',enabled)} tone="indigo" disabled={!canManage||saving||(mode!=='auto'&&connection!=='connected')}/>
        {mode==='auto'&&<div className="border-y border-slate-100 bg-slate-50/70 pl-3 dark:border-slate-700 dark:bg-slate-900/40"><SheetToggle label="Также отправлять поручителю" description="Отдельная ссылка на номер поручителя." checked={appSettings.contractSigning?.autoSendGuarantorWhatsApp===true} onChange={enabled=>toggle('guarantor',enabled)} tone="indigo" disabled={!canManage||saving}/></div>}
        {connection!=='connected'&&<div className="px-4 pb-3 text-xs text-slate-500 dark:text-slate-400">{!whatsappAllowed?'Автоотправка доступна с тарифа «Бизнес».':connection==='checking'?'Проверяем подключение WhatsApp…':mode==='auto'?'Для автоотправки восстановите WhatsApp.':'Для автоотправки подключите WhatsApp.'}</div>}
        <SheetToggle label="Отправлять вручную" description="Откроется чат с готовой ссылкой. Подключение WhatsApp не нужно." checked={mode==='manual'} onChange={enabled=>toggle('manual',enabled)} tone="indigo" disabled={!canManage||saving}/>
      </SheetSection>
    </SettingsDisclosure>
    {canManage&&<button type="button" onClick={onOpenIntegrations} className="flex w-full items-center gap-3 rounded-2xl border border-slate-100 bg-white p-3.5 text-left dark:border-slate-700 dark:bg-slate-800"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-300"><MessageCircle size={18}/></span><span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold text-slate-800 dark:text-white">Подключение WhatsApp</span><span className="block text-xs text-slate-500 dark:text-slate-400">{connection==='connected'?'Подключён':connection==='checking'?'Проверяем подключение…':'Не подключён'}</span></span><ChevronRight size={18} className="shrink-0 text-slate-400"/></button>}
  </div>;
}
