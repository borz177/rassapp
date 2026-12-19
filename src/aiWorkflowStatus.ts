import type {AIAction} from '../components/AIActionCard';
export const requiresResultCheck=(result?:string)=>/результат.*провер|не подтвержд|уже начат|уже выполня|проверьте.*результат/iu.test(result||'');

// Один и тот же допуск для сводки задачи и кнопки в карточке чека.
export function waitingForPayment(action:AIAction, actions:AIAction[]){
  if(action.kind!=='send_doc'||!action.dependsOn)return false;
  const step=actions.find(s=>s.id===action.dependsOn);
  // При «Продолжи» в новом сообщении есть только чек. Статус платежа
  // проверен в журнале и повторно проверяется сервером перед отправкой.
  if(!step)return !action.paymentConfirmed;
  return !(step.kind==='done'&&step.ok&&!step.state || step.kind==='confirm'&&step.state==='done');
}

function stepStatus(action:AIAction, actions:AIAction[]){
  const card=action as AIAction & {queued?:boolean;state?:string;result?:string;needsReview?:boolean};
  const state=card.state;
  if(['busy','saving','deleting','undoing'].includes(state||''))return 'Выполняется';
  if(['cancelled','undone','deleted'].includes(state||''))return 'Отменено';
  if(card.queued)return 'В очереди';
  if(card.needsReview||requiresResultCheck(card.result))return 'Нужна проверка';
  if(state==='error'||state==='failed'||action.kind==='done'&&!action.ok)
    return action.kind==='send_doc'?'Не отправлен':'Не выполнено';
  if(action.kind==='contract_form'&&state==='done'&&!action.saved)return 'Форма открыта';
  if(state==='done'||state==='saved'||action.kind==='done'&&action.ok)return 'Выполнено';
  if(waitingForPayment(action,actions))return 'Ждёт платежа';
  return action.kind==='send_doc'?'Ждёт отправки':'Ждёт подтверждения';
}

export const aiWorkflowStatus = (actions:AIAction[]) => actions.flatMap(a=>{
  if(!['confirm','done','send_doc','contract_form','reschedule','delete_contract'].includes(a.kind))return [];
  let title=a.title;
  if(a.kind==='send_doc')title=a.doc==='receipt'?'Чек':'Договор в WhatsApp';
  else if(a.kind==='contract_form')title='Договор';
  else if((a.kind==='confirm'||a.kind==='done')&&['create_payment','record_payments'].includes(a.tool))title='Платёж';
  return [{id:a.id,title,status:stepStatus(a,actions)}];
});
