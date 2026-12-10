import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const bundle=await build({entryPoints:['src/contractSigning.ts'],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const {signingSendState}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const request=(delivery,status='pending')=>({current:true,status,delivery:delivery?{status:delivery}:null});
const party=(signerRole,delivery,status='pending')=>({signerRole,status,delivery:{status:delivery}});

test('очередь и выполняющаяся отправка не показываются как отправленные',()=>{
  assert.equal(signingSendState(undefined),'idle');
  for(const state of ['queued','sending'])assert.equal(signingSendState(request(state)),'sending');
  assert.equal(signingSendState(request('sent')),'sent');
});

test('неизвестный результат и подтверждённый отказ различаются',()=>{
  assert.equal(signingSendState(request('unknown')),'check');
  for(const state of ['failed','skipped','enqueue_failed','not_connected','missing_phone']){
    assert.equal(signingSendState(request(state)),'failed');
  }
});

test('созданная ручная ссылка не выдаётся за отправленное сообщение',()=>{
  assert.equal(signingSendState(request(null),true),'ready');
  assert.equal(signingSendState(request('sent'),true),'ready');
  assert.equal(signingSendState(request(null)),'ready');
});

test('учитываются отдельные отправки покупателю и поручителю',()=>{
  const pair=(buyer,guarantor)=>({...request(null),parties:[party('buyer',buyer),party('guarantor',guarantor)]});
  assert.equal(signingSendState(pair('sent','queued'),false,true),'sending');
  assert.equal(signingSendState(pair('sent','failed'),false,true),'partial');
  assert.equal(signingSendState(pair('sent','unknown'),false,true),'check');
  assert.equal(signingSendState(pair('sent','sent'),false,true),'sent');
  assert.equal(signingSendState(pair('sent','failed'),false,false),'sent');
});

test('подпись участника учитывается, а старые и отозванные ссылки требуют проверки',()=>{
  const partlySigned={...request(null),parties:[party('buyer',null,'signed'),party('guarantor','sent')]};
  assert.equal(signingSendState(partlySigned,false,true),'sent');
  assert.equal(signingSendState(request('sent','signed')),'signed');
  for(const status of ['revoked','expired','outdated'])assert.equal(signingSendState(request('sent',status)),'check');
  assert.equal(signingSendState({...request('sent'),current:false}),'check');
});

test('верхний статус отправки покупателя используется, если ответ не содержит его в parties',()=>{
  assert.equal(signingSendState({...request('not_connected'),parties:[party('buyer',undefined)]}),'failed');
  assert.equal(signingSendState({...request('sent'),parties:[{signerRole:'buyer',status:'pending',delivery:null}]}),'sent');
});
