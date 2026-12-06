import React,{useState} from 'react';
import GlassSheet from './GlassSheet';
import ContractSigningPanel from './ContractSigningPanel';
import type { PrintContractContext } from './contractPrint';
export default function ContractSigningSheet({context,prepare,onClose,autoCreate=false}:{context:PrintContractContext;prepare?:()=>Promise<{blob:Blob;number:string}>;onClose:()=>void;autoCreate?:boolean}){
 const [pending,setPending]=useState(autoCreate);
 return <GlassSheet title="Подпись клиента" subtitle={pending?'Подготавливаем отправку…':undefined} cancelLabel={pending?null:'Закрыть'} confirmClose={()=>!pending} onClose={onClose}><div className="p-4"><ContractSigningPanel context={context} prepare={prepare} autoCreate={autoCreate} onBusyChange={setPending}/></div></GlassSheet>;
}
