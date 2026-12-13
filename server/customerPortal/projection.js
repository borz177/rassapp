const {customerPaymentSchedule}=require('../../shared/customerPortal.js');
const {collectionPayments}=require('../../shared/collections.js');
const {portalPaymentMethods}=require('../../shared/portalPayments.js');
const {contractNumbers}=require('../../shared/contractNumbers.js');
const {mskDay}=require('../ai/collections');
const domain=require('../api/domain');
const clean=(value,max=200)=>String(value||'').replace(/[\r\n\t]+/g,' ').slice(0,max);
const number=value=>Number.isFinite(Number(value))?Number(value):0;
const eligible=(sale,customerId)=>sale?.customerId===customerId&&sale.type==='INSTALLMENT'&&['ACTIVE','COMPLETED'].includes(sale.status);
function project({customer,sales,customers,settings,user,portalSettings={},documents=new Map(),today=mskDay(),numbers=contractNumbers(sales,customers),summary=false}){
 const contracts=sales.filter(s=>eligible(s,customer.id)).sort((a,b)=>(a.status==='ACTIVE'?0:1)-(b.status==='ACTIVE'?0:1)||String(b.startDate).localeCompare(String(a.startDate))).map(s=>{
  const schedule=customerPaymentSchedule(s,settings.showCents).map(p=>({id:p.id,date:p.date,amount:p.amountToPay,overdue:mskDay(p.date)<today}));
  const base={id:s.id,number:numbers[s.id],product:clean(s.productName),status:s.status==='COMPLETED'||number(s.remainingAmount)<=0?'COMPLETED':'ACTIVE',startDate:s.startDate,
   total:number(s.totalAmount),downPayment:number(s.downPayment),remaining:Math.max(0,number(s.remainingAmount)),overdue:domain.overdueAmount(s,new Date(today+'T00:00:00+03:00'))};
  if(summary)return {...base,nextPayment:schedule[0]||null};
  const fullSchedule=(s.paymentPlan||[]).filter(p=>p.isRealPayment!==true).map(p=>{const due=schedule.find(row=>row.id===p.id);return {id:p.id,date:p.date,amount:number(p.amount),due:due?.amount||0,status:due?'DUE':'COVERED',overdue:!!due?.overdue};}).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
  const receipts=collectionPayments(s).filter(p=>number(p.amount)>0).map(p=>({id:p.id,date:p.date,amount:number(p.amount),discount:number(p.discountAmount),kind:p.id===s.id+'_dp'?'Первый взнос':'Платёж'})).sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  return {...base,schedule,fullSchedule,receipts,document:documents.get(s.id)||null};
 });
 return {customer:{name:clean(customer.name)},seller:{name:clean(settings.companyName||user.name||'Продавец'),phone:portalSettings.sellerPhone||settings.sellerPhone||user.phone||'',...(!summary?{paymentDetails:portalSettings.paymentDetails||'',transferNumber:portalSettings.transferNumber||'',paymentMethods:portalPaymentMethods(portalSettings)}:{})},
  contracts,remaining:contracts.reduce((n,s)=>n+s.remaining,0),updatedAt:new Date().toISOString()};
}
module.exports={project,eligible};
