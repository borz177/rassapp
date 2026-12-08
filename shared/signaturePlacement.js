// Координаты относятся к точному сохранённому PDF, а не к экрану просмотра.
export const SIGNATURE_PLACEMENT_PREFIX = 'FinUchetBuyerSignature:v1:';
export const SIGNATURE_PLACEMENT_PREFIX_V2 = 'FinUchetSignatures:v2:';
export const normalizeSignaturePlacements = (value, pageCount = 40) => {
  if (!Array.isArray(value) || value.length > 30) throw new Error('Некорректные поля подписи в PDF.');
  return value.map(box => {
    if (!box || !Number.isInteger(box.page) || box.page < 0 || box.page >= pageCount
      || ['x','y','width','height'].some(k => typeof box[k] !== 'number' || !Number.isFinite(box[k]))
      || box.x < 0 || box.y < 0 || box.width <= 0 || box.height <= 0
      || box.x + box.width > 1.000001 || box.y + box.height > 1.000001
      || box.width > .85 || box.height > .15 || (box.role!==undefined&&!['buyer','guarantor'].includes(box.role))) throw new Error('Поле подписи выходит за границы документа.');
    return {...Object.fromEntries(['page','x','y','width','height'].map(k => [k,box[k]])),...(box.role?{role:box.role}:{})};
  });
};
export const signaturePlacementKeywords = boxes => SIGNATURE_PLACEMENT_PREFIX_V2 + JSON.stringify(normalizeSignaturePlacements(boxes));
export const signaturePlacementsFromKeywords = (text, pageCount) => {
  if (typeof text !== 'string' || (!text.startsWith(SIGNATURE_PLACEMENT_PREFIX)&&!text.startsWith(SIGNATURE_PLACEMENT_PREFIX_V2))) return [];
  if (text.length > 12000) throw new Error('Слишком много полей подписи в PDF.');
  let boxes;
  const legacy=text.startsWith(SIGNATURE_PLACEMENT_PREFIX);
  try { boxes = JSON.parse(text.slice((legacy?SIGNATURE_PLACEMENT_PREFIX:SIGNATURE_PLACEMENT_PREFIX_V2).length)); } catch { throw new Error('Повреждены поля подписи в PDF.'); }
  if(legacy&&Array.isArray(boxes))boxes=boxes.map(box=>({...box,role:'buyer'}));
  return normalizeSignaturePlacements(boxes,pageCount);
};

// Вписываем видимую часть росчерка, сохраняя физические пропорции поля рисования.
export const fitSignature = (strokes, box, aspectRatio = 485 / 115) => {
  const points = strokes.flat(), xs = points.map(p=>p[0]*aspectRatio), ys = points.map(p=>p[1]);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const width = Math.max(.001,Math.max(...xs)-minX), height = Math.max(.001,Math.max(...ys)-minY);
  const scale = Math.min(box.width/width,box.height/height);
  const left = box.x+(box.width-width*scale)/2, top = box.y+(box.height-height*scale)/2;
  return strokes.map(stroke=>stroke.map(([x,y])=>[left+(x*aspectRatio-minX)*scale,top+(y-minY)*scale]));
};
