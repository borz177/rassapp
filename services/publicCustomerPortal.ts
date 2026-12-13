import type {CustomerPortalSummary,CustomerPortalContract,PortalPaymentMethod} from '../src/customerPortal';
const base='/api/customer-portal';
async function publicRequest(path:string,body:unknown,signal?:AbortSignal){
 const response=await fetch(base+'/public/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000)});
 if(!response.ok){const error=await response.json().catch(()=>({}));throw Object.assign(new Error(error.error||'Не удалось открыть кабинет.'),{status:response.status});}return response;
}
export const publicCustomerPortal={
 view:async(token:string,signal?:AbortSignal):Promise<CustomerPortalSummary>=>(await publicRequest('view',{token,summary:true},signal)).json(),
 contract:async(token:string,saleId:string,signal?:AbortSignal):Promise<CustomerPortalContract>=>(await publicRequest('contract',{token,saleId},signal)).json(),
 requisites:async(token:string,signal?:AbortSignal):Promise<{paymentMethods:PortalPaymentMethod[]}>=>(await publicRequest('requisites',{token},signal)).json(),
 document:async(token:string,saleId:string,kind:'contract'|'receipt',paymentId?:string,signal?:AbortSignal)=>(await publicRequest('document',{token,saleId,kind,...(paymentId?{paymentId}:{})},signal)).blob(),
};
