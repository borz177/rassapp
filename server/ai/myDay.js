const {mskDay,openRows,promiseStatus}=require('./collections');
const {createPromises}=require('./promises');

const money=n=>Math.round(n*100)/100;
const time=item=>Date.parse(item.created_at||item.createdAt);
const newest=(map,key,item)=>{
  if(!map.has(key)||time(item)>=time(map.get(key)))map.set(key,item);
};

function myDay({customers,sales,investors=[],customerRecords=[],promises=[],today=mskDay()}){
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
        callback:false,contracts:[],last:record&&{day:mskDay(record.createdAt),outcome:record.outcome,text:record.text.slice(0,150)}});
    }
    return rows.get(id);
  }
  for(const sale of active.values()){
    let due=0,late=0,promised=0,broken=0;
    for(const part of openRows(sale)){
      if(part.day<today)late+=part.open;
      if(part.day===today)due+=part.open;
    }
    const p=commitments.get(sale.id);
    const deadline=p?.due_date||p?.dueDate;
    if(p&&deadline<=today){
      const prior=new Set(p.priorPaymentIds);
      const plan=prior.size?{...sale,paymentPlan:sale.paymentPlan.filter(x=>!prior.has(x.id))}:sale;
      const {paid,status}=promiseStatus(p,plan,today);
      const rest=money(Math.min(sale.remainingAmount,p.amount-paid));
      if(status==='broken')broken=rest;
      if(status==='pending')promised=rest;
    }
    const contact=contacts.get(sale.id);
    const callback=contact?.outcome==='CALLBACK'&&contact.dueDate<=today;
    if(!(due||late||promised||broken||callback))continue;
    const row=rowFor(sale.customerId);
    row.callback ||= callback;
    row.contracts.push({id:sale.id,title:sale.productName});
    for(const [key,value] of Object.entries({due,late,promised,broken}))row[key]=money(row[key]+value);
  }
  for(const r of contacts.values()){
    if(!r.saleId&&r.outcome==='CALLBACK'&&r.dueDate<=today)rowFor(r.customerId).callback=true;
  }
  const priority=r=>r.broken?0:r.callback?1:r.late?2:r.promised?3:4;
  const items=[...rows.values()].sort((a,b)=>priority(a)-priority(b)||b.late-a.late||b.due-a.due||a.id.localeCompare(b.id));
  const totals={};
  for(const key of ['due','late','promised','broken','callback']){
    const relevant=items.filter(r=>r[key]);
    totals[key]={count:relevant.length,amount:key==='callback'?0:money(relevant.reduce((sum,r)=>sum+r[key],0))};
  }
  return {today,items,totals};
}

function createMyDay(pool){
  const promises=createPromises(pool);
  return async userId=>{
    const data={sales:[],customers:[],investors:[],customerRecords:[]};
    const {rows}=await pool.query('SELECT type,data FROM data_items WHERE user_id=$1 AND type=ANY($2)',[userId,Object.keys(data)]);
    for(const row of rows)data[row.type].push(row.data);
    return myDay({...data,promises:await promises.list(userId)});
  };
}
module.exports={myDay,createMyDay};
