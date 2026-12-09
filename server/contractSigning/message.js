/** Один текст для серверной отправки и ручного перехода в чат. */
const {signingUrl}=require('../../shared/signingLink.js');
function signingMessage(meta,publicOrigin) {
  const line=value=>String(value??'').replace(/[\r\n\t]+/g,' ').replace(/\*/g,'').trim();
  const rawDate=meta.source?.sale?.startDate,date=rawDate?new Date(rawDate):null;
  const dateLabel=date&&Number.isFinite(date.getTime())
    ?new Intl.DateTimeFormat('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Moscow'}).format(date):'';
  const customer=line(meta.customerName),product=line(meta.source?.sale?.productName);
  return [
    '✅ *Оформлена рассрочка*',line(meta.companyName),'',
    `Договор № *${line(meta.number)}*${dateLabel?' от *'+dateLabel+'*':''}`,
    ...(customer?['👤 Клиент: '+customer]:[]),...(meta.signerRole==='guarantor'?['👥 Поручитель: '+line(meta.signerName)]:[]),...(product?['📦 Товар: '+product]:[]),'',
    meta.signerRole==='guarantor'?'✍️ Ознакомьтесь с договором и условиями поручительства. Если всё верно, подпишите договор как поручитель:':'✍️ Откройте документ, проверьте условия и график платежей. Если всё верно, поставьте подпись:',
    signingUrl(publicOrigin,meta.token),'',
    'После подписания вы сможете скачать PDF с подтверждением подписи.','',
    '🔒 Ссылка персональная. Не пересылайте её другим.',
  ].join('\n');
}
module.exports={signingMessage};
