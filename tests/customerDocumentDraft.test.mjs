import {test,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {build} from 'esbuild';
let calls=0,failAt=0,releaseUpload=null,hold=false;
const server=http.createServer((req,res)=>{
 const chunks=[];req.on('data',chunk=>chunks.push(chunk));req.on('end',async()=>{
  const number=++calls;
  if(hold)await new Promise(resolve=>{releaseUpload=resolve;});
  res.setHeader('Content-Type','application/json');
  if(number===failAt){res.writeHead(503);res.end(JSON.stringify({error:'Тестовый отказ загрузки'}));return;}
  res.end(JSON.stringify({fileUrl:'/uploads/documents/synthetic-'+number+'.pdf'}));
 });
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const originalStorage=globalThis.localStorage;globalThis.localStorage={getItem:()=> 'synthetic-token'};
globalThis.__customerDraftApi='http://127.0.0.1:'+server.address().port+'/api';
Object.defineProperty(globalThis.navigator,'onLine',{value:true,writable:true,configurable:true});
const result=await build({entryPoints:['src/customerDocs.ts'],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent',plugins:[{
 name:'local-document-dependencies',setup(b){
  b.onResolve({filter:/\/services\/api$/},()=>({path:'api',namespace:'mock'}));
  b.onResolve({filter:/\/services\/offlineStorage$/},()=>({path:'storage',namespace:'mock'}));
  b.onResolve({filter:/\/contractPdf$/},()=>({path:'pdf',namespace:'mock'}));
  b.onLoad({filter:/.*/,namespace:'mock'},({path})=>({loader:'js',contents:path==='api'?'export const API_URL=globalThis.__customerDraftApi;export const api={getDocumentUrl:async url=>url};':path==='storage'?'export const sessionOwnerId=()=>globalThis.__draftOwner;export const offlineStorage={cacheFile:async file=>globalThis.__draftCacheFiles.push(file)};':'export const saveContractPdf=async()=>{};'}));
 }
}]});
const {createCustomerDocumentDraft,docObjectUrl}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
const file=name=>new File(['%PDF-1.4\nsynthetic document\n%%EOF'],name,{type:'application/pdf'});
beforeEach(()=>{calls=0;failAt=0;hold=false;releaseUpload=null;globalThis.__draftOwner='owner';globalThis.__draftCacheFiles=[];navigator.onLine=true;});
after(async()=>{releaseUpload?.();globalThis.localStorage=originalStorage;await new Promise(resolve=>server.close(resolve));delete globalThis.__draftOwner;delete globalThis.__draftCacheFiles;delete globalThis.__customerDraftApi;});

test('добавление и просмотр черновика не загружают файл; просмотры владеют отдельными URL',async()=>{
 const draft=createCustomerDocumentDraft(),doc=await draft.add(file('passport.pdf'),'passport');
 assert.equal(calls,0);assert(doc.fileUrl.startsWith('draft_doc_'));
 const a=await docObjectUrl(doc),b=await docObjectUrl(doc);assert(a.startsWith('blob:'));assert.notEqual(a,b);
 URL.revokeObjectURL(a);URL.revokeObjectURL(b);draft.dispose();await assert.rejects(docObjectUrl(doc),/недоступен/);
});

test('сохранение возвращает обычные серверные документы и сохраняет локальный просмотр',async()=>{
 const draft=createCustomerDocumentDraft();
 const docs=[await draft.add(file('passport.pdf'),'passport'),await draft.add(file('contract.pdf'),'contract')];
 const uploaded=await draft.upload(docs);assert.equal(calls,2);assert.equal(__draftCacheFiles.length,2);
 assert.deepEqual(uploaded.map(d=>d.id),docs.map(d=>d.id));assert.deepEqual(uploaded.map(d=>d.category),['passport','contract']);
 assert(uploaded.every(d=>d.fileUrl.startsWith('/uploads/documents/')&&d.fileType==='pdf'&&!d._isTemp));
 assert(!JSON.stringify(uploaded).includes('draft_doc_'));draft.dispose();
});

test('после ошибки повтор использует уже загруженные файлы',async()=>{
 const draft=createCustomerDocumentDraft(),docs=[await draft.add(file('a.pdf'),'passport'),await draft.add(file('b.pdf'),'other')];
 failAt=2;await assert.rejects(draft.upload(docs),/Тестовый отказ/);assert.equal(calls,2);
 const saved=await draft.upload(docs);assert.equal(calls,3);assert.equal(saved[0].fileUrl,'/uploads/documents/synthetic-1.pdf');
 await draft.upload(docs);assert.equal(calls,3,'Повтор сохранения клиента не дублирует загрузку');draft.dispose();
});

test('снятый файл и отменённая форма не отправляются; поздняя подготовка не возвращает черновик',async()=>{
 const draft=createCustomerDocumentDraft(),doc=await draft.add(file('remove.pdf'),'other');draft.remove(doc);
 await assert.rejects(docObjectUrl(doc),/недоступен/);assert.equal(calls,0);
 const pending=draft.add(file('late.pdf'),'other');draft.dispose();await assert.rejects(pending,/Форма закрыта/);assert.equal(calls,0);
});

test('черновики разных форм и аккаунтов не смешиваются',async()=>{
 const a=createCustomerDocumentDraft(),doc=await a.add(file('private.pdf'),'passport'),b=createCustomerDocumentDraft();
 await assert.rejects(b.upload([doc]),/не найден/);__draftOwner='other';
 await assert.rejects(docObjectUrl(doc),/недоступен/);await assert.rejects(a.upload([doc]),/аккаунт изменился/);
 assert.equal(calls,0);a.dispose();b.dispose();
});

test('офлайн и слишком большой файл сохраняют понятную ошибку, а не битую ссылку',async()=>{
 const draft=createCustomerDocumentDraft(),doc=await draft.add(file('offline.pdf'),'passport');navigator.onLine=false;
 await assert.rejects(draft.upload([doc]),/нужен интернет/);assert.equal(calls,0);navigator.onLine=true;
 await draft.upload([doc]);assert.equal(calls,1);
 await assert.rejects(draft.add(new File([new Uint8Array(6*1024*1024)],'large.pdf',{type:'application/pdf'}),'other'),/больше 5 МБ/);draft.dispose();
});

test('смена аккаунта во время загрузки не выдаёт документ новой сессии',async()=>{
 const draft=createCustomerDocumentDraft(),doc=await draft.add(file('private.pdf'),'passport');hold=true;
 const pending=draft.upload([doc]);while(!releaseUpload)await new Promise(resolve=>setTimeout(resolve,5));
 __draftOwner='other';releaseUpload();await assert.rejects(pending,/аккаунт изменился/);assert.equal(__draftCacheFiles.length,0);draft.dispose();
});
