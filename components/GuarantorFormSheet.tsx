import React, {useMemo,useRef,useState} from 'react';
import GlassSheet,{SheetField,SheetSection,sheetInputClass} from './GlassSheet';
import type {Sale} from '../types';
import type {SaleGuarantorData} from '../src/saleGuarantor';
import {guarantorFields,guarantorValues,guarantorPatch,normalizeGuarantor} from '../shared/saleGuarantor.js';
import {appConfirm} from '../src/dialogs';
export default function GuarantorFormSheet({sale,second=false,onClose,onSave}:{sale:Sale;second?:boolean;onClose:()=>void;onSave:(fields:SaleGuarantorData)=>Promise<void>}) {
  const initial=useMemo(()=>guarantorValues(sale,second),[sale.id,second]);
  const [form,setForm]=useState(initial),[saving,setSaving]=useState(false),[error,setError]=useState('');
  const lock=useRef(false),dirty=guarantorFields.some(key=>form[key]!==initial[key]);
  const field=(key:string,label:string,props:React.InputHTMLAttributes<HTMLInputElement>={})=><SheetField label={label}><input className={sheetInputClass} value={form[key]} disabled={saving} onChange={event=>setForm(current=>({...current,[key]:event.target.value}))} {...props}/></SheetField>;
  return <GlassSheet title={second?'Второй поручитель':'Поручитель'} subtitle={sale.productName} onClose={onClose} cancelLabel="Отмена" zIndex={240}
    action={{label:saving?'Сохраняем…':'Сохранить',submit:true,disabled:!dirty||saving}}
    confirmClose={()=>!saving&&(!dirty||appConfirm({title:'Закрыть без сохранения?',message:'Изменения поручителя не сохранятся.',confirmLabel:'Закрыть',cancelLabel:'Остаться'}))}
    onSubmit={async close=>{if(lock.current)return;lock.current=true;setSaving(true);setError('');try{await onSave(normalizeGuarantor(guarantorPatch(form,second)));close();}catch(e){setError(e instanceof Error?e.message:'Не удалось сохранить поручителя.');}finally{lock.current=false;setSaving(false);}}}>
    <div className="space-y-5">
      <SheetSection>
        {field('guarantorName','Имя поручителя',{autoComplete:'name',maxLength:300})}
        {field('guarantorPhone','Телефон',{type:'tel',inputMode:'tel',maxLength:64})}
        {field('guarantorPhone2','Доп. телефон',{type:'tel',inputMode:'tel',maxLength:64})}
      </SheetSection>
      <SheetSection title="Дополнительно">
        {field('guarantorAddress','Адрес',{maxLength:1000})}
        {field('guarantorPassportSeries','Серия паспорта',{inputMode:'numeric',maxLength:5})}
        {field('guarantorPassportNumber','Номер паспорта',{inputMode:'numeric',maxLength:7})}
        {field('guarantorPassportIssuedBy','Кем выдан',{maxLength:1000})}
      </SheetSection>
      {error&&<p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  </GlassSheet>;
}
