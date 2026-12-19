const {addDays,daysBetween,mskDay,openRows,promiseStatus}=require('./collections');
const {createPromises}=require('./promises');

const money=n=>Math.round(n*100)/100;
const time=item=>Date.parse(item.created_at||item.createdAt);
const newest=(map,key,item)=>{
  if(!map.has(key)||time(item)>=time(map.get(key)))map.set(key,item);
};

function myDay({contractReasons=false,includeFuture=false,pendingSignatures=[],products=[],customers,sales,investors=[],customerRecords=[],promises=[],today=mskDay()}){
  const waiting=new Set(pendingSignatures);
  const yesterday=addDays(today,-1);
  const people=new Map(customers.map(c=>[c.id,c]));
  const excluded=new Set(investors.map(i=>i.id));
  const active=new Map(sales.filter(s=>s.type==='INSTALLMENT'&&s.status==='ACTIVE'&&s.remainingAmount>0&&
    people.has(s.customerId)&&!s.customerId.startsWith('system_')&&!excluded.has(s.customerId)).map(s=>[s.id,s]));
  const commitments=new Map(), latest=new Map(), contacts=new Map();
  for(const p of promises){
    const sale=active.get(p.sale_id);
    if(sale&&p.status==='active'&&(!p.customer_id||sale.customerId===p.customer_id))newest(commitments,sale.id,p);
  }
  for(const r of customerRecords){
    if(!people.has(r.customerId)||r.saleId&&active.get(r.saleId)?.customerId!==r.customerId)continue;
    newest(latest,r.customerId,r);
    if(r.kind!=='NOTE'||r.outcome==='CALLBACK')newest(contacts,r.saleId||r.customerId,r);
    if(r.outcome==='PROMISE'&&r.saleId)newest(commitments,r.saleId,r);
  }

  const rows=new Map();
  function rowFor(id){
    if(!rows.has(id)){
      const c=people.get(id), record=latest.get(id);
      rows.set(id,{id,name:c.name,phone:c.phone||c.extraPhones?.[0]?.phone||'',due:0,late:0,promised:0,broken:0,
        callback:false,commitment:0,daysLate:0,newLate:0,duplicate:false,unsigned:false,balance:0,contracts:[],last:record&&{day:mskDay(record.createdAt),outcome:record.outcome,text:String(record.text||"").slice(0,150)}});
    }
    return rows.get(id);
  }
  for(const sale of active.values()){
    let due=0,late=0,promised=0,broken=0,newLate=0,daysLate=0,commitment=0;
    const unsigned=waiting.has(sale.id);
    const seen=new Set();
    const duplicate=(sale.paymentPlan||[]).some(p=>{
      if(!p.isPaid || p.isRealPayment!==true || !(p.amount>0))return false;
      const day=mskDay(p.actualDate||p.date);
      if(day!==today && day!==yesterday)return false;
      const key=[day,money(Number(p.amount)),money(Number(p.discountAmount||0))].join('/');
      if(seen.has(key))return true;
      seen.add(key);
      return false;
    });
    for(const part of openRows(sale)){
      if(part.day===yesterday)newLate+=part.open;
      if(part.day<today){late+=part.open;daysLate=Math.max(daysLate,daysBetween(part.day,today));}
      if(part.day===today)due+=part.open;
    }
    const p=commitments.get(sale.id);
    const deadline=p?.due_date||p?.dueDate;
    if(p&&deadline){
      const {paid,status}=promiseStatus(p,sale,today);
      const rest=money(Math.min(sale.remainingAmount,p.amount-paid));
      if(status==='broken')broken=rest;
      if(status==='pending'&&deadline===today)promised=rest;
      if(status==='pending'||status==='broken')commitment=rest;
    }
    const contact=contacts.get(sale.id);
    const callback=contact?.outcome==='CALLBACK'&&contact.dueDate<=today;
    if(!(due||late||promised||broken||callback||duplicate||unsigned||includeFuture&&commitment))continue;
    const row=rowFor(sale.customerId);
    row.callback ||= callback;
    row.daysLate=Math.max(row.daysLate,daysLate);
    row.commitment=money(row.commitment+commitment);
    row.unsigned ||= unsigned;
    row.duplicate ||= duplicate;
    row.newLate=money(row.newLate+newLate);
    row.contracts.push({id:sale.id,title:sale.productName,amount:money(late+due),unsigned,duplicate,...(contractReasons?{due,daysLate,late,broken,promised,callback}:{})});
    for(const [key,value] of Object.entries({due,late,promised,broken}))row[key]=money(row[key]+value);
  }
  for(const r of contacts.values()){
    if(!r.saleId&&r.outcome==='CALLBACK'&&r.dueDate<=today)rowFor(r.customerId).callback=true;
  }
  for(const sale of active.values()){
    const row=rows.get(sale.customerId);
    if(row)row.balance=money(row.balance+Number(sale.remainingAmount));
  }
  const priority=r=>r.broken?0:r.callback?1:r.late?2:r.promised?3:4;
  const items=[...rows.values()].sort((a,b)=>priority(a)-priority(b)||b.late-a.late||b.due-a.due||a.id.localeCompare(b.id));
  const totals={};
  for(const key of ['due','late','promised','broken','callback','newLate','duplicate','unsigned']){
    const relevant=items.filter(r=>r[key]);
    totals[key]={count:relevant.length,amount:['callback','duplicate','unsigned'].includes(key)?0:money(relevant.reduce((sum,r)=>sum+r[key],0))};
  }
  const lowStock=products.filter(p=>!p.isArchived && Number(p.minStock)>0 && Number(p.stock||0)<=Number(p.minStock)).map(p=>String(p.name||'Товар').slice(0,100));
  return {today,items,totals,lowStock};
}

function createMyDay(pool,checkAccess){
  const promises=createPromises(pool);
  return async userId=>{
    const data={sales:[],customers:[],investors:[],customerRecords:[]};
    if(checkAccess&&(await checkAccess(userId,'shop')).allowed)data.products=[];
    const {rows}=await pool.query('SELECT type,data FROM data_items WHERE user_id=$1 AND type=ANY($2)',[userId,Object.keys(data)]);
    for(const row of rows)data[row.type].push(row.data);
    const {rows:waiting}=await pool.query(`
      SELECT sale_id FROM (
        SELECT DISTINCT ON (sale_id) sale_id,status,expires_at
        FROM contract_signing_requests WHERE owner_id=$1 ORDER BY sale_id,version DESC
      ) current_request WHERE status='pending' AND expires_at>now()`,[userId]);
    return myDay({...data,pendingSignatures:waiting.map(r=>r.sale_id),promises:await promises.list(userId,data.customerRecords)});
  };
}
module.exports={myDay,createMyDay};
