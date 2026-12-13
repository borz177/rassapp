import {useEffect,useState} from 'react';
import {contractSigningApi} from '../../services/contractSigning';
import type {SigningRequest} from '../contractSigning';
type Summary=Pick<SigningRequest,'saleId'|'status'|'current'|'version'|'signedAt'>;
export function useSigningStatuses(ids:string[],enabled:boolean):Record<string,Summary>{
  const key=JSON.stringify([ids,localStorage.getItem('token')||'']);
  const [snapshot,setSnapshot]=useState<{scope:string;values:Record<string,Summary>}>({scope:key,values:{}});
  useEffect(()=>{
    let live=true,running=false,checkedAt=0,waiting=true;
    const load=async()=>{
      if(running||!enabled||!ids.length||document.visibilityState==='hidden')return;
      running=true;
      try{
        const items:Summary[]=[];
        for(let i=0;i<ids.length;i+=200){const batch=await contractSigningApi.summaries(ids.slice(i,i+200));items.push(...batch.items);}
        if(live){waiting=items.some(item=>item.status==='pending');setSnapshot({scope:key,values:Object.fromEntries(items.map(item=>[item.saleId,item]))});}
      }catch{if(live)setSnapshot({scope:key,values:{}});}
      finally{running=false;checkedAt=Date.now();}
    };
    setSnapshot({scope:key,values:{}});void load();
    const timer=setInterval(()=>{if(Date.now()-checkedAt>=(waiting?20000:60000))void load();},20000);
    window.addEventListener('contract-signing-changed',load);
    return()=>{live=false;clearInterval(timer);window.removeEventListener('contract-signing-changed',load);};
  },[key,enabled]);
  return snapshot.scope===key?snapshot.values:{};
}
