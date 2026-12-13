import {useCallback,useEffect,useRef,useState} from 'react';
import {isPortalToken} from '../../shared/customerPortal.js';
import {publicCustomerPortal} from '../../services/publicCustomerPortal';
import type {CustomerPortalSummary} from '../customerPortal';
const denied=(error:any)=>[403,404,410].includes(error.status);

/** Только память открытой страницы: ограниченный кэш, отмена ненужных запросов. */
function usePortalResource<T>(key:string|null,revision:unknown,loader:(signal:AbortSignal)=>Promise<T>,onDenied:(message:string)=>void){
 const cache=useRef(new Map<string,{at:number;value:T}>());
 const [record,setRecord]=useState<{key:string;revision:unknown;value:T}|null>(null),[state,setState]=useState({key:'',loading:false,error:''}),[retry,setRetry]=useState(0);
 useEffect(()=>{cache.current.clear();if(!revision)setRecord(null);},[revision]);
 useEffect(()=>{
  if(!key)return;
  const saved=cache.current.get(key);
  if(saved&&Date.now()-saved.at<30000){setRecord({key,revision,value:saved.value});setState({key,loading:false,error:''});return;}
  const abort=new AbortController();setState({key,loading:true,error:''});
  void loader(abort.signal).then(value=>{
   if(abort.signal.aborted)return;
   cache.current.delete(key);cache.current.set(key,{at:Date.now(),value});
   if(cache.current.size>15)cache.current.delete(cache.current.keys().next().value!);
   setRecord({key,revision,value});setState({key,loading:false,error:''});
  }).catch(error=>{if(!abort.signal.aborted){if(denied(error))onDenied(error.message);else setState({key,loading:false,error:error.message||'Не удалось загрузить сведения.'});}});
  return()=>abort.abort();
 },[key,revision,loader,onDenied,retry]);
 const value=record?.key===key&&record.revision===revision?record.value:null,error=state.key===key?state.error:'';
 return {value,error,loading:!!key&&((!value&&!error)||(state.key===key&&state.loading)),reload:()=>{if(key)cache.current.delete(key);setRetry(n=>n+1);}};
}
export function useCustomerPortalData(token:string,selected:string|null,requisites:boolean){
 const [data,setData]=useState<CustomerPortalSummary|null>(null),[error,setError]=useState(''),[refreshing,setRefreshing]=useState(false),[accessLost,setAccessLost]=useState(false);
 const sequence=useRef(0),live=useRef(true),controller=useRef<AbortController|null>(null),inFlight=useRef(false),lastSuccess=useRef(0);
 const invalidate=useCallback((message:string)=>{++sequence.current;controller.current?.abort();inFlight.current=false;setRefreshing(false);setData(null);setError(message);setAccessLost(true);},[]);
 const load=useCallback(async(force=true)=>{
  if(!isPortalToken(token)){invalidate('Ссылка недоступна. Попросите продавца прислать новую.');return;}
  if(!force&&(inFlight.current||Date.now()-lastSuccess.current<15000))return;
  controller.current?.abort();const abort=new AbortController();controller.current=abort;const id=++sequence.current;inFlight.current=true;setRefreshing(true);
  try{const result=await publicCustomerPortal.view(token,abort.signal);if(!live.current||id!==sequence.current)return;lastSuccess.current=Date.now();setData(result);setError('');setAccessLost(false);}
  catch(e:any){if(!abort.signal.aborted&&live.current&&id===sequence.current){if(denied(e))invalidate(e.message);else setError(e.message||'Не удалось обновить сведения.');}}
  finally{if(live.current&&id===sequence.current){inFlight.current=false;setRefreshing(false);}}
 },[token,invalidate]);
 useEffect(()=>{
  live.current=true;void load();const refresh=()=>{if(!window.document.hidden)void load(false);};const timer=setInterval(refresh,60000);
  window.addEventListener('focus',refresh);window.addEventListener('pageshow',refresh);window.document.addEventListener('visibilitychange',refresh);
  return()=>{live.current=false;controller.current?.abort();clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('pageshow',refresh);window.document.removeEventListener('visibilitychange',refresh);};
 },[load]);
 const loadContract=useCallback((signal:AbortSignal)=>publicCustomerPortal.contract(token,selected!,signal),[token,selected]);
 const loadBanks=useCallback((signal:AbortSignal)=>publicCustomerPortal.requisites(token,signal),[token]);
 const detail=usePortalResource(data?selected:null,data,loadContract,invalidate),banks=usePortalResource(data&&requisites?'banks':null,data,loadBanks,invalidate);
 return {data,error,refreshing,accessLost,load,invalidate,detail,banks};
}
