import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const compiled=await build({entryPoints:['src/signingDocumentCache.ts'],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const {createSigningDocumentCache}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].contents).toString('base64'));
const pdf=text=>new Blob([text],{type:'application/pdf'});
const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test('повторный PDF использует прежние байты только после ответа 304; новая подпись того же запроса заменяет их',async()=>{
 let auth='owner',etag='"first"',blob=pdf('buyer'),calls=[];
 const cache=createSigningDocumentCache({scope:()=>auth,load:async(id,signed,previous)=>{calls.push(previous);return previous===etag?{status:304}:{status:200,blob,etag};}});
 assert.equal(await cache.get('request',true),blob);assert.equal(await cache.get('request',true),blob);assert.deepEqual(calls,[undefined,'"first"']);
 etag='"both"';blob=pdf('buyer + guarantor');assert.equal(await cache.get('request',true),blob);assert.equal(calls[2],'"first"');assert.equal(await cache.get('request',true),blob);assert.equal(calls[3],'"both"');
 auth='another-session';await cache.get('request',true);assert.equal(calls[4],undefined);
});
test('разные документы, оригинал и подписанный файл не смешиваются; кэш ограничен числом и размером',async()=>{
 let calls=[];const cache=createSigningDocumentCache({scope:()=> 'owner',maxEntries:2,maxBytes:10,load:async(id,signed,etag)=>{calls.push({id,signed,etag});return {status:200,blob:pdf(id==='large'?'x'.repeat(20):'1234'),etag:'"'+id+'-'+signed+'"'};}});
 await cache.get('one',true);await cache.get('one',false);assert.equal(calls.at(-1).etag,undefined);
 await cache.get('two',true);await cache.get('one',true);assert.equal(calls.at(-1).etag,undefined);
 await cache.get('large',true);await cache.get('large',true);assert.equal(calls.at(-1).etag,undefined);
});
test('отказ в доступе и ошибка сети не возвращают старый PDF; следующая попытка загружает его заново',async()=>{
 for(const status of [401,403,404,503]){let fail=false,seen=[];const cache=createSigningDocumentCache({scope:()=> 'owner',load:async(id,signed,etag)=>{seen.push(etag);if(fail)throw Object.assign(new Error('Unavailable'),{status});return {status:200,blob:pdf('saved'),etag:'"saved"'};}});
  await cache.get('request',true);fail=true;await assert.rejects(cache.get('request',true));fail=false;await cache.get('request',true);assert.equal(seen.at(-1),undefined);
 }
});
test('выход, смена аккаунта и явная очистка не позволяют запоздавшему ответу вернуть или сохранить PDF',async()=>{
 for(const kind of ['logout','switch','clear']){let auth='owner';const held=gate();let calls=0;const cache=createSigningDocumentCache({scope:()=>auth,load:()=>{calls++;return held.promise;}});
  const work=cache.get('request',true);if(kind==='logout')auth='';else if(kind==='switch')auth='other';else cache.clear();
  held.resolve({status:200,blob:pdf('private'),etag:'"private"'});await assert.rejects(work);
  if(kind!=='logout')await cache.get('request',true);assert.equal(calls,kind==='logout'?1:2);
 }
});
test('параллельные нажатия объединяются; после TTL сервер получает запрос без прежнего ETag',async()=>{
 let now=10000,calls=[],held=gate();const cache=createSigningDocumentCache({scope:()=> 'owner',now:()=>now,ttl:100,load:(id,signed,etag)=>{calls.push(etag);return held.promise;}});
 const one=cache.get('request',true),two=cache.get('request',true);assert.equal(calls.length,1);const blob=pdf('first');held.resolve({status:200,blob,etag:'"first"'});assert.deepEqual(await Promise.all([one,two]),[blob,blob]);
 now+=101;await cache.get('request',true);assert.equal(calls.at(-1),undefined);
});
test('ответ HTML не кэшируется как договор; ответ 304 без локальной копии требует полную загрузку',async()=>{
 let calls=0;const cache=createSigningDocumentCache({scope:()=> 'owner',load:async()=>++calls===1?{status:304}:{status:200,blob:pdf('full'),etag:'"full"'}});
 assert.equal(await (await cache.get('request',true)).text(),'full');assert.equal(calls,2);
 const bad=createSigningDocumentCache({scope:()=> 'owner',load:async()=>({status:200,blob:new Blob(['login'],{type:'text/html'}),etag:'"bad"'})});await assert.rejects(bad.get('request',true));
});

test('запоздавший 304 после вытеснения файла не превышает лимит памяти',async()=>{
 const held=gate(),seen=[];let delayed=false;
 const cache=createSigningDocumentCache({scope:()=> 'owner',maxEntries:1,maxBytes:4,load:async(id,signed,etag)=>{seen.push({id,etag});if(id==='one'&&etag){delayed=true;return held.promise;}return {status:200,blob:pdf('1234'),etag:'"'+id+'"'};}});
 await cache.get('one',true);const first=cache.get('one',true);assert(delayed);await cache.get('two',true);held.resolve({status:304});await first;
 await cache.get('two',true);assert.equal(seen.at(-1).etag,undefined,'Файл two вытеснен при возвращении one в кэш');
});


test('подписанный PDF открывается мгновенно; проверка новой версии идёт независимо от его открытия',async()=>{
 let now=10000,calls=0;const waiting=gate(),first=pdf('buyer'),next=pdf('buyer + guarantor');
 const cache=createSigningDocumentCache({scope:()=> 'owner',now:()=>now,load:async()=>++calls===1?{status:200,blob:first,etag:'"one"'}:waiting.promise});
 await cache.get('request',true);assert.equal(cache.peek('request',true,'"one"'),first);assert.equal(calls,1);await cache.revalidate('request',true);assert.equal(calls,1);
 now+=61000;const work=cache.revalidate('request',true);assert.equal(calls,2);assert.equal(cache.peek('request',true,'"one"'),first,'Медленный сервер не задерживает сохранённый файл');
 await cache.revalidate('request',true);assert.equal(calls,2,'Параллельные фоновые проверки не дублируются');
 waiting.resolve({status:200,blob:next,etag:'"two"'});assert.deepEqual(await work,{changed:true});assert.equal(cache.peek('request',true,'"two"'),next);
 assert.equal(cache.peek('request',false),undefined,'Оригинал не открывается мгновенно как подписанная версия');
});
test('временная ошибка фоновой проверки сохраняет архив; известный отказ доступа его убирает',async()=>{
 for(const status of [503,403,404,401,409,410]){
  let now=10000,calls=0;const blob=pdf('verified');const cache=createSigningDocumentCache({scope:()=> 'owner',now:()=>now,load:async()=>{calls++;if(calls>1)throw Object.assign(new Error('Unavailable'),{status});return {status:200,blob,etag:'"one"'};}});
  await cache.get('request',true);now+=61000;await assert.rejects(cache.revalidate('request',true));
  assert.equal(cache.peek('request',true),status===503?blob:undefined);
  await cache.revalidate('request',true);assert.equal(calls,2,'Неудачная фоновая проверка тоже имеет паузу');
 }
});
test('известная новая версия не открывает старый PDF, а запоздавшая проверка не заменяет свежий файл',async()=>{
 let calls=0,now=10000;const pending=gate(),first=pdf('one'),current=pdf('two');const cache=createSigningDocumentCache({scope:()=> 'owner',now:()=>now,load:async()=>{calls++;return calls===1?{status:200,blob:first,etag:'"one"'}:calls===2?pending.promise:{status:200,blob:current,etag:'"two"'};}});
 await cache.get('request',true);now+=61000;const old=cache.revalidate('request',true);
 assert.equal(cache.peek('request',true,'"two"'),undefined);assert.equal(await cache.get('request',true),current);
 pending.resolve({status:200,blob:first,etag:'"one"'});await assert.rejects(old);assert.equal(cache.peek('request',true,'"two"'),current);
});
test('сохранённая подписанная копия остаётся в памяти сеанса, пока её не вытеснили или не очистили',async()=>{
 let now=10000;const blob=pdf('archive'),cache=createSigningDocumentCache({scope:()=> 'owner',now:()=>now,load:async()=>({status:200,blob,etag:'"signed"'})});
 await cache.get('request',true);now+=86400000;assert.equal(cache.peek('request',true,'"signed"'),blob);cache.clear();assert.equal(cache.peek('request',true),undefined);
});

test('новая версия одного договора не отменяет загрузку другого договора',async()=>{
 let now=10000,oneCalls=0;const slow=gate(),old=pdf('old'),fresh=pdf('fresh'),other=pdf('other');
 const cache=createSigningDocumentCache({scope:()=> 'owner',now:()=>now,load:async id=>id==='other'?slow.promise:{status:200,blob:++oneCalls===1?old:fresh,etag:oneCalls===1?'"old"':'"fresh"'}});
 await cache.get('one',true);const otherWork=cache.get('other',true);assert.equal(cache.peek('one',true,'"fresh"'),undefined);assert.equal(await cache.get('one',true),fresh);
 slow.resolve({status:200,blob:other,etag:'"other"'});assert.equal(await otherWork,other);assert.equal(cache.peek('one',true,'"fresh"'),fresh);
});
