const {test}=require('node:test'),assert=require('node:assert/strict');
const F=require('./financialContext'),W=require('./workContext');
const {createFinancialReplies}=require('./financialReplies');
const {scopedArgs,finalMeaning}=require('./financialMeaning');
const {customerChoices}=require('./customerChoices');
const {stepsFor,summary}=require('./workflowResults');
const today='2026-12-12',context={tool:'get_summary',metric:'profit',accountId:'a',from:'2026-11-01',to:'2026-11-30'};
test('regression: report-scope — короткий вопрос сохраняет счёт и период, явная смена меняет только нужное поле',()=>{
 const next=F.request('А расходы?',context,today);assert.equal(next.accountId,'a');assert.equal(next.from,'2026-11-01');assert.equal(next.to,'2026-11-30');assert.equal(next.metric,'expenses');
 const december=F.request('А за декабрь?',context,today);assert.equal(december.accountId,'a');assert.equal(december.to,'2026-12-12');assert.equal(december.metric,'profit');
 const other=F.request('А по счёту Второй?',context,today);assert.equal(other.account,'Второй');assert.equal(other.accountId,undefined);assert.equal(other.from,context.from);
 const all=F.request('А по всем счетам?',context,today);assert.equal(all.accountId,undefined);assert.equal(all.from,context.from);
 const allTime=F.request('А прибыль за всё время?',context,today);assert.equal(allTime.from,undefined);assert.equal(allTime.accountId,'a');
 const named=F.request('Покажи прибыль по счёту Али 2 за ноябрь 2026',null,today);assert.equal(named.account,'Али 2');assert.equal(named.from,'2026-11-01');
 assert.equal(F.request('Какая прибыль у али',null,today),null,'Не теряем имя, которое не удалось разобрать');
 assert.equal(F.request('Прими платёж и покажи прибыль',context,today),null);
 assert.equal(F.periodOf('за прошлый месяц',null,'2026-03-31').to,'2026-02-28');
});
test('regression: period-year — год уточняется кнопкой, произвольные диапазоны не угадываются',()=>{
 assert.equal(F.request('Покажи прибыль за ноябрь',null,today).needsYear,11);
 assert.equal(F.periodOf('за февраль 2024',null,today).to,'2024-02-29');
 assert.equal(F.request('Покажи прибыль за 2 недели',null,today),null);
 assert.equal(F.request('А прибыль за 2026-11-31?',context,today),null);
});
test('regression: semantic-money — начисление, выплаты и доступный остаток не подменяют друг друга',()=>{
 assert.equal(F.metricOf('Сколько прибыли выплатили инвестору?'),'paid');
 assert.equal(F.metricOf('Сколько можно вывести?'),'available');
 assert.equal(F.metricOf('Начисленная прибыль инвестора'),'accrued');
 assert.equal(finalMeaning({request:'Почему доступно к выводу так много?',text:'Доступно 90000 ₽'}).blocked,true);
 assert.equal(finalMeaning({request:'Выплати 1000',text:'Подтвердите'}).blocked,false);
 const checked=scopedArgs('get_summary',{accountId:'b',from:'2026-12-01',to:'2026-12-12'},'А почему расходы выросли?',context);
 assert.deepEqual(checked.args,{accountId:'a',from:context.from,to:context.to});assert(checked.changed);
 assert.equal(scopedArgs('create_payment',{contractId:'s',amount:1},'А почему расходы выросли?',context).changed,false);
});
function fixture(){
 const accounts=[{id:'a',name:'Али 2',type:'MAIN'},{id:'b',name:'Второй',type:'MAIN'},{id:'p',name:'Пул',type:'POOL',poolMemberIds:['i']}];
 const data={accounts,investors:[{id:'i',name:'Инвестор Тест'}],expenses:[]},calls=[];let total=100;
 const run=createFinancialReplies({loadItems:async(owner,type)=>{assert.equal(owner,'owner');return data[type]||[];},callV1:async(owner,tool,args)=>{calls.push({owner,tool:tool.name,args});return {ok:true,text:JSON.stringify({data:{period:{from:args.from||null,to:args.to||null},money:{collected:total,profit:total,expenses:total},contracts:{total:1}}})};},investorProfit:async()=>JSON.stringify({investorId:'i',investor:'Инвестор Тест',accounts:[{account:'Пул',earnedInPeriod:200}],totalInPeriod:200}),tools:[{name:'get_summary'},{name:'monthly_report'},{name:'cash_forecast'}],newActionId:()=>Math.random().toString(),disabledTools:()=>new Set()});
 return {run,data,calls,setTotal:v=>total=v};
}
const work=state=>({state:structuredClone(state)});
test('regression: fresh-report — условия сохраняются, но суммы каждый раз читаются заново',async()=>{
 const s=fixture(),w=work({});const args={userId:'owner',work:w};
 let r=await s.run({...args,text:'Покажи прибыль по счёту Али 2 за ноябрь 2026'});
 assert.match(r.reply,/100 ₽/);assert.equal(r.reportContext.account,'Али 2');assert.equal(w.state.financial.from,'2026-11-01');
 s.setTotal(250);r=await s.run({...args,text:'А расходы?'});assert.match(r.reply,/250 ₽/);assert.equal(s.calls.at(-1).args.accountId,'a');assert.equal(s.calls.at(-1).args.to,'2026-11-30');
 assert(!JSON.stringify(w.state.financial).includes('250'));
 const saved=W.create([{role:'assistant',workContext:{...w.state,version:1,updatedAt:Date.now()}}],'А прибыль?');assert.equal(saved.state.financial.accountId,'a');
});
test('regression: account-choice — кнопка выбора не теряет показатель/период и не даёт прочитать чужой счёт',async()=>{
 const s=fixture(),w=work({}),args={userId:'owner',work:w};
 let r=await s.run({...args,text:'Покажи расходы по счёту неизвестный за ноябрь 2026'});assert.equal(r.actions[0].options.length,3);assert.equal(s.calls.length,0);
 r=await s.run({...args,text:'Второй [finance:account:b]'});assert.equal(s.calls[0].args.accountId,'b');assert.equal(s.calls[0].args.from,'2026-11-01');
 const previous=s.calls.length;w.state={task:{name:'financial_pending'},financialPending:{...context,account:'неизвестный'}};
 r=await s.run({...args,text:'Чужой [finance:account:alien]'});assert.equal(s.calls.length,previous);assert.match(r.reply,/недоступен/);
});
test('regression: paid-vs-accrued — выплаты из расходов, реинвестиция и чужой получатель не входят',async()=>{
 const s=fixture(),w=work({});s.data.expenses=[{accountId:'p',payoutType:'PROFIT',investorId:'i',date:'2026-11-02',amount:30},{accountId:'p',payoutType:'PROFIT',investorId:'another',date:'2026-11-02',amount:900},{accountId:'p',payoutType:'INVESTMENT',investorId:'i',date:'2026-11-02',amount:500}];
 const r=await s.run({userId:'owner',work:w,text:'Покажи выплаты прибыли инвестора Инвестор Тест за ноябрь 2026'});assert.match(r.reply,/30 ₽/);assert(!r.reply.includes('900 ₽'));assert.equal(r.reportContext.metric,'Выплаты прибыли');
 const available=await s.run({userId:'owner',work:w,text:'А сколько можно вывести?'});assert(available.actions[0].options.some(o=>o.ref==='finance:metric:current'));
 const current=await s.run({userId:'owner',work:w,text:'Сегодня [finance:metric:current]'});assert.match(current.reply,/проверяется в кассе/);assert(!/200 ₽/.test(current.reply));
});
test('regression: customer-choice — одноимённые клиенты различимы, у договора есть товар и остаток',()=>{
 const choice=customerChoices({count:2,customers:[{id:'a',name:'Тест',phone:'79000000001',contracts:[]},{id:'b',name:'Тест',phone:'79000000002',contracts:[]}]},'Прими 5000');
 assert.notEqual(choice.options[0].description,choice.options[1].description);assert.deepEqual(choice.selection.ids,['a','b']);
 const contracts=customerChoices({count:1,customers:[{id:'a',contracts:[{contractId:'s1',product:'Телефон',remaining:100,status:'ACTIVE'},{contractId:'s2',product:'Ноутбук',remaining:200,status:'ACTIVE'}]}]},'Прими платёж 5000');
 assert.equal(contracts.options.length,2);assert.match(contracts.options[1].description,/200 ₽/);assert.equal(contracts.selection.request,'Прими платёж 5000');
});
test('regression: partial-task — платёж подтверждён отдельно, чек и очередь не считаются отправкой',()=>{
 const cards=[{id:'p',kind:'done',tool:'create_payment',ok:true},{id:'d',kind:'send_doc',doc:'receipt'}];
 const steps=stepsFor(cards,[{id:'p',status:'done',result:{ok:true}},{id:'d',status:'uncertain'}]);
 assert.equal(steps[0].status,'done');assert.equal(steps[1].status,'uncertain');assert.match(summary(steps),/результат нужно проверить/);
 assert.equal(stepsFor([{id:'q',kind:'done',tool:'send_reminder',ok:true}],[{id:'q',status:'done',result:{ok:true,queued:true}}])[0].status,'queued');
});

test('regression: multi-metric — прибыль вместе с расходами не обрезается до одного показателя',()=>{
 const r=F.request('Покажи прибыль и расходы по счёту Али 2 за ноябрь 2026',null,today);assert.equal(r.metric,'summary');assert.equal(r.tool,'get_summary');
 assert.equal(finalMeaning({request:'Прими платёж и покажи сколько можно вывести',text:'Всё готово, доступно 1000 ₽'}).blocked,true);
});
