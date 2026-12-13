import {API_URL} from './api';
import type {CustomerPortalOwner,PortalPaymentMethod} from '../src/customerPortal';
import {offlineStorage,sessionOwnerId} from './offlineStorage';
const base=API_URL+'/customer-portal';
async function request(path:string,body?:BodyInit){
 const token=localStorage.getItem('token');if(!token)throw new Error('Войдите в аккаунт заново.');
 const response=await fetch(base+path,{method:body===undefined?'GET':'POST',body,cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(60000),headers:{'x-auth-token':token,...(typeof body==='string'?{'Content-Type':'application/json'}:{})}});
 if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'Не удалось получить сведения о кабинете.');}
 const renewed=response.headers.get('x-renewed-token');if(renewed)localStorage.setItem('token',renewed);return response;
}
async function synced(){const owner=sessionOwnerId();if((await offlineStorage.getQueue()).some(item=>!item.ownerId||item.ownerId===owner))throw new Error('Сначала дождитесь синхронизации изменений.');}
export const customerPortalApi={
 status:async(customerId:string):Promise<CustomerPortalOwner>=>(await request('/customers/'+encodeURIComponent(customerId))).json(),
 issue:async(customerId:string,rotate=false):Promise<CustomerPortalOwner>=>{await synced();return (await request('/customers/'+encodeURIComponent(customerId)+'/link',JSON.stringify({rotate}))).json();},
 revoke:async(customerId:string)=>(await request('/customers/'+encodeURIComponent(customerId)+'/revoke','{}')).json(),
 settings:async(value:{sellerPhone:string;paymentMethods:PortalPaymentMethod[]})=>(await request('/settings',JSON.stringify(value))).json(),
 requisites:async(customerId:string,value:{enabled:boolean;paymentMethods?:PortalPaymentMethod[]})=>(await request('/customers/'+encodeURIComponent(customerId)+'/requisites',JSON.stringify(value))).json(),
 publish:async(customerId:string,saleId:string,document:Blob,source:unknown,number:string)=>{await synced();const form=new FormData();form.append('document',document,'contract.pdf');form.append('source',JSON.stringify(source));form.append('number',number);return (await request('/customers/'+encodeURIComponent(customerId)+'/documents/'+encodeURIComponent(saleId),form)).json();},
};
