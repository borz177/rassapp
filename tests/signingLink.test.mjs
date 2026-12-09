import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {SIGNING_TOKEN_BYTES,isSigningToken,isSigningPath,signingUrl} from '../shared/signingLink.js';
import message from '../server/contractSigning/message.js';

test('новый ключ содержит 128 случайных бит и ровно 22 URL-безопасных символа',()=>{
  assert.equal(SIGNING_TOKEN_BYTES,16);
  const tokens=Array.from({length:100},()=>randomBytes(SIGNING_TOKEN_BYTES).toString('base64url'));
  assert.equal(new Set(tokens).size,tokens.length);
  for(const token of tokens){assert.match(token,/^[A-Za-z0-9_-]{22}$/);assert(isSigningToken(token));assert.equal(Buffer.from(token,'base64url').length,16);}
});
test('принимаются только полные новые и старые ключи без пробелов и параметров',()=>{
  assert(isSigningToken(randomBytes(32).toString('base64url')));
  for(const token of [null,undefined,123,'',...'1,21,23,42,44,100'.split(',').map(n=>'a'.repeat(Number(n))),'a'.repeat(21)+'=','a'.repeat(21)+'\n','a'.repeat(22)+'\n','a'.repeat(43)+'\n','a'.repeat(22)+'?x=1'])assert(!isSigningToken(token));
});
test('оба адреса открывают подписание; посторонние маршруты не принимаются',()=>{
  for(const path of ['/s','/s/','/sign','/sign/'])assert(isSigningPath(path));
  for(const path of ['/sign/other','/s/other','/settings','/signing','/S','s'])assert(!isSigningPath(path));
});
test('владелец и сообщение WhatsApp используют один адрес, секрет остаётся во фрагменте',()=>{
  for(const size of [16,32]){
    const token=randomBytes(size).toString('base64url'),url=signingUrl('https://synthetic.test/',token),parsed=new URL(url);
    assert.equal(parsed.pathname,size===16?'/s':'/sign');assert.equal(parsed.search,'');assert.equal(parsed.hash,'#'+token);
    assert(message.signingMessage({token,number:'0042'},'https://synthetic.test/').includes(url));
  }
});
