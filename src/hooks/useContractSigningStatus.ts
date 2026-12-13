import {useEffect,useSyncExternalStore} from 'react';
import {contractSigningApi} from '../../services/contractSigning';
import {createSigningStatusCache} from '../signingStatusCache';
import type {SigningRequest} from '../contractSigning';
const cache=createSigningStatusCache({load:saleId=>contractSigningApi.status(saleId)});
if(typeof window!=='undefined')window.addEventListener('finuchet-session-cleared',()=>cache.clear());
export function useContractSigningStatus(saleId:string,sourceKey:string,userId:string,enabled:boolean){
  // Токен меняется при новом входе: сведения разных сессий никогда не смешиваются.
  const scope=JSON.stringify([userId,localStorage.getItem('token')||'']);
  const snapshot=useSyncExternalStore(
    listener=>cache.subscribe(scope,saleId,sourceKey,listener),
    ()=>cache.get(scope,saleId,sourceKey),
  );
  const refresh=(force=true)=>cache.refresh(scope,saleId,sourceKey,force);
  const waiting=snapshot.items===null||snapshot.items.some(item=>item.current&&item.status==='pending'||['queued','sending'].includes(item.delivery?.status||''));
  useEffect(()=>{
    if(!enabled)return;
    const load=()=>{
      if(document.visibilityState==='hidden')return;
      if(navigator.onLine===false){cache.unavailable(scope,saleId,sourceKey,'Нет соединения с интернетом. Проверим подпись после восстановления связи.');return;}
      void refresh(false);
    };
    const online=()=>{if(document.visibilityState!=='hidden')void refresh(true);};
    load();const timer=setInterval(load,waiting?15000:60000);
    window.addEventListener('focus',load);window.addEventListener('online',online);window.addEventListener('offline',load);document.addEventListener('visibilitychange',load);
    return()=>{clearInterval(timer);window.removeEventListener('focus',load);window.removeEventListener('online',online);window.removeEventListener('offline',load);document.removeEventListener('visibilitychange',load);};
  },[scope,saleId,sourceKey,enabled,waiting]);
  return {...snapshot,loading:enabled&&snapshot.items===null&&!snapshot.error,refresh,setItems:(items:SigningRequest[])=>cache.set(scope,saleId,sourceKey,items)};
}
