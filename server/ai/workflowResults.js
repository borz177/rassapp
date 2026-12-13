const label = card => card.kind==='send_doc' ? card.doc==='receipt'?'Чек':'Договор в WhatsApp'
 : card.kind==='contract_form'?'Договор':card.tool==='create_payment'||card.tool==='record_payments'?'Платёж'
 : ['send_reminder','send_collection_message','remind_all_overdue'].includes(card.tool)?'Сообщение':card.title||'Действие';
function stepsFor(cards=[],records=[]){
 const map=new Map(records.map(row=>[row.id,row]));
 return cards.filter(card=>['confirm','done','contract_form','send_doc','delete_contract','reschedule'].includes(card.kind)).map(card=>{
  const row=map.get(card.id);let status;
  if(row){status=['running','executing','undoing','uncertain'].includes(row.status)?'uncertain':row.status==='done'?(row.result?.queued?'queued':'done'):['cancelled','undone','stale'].includes(row.status)?'cancelled':row.status==='failed'?'failed':'pending';}
  else status=card.kind==='done'?(card.ok?card.queued?'queued':'done':'failed'):'pending';
  return {id:card.id,label:label(card),status};
 });
}
const summary = steps => steps.map(step=>`${step.label}: ${{done:'выполнено',pending:step.label==='Чек'?'ожидает отправки':'ждёт подтверждения',failed:step.label==='Чек'?'не отправлен':'не выполнено',uncertain:'результат нужно проверить',queued:'в очереди, отправка не подтверждена',cancelled:'отменено'}[step.status]||'результат нужно проверить'}`).join('\n');
module.exports={stepsFor,summary};
