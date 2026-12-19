import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const compiled=await build({stdin:{contents:"export * from './src/agentCashPlan';export * from './src/aiWorkflowStatus'",resolveDir:process.cwd()},bundle:true,format:'esm',write:false,logLevel:'silent'});
const {cashQuestion,agentCashPlan,aiWorkflowStatus,purchaseForecast,purchaseQuestion}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
test('Прогноз по выбранному счёту исключает наценку, просрочки и будущие даты за периодом',()=>{
 const sale={id:'s',accountId:'a',customerId:'c',type:'INSTALLMENT',status:'ACTIVE',startDate:'2026-11-10',totalAmount:1200,buyPrice:1000,remainingAmount:1200,downPayment:0,
   paymentPlan:['2026-12-16','2026-12-17','2026-12-24'].map(date=>({date,amount:400,isPaid:false,isRealPayment:false}))};
 const data={accounts:[{id:'a',type:'MAIN'},{id:'b',type:'MAIN'},{id:'c',type:'SHARED'},{id:'d',isArchived:true}],accountBalances:{a:5000,b:15000},sales:[sale,{...sale,id:'other',accountId:'b'}],expenses:[],retailSales:[],investors:[],now:Date.parse('2026-12-17T11:00Z')};
 assert.ok(cashQuestion('Сколько я могу сейчас пустить на закуп, чтобы хватило на выплаты инвесторам?'));
 assert.equal(cashQuestion('Сколько можно на закуп и оформи договор?'),false);
 assert.deepEqual(agentCashPlan(data,'a',7),{cash:5000,payouts:0,principal:333.33,scheduled:400,end:'2026-12-23'});
 assert.equal(agentCashPlan(data,'a',14).scheduled,800);
 const paid={...sale,remainingAmount:600,paymentPlan:[{id:'p',date:'2026-12-15',actualDate:'2026-12-15',amount:600,isPaid:true,isRealPayment:true}]};
 const funded={...data,accounts:[{id:'a',type:'INVESTOR',ownerId:'inv'}],investors:[{id:'inv',name:'Тест',profitPercentage:60}],sales:[paid]};
 assert.equal(agentCashPlan(funded,'a',7).payouts,60);
 assert.equal(agentCashPlan({...funded,expenses:[{id:'e',date:'2026-12-16',accountId:'a',investorId:'inv',amount:25,payoutType:'PROFIT'}]},'a',7).payouts,35);
 for(const id of ['c','d','foreign'])assert.throws(()=>agentCashPlan(data,id,7));
});
test('Ход задачи отличает открытие формы от записи и не разрешает преждевременную отправку чека',()=>{
 const actions=[{id:'a',kind:'contract_form',state:'done'},{id:'b',kind:'confirm',tool:'create_payment'},{id:'c',kind:'send_doc',doc:'receipt',dependsOn:'b'}];
 const status=()=>aiWorkflowStatus(actions).map(x=>x.status);
 assert.deepEqual(status(),['Форма открыта','Ждёт подтверждения','Ждёт платежа']);
 actions[1].state='done';
 assert.equal(status()[2],'Ждёт отправки');
 assert.equal(aiWorkflowStatus([actions[2]])[0].status,'Ждёт платежа');
 actions[2].paymentConfirmed=true;
 assert.equal(aiWorkflowStatus([actions[2]])[0].status,'Ждёт отправки');
 actions[1].state='undone';
 assert.equal(status()[2],'Ждёт платежа');
});

test('Гипотетический закуп проверяет нехватку сегодня и три сценария без изменения кассы',()=>{
 for(const s of ['Если я сегодня оформлю рассрочку с закупом 300 000 ₽, хватит ли мне денег на выплаты инвесторам?', 'Закуп 300 тыс','Хватит ли денег на закуп 0,3 млн?'])
   assert.equal(purchaseQuestion(s),300000,s);
 for(const s of ['Купи товар на 300 тысяч','Закуп 300 тыс и оформи договор','Закуп -500','Закуп 10 00'])assert.equal(purchaseQuestion(s),null);
 const source=Object.freeze({cash:400000,payouts:50000,principal:70000});
 const p=purchaseForecast(source,40000,30000,300000);
 assert.equal(p.free,280000);assert.equal(p.now,-20000);
 assert.deepEqual(p.scenarios.map(x=>x.amount),[-20000,29000,50000]);
 assert.throws(()=>purchaseForecast(source,0,0,-10));
});
