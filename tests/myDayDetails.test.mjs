import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const compiled=await build({entryPoints:['src/myDayDetails.ts'],bundle:true,format:'esm',write:false,logLevel:'silent'});
const {myDayDetailsRequest:match}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const people=[{id:'one',name:'Руслан Алиев'},{id:'two',name:'Руслан Исаев'},{id:'three',name:'Марат Исаев'}];
test('explicit overdue request opens the list',()=>{
 for(const text of ['Покажи просрочки','кто просрочил?','У кого просрочка?','покажите должников'])assert.deepEqual(match(text,people),[]);
});
test('name narrows the cards without choosing between namesakes',()=>{
 assert.deepEqual(match('просрочка у Марат Исаев',people),['three']);
 assert.deepEqual(match('А у Руслан есть просрочка?',people),['one','two']);
 assert.deepEqual(match('покажи просрочку Руслан Алиев',people),['one']);
 assert.deepEqual(match('У Руслана Алиева просрочка?',people),['one']);
});
test('unknown customers and other requests stay with the agent',()=>{
 for(const text of ['просрочка у Неизвестный','прими платёж у Руслан','удали просрочки','покажи просрочки и отправь напоминания','сколько прибыли сегодня','просрочка у ру','покажи просрочки за ноябрь'])assert.equal(match(text,people),null,text);
});
