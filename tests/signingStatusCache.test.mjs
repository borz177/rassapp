import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['src/signingStatusCache.ts'],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const {createSigningStatusCache}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
const signed=[{id:'request',saleId:'sale',status:'signed',current:true,version:1}],pending=[{...signed[0],status:'pending'}];
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test('повторное открытие и параллельные карточки используют один запрос; устаревшие сведения обновляются',async()=>{
 let calls=0,now=100000;const gate=deferred(),cache=createSigningStatusCache({load:()=>{calls++;return gate.promise;},now:()=>now});
 const a=cache.refresh('owner','sale','source'),b=cache.refresh('owner','sale','source');assert.equal(calls,1);
 gate.resolve({items:signed});await Promise.all([a,b]);assert.deepEqual(cache.get('owner','sale','source').items,signed);
 await cache.refresh('owner','sale','source');assert.equal(calls,1);now+=61000;await cache.refresh('owner','sale','source');assert.equal(calls,2);
});
test('обрыв связи сохраняет последний статус, отказ в доступе убирает его',async()=>{
 let failure;const cache=createSigningStatusCache({load:async()=>{if(failure)throw failure;return {items:signed};}});
 await cache.refresh('owner','sale','source');failure=new Error('Нет сети');await cache.refresh('owner','sale','source',true);
 assert.deepEqual(cache.get('owner','sale','source').items,signed);assert.equal(cache.get('owner','sale','source').error,'Нет сети');
 failure=Object.assign(new Error('Нет доступа'),{status:403});await cache.refresh('owner','sale','source',true);assert.equal(cache.get('owner','sale','source').items,null);
});
test('после изменения условий или входа в другой аккаунт прежняя подпись не показывается',async()=>{
 const cache=createSigningStatusCache({load:async()=>({items:signed})});await cache.refresh('owner','sale','old-source');
 assert.equal(cache.get('owner','sale','edited-source').items,null);assert.equal(cache.get('employee','sale','old-source').items,null);
 assert.equal(cache.get('owner','sale','old-source').items,null);
});
test('запоздавший ответ не отменяет создание, отзыв или повторную отправку',async()=>{
 const gate=deferred(),cache=createSigningStatusCache({load:()=>gate.promise});const flight=cache.refresh('owner','sale','source');
 cache.set('owner','sale','source',signed);gate.resolve({items:pending});await flight;assert.deepEqual(cache.get('owner','sale','source').items,signed);
});
test('ответ старой сессии не попадает в новую; закрытые карточки вытесняются',async()=>{
 const gate=deferred(),cache=createSigningStatusCache({load:()=>gate.promise,maxEntries:2});const flight=cache.refresh('old-session','sale','source');
 cache.get('new-session','sale','source');gate.resolve({items:signed});await flight;assert.equal(cache.get('new-session','sale','source').items,null);
 cache.set('new-session','one','source',signed);cache.set('new-session','two','source',signed);assert.equal(cache.get('new-session','sale','source').items,null);
});
test('офлайн без сохранённого статуса показывает причину, а восстановление связи убирает её',async()=>{
 const cache=createSigningStatusCache({load:async()=>({items:signed})});cache.unavailable('owner','sale','source','Нет интернета');
 assert.equal(cache.get('owner','sale','source').items,null);assert.equal(cache.get('owner','sale','source').error,'Нет интернета');
 await cache.refresh('owner','sale','source',true);assert.equal(cache.get('owner','sale','source').error,'');assert.deepEqual(cache.get('owner','sale','source').items,signed);
});

test('подписанная версия проверяется раз в минуту; ожидающая и неполная подпись — через 15 секунд',async()=>{
 let now=10000,calls=0,items=[{...signed[0],completed:true}];const cache=createSigningStatusCache({load:async()=>{calls++;return {items};},now:()=>now});
 await cache.refresh('owner','sale','source');now+=16000;await cache.refresh('owner','sale','source');assert.equal(calls,1);
 now+=45000;await cache.refresh('owner','sale','source');assert.equal(calls,2);
 items=pending;cache.set('owner','sale','source',items);now+=16000;await cache.refresh('owner','sale','source');assert.equal(calls,3);
 items=[{...signed[0],completed:false,parties:[{status:'signed'},{status:'pending'}]}];cache.set('owner','sale','source',items);now+=16000;await cache.refresh('owner','sale','source');assert.equal(calls,4);
 await cache.refresh('owner','sale','source',true);assert.equal(calls,5);
 cache.clear();assert.equal(cache.get('owner','sale','source').items,null);
});
