import React,{useState} from 'react';
import GlassSheet from './GlassSheet';
import ContractSigningPanel from './ContractSigningPanel';
import type { PrintContractContext } from './contractPrint';
export default function ContractSigningSheet({context,prepare,onClose,autoCreate=false,autoOpenChat=false}:{context:PrintContractContext;prepare?:()=>Promise<{blob:Blob;number:string}>;onClose:()=>void;autoCreate?:boolean;autoOpenChat?:boolean}){
 const [pending,setPending]=useState(autoCreate||autoOpenChat);
 return <GlassSheet title="Подписание договора" subtitle={pending?'Подготавливаем отправку…':undefined} cancelLabel={pending?null:'Закрыть'} confirmClose={()=>!pending} onClose={onClose}><div className="p-4"><ContractSigningPanel context={context} prepare={prepare} autoCreate={autoCreate} autoOpenChat={autoOpenChat} onBusyChange={setPending}/></div></GlassSheet>;
}
