import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['src/supportAttachments.ts'],bundle:true,format:'esm',write:false,logLevel:'silent'});
const {supportFilesError,SUPPORT_MAX_FILE,supportFileSize}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const file=size=>({size});
test('размеры на границах и несколько файлов',()=>{
 assert.equal(supportFilesError([file(SUPPORT_MAX_FILE),file(SUPPORT_MAX_FILE)]),'');
 assert.equal(supportFilesError(Array(5).fill(file(1))),'');
 assert.match(supportFilesError(Array(6).fill(file(1))),/5/);
 assert.match(supportFilesError([file(SUPPORT_MAX_FILE+1)]),/10 МБ/);
 assert.match(supportFilesError([file(SUPPORT_MAX_FILE),file(SUPPORT_MAX_FILE),file(1)]),/20 МБ/);
 assert.match(supportFilesError([file(0)]),/Пустой/);
 assert.equal(supportFilesError([]),'');
});
test('размер файла краткий и читаемый',()=>{
 assert.equal(supportFileSize(42),'42 Б');assert.equal(supportFileSize(1024),'1 КБ');assert.equal(supportFileSize(SUPPORT_MAX_FILE),'10 МБ');
});
