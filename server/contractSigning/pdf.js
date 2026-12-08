const path=require('node:path');
const {PDFDocument,PDFDict,PDFName,PDFArray,PDFNumber,PDFNull,rgb,LineCapStyle}=require('pdf-lib');
const PDFKit=require('pdfkit');
const problem=message=>Object.assign(new Error(message),{status:400});
async function validatePdf(bytes) {
  if (!Buffer.isBuffer(bytes)||bytes.length<50||bytes.length>8*1024*1024||!bytes.subarray(0,5).equals(Buffer.from('%PDF-'))) throw problem('Прикрепите PDF договора размером до 8 МБ.');
  let doc;try{doc=await PDFDocument.load(bytes,{updateMetadata:false});}catch{throw problem('Не удалось прочитать PDF договора.');}
  if(doc.isEncrypted||!doc.getPageCount()||doc.getPageCount()>30)throw problem('Нужен PDF без пароля, не более 30 страниц.');
  await buyerPlacements(doc);
  const pending=doc.context.enumerateIndirectObjects().map(([,object])=>object),seen=new Set();
  while(pending.length){
    const object=pending.pop();if(!object||seen.has(object))continue;seen.add(object);
    if(seen.size>100000)throw problem('PDF слишком сложный. Отправьте обычную печатную копию.');
    const dict=object instanceof PDFDict?object:object.dict instanceof PDFDict?object.dict:null;
    if(dict){
      const initial=dict.get(PDFName.of('OpenAction'));
      if(initial){
        // jsPDF у существующих договоров задаёт начальный масштаб массивом /FitH.
        // Это назначение страницы, а не исполняемое действие. Сохраняем его как есть.
        const destination=doc.context.lookup(initial);
        const safe=destination instanceof PDFArray&&destination.size()>=2&&destination.size()<=6
          &&doc.getPages().some(page=>String(page.ref)===String(destination.get(0)))
          &&['/XYZ','/Fit','/FitB','/FitH','/FitV','/FitR','/FitBH','/FitBV'].includes(String(destination.get(1)))
          &&destination.asArray().slice(2).every(value=>value instanceof PDFNumber||value===PDFNull);
        if(!safe)throw problem('Договор содержит недопустимое автоматическое действие.');
      }
      for(const key of ['JavaScript','JS','Launch','AA','A','EmbeddedFiles','RichMedia','AcroForm'])
        if(dict.has(PDFName.of(key)))throw problem('Договор должен быть обычным PDF без сценариев, вложений и интерактивных форм.');
      for(const [,value]of dict.entries())pending.push(value);
    }else if(object instanceof PDFArray)pending.push(...object.asArray());
  }
  return doc.getPageCount();
}
async function buyerPlacements(doc) {
  const {signaturePlacementsFromKeywords}=await import('../../shared/signaturePlacement.js');
  try {
    const boxes=signaturePlacementsFromKeywords(doc.getKeywords(),doc.getPageCount());
    if(boxes.some(b=>doc.getPage(b.page).getRotation().angle%360!==0))throw new Error('Поля подписи требуют страницы без поворота.');
    return boxes;
  } catch(error) {throw problem(error.message);}
}
function signatureStrokes(value) {
  if(!Array.isArray(value)||!value.length||value.length>60)throw problem('Поставьте подпись в выделенном поле.');
  let count=0,length=0;
  const result=value.map(stroke=>{
    if(!Array.isArray(stroke)||stroke.length<2||stroke.length>1500)throw problem('Подпись имеет неверный формат.');
    const points=stroke.map(point=>{
      if(!Array.isArray(point)||point.length!==2||point.some(n=>typeof n!=='number'||!Number.isFinite(n)||n<0||n>1))throw problem('Подпись имеет неверный формат.');
      count++;return point.map(n=>Math.round(n*10000)/10000);
    });
    for(let i=1;i<points.length;i++)length+=Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]);
    return points;
  });
  if(count<6||count>3000||length<0.08)throw problem('Подпись слишком короткая. Нарисуйте её ещё раз.');
  return result;
}
async function signedPdf(original,proof) {
  const {fitSignature}=await import('../../shared/signaturePlacement.js');
  const doc=await PDFDocument.load(original,{updateMetadata:false}),boxes=await buyerPlacements(doc);
  const proofs=[proof,...(proof.additionalSignatures||[])];
  for(const signature of proofs)for(const box of boxes.filter(b=>(b.role||'buyer')===(signature.signerRole||'buyer'))){
    const page=doc.getPage(box.page),{width,height}=page.getSize();
    const area={x:box.x*width,y:box.y*height,width:box.width*width,height:box.height*height};
    const pad=Math.min(2,area.width/10,area.height/10);
    const strokes=fitSignature(signature.strokes,{x:area.x+pad,y:area.y+pad,width:area.width-2*pad,height:area.height-2*pad},signature.signatureAspectRatio);
    const path=strokes.map(stroke=>stroke.map(([x,y],i)=>`${i?'L':'M'}${x.toFixed(4)} ${y.toFixed(4)}`).join(' ')).join(' ');
    page.drawSvgPath(path,{x:0,y:height,borderWidth:Math.min(1,area.height/12),borderLineCap:LineCapStyle.Round,borderColor:rgb(.09,.125,.2)});
  }
  for(const proof of proofs){
  const cert=new PDFKit({size:'A4',margin:45,autoFirstPage:true,info:{Title:'Подтверждение подписания договора'}});
  const chunks=[];const finished=new Promise((resolve,reject)=>{cert.on('data',c=>chunks.push(c));cert.on('end',()=>resolve(Buffer.concat(chunks)));cert.on('error',reject);});
  cert.font(path.resolve(__dirname,'../../public/fonts/PT_Sans-Web-Regular.ttf'));
  cert.fontSize(20).text('Подтверждение подписания',45,45);
  cert.fontSize(11).moveDown().text('Договор '+proof.number+' · версия '+proof.version);
  cert.moveDown().text('Клиент: '+proof.customerName).text('Продавец: '+proof.companyName);
  cert.text((proof.signerRole==='guarantor'?'Поручитель: ':'Покупатель: ')+(proof.signerName||proof.customerName));
  cert.text('Дата: '+new Intl.DateTimeFormat('ru-RU',{dateStyle:'long',timeStyle:'medium',timeZone:'Europe/Moscow'}).format(new Date(proof.signedAt))+' МСК');
  cert.moveDown().text(proof.consent,{width:500});
  const y=Math.max(270,cert.y+25);cert.save().rect(45,y,505,135).strokeColor('#cbd5e1').stroke();cert.strokeColor('#172033').lineWidth(1.7).lineCap('round').lineJoin('round');
  for(const stroke of fitSignature(proof.strokes,{x:55,y:y+10,width:485,height:115},proof.signatureAspectRatio)){cert.moveTo(...stroke[0]);for(const point of stroke.slice(1))cert.lineTo(...point);cert.stroke();}cert.restore();
  cert.fontSize(9).fillColor('#475569').text('Способ: подпись по персональной ссылке.',45,y+155,{width:500});
  cert.moveDown().text('Контрольная сумма исходного PDF (SHA-256):');cert.font('Courier').fontSize(8).text(proof.originalSha256);
  cert.font(path.resolve(__dirname,'../../public/fonts/PT_Sans-Web-Regular.ttf')).moveDown().text('Идентификатор подтверждения: '+proof.id);
  cert.text('Исходные страницы договора сохранены без пересчёта сумм и графика.');cert.end();
  const certificate=await PDFDocument.load(await finished);
  const pages=await doc.copyPages(certificate,certificate.getPageIndices());pages.forEach(page=>doc.addPage(page));
  }
  return Buffer.from(await doc.save());
}
module.exports={validatePdf,signatureStrokes,signedPdf};
