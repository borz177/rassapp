import type {AIAction} from '../components/AIActionCard';
export const requiresResultCheck=(result?:string)=>/результат.*провер|не подтвержд|уже начат|уже выполня|проверьте.*результат/iu.test(result||'');
export const aiWorkflowStatus = (actions:AIAction[]) => actions.flatMap(a=>{
 if(!['confirm','done','send_doc','contract_form','reschedule','delete_contract'].includes(a.kind))return [];
 const card=a as AIAction & {tool?:string;queued?:boolean;state?:string;result?:string;needsReview?:boolean};
 const title=a.kind==='send_doc'?a.doc==='receipt'?'Чек':'Договор в WhatsApp':a.kind==='contract_form'?'Договор':card.tool==='create_payment'||card.tool==='record_payments'?'Платёж':a.title;
 const uncertain=card.needsReview||requiresResultCheck(card.result);
 const state=card.state;
 const status=state==='busy'||state==='saving'?'Выполняется':card.queued?'В очереди':state==='cancelled'||state==='undone'?'Отменено':uncertain?'Нужна проверка':state==='error'||state==='failed'||a.kind==='done'&&!a.ok?a.kind==='send_doc'?'Не отправлен':'Не выполнено':state==='done'||state==='saved'||a.kind==='done'&&a.ok?'Выполнено':a.kind==='send_doc'?'Ждёт отправки':'Ждёт подтверждения';
 return [{id:a.id,title,status}];
});
