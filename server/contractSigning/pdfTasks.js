const path=require('node:path');
const {Worker}=require('node:worker_threads');
function task(action,pdf,proof){
 return new Promise((resolve,reject)=>{
  const bytes=Uint8Array.from(pdf);
  const worker=new Worker(path.join(__dirname,'pdfWorker.js'),{workerData:{action,pdf:bytes,proof},transferList:[bytes.buffer],resourceLimits:{maxOldGenerationSizeMb:128,stackSizeMb:4}});
  let done=false;const finish=(error,result)=>{if(done)return;done=true;clearTimeout(timer);worker.terminate().catch(()=>{});error?reject(error):resolve(result);};
  const timer=setTimeout(()=>finish(Object.assign(new Error('PDF обрабатывается слишком долго. Отправьте обычную печатную копию.'),{status:400})),15000);
  worker.on('message',message=>message.ok?finish(null,action==='validate'?message.result:Buffer.from(message.result)):finish(Object.assign(new Error(message.message),{status:message.status})));
  worker.on('error',()=>finish(Object.assign(new Error('Не удалось обработать PDF. Упростите документ и повторите.'),{status:400})));
  worker.on('exit',code=>{if(!done)finish(Object.assign(new Error('Обработка PDF прервана. Повторите отправку.'),{status:503}));});
 });
}
module.exports={validatePdfTask:pdf=>task('validate',pdf),signedPdfTask:(pdf,proof)=>task('sign',pdf,proof)};
