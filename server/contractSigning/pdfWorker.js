const {parentPort,workerData}=require('node:worker_threads');
const {validatePdf,signedPdf}=require('./pdf');
(async()=>{
 const pdf=Buffer.from(workerData.pdf);
 const result=workerData.action==='validate'?await validatePdf(pdf):new Uint8Array(await signedPdf(pdf,workerData.proof));
 parentPort.postMessage({ok:true,result},result instanceof Uint8Array?[result.buffer]:[]);
})().catch(error=>parentPort.postMessage({ok:false,status:error.status||500,message:error.status?error.message:'Не удалось подготовить документ.'}));
