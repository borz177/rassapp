const PDFDocument=require('pdfkit'),path=require('node:path');
async function receiptPdf({seller,customer,sale,payment,number}){
 const pdf=new PDFDocument({size:'A4',margin:48,info:{Title:'Подтверждение платежа'}}),chunks=[];
 const done=new Promise((resolve,reject)=>{pdf.on('data',chunk=>chunks.push(chunk));pdf.on('end',()=>resolve(Buffer.concat(chunks)));pdf.on('error',reject);});
 pdf.font(path.resolve(__dirname,'../../public/fonts/PT_Sans-Web-Regular.ttf'));
 const money=n=>Number(n).toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';
 const text=value=>String(value||'—').slice(0,500);
 pdf.fontSize(22).fillColor('#0f172a').text('Подтверждение платежа');
 pdf.moveDown().fontSize(12).text(text(seller)).moveDown();
 const date=new Date(payment.date).toLocaleDateString('ru-RU',{timeZone:'Europe/Moscow'});
 for(const [title,value]of [['Покупатель',customer.name],['Договор',number||'—'],['Товар',sale.productName],['Дата платежа',date],['Получено',money(payment.amount)]])pdf.fillColor('#64748b').text(title).fillColor('#0f172a').text(text(value),{width:490}).moveDown(.6);
 if(Number(payment.discountAmount)>0)pdf.text('Скидка при оплате: '+money(payment.discountAmount)).moveDown();
 pdf.moveDown().fontSize(10).fillColor('#64748b').text('По сохранённой записи об оплате в учёте продавца.');pdf.end();return done;
}
module.exports={receiptPdf};
