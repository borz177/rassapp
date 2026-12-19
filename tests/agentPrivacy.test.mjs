import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const compiled=await build({entryPoints:['src/agentPrivacy.ts'],bundle:true,format:'esm',write:false});
const {chatCopy,clearAgentCache}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
test('В кэше нет полей паспорта и снимков, при выходе удаляется история',()=>{
 const original=[{image:'photo1',images:['photo2'],text:'серия 1234 номер 567890',actions:[{kind:'contract_form',auto:true,draft:{
   _guarantorPhoto:'image1',newCustomer:{passportSeries:'1234',passportNumber:'567890',address:'home',birthDate:'date'},
   secondGuarantorPassportNumber:'567890'}}]}];
 const copy=chatCopy(original);
 assert.doesNotMatch(JSON.stringify(copy),/1234|567890|photo1|photo2|image1|home|date/);
 assert.equal(original[0].actions[0].auto,true);
 assert.equal(copy[0].actions[0].auto,false);
 assert.equal(copy[0].actions[0].privateExpired,true);
 global.localStorage={finuchet_ai_chat_user:'a',finuchet_ai_thread_user:'b',finuchet_ai_chat_user_prev:'c',other:1,removeItem(key){delete this[key]}};
 clearAgentCache();
 assert.deepEqual(Object.keys(localStorage),['other','removeItem']);
 delete global.localStorage;
});
