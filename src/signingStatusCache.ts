import type {SigningRequest} from './contractSigning';
export type SigningStatusSnapshot={items:SigningRequest[]|null;error:string;checkedAt:number};
type Entry={snapshot:SigningStatusSnapshot;listeners:Set<()=>void>;flight:Promise<void>|null;revision:number};
/** Только память текущей сессии: без PDF, localStorage и постоянного хранения ссылок. */
export function createSigningStatusCache({load,now=Date.now,ttl=15000,signedTtl=60000,maxEntries=80}:{load:(saleId:string)=>Promise<{items:SigningRequest[]}>;now?:()=>number;ttl?:number;signedTtl?:number;maxEntries?:number}){
  let scope='';const entries=new Map<string,Entry>();
  const entry=(auth:string,saleId:string,source:string)=>{
    if(scope!==auth){scope=auth;entries.clear();}
    const key=JSON.stringify([saleId,source]);let value=entries.get(key);
    if(!value){
      // Открытые карточки не вытесняем. Закрытые не накапливаются без ограничения.
      for(const [oldKey,old]of entries){if(entries.size<maxEntries)break;if(!old.listeners.size)entries.delete(oldKey);}
      value={snapshot:{items:null,error:'',checkedAt:0},listeners:new Set(),flight:null,revision:0};entries.set(key,value);
    }
    return {key,value};
  };
  const publish=(value:Entry,snapshot:SigningStatusSnapshot)=>{value.snapshot=snapshot;for(const listener of value.listeners)listener();};
  return {
    clear(){scope='';entries.clear();},
    get(auth:string,saleId:string,source:string){return entry(auth,saleId,source).value.snapshot;},
    subscribe(auth:string,saleId:string,source:string,listener:()=>void){const {value}=entry(auth,saleId,source);value.listeners.add(listener);return()=>{value.listeners.delete(listener);};},
    set(auth:string,saleId:string,source:string,items:SigningRequest[]){const {value}=entry(auth,saleId,source);value.revision++;value.flight=null;publish(value,{items,error:'',checkedAt:now()});},
    unavailable(auth:string,saleId:string,source:string,message:string){const {value}=entry(auth,saleId,source);if(value.snapshot.error!==message)publish(value,{...value.snapshot,error:message});},
    async refresh(auth:string,saleId:string,source:string,force=false){
      const {key,value}=entry(auth,saleId,source);
      if(value.flight)return value.flight;
      const latest=value.snapshot.items?.[0],completed=latest?.status==='signed'&&latest.current&&latest.completed!==false&&!latest.parties?.some(p=>p.status!=='signed');
      if(!force&&value.snapshot.items!==null&&now()-value.snapshot.checkedAt<(completed?signedTtl:ttl))return;
      const revision=++value.revision;
      const current=()=>scope===auth&&entries.get(key)===value&&revision===value.revision;
      value.flight=(async()=>{
        try{const result=await load(saleId);if(current())publish(value,{items:result.items,error:'',checkedAt:now()});}
        catch(error:any){if(current())publish(value,{...value.snapshot,items:[401,403,404,410].includes(error?.status)?null:value.snapshot.items,error:error?.message||'Не удалось проверить подпись.'});}
        finally{if(current())value.flight=null;}
      })();
      return value.flight;
    },
  };
}
