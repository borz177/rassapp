type DocumentResponse={status:number;etag?:string|null;blob?:Blob};
/** Кэш подписанных версий в памяти: мгновенное чтение и отдельная фоновая проверка. */
export function createSigningDocumentCache({scope,load,now=Date.now,ttl=Infinity,revalidateAfter=60000,maxBytes=24*1024*1024,maxEntries=6}:{scope:()=>string;load:(id:string,signed:boolean,etag?:string)=>Promise<DocumentResponse>;now?:()=>number;ttl?:number;revalidateAfter?:number;maxBytes?:number;maxEntries?:number}){
 let auth='',generation=0;const cache=new Map<string,{blob:Blob;etag:string;at:number;checkedAt:number}>(),pending=new Map<string,Promise<Blob>>();let bytes=0;
 const remove=(key:string)=>{const old=cache.get(key);if(old){bytes-=old.blob.size;cache.delete(key);}};
 const trim=()=>{while(cache.size>maxEntries||bytes>maxBytes)remove(cache.keys().next().value!);};
 const reset=()=>{++generation;cache.clear();pending.clear();bytes=0;};
 const check=()=>{const value=scope();if(value!==auth){auth=value;reset();}for(const [key,entry]of cache)if(now()-entry.at>=ttl)remove(key);return value;};
 const get=async(id:string,signed:boolean,background=false):Promise<Blob>=>{
   const owner=check();if(!owner)throw new Error('Войдите в аккаунт заново.');
   const epoch=generation,key=JSON.stringify([id,signed]),flight=pending.get(key);if(flight)return flight;
   let saved=cache.get(key);if(saved&&now()-saved.at>=ttl){remove(key);saved=undefined;}
   let work:Promise<Blob>;
   work=(async()=>{
    try{
     let response=await load(id,signed,saved?.etag);
     if(check()!==owner||epoch!==generation)throw new Error('Аккаунт изменился. Откройте договор заново.');
     if(pending.get(key)!==work)throw new Error('Версия документа изменилась. Откройте файл заново.');
     if(response.status===304&&saved){remove(key);cache.set(key,{...saved,at:now(),checkedAt:now()});bytes+=saved.blob.size;trim();return saved.blob;}
     if(response.status===304)response=await load(id,signed);
     if(check()!==owner||epoch!==generation)throw new Error('Аккаунт изменился. Откройте договор заново.');
     if(pending.get(key)!==work)throw new Error('Версия документа изменилась. Откройте файл заново.');
     if(response.status!==200||!response.blob||response.blob.type!=='application/pdf')throw new Error('Не удалось получить PDF договора. Повторите загрузку.');
     remove(key);
     if(response.etag&&response.blob.size<=maxBytes){cache.set(key,{blob:response.blob,etag:response.etag,at:now(),checkedAt:now()});bytes+=response.blob.size;trim();}
     return response.blob;
    }catch(error:any){if(check()===owner&&epoch===generation&&pending.get(key)===work&&(!background||[401,403,404,409,410].includes(error?.status)))remove(key);throw error;}
   })();
   pending.set(key,work);try{return await work;}finally{if(pending.get(key)===work)pending.delete(key);}
 };
 return {
  clear(){auth='';reset();},
  get,
  peek(id:string,signed:boolean,expectedEtag?:string|null){
   if(!check()||!signed)return undefined;
   const key=JSON.stringify([id,signed]),saved=cache.get(key);if(!saved)return undefined;
   // Известная новая подпись имеет приоритет над кэшем и старой фоновой загрузкой.
   if(expectedEtag&&saved.etag!==expectedEtag){remove(key);pending.delete(key);return undefined;}
   cache.delete(key);cache.set(key,saved);return saved.blob;
  },
  async revalidate(id:string,signed:boolean){
   const owner=check(),key=JSON.stringify([id,signed]),saved=cache.get(key);
   if(!owner||!saved||!signed||now()-saved.checkedAt<revalidateAfter)return;
   saved.checkedAt=now();
   await get(id,signed,true);
   if(check()===owner){const current=cache.get(key);return {changed:!!current&&current.etag!==saved.etag};}
  },
 };
}
