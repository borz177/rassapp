import {fitSignature} from './signaturePlacement.js';

/** Только числовые точки. HTML, SVG и произвольные файлы в настройку не принимаются. */
export const normalizeSellerSignature = value => {
  if(value===null)return null;
  if(!value||typeof value!=='object'||!Array.isArray(value.strokes)||!value.strokes.length||value.strokes.length>60)throw new Error('Нарисуйте подпись продавца в выделенном поле.');
  if(typeof value.aspectRatio!=='number'||!Number.isFinite(value.aspectRatio)||value.aspectRatio<.5||value.aspectRatio>12)throw new Error('Размер поля подписи изменился. Нарисуйте подпись заново.');
  let count=0,length=0;
  const strokes=value.strokes.map(stroke=>{
    if(!Array.isArray(stroke)||stroke.length<2||stroke.length>1500)throw new Error('Подпись имеет неверный формат.');
    const points=stroke.map(point=>{
      if(!Array.isArray(point)||point.length!==2||point.some(n=>typeof n!=='number'||!Number.isFinite(n)||n<0||n>1))throw new Error('Подпись содержит некорректные точки.');
      count++;return point.map(n=>Math.round(n*10000)/10000);
    });
    for(let i=1;i<points.length;i++)length+=Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]);
    return points;
  });
  if(count<6||count>3000||length<.08)throw new Error('Подпись слишком короткая. Нарисуйте её ещё раз.');
  return {strokes,aspectRatio:Math.round(value.aspectRatio*10000)/10000,enabled:value.enabled!==false,
    ...(typeof value.updatedAt==='string'&&Number.isFinite(Date.parse(value.updatedAt))?{updatedAt:new Date(value.updatedAt).toISOString()}:{})};
};

export const sellerSignatureSvg = value => {
  if(!value||value.enabled===false)return '';
  let signature;try{signature=normalizeSellerSignature(value);}catch{return '';}
  const strokes=fitSignature(signature.strokes,{x:4,y:4,width:292,height:72},signature.aspectRatio);
  const path=strokes.map(stroke=>stroke.map(([x,y],i)=>`${i?'L':'M'}${x.toFixed(3)} ${y.toFixed(3)}`).join(' ')).join(' ');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 80" preserveAspectRatio="xMidYMid meet" style="display:block;width:100%;height:100%" aria-hidden="true"><path d="${path}" fill="none" stroke="#172033" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
};

/** Позиционирование не меняет высоту строки и не затрагивает расчёт документа. */
export const sellerSignatureHtml = (data,height=32) => {
  if(data?.isBlank)return '';
  const svg=sellerSignatureSvg(data?.sellerSignature);
  return svg?`<span data-seller-signature style="position:absolute;left:2px;right:2px;bottom:2px;height:${height}px;pointer-events:none">${svg}</span>`:'';
};
