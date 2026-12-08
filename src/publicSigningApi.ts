import type { SigningRequest, SignatureStrokes } from './contractSigning';
import { SIGNING_CONSENT_VERSION } from '../shared/contractSigning.js';
const base=()=>{
  if(import.meta.env.DEV&&import.meta.env.VITE_API_URL)return import.meta.env.VITE_API_URL+'/contract-signing/public';
  if(['localhost','127.0.0.1'].includes(location.hostname))return `${location.protocol}//${location.hostname}:5000/api/contract-signing/public`;
  return '/api/contract-signing/public';
};
export const createPublicSigningApi=(token:string)=>{
  const request=async(path:string,body?:unknown)=>{
    let response:Response;
    try{
      response=await fetch(base()+path,{method:body===undefined?'GET':'POST',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',
        signal:typeof AbortSignal.timeout==='function'?AbortSignal.timeout(30000):undefined,
        headers:{Authorization:'Bearer '+token,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    }catch{throw new Error(path==='/sign'?'Ответ сервера не получен. Обновите страницу: подпись могла быть сохранена.':'Нет связи с сервером. Проверьте интернет и обновите страницу.');}
    if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'Не удалось открыть договор. Повторите позже.');}
    return response;
  };
  return {
    info:async():Promise<SigningRequest>=>(await request('/info')).json(),
    pdf:async(signed=false)=>{
      const bytes=await(await request('/document'+(signed?'?signed=true':''))).arrayBuffer();
      if(!crypto.subtle)throw new Error('Для открытия договора нужен защищённый браузер с HTTPS.');
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(n=>n.toString(16).padStart(2,'0')).join('');
      return {blob:new Blob([bytes],{type:'application/pdf'}),hash};
    },
    review:async(documentHash:string):Promise<{nonce:string}>=>(await request('/review',{documentHash})).json(),
    sign:async(input:{nonce:string;documentHash:string;strokes:SignatureStrokes;signatureAspectRatio?:number}):Promise<SigningRequest>=>(await request('/sign',{...input,consent:true,consentVersion:SIGNING_CONSENT_VERSION})).json(),
  };
};
