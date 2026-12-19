const {hash}=require('./canonical');
const {promiseStatus,mskDay}=require('./collections');
const domain=require('../api/domain');

// Предпросмотр и отправка используют один и тот же набор условий.
// В карточку не передаём телефоны, но смена номера отменяет подтверждение.
function audience(sales,customers,promises,today=mskDay()){
  const byId=new Map(customers.map(c=>[c.id,c]));
  const bySale=new Map(promises.map(p=>[p.sale_id,p]));
  const rows=[];
  let muted=0,deferred=0;
  const cutoff=new Date(today+'T00:00:00+03:00');
  for(const sale of sales){
    if(sale.status!=='ACTIVE'||sale.type!=='INSTALLMENT'||!(sale.remainingAmount>0))continue;
    const customer=byId.get(sale.customerId);
    if(!customer?.phone || !require('../phone-utils').normalizePhone(String(customer.phone)).phone)continue;
    const overdueAmount=Math.min(Number(sale.remainingAmount),domain.overdueAmount(sale,cutoff));
    if(!(overdueAmount>=1))continue;
    if(customer.allowWhatsappNotification===false){muted++;continue;}
    const p=bySale.get(sale.id);
    if(p&&(!p.customer_id||p.customer_id===customer.id)&&promiseStatus(p,sale,today).status==='pending'){deferred++;continue;}
    const schedule=(sale.paymentPlan||[]).filter(p=>!p.isRealPayment);
    rows.push({sale,customer,overdueAmount,monthlyPayment:schedule[0]?.amount||0,
      monthsOverdue:schedule.filter(p=>!p.isPaid&&new Date(p.date)<cutoff).length});
  }
  rows.sort((a,b)=>String(a.sale.id).localeCompare(String(b.sale.id)));
  const fingerprint=hash(rows.map(({sale,customer,overdueAmount,monthlyPayment,monthsOverdue})=>
    [sale.id,sale.productName,customer.id,customer.name,customer.phone,overdueAmount,monthlyPayment,monthsOverdue,sale.remainingAmount]));
  return {rows,fingerprint,muted,deferred,people:new Set(rows.map(x=>x.customer.id)).size};
}
module.exports={audience};
