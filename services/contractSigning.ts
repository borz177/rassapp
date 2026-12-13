import { API_URL,api } from './api';
import { offlineStorage, sessionOwnerId } from './offlineStorage';
import {createSigningDocumentCache} from '../src/signingDocumentCache';
import { saveContractPdf } from '../src/contractPdf';
import type { SigningRequest, SigningChatShare } from '../src/contractSigning';
const request=async(path:string,body?:BodyInit,options:{headers?:Record<string,string>;conditional?:boolean;renew?:boolean}={})=>{
  const token=localStorage.getItem('token');if(!token)throw new Error('Войдите в аккаунт заново.');
  let response:Response;
  try{
    response=await fetch(API_URL+'/contract-signing'+path,{method:body===undefined?'GET':'POST',cache:'no-store',signal:typeof AbortSignal.timeout==='function'?AbortSignal.timeout(45000):undefined,headers:{'x-auth-token':token,...options.headers,...(typeof body==='string'?{'Content-Type':'application/json'}:{})},body});
  }catch{throw new Error('Ответ сервера не получен. Проверьте интернет. Сначала обновите сведения о подписи — запрос мог быть выполнен.');}
  if(!response.ok&&!(options.conditional&&response.status===304)){if([401,403,404,410].includes(response.status))documents.clear();const data=await response.json().catch(()=>({}));throw Object.assign(new Error(data.error||'Не удалось получить сведения о подписи.'),{status:response.status});}
  const renewed=response.headers.get('x-renewed-token');if(renewed&&options.renew!==false&&localStorage.getItem('token')===token)localStorage.setItem('token',renewed);
  return response;
};
const documentScope=()=>{const token=localStorage.getItem('token'),user=sessionOwnerId();return token&&user?JSON.stringify([user,token]):'';};
const documents=createSigningDocumentCache({scope:documentScope,load:async(id,signed,etag)=>{
 const response=await request('/requests/'+encodeURIComponent(id)+'/'+(signed?'signed':'original'),undefined,{headers:etag?{'If-None-Match':etag}:{},conditional:true,renew:false});
 return {status:response.status,etag:response.headers.get('etag'),...(response.status===200?{blob:await response.blob()}:{})};
}});
if(typeof window!=='undefined'){
 window.addEventListener('storage',event=>{if(event.key===null||['token','user'].includes(event.key))documents.clear();});
 window.addEventListener('finuchet-session-cleared',()=>documents.clear());
}
export type SellerSignatureResult={signature:import('../types').AppSettings['sellerSignature'];revision:number;ownerId:string};
const sellerRequest=async(body?:string):Promise<SellerSignatureResult>=>{
  const owner=sessionOwnerId();
  const result=await(await request('/seller-signature',body)).json();
  if(!owner||owner!==sessionOwnerId()||result.ownerId!==owner)throw new Error('Аккаунт изменился. Откройте настройки подписи заново.');
  await api.noteSellerSignature(result).catch(()=>{console.warn('Подпись сохранена на сервере; локальный кэш временно недоступен.');});return result;
};
export const contractSigningApi={
  sellerSignature:()=>sellerRequest(),
  saveSellerSignature:(signature:import('../types').AppSettings['sellerSignature'],expectedRevision:number)=>sellerRequest(JSON.stringify({signature,expectedRevision})),
  summaries:async(saleIds:string[]):Promise<{items:Pick<SigningRequest,'saleId'|'status'|'current'|'version'|'signedAt'>[]}> =>
    (await request('/statuses',JSON.stringify({saleIds}))).json(),
  status:async(saleId:string):Promise<{items:SigningRequest[]}> => (await request('/sales/'+encodeURIComponent(saleId))).json(),
  async create(saleId:string,input:{blob:Blob;source:unknown;number:string;operationKey:string;sendWhatsApp:boolean}):Promise<SigningRequest>{
    const owner=sessionOwnerId();
    if((await offlineStorage.getQueue()).some(item=>!item.ownerId||item.ownerId===owner))throw new Error('Дождитесь синхронизации изменений перед отправкой на подпись.');
    const form=new FormData();form.append('document',input.blob,'contract.pdf');form.append('source',JSON.stringify(input.source));
    form.append('number',input.number);form.append('operationKey',input.operationKey);form.append('sendWhatsApp',String(input.sendWhatsApp));
    return (await request('/sales/'+encodeURIComponent(saleId),form)).json();
  },
  async download(id:string,signed:boolean,expectedHash?:string|null){
    const session=documentScope(),cached=documents.peek(id,signed,expectedHash?'"'+expectedHash+'"':undefined);
    if(cached){
      void documents.revalidate(id,signed).then(result=>{
        if(result?.changed&&documentScope()===session)window.dispatchEvent(new CustomEvent('contract-signing-document-updated',{detail:{requestId:id}}));
      }).catch(()=>{ /* Фоновая ошибка не прерывает открытие ранее сохранённой версии. */ });
      await saveContractPdf(cached,'Договор с подтверждением подписи.pdf');return;
    }
    const blob=await documents.get(id,signed);await saveContractPdf(blob,signed?'Договор с подтверждением подписи.pdf':'Договор.pdf');
  },
  revoke:async(id:string,signerRole='buyer')=>(await request('/requests/'+encodeURIComponent(id)+'/revoke',JSON.stringify({signerRole}))).json(),
  send:async(id:string,signerRole='buyer')=>(await request('/requests/'+encodeURIComponent(id)+'/send',JSON.stringify({signerRole}))).json(),
  share:async(id:string,signerRole='buyer'):Promise<SigningChatShare>=>(await request('/requests/'+encodeURIComponent(id)+'/share',JSON.stringify({signerRole}))).json(),
};
