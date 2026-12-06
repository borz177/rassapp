import {useEffect,useState} from 'react';
import {contractSigningApi} from '../../services/contractSigning';
import type {SigningRequest} from '../contractSigning';
type Summary=Pick<SigningRequest,'saleId'|'status'|'current'|'version'|'signedAt'>;
export function useSigningStatuses(ids:string[],enabled:boolean){
  const [values,setValues]=useState<Record<string,Summary>>({});
  const key=JSON.stringify(ids);
  useEffect(()=>{
    let live=true,running=false;
    const load=async()=>{if(running||!enabled||!ids.length||document.visibilityState==='hidden')return;running=true;
      try{const items:Summary[]=[];for(let i=0;i<ids.length;i+=200){const batch=await contractSigningApi.summaries(ids.slice(i,i+200));items.push(...batch.items);}if(live)setValues(Object.fromEntries(items.map(item=>[item.saleId,item])));}catch{if(live)setValues({});}finally{running=false;}};
    setValues({});load();const timer=setInterval(load,20000);window.addEventListener('contract-signing-changed',load);
    return()=>{live=false;clearInterval(timer);window.removeEventListener('contract-signing-changed',load);};
  },[key,enabled]);
  return values;
}
