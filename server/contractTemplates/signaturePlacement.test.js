const {test}=require('node:test');
const assert=require('node:assert/strict');

test('личный шаблон определяет покупателя и сохраняет ручной выбор при нормализации',async()=>{
  const {normalizeBlock,buyerSignatureIndex}=await import('../../shared/contractTemplate.js');
  assert.equal(buyerSignatureIndex(normalizeBlock({type:'signatures',items:['Продавец','Покупатель','Поручитель']})),1);
  assert.equal(buyerSignatureIndex(normalizeBlock({type:'signatures',items:['Продавец','Получатель'],buyerIndex:1})),1);
  assert.equal(buyerSignatureIndex(normalizeBlock({type:'signatures',items:['Продавец','Покупатель'],buyerIndex:null})),-1);
  assert.equal(buyerSignatureIndex(normalizeBlock({type:'signatures',items:['Клиент','Покупатель']})),-1,'Не выбираем произвольно из двух полей');
  assert.equal(buyerSignatureIndex(normalizeBlock({type:'signatures',items:['Продавец','Поручитель']})),-1);
  const filtered=normalizeBlock({type:'signatures',items:['','Получатель','Продавец'],buyerIndex:1});
  assert.equal(filtered.buyerIndex,0);assert.equal(filtered.items[0],'Получатель');
  assert.equal(normalizeBlock({type:'signatures',items:['','Продавец'],buyerIndex:0}).buyerIndex,null,'Удаление выбранного поля не переносит подпись на продавца');
});
test('поручитель получает собственное поле, после удаления строки индексы сдвигаются независимо',async()=>{
  const {normalizeBlock,signatureIndex,templateErrors}=await import('../../shared/contractTemplate.js');
  let block=normalizeBlock({type:'signatures',items:['Продавец','Покупатель','Поручитель']});
  assert.equal(signatureIndex(block,'buyer'),1);assert.equal(signatureIndex(block,'guarantor'),2);
  block=normalizeBlock({type:'signatures',items:['','Получатель','Гарант'],buyerIndex:1,guarantorIndex:2});
  assert.equal(block.buyerIndex,0);assert.equal(block.guarantorIndex,1);
  const errors=templateErrors({id:'ct_'+'a'.repeat(32),name:'Учебный',fontFamily:'serif',fontSize:12,layout:{blocks:[{type:'signatures',items:['Одна строка'],buyerIndex:0,guarantorIndex:0}]}});
  assert(errors.some(error=>error.includes('разные поля')));
});

test('поля PDF ограничены страницами и размерами; старый PDF без метаданных совместим',async()=>{
  const P=await import('../../shared/signaturePlacement.js');
  const boxes=[{page:1,x:.5,y:.8,width:.4,height:.03}];
  assert.deepEqual(P.signaturePlacementsFromKeywords(P.signaturePlacementKeywords(boxes),2),boxes);
  assert.deepEqual(P.signaturePlacementsFromKeywords('Other keywords',2),[]);
  for(const box of [{...boxes[0],x:-.1},{...boxes[0],page:2},{...boxes[0],height:.5},{...boxes[0],width:NaN},{...boxes[0],x:.9}])assert.throws(()=>P.signaturePlacementsFromKeywords(P.SIGNATURE_PLACEMENT_PREFIX+JSON.stringify([box]),2));
  assert.throws(()=>P.signaturePlacementsFromKeywords(P.SIGNATURE_PLACEMENT_PREFIX+'oops',2));
});

test('росчерк вписывается в поле без обрезки и сохраняет пропорции, включая вертикальную подпись',async()=>{
  const {fitSignature}=await import('../../shared/signaturePlacement.js');
  const strokes=[[[.2,.2],[.4,.8],[.8,.4]]],box={x:100,y:200,width:120,height:20},ratio=3;
  const result=fitSignature(strokes,box,ratio),points=result.flat();
  assert(points.every(([x,y])=>x>=box.x&&x<=box.x+box.width&&y>=box.y&&y<=box.y+box.height));
  const width=Math.max(...points.map(p=>p[0]))-Math.min(...points.map(p=>p[0])),height=Math.max(...points.map(p=>p[1]))-Math.min(...points.map(p=>p[1]));
  assert(Math.abs(width/height-3)<.00001);
  assert(fitSignature([[[.5,.1],[.5,.9]]],box,ratio).flat().every(p=>p.every(Number.isFinite)));
});

test('поле продавца распознаётся отдельно и не совмещается с покупателем или поручителем',async()=>{
  const {normalizeBlock,signatureIndex,templateErrors}=await import('../../shared/contractTemplate.js');
  const block=normalizeBlock({type:'signatures',items:['Продавец','Покупатель','Поручитель']});
  assert.equal(signatureIndex(block,'seller'),0);assert.equal(signatureIndex(block,'buyer'),1);assert.equal(signatureIndex(block,'guarantor'),2);
  assert.equal(signatureIndex({...block,sellerIndex:null},'seller'),-1);
  assert.equal(normalizeBlock({type:'signatures',items:['','Получатель','Поставщик'],sellerIndex:2}).sellerIndex,1);
  const errors=templateErrors({id:'ct_'+'d'.repeat(32),name:'Учебный',fontFamily:'serif',fontSize:12,layout:{blocks:[{...block,sellerIndex:1}]}});
  assert(errors.some(error=>error.includes('разные поля')));
});
