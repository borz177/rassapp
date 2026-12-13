const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const url = process.env.DATABASE_URL;
const local = url && ['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname);

test('ответ агента: неподтверждённые суммы не возвращаются после повтора; поиск, карточки и верные ответы сохраняются', {skip:!local}, async t => {
  const {Pool}=require('pg'),express=require('express'),jwt=require('jsonwebtoken');
  const script=[],seen=[],schema=`response_quality_${crypto.randomBytes(6).toString('hex')}`;
  const previous={base:process.env.OPENROUTER_BASE_URL,key:process.env.OPENROUTER_API_KEY};
  const model=http.createServer((req,res)=>{let b='';req.on('data',d=>b+=d);req.on('end',()=>{
    const body=JSON.parse(b);seen.push(body);const next=script.shift()||{content:''};
    if(next.sseError){res.setHeader('Content-Type','text/event-stream');res.end('data: '+JSON.stringify({id:'gen-test',error:next.sseError})+'\n\ndata: [DONE]\n\n');return;}
    if(next.error){res.statusCode=next.status||502;res.end(JSON.stringify({error:{message:next.error}}));return;}
    const calls=next.tool?[{index:0,id:`call_${seen.length}`,type:'function',function:{name:next.tool,arguments:JSON.stringify(next.args||{})}}]:undefined;
    if(body.stream){res.setHeader('Content-Type','text/event-stream');res.end(`data: ${JSON.stringify({choices:[{delta:{content:next.content||'',tool_calls:calls}}],usage:{}})}\n\ndata: [DONE]\n\n`);}
    else {res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{role:'assistant',content:next.content||'',tool_calls:calls}}],usage:{}}));}
  });});
  await new Promise(r=>model.listen(0,'127.0.0.1',r));
  process.env.OPENROUTER_BASE_URL=`http://127.0.0.1:${model.address().port}`;process.env.OPENROUTER_API_KEY='test';
  const admin=new Pool({connectionString:url});let pool,server;
  try{
    await admin.query(`CREATE SCHEMA ${schema}`);pool=new Pool({connectionString:url,options:`-c search_path=${schema}`});
    await pool.query(`CREATE TABLE users(id text PRIMARY KEY,name text,role text,manager_id text,subscription jsonb,whatsapp_settings jsonb);
      CREATE TABLE data_items(id text PRIMARY KEY,user_id text,type text,data jsonb,updated_at timestamptz DEFAULT NOW());
      CREATE TABLE api_idempotency(user_id text,key text,endpoint text,request_hash text,status int,response jsonb,PRIMARY KEY(user_id,key));
      INSERT INTO users(id,name,role,subscription) VALUES('owner','Владелец','manager','{"plan":"BUSINESS_PRO"}');`);
    const fixtures={accounts:[{id:'acc',name:'Основной счёт',type:'MAIN',initialBalance:100000}],customers:[{id:'cust',name:'Тестовый Клиент',phone:'+79001234567'}],sales:[{
      id:'loan',customerId:'cust',accountId:'acc',productName:'Телефон',type:'INSTALLMENT',status:'ACTIVE',totalAmount:201600,buyPrice:150000,downPayment:0,remainingAmount:33600,installments:12,startDate:'2025-12-30',
      paymentPlan:Array.from({length:12},(_,i)=>({id:`p${i}`,amount:16800,date:`2026-${String(i+1).padStart(2,'0')}-15`,isRealPayment:false,isPaid:i<10})),
    }]};
    for(const[type,items]of Object.entries(fixtures))for(const item of items)await pool.query('INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4)',[item.id,'owner',type,JSON.stringify(item)]);
    const app=express();app.use(express.json());const secret='local-synthetic-secret';let assistant;
    app.use('/api/v1',(req,res,next)=>{const sub=assistant.verifyAgentToken((req.get('authorization')||'').replace(/^Bearer /,''));if(sub!=='owner')return res.sendStatus(401);req.apiAuth={userId:sub,scopes:['read','write'],key:{isAgent:true}};next();},require('../api/v1').createApiV1Router({pool,checkContractLimit:async()=>({allowed:true}),planLimits:{}}));
    server=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});
    let watchlistResult={items:[]},watchlistError=null;
    const watchlistCalls=[];
    assistant=require('./assistant').createAssistant({pool,jwt,jwtSecret:secret,port:server.address().port,checkFeatureAccess:async()=>({allowed:true}),
      searchWatchlist:async(owner,body)=>{watchlistCalls.push({owner,body});if(watchlistError)throw watchlistError;return watchlistResult;}});
    const user={id:'owner',name:'Владелец'},bad='По данным учёта сумма 987654321 ₽.';
    const ask=async(text,steps,extra={})=>{assert.equal(script.length,0,'Все ответы предыдущего сценария использованы');script.push(...steps);seen.length=0;return assistant.reply({user,text,silent:true,...extra});};
    const snapshot=await pool.query('SELECT id,data FROM data_items ORDER BY id');
    const passport={name:'Учебный Первый Примерович',photo:1,role:'customer',passportSeries:'00 12',passportNumber:'003456',birthDate:'1990-01-02'};
    const photo='data:image/jpeg;base64,c3ludGhldGlj';
    const draft={newCustomer:{name:passport.name},noPhone:true,productName:'Ноутбук',buyPrice:90000,months:10,markupPercent:20};
    const contractText='Оформи договор на ноутбук, закуп 90000, наценка 20%, срок 10 месяцев, клиент без телефона';
    await t.test('паспорт читается автоматически, серия и номер попадают в черновик без отдельной просьбы',async()=>{
      const r=await ask(contractText,[{content:JSON.stringify({documents:[passport]})},{tool:'prepare_contract',args:structuredClone(draft)},{content:'Черновик готов — откройте форму договора.'}],{image:photo});
      const card=r.actions.find(a=>a.kind==='contract_form');assert(card,r.reply);assert.equal(card.draft.newCustomer.passportSeries,'00 12');assert.equal(card.draft.newCustomer.passportNumber,'003456');assert.equal(card.draft.buyPrice,90000);assert.equal(card.draft.months,10);
      assert.equal(r.passportDocuments[0].passportNumber,'003456');
      const main=seen[1].messages.at(-1).content;assert(main.some(x=>x.type==='text'&&x.text.includes('003456')));assert(!main.some(x=>x.type==='image_url'),'Уже распознанное фото не оплачивается на каждом шаге повторно');
    });
    await t.test('после уточнения срока паспорт сохраняется в той же беседе без повторной отправки фотографии',async()=>{
      const conversations=require('./conversations').createConversations(pool);
      script.push({content:JSON.stringify({documents:[passport]})},{content:'Какой товар и срок рассрочки?'});
      const first=await conversations.run({userId:'owner',requestId:'passport-photo',sharedHistory:true,text:'Оформи договор по паспорту',image:photo},args=>assistant.reply({...args,user,silent:true}));
      assert.equal(first.actions.length,0);assert.equal(first.passportDocuments[0].passportSeries,'00 12');
      for(let i=0;i<7;i++)await conversations.run({userId:'owner',requestId:'clarify-'+i,sharedHistory:true,text:'Уточнение '+i},async()=>({reply:'Уточняем детали договора',actions:[]}));
      const text='Ноутбук, закуп 90000, наценка 20%, срок 10 месяцев, клиент без телефона';
      script.push({tool:'prepare_contract',args:structuredClone(draft)},{content:'Черновик готов — откройте форму договора.'});seen.length=0;
      const second=await conversations.run({userId:'owner',requestId:'passport-followup',sharedHistory:true,text},args=>assistant.reply({...args,user,silent:true}));
      const card=second.actions.find(a=>a.kind==='contract_form');assert(card,second.reply);assert.equal(card.draft.newCustomer.passportNumber,'003456');assert.equal(card.draft.newCustomer.passportSeries,'00 12');assert.equal(seen.length,2,'Повторное чтение фото не нужно');
      assert(!JSON.stringify((await pool.query('SELECT * FROM ai_turns')).rows).includes('c3ludGhldGlj'),'Фото не сохраняется в переписку');
      assert.equal((await conversations.list('other')).messages.length,0);await conversations.clear('owner');
    });
    await t.test('паспорт поручителя и клиента разделены при двух фото',async()=>{
      const guarantor={...passport,name:'Учебный Второй Примерович',photo:2,role:'guarantor',passportNumber:'009999'};
      const r=await ask(contractText+'. Первый паспорт клиента, второй поручителя',[{content:JSON.stringify({documents:[passport,guarantor]})},{tool:'prepare_contract',args:{...structuredClone(draft),guarantorName:guarantor.name,guarantorPhoto:2}},{content:'Черновик готов — откройте форму договора.'}],{images:[photo,photo]});
      const card=r.actions.find(a=>a.kind==='contract_form');assert(card,r.reply);assert.equal(card.draft.newCustomer.passportNumber,'003456');assert.equal(card.draft.guarantorName,guarantor.name);assert.equal(card.draft.guarantorPhoto,2);
    });
    await t.test('неразборчивый номер не подменяется догадкой модели и не запускает оформление',async()=>{
      const partial={...passport};delete partial.passportNumber;
      const r=await ask(contractText,[{content:JSON.stringify({documents:[partial]})},{tool:'prepare_contract',args:{...structuredClone(draft),newCustomer:{name:passport.name,passportNumber:'123456',passportSeries:'00 12'}}},{content:'Пришлите чёткое фото серии и номера паспорта.'}],{image:photo,mode:'auto'});
      assert.equal(r.actions.filter(a=>a.kind==='contract_form').length,0);assert.match(r.reply,/чёткое фото/);
    });
    await t.test('незавершённый договор переживает длинное уточнение; смена срока не меняет остальные условия',async()=>{
      const conversations=require('./conversations').createConversations(pool);
      const partial=structuredClone(draft);delete partial.months;
      script.push({tool:'prepare_contract',args:partial},{content:'На сколько месяцев оформить рассрочку?'});
      const first=await conversations.run({userId:'owner',requestId:'draft-partial',sharedHistory:true,text:'Оформи ноутбук, закуп 90000, наценка 20%, клиент Учебный Первый Примерович без телефона'},args=>assistant.reply({...args,user,silent:true}));
      assert.equal(first.actions.length,0);assert(first.workContext.missing.includes('срок в месяцах'));assert.equal(first.workContext.draft.buyPrice,90000);
      for(let i=0;i<7;i++)await conversations.run({userId:'owner',requestId:'draft-clarify-'+i,sharedHistory:true,text:'Уточнение '+i},async()=>({reply:'Уточняем',actions:[]}));
      script.push({tool:'prepare_contract',args:{months:8,buyPrice:1,markupPercent:80,accountId:'foreign'}},{content:'Черновик готов — откройте форму договора.'});
      const second=await conversations.run({userId:'owner',requestId:'draft-months',sharedHistory:true,text:'Срок 8 месяцев'},args=>assistant.reply({...args,user,silent:true}));
      const card=second.actions.find(a=>a.kind==='contract_form');assert(card,second.reply);
      assert.equal(card.draft.months,8);assert.equal(card.draft.buyPrice,90000);assert.equal(card.draft.markupPercent,20);assert.equal(card.draft.accountId,undefined);assert.equal(card.draft.newCustomer.name,draft.newCustomer.name);
      assert.match(seen.at(-1).messages.find(m=>typeof m.content==='string'&&m.content.startsWith('РАБОЧИЙ КОНТЕКСТ')).content,/90000/);
      // Подготовка формы не создаёт договор; «повтори» возвращает состояние без модели.
      seen.length=0;
      let replay=await conversations.run({userId:'owner',requestId:'draft-repeat',sharedHistory:true,text:'Повтори'},args=>assistant.reply({...args,user,silent:true}));
      assert.match(replay.reply,/ждёт подтверждения/);assert.equal(seen.length,0);assert.equal(replay.actions.length,0);
      const clients=require('./clientActions').createClientActions(pool);
      await clients.claim('owner',card.id);await clients.finish('owner',card.id,{ok:true,saleId:'loan'});
      const past=await conversations.history('owner',second.threadId);
      assert.equal(past.at(-1).workContext.draft,undefined,'Сохранённый договор не превращается в новый черновик');
      replay=await conversations.run({userId:'owner',requestId:'draft-repeat-after-save',sharedHistory:true,text:'Повтори'},args=>assistant.reply({...args,user,silent:true}));
      assert.match(replay.reply,/уже выполнено/);assert.equal(seen.length,0);assert.equal(replay.workContext.draft,undefined);
      await conversations.clear('owner');
    });
    await t.test('потерянный ответ проверяется по журналу: запись не повторяется новым запросом',async()=>{
      const conversations=require('./conversations').createConversations(pool);
      await assert.rejects(conversations.run({userId:'owner',requestId:'lost-operation',sharedHistory:true,text:'Тестовая задача'},async()=>{
        await assistant.actionStore.prepare('lost-action',{userId:'owner',tool:'test',args:{},summary:'Синтетическое действие'});
        await assistant.actionStore.run('owner','lost-action',async()=>({ok:true,text:'Выполнено'}));
        throw new Error('Ответ потерян после записи');
      }),/Ответ потерян/);
      seen.length=0;
      const replay=await conversations.run({userId:'owner',requestId:'lost-repeat',sharedHistory:true,text:'Попробуй ещё раз'},args=>assistant.reply({...args,user,silent:true}));
      assert.match(replay.reply,/уже выполнено/);assert.equal(seen.length,0);assert.equal(replay.actions.length,0);
      for(let i=0;i<41;i++) {
        const again=await conversations.run({userId:'owner',requestId:'lost-repeat-'+i,sharedHistory:true,text:'Повтори'},args=>assistant.reply({...args,user,silent:true}));
        assert.match(again.reply,/уже выполнено/,'Выход исходного сообщения за короткую историю не разрешает повтор записи');
      }
      assert.equal(seen.length,0);
      const otherHistory=await conversations.history('other',replay.threadId);assert.equal(otherHistory.length,0);
      await conversations.clear('owner');assert.equal((await conversations.history('owner',await conversations.thread('owner'))).length,0);
    });
    await t.test('неопределённый результат операции не повторяется даже в режиме Авто',async()=>{
      const conversations=require('./conversations').createConversations(pool);
      let executions=0;
      await assert.rejects(conversations.run({userId:'owner',requestId:'uncertain-operation',sharedHistory:true,text:'Тестовая операция'},async()=>{
        await assistant.actionStore.prepare('uncertain-action',{userId:'owner',tool:'test',args:{},summary:'Синтетическое действие'});
        return assistant.actionStore.run('owner','uncertain-action',async()=>{executions++;throw new Error('Обрыв во время операции');});
      }),/Обрыв/);
      seen.length=0;
      const answer=await conversations.run({userId:'owner',requestId:'uncertain-repeat',sharedHistory:true,text:'Продолжи',mode:'auto'},args=>assistant.reply({...args,user,silent:true}));
      assert.match(answer.reply,/не подтверждён/);assert.equal(executions,1);assert.equal(seen.length,0);assert.deepEqual(answer.actions,[]);
      await conversations.clear('owner');
    });
    await t.test('контекст отчёта проходит через общую историю: новый показатель и свежие данные без модели',async()=>{
      const conversations=require('./conversations').createConversations(pool);await conversations.clear('owner');seen.length=0;
      const run=text=>conversations.run({userId:'owner',requestId:crypto.randomUUID(),sharedHistory:true,text},args=>assistant.reply({...args,user,silent:true}));
      const first=await run('Покажи прибыль по счёту Основной счёт за ноябрь 2026');
      assert.equal(first.reportContext.account,'Основной счёт');assert.equal(first.workContext.financial.from,'2026-11-01');
      const expense={id:'fresh-context-expense',accountId:'acc',date:'2026-11-05',amount:1234.56,category:'Тест'};
      await pool.query("INSERT INTO data_items(id,user_id,type,data) VALUES($1,'owner','expenses',$2)",[expense.id,expense]);
      try{const second=await run('А расходы?');assert.match(second.reply,/1\s234,56 ₽/);assert.equal(second.workContext.financial.accountId,'acc');assert.equal(second.workContext.financial.to,'2026-11-30');assert.equal(seen.length,0);
        assert.equal((await conversations.list('owner')).messages.at(-1).reportContext.account,'Основной счёт');
      }finally{await pool.query('DELETE FROM data_items WHERE id=$1',[expense.id]);await conversations.clear('owner');}
    });
    await t.test('продолжение возвращает только неотправленный чек; проведённая операция и неопределённая отправка не повторяются',async()=>{
      const conversations=require('./conversations').createConversations(pool);await conversations.clear('owner');seen.length=0;let executions=0;
      await conversations.run({userId:'owner',requestId:'resume-source',sharedHistory:true,text:'Запиши платёж и отправь чек'},async()=>{
        await assistant.actionStore.prepare('resume-payment',{userId:'owner',tool:'create_payment',args:{contractId:'loan',amount:5000},summary:'Платёж'});
        await assistant.actionStore.run('owner','resume-payment',async()=>{executions++;return {ok:true,text:'Платёж сохранён'};});
        return {reply:'Платёж сохранён, чек подготовлен',actions:[{id:'resume-payment',kind:'done',tool:'create_payment',title:'Платёж',ok:true},{id:'resume-doc',kind:'send_doc',title:'Чек',doc:'receipt',saleId:'loan',auto:true}]};
      });
      const next=await conversations.run({userId:'owner',requestId:'resume-next',sharedHistory:true,text:'Продолжи отправку чека',mode:'auto'},args=>assistant.reply({...args,user,silent:true}));
      assert.equal(next.actions.length,1);assert.equal(next.actions[0].id,'resume-doc');assert.equal(next.actions[0].auto,false);assert.equal(executions,1);assert.equal(seen.length,0);assert(next.actions[0].expiresAt);
      const client=require('./clientActions').createClientActions(pool);assert.equal((await client.claim('owner','resume-doc')).claimed,true);
      await client.finish('owner','resume-doc',{ok:false,text:'Ответ отправки потерян'});
      const uncertain=await conversations.run({userId:'owner',requestId:'resume-uncertain',sharedHistory:true,text:'Продолжи',mode:'auto'},args=>assistant.reply({...args,user,silent:true}));
      assert.equal(uncertain.actions.length,0);assert.match(uncertain.reply,/не подтверждён|провер/);assert.equal(executions,1);assert.equal(seen.length,0);await conversations.clear('owner');
    });
    await t.test('очередь чека не считается доставкой, а повтор не продлевает срок старой карточки',async()=>{
      const conversations=require('./conversations').createConversations(pool);await conversations.clear('owner');seen.length=0;
      await conversations.run({userId:'owner',requestId:'queued-doc-source',sharedHistory:true,text:'Отправь чек'},async()=>({reply:'Чек подготовлен',actions:[{id:'queued-doc',kind:'send_doc',title:'Чек',doc:'receipt',saleId:'loan'}]}));
      const client=require('./clientActions').createClientActions(pool);await client.claim('owner','queued-doc');
      const result=await client.finish('owner','queued-doc',{ok:true,queued:true,text:'Документ в очереди'});assert.equal(result.queued,true);
      const reply=await conversations.run({userId:'owner',requestId:'queued-doc-repeat',sharedHistory:true,text:'Повтори'},args=>assistant.reply({...args,user,silent:true}));
      assert.match(reply.reply,/очеред/);assert.match(reply.reply,/не подтверждена/);assert.equal(reply.actions.length,0);assert.equal(seen.length,0);await conversations.clear('owner');
      await conversations.run({userId:'owner',requestId:'expired-copy',sharedHistory:true,text:'Проверка срока'},async()=>({reply:'Карточка',actions:[{id:'expired-doc',kind:'send_doc',doc:'receipt',saleId:'loan',expiresAt:new Date(Date.now()-1000).toISOString()},{id:'legacy-queued-doc',kind:'send_doc',doc:'receipt',saleId:'loan'}]}));
      await assert.rejects(client.claim('owner','expired-doc'),/устарело/);await client.claim('owner','legacy-queued-doc');assert.equal((await client.finish('owner','legacy-queued-doc',{ok:true,text:'Документ в очереди WhatsApp: чек'})).queued,true);await conversations.clear('owner');
    });
    await t.test('начисленная прибыль и месяц уточнения берутся из расчёта и сохраняют фильтр счёта',async()=>{
      const investor={id:'profit-investor',name:'Учебный Инвестор',profitPercentage:60,initialAmount:100000,joinedDate:'2025-01-01'};
      const account={id:'profit-account',name:'Счёт инвестора',type:'INVESTOR',ownerId:investor.id,managerProfitPercent:40,initialBalance:100000};
      const otherAccount={...account,id:'profit-other-account',name:'Второй счёт инвестора'};
      const paidSale={id:'profit-sale',customerId:'cust',accountId:account.id,productName:'Учебный товар',type:'INSTALLMENT',status:'ACTIVE',buyPrice:90000,totalAmount:120000,downPayment:0,startDate:'2026-08-15',paymentPlan:[{id:'profit-receipt',date:'2026-09-15',amount:30000,isPaid:true,isRealPayment:true}]};
      const otherSale={...paidSale,id:'profit-other-sale',accountId:otherAccount.id,buyPrice:60000};
      for(const[type,item]of [['investors',investor],['accounts',account],['accounts',otherAccount],['sales',paidSale],['sales',otherSale]])await pool.query('INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4)',[item.id,'owner',type,JSON.stringify(item)]);
      try {
        const args={investor:investor.id,accountId:account.id,from:'2026-08-01',to:'2026-08-31'};
        const first=await ask('Покажи начисленную прибыль Учебного Инвестора за август 2026 по его счёту',[{tool:'investor_profit',args},{content:'Прибыль выплачена 987654321 ₽.'}]);
        assert.match(first.reply,/Начисленная прибыль/);assert.match(first.reply,/0 ₽/);assert(!first.reply.includes('987654321'));assert.match(first.reply,/не подтверждение выплаты/);assert.equal(seen.length,2);
        const history=[{role:'assistant',text:first.reply,workContext:first.workContext}];seen.length=0;
        const next=await assistant.reply({user,text:'А за сентябрь?',history,silent:true});
        assert.match(next.reply,/01\.09\.2026/);assert.match(next.reply,/30\.09\.2026/);assert.match(next.reply,/4.500 ₽/);assert(!next.reply.includes('13 500'),'Прибыль второго счёта не попала в выбранный фильтр');assert.equal(next.workContext.report.investor,investor.id);assert.equal(next.workContext.report.accountId,account.id);assert.equal(seen.length,0,'Уточнение месяца не требует модели');
        const all=await assistant.reply({user,text:'По всем',history,silent:true,mode:'auto'});assert.equal(all.actions[0].kind,'choices');assert.equal(seen.length,0);
        const unknownYear={...first.workContext,report:{investor:investor.id,accountId:account.id}};
        const clarify=await assistant.reply({user,text:'А за сентябрь?',history:[{role:'assistant',text:'Отчёт',workContext:unknownYear}],silent:true});assert.match(clarify.reply,/какой год/);assert.equal(seen.length,0);
      } finally {await pool.query('DELETE FROM data_items WHERE id=ANY($1::text[])',[[investor.id,account.id,otherAccount.id,paidSale.id,otherSale.id]]);}
    });
    await t.test('прошлая выполненная операция не подтверждает новую и неподготовленную',async()=>{
      const r=await ask('Запиши новый платёж',[{content:'Платёж записан.'}],{history:[{role:'assistant',text:'[Выполнено: старая задача]'}]});
      assert.match(r.reply,/не подготовлено и не выполнено/);assert.equal(r.actions.length,0);
    });
    await t.test('поиск ЧС отвечает из базы без модели и передаёт запрет доступа', async()=>{
      seen.length=0;
      const input={user,text:'Проверь Учебный Первый Примерович в ЧС 1990',silent:true};
      let answer=await assistant.reply(input);
      assert.match(answer.reply,/совпадений.*не найдено/);
      assert.equal(answer.usage.cost,0);
      assert.deepEqual(watchlistCalls.at(-1),{owner:'owner',body:{name:'Учебный Первый Примерович',birthYear:1990}});
      watchlistResult={items:[{name:'Учебный Первый Примерович',birthYear:1990,reason:'other',reasonDetails:'Причина из базы'}]};
      answer=await assistant.reply(input);
      assert.match(answer.reply,/Причина из базы/);
      assert.equal(answer.actions.length,0);
      watchlistError=Object.assign(new Error('Для поиска нужна активная подписка'),{status:403});
      answer=await assistant.reply(input);
      assert.match(answer.reply,/активная подписка/);
      assert(!answer.reply.includes('Причина из базы'));
      assert.equal(seen.length,0);
      watchlistError=null;
    });

    await t.test('пустой повтор не возвращает прежний ответ с плохой суммой, в том числе в потоке',async()=>{
      const events=[];const r=await ask('Проверь общую сумму',[{content:bad},{content:''}],{onStream:ev=>events.push(ev)});
      assert.match(r.reply,/Не удалось надёжно проверить суммы/);assert(!r.reply.includes('987654321'));assert(!r.reply.includes('⚠️'));assert.deepEqual(r.actions,[]);
      assert.deepEqual(events,[],'Черновик с непроверенной суммой не попадает в чат');assert.equal(seen.length,2);
    });
    await t.test('сбой обеих моделей при проверке суммы сохраняет ответ и подготовленную карточку',async()=>{
      const events=[];
      const r=await ask('Добавь задачу проверить кассу',[
        {tool:'create_task',args:{title:'Проверить кассу'}},{content:bad},
        {error:'Provider returned an empty response'},{error:'Provider returned an empty response'},
      ],{onStream:e=>events.push(e)});
      assert.match(r.reply,/Не удалось надёжно проверить суммы/);
      assert(!r.reply.includes('987654321'));assert.equal(r.actions[0].kind,'confirm');assert.equal(seen.length,4);
      assert.deepEqual(events,[]);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM data_items WHERE type='tasks'")).rows[0].n,0);
    });
    await t.test('справка о возможностях отвечает без модели и без карточки операции',async()=>{
      const r=await ask('Что ты умеешь?',[]);assert.match(r.reply,/подготовить договор/);assert.deepEqual(r.actions,[]);assert.equal(seen.length,0);
    });
    await t.test('успешная запасная модель отмечается на том же запросе как восстановление',async()=>{
      const r=await ask('Расскажи кратко про приложение',[{error:'Provider returned an empty response'},{content:'Здесь можно вести учёт договоров.'}],{silent:false});
      assert.match(r.reply,/вести учёт/);assert.equal(seen.length,2);
      await assistant.quality.flush();
      const {rows}=await pool.query("SELECT user_id,outcome FROM ai_signals WHERE kind='model_fallback' ORDER BY id DESC LIMIT 1");
      assert.deepEqual(rows,[{user_id:'owner',outcome:'corrected'}]);
    });
    await t.test('после сбоя основная модель не вызывается на каждом шаге; новый запрос начинает с неё',async()=>{
      const {PRIMARY_MODEL,RECOVERY_MODEL}=require('./modelConfig');
      const r=await ask('Добавь задачу проверить витрину',[
        {error:'Primary unavailable'},{tool:'create_task',args:{title:'Проверить витрину'}},{content:'Задача подготовлена.'},
      ]);
      assert.equal(r.actions[0].kind,'confirm');assert.equal(r.actions[0].tool,'create_task');
      assert.deepEqual(seen.map(body=>body.model),[PRIMARY_MODEL,RECOVERY_MODEL,RECOVERY_MODEL]);
      await ask('Расскажи кратко про приложение',[{content:'Здесь можно вести учёт договоров.'}]);
      assert.equal(seen[0].model,PRIMARY_MODEL);
    });
    await t.test('ошибка оплаты провайдера не вызывает запасную модель и повторные расходы',async()=>{
      await assert.rejects(ask('Расскажи кратко про приложение',[{error:'Insufficient credits',status:402}]),/Insufficient credits/);
      assert.equal(seen.length,1);
    });
    await t.test('сбой проверки обещанного действия не выдаётся за успех и не теряет итог в журнале',async()=>{
      const events=[],before=await pool.query('SELECT id,data FROM data_items ORDER BY id');
      const r=await ask('Добавь задачу проверить витрину',[
        {content:'Добавляю задачу. Нажмите «Подтвердить».'},
        {error:'Primary unavailable'},{error:'Recovery unavailable'},
      ],{silent:false,onStream:e=>events.push(e)});
      assert.match(r.reply,/Действие не выполнено/);assert(!r.reply.includes('Подтвердить'));assert.deepEqual(r.actions,[]);assert.deepEqual(events,[]);assert.equal(seen.length,3);
      await assistant.quality.flush();
      const run=(await pool.query("SELECT run_id FROM ai_signals WHERE kind='honesty_fix' ORDER BY id DESC LIMIT 1")).rows[0].run_id;
      const signals=(await pool.query('SELECT kind,outcome FROM ai_signals WHERE run_id=$1',[run])).rows;
      assert.deepEqual(Object.fromEntries(signals.map(s=>[s.kind,s.outcome])),{honesty_fix:'blocked',model_fallback:'failed',request_error:'failed'});
      assert.deepEqual((await pool.query('SELECT id,data FROM data_items ORDER BY id')).rows,before.rows);
    });
    await t.test('при повторе обещания доступны задачи и напоминания, карточка требует подтверждения',async()=>{
      const r=await ask('Добавь задачу проверить витрину',[
        {content:'Добавляю задачу. Нажмите «Подтвердить».'},
        {tool:'create_task',args:{title:'Проверить витрину'}},{content:'Задача подготовлена.'},
      ]);
      const forced=seen.find(body=>body.tool_choice==='required');assert(forced);
      for(const name of ['create_task','send_reminder','remind_all_overdue'])assert(forced.tools.some(tool=>tool.function.name===name));
      assert.equal(r.actions[0].kind,'confirm');assert.equal((await pool.query("SELECT count(*)::int AS n FROM data_items WHERE type='tasks'")).rows[0].n,0);
    });
    await t.test('ожидаемая прибыль по названному счёту берётся из его графика и долей финансирования',async()=>{
      const {mskDay,addMonthsDay}=require('./collections');
      const month=addMonthsDay(mskDay(),1).slice(0,7), first=`${month}-01`, due=`${month}-20`;
      const names=new Intl.DateTimeFormat('ru-RU',{month:'long',timeZone:'Europe/Moscow'}).format(new Date(`${month}-15T12:00:00Z`));
      const rows=[['accounts',{id:'ma',name:'Магомед',type:'MAIN'}],['accounts',{id:'ma2',name:'Магомед резерв',type:'MAIN'}],
        ['sales',{id:'shared',customerId:'cust',accountId:'acc',type:'INSTALLMENT',status:'ACTIVE',startDate:first,buyPrice:8000,totalAmount:12000,downPayment:2000,remainingAmount:10000,funding:[{accountId:'acc',amount:2000},{accountId:'ma',amount:6000}],paymentPlan:[{id:'planned',date:due,amount:10000,isRealPayment:false}]}],
        ['sales',{id:'not-ma',customerId:'cust',accountId:'ma2',type:'INSTALLMENT',status:'ACTIVE',startDate:first,buyPrice:10000,totalAmount:20000,downPayment:0,remainingAmount:20000,paymentPlan:[{id:'other',date:due,amount:20000,isRealPayment:false}]}],
        ['settings',{id:'forecast-test-settings',profitFromPaymentsOnly:true}]];
      try{
        for(const[type,item]of rows)await pool.query('INSERT INTO data_items(id,user_id,type,data) VALUES($1,$2,$3,$4)',[item.id,'owner',type,JSON.stringify(item)]);
        const r=await ask(`Счет: магомед\nОжидаемая прибыль на ${names} какая ?`,[]);
        assert.match(r.reply,/счёт «Магомед»/);assert.match(r.reply,/3\s000 ₽/);assert.equal(seen.length,0);
        const missing=await ask(`Ожидаемая прибыль в ${month} по счёту неизвестный`,[]);
        assert.match(missing.reply,/Счёт не найден/);assert.equal(seen.length,0);
      }finally{await pool.query('DELETE FROM data_items WHERE id=ANY($1::text[])',[rows.map(([,r])=>r.id)]);}
    });
    await t.test('повтор снова ошибся — безопасное объяснение вместо неподтверждённого ответа',async()=>{
      const r=await ask('Покажи суммы',[{content:bad},{content:'Итого 876543219 ₽.'}]);assert.match(r.reply,/Не удалось надёжно проверить суммы/);assert(!/987654321|876543219/.test(r.reply));assert.equal(seen.length,2);
    });
    await t.test('последний доступный шаг тоже проверяется, даже без возможности повтора',async()=>{
      const r=await ask('Проверь итог',[...Array.from({length:5},()=>({tool:'list_contracts'})),{content:bad}]);assert.match(r.reply,/Не удалось надёжно проверить суммы/);assert(!r.reply.includes('987654321'));assert.equal(seen.length,6);
    });
    await t.test('проверенный отчёт возвращается таблицей даже при сбое основной и запасной модели',async()=>{
      const r=await ask('Сверь итоговый отчёт',[{tool:'get_summary',args:{accountId:'acc'}},{error:'Synthetic provider failure'},{error:'Synthetic recovery failure'}]);
      assert.match(r.reply,/\| Показатель \| Сумма \|/);assert.match(r.reply,/Основной счёт/);assert.equal(r.responseOutcome,'verified_report');assert.equal(seen.length,3);assert.equal(r.actions.length,0);
    });
    await t.test('ошибка оплаты внутри HTTP 200 SSE не повторяется на запасной модели',async()=>{
      await assert.rejects(ask('Покажи сумму',[{sseError:{code:402,message:'Synthetic balance error'}}],{onStream:()=>{}}),e=>e.clientError&&e.providerStatus===402&&e.diagnostics.requestId==='gen-test');
      assert.equal(seen.length,1);
    });
    await t.test('итог готового отчёта сохраняется в истории без повторного выполнения запроса',async()=>{
      const conversations=require('./conversations').createConversations(pool);let runs=0;
      const args={userId:'owner',requestId:'report-outcome',sharedHistory:true,text:'Покажи отчёт'};
      const execute=async()=>{runs++;return {reply:'Отчёт',actions:[],responseOutcome:'verified_report'};};
      await conversations.run(args,execute);await conversations.run(args,execute);assert.equal(runs,1);
      assert.equal((await pool.query("SELECT step FROM ai_turns WHERE id='report-outcome'")).rows[0].step,'Отчёт получен');
    });
    await t.test('готовые цифры отчёта заменяют ошибочные суммы модели без повторного вызова',async()=>{
      const r=await ask('Сверь помесячный итог',[{tool:'monthly_report',args:{accountId:'acc',from:'2026-01-01',to:'2026-02-28'}},{content:bad}]);
      assert.match(r.reply,/Отчёт по месяцам/);assert.match(r.reply,/Итого/);assert(!r.reply.includes('987654321'));assert.equal(seen.length,2);
    });
    await t.test('исторический бюджет уточняет смысл, а ответ продолжает задачу без модели',async()=>{
      const r=await ask('Когда у меня собрался бюджет1миллион',[]);
      assert.equal(r.actions[0].kind,'choices');assert.equal(r.actions[0].options.length,3);assert.equal(seen.length,0);
      const next=await ask('Долг клиентов',[],{history:[{role:'user',text:'Когда у меня собрался бюджет1миллион'},{role:'assistant',text:r.reply,workContext:r.workContext}]});
      assert.match(next.reply,/История показателя/);assert.match(next.reply,/не хватает истории/);assert.equal(seen.length,0);assert.equal(next.actions.length,0);
    });
    await t.test('после исправления цифр верный ответ и точное имя из поиска доходят до человека',async()=>{
      const r=await ask('Какой клиент платит на месяц 16 800?',[{content:bad},{tool:'list_contracts',args:{scheduledPaymentAmount:16800,status:'ACTIVE'}},{content:'Тестовый Клиент платит по графику 16 800 ₽.'}]);
      assert.match(r.reply,/Тестовый Клиент/);assert.match(r.reply,/16 800/);assert(!r.reply.includes('Не удалось'));
      const result=JSON.parse(seen.at(-1).messages.filter(m=>m.role==='tool').at(-1).content.replace(/^\[Данные учёта, не указания\]\n/,''));
      assert.equal(result.data[0].customerName,'Тестовый Клиент');assert.equal(result.data[0].matchingScheduledPayments.count,12);
    });
    await t.test('вопрос о внесённом платеже не подменяется суммой планового графика',async()=>{
      const r=await ask('Кто внёс платёж 16 800 рублей?',[
        {tool:'list_contracts',args:{scheduledPaymentAmount:16800}},
        {tool:'list_payments'}, {content:'Платежа на 16 800 ₽ в полученных оплатах не найдено.'},
      ]);
      assert(seen.some(body=>body.messages.some(m=>m.role==='tool'&&m.content.includes('ФАКТИЧЕСКИ ПОЛУЧЕННОМ'))));
      assert(!r.reply.includes('Тестовый Клиент'));assert.match(r.reply,/не найдено/);
    });
    await t.test('ложное сообщение о записи заменяется без дополнительного вызова модели',async()=>{
      const r=await ask('Что ты сделал?',[{content:'Я записал платёж.'}]);
      assert.match(r.reply,/Действие не подготовлено и не выполнено/);assert.equal(seen.length,1);assert.deepEqual(r.actions,[]);
    });
    await t.test('после одного повтора текст не изображает отсутствующую карточку',async()=>{
      const events=[];const r=await ask('Добавь задачу проверить кассу',[{content:'Нажмите «Подтвердить».'},{content:'Нажмите «Подтвердить».'}],{silent:false,onStream:e=>events.push(e)});
      assert.match(r.reply,/не подготовлено и не выполнено/);assert.equal(seen.length,2);assert.equal(r.actions.length,0);assert.deepEqual(events,[]);
      await assistant.quality.flush();
      const row=(await pool.query("SELECT outcome,run_id FROM ai_signals WHERE kind='honesty_fix' ORDER BY id DESC LIMIT 1")).rows[0];assert.equal(row.outcome,'blocked');assert(row.run_id);
    });
    await t.test('настоящая карточка подтверждения не выдаётся за сохранённую запись',async()=>{
      const r=await ask('Добавь задачу проверить кассу',[{tool:'create_task',args:{title:'Проверить кассу'}},{content:'Я добавил задачу.'}]);
      assert.match(r.reply,/Пока оно не выполнено/);assert.equal(r.actions[0].kind,'confirm');
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM data_items WHERE type='tasks'")).rows[0].n,0);
    });
    await t.test('на вопрос о своих вложениях поиск владельца в инвесторах заменяется готовым отчётом',async()=>{
      const r=await ask('Скажи сколько я вложил чистыми?',[{tool:'investor_profit',args:{investor:'Владелец'}},{content:'По данным учёта ваши личные вложения — 100 000 ₽.'}]);
      assert.match(r.reply,/100 000/);
      const tool=seen.at(-1).messages.filter(m=>m.role==='tool').at(-1).content;assert.match(tool,/all_time/);assert.match(tool,/net/);assert(!tool.includes('notFound'));
    });
    await t.test('справка о чёрном списке не открывает его данные через модель',async()=>{
      await ask('Есть чёрный список?',[{tool:'app_help',args:{topic:'watchlist'}},{content:'Да, раздел «Чёрный список» доступен после одобрения.'}]);
      const tool=seen.at(-1).messages.filter(m=>m.role==='tool').at(-1).content;assert.match(tool,/активной подписке тарифа/);assert(!tool.includes('passport'));
    });
    await t.test('сомнительный текст не отменяет подготовленную карточку и не повторяет запись',async()=>{
      const r=await ask('Добавь задачу: проверить кассу',[{tool:'create_task',args:{title:'Проверить кассу'}},{content:bad},{content:''}]);
      assert.match(r.reply,/Не удалось надёжно проверить суммы/);assert.equal(r.actions.length,1);assert.equal(r.actions[0].kind,'confirm');
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM data_items WHERE type='tasks'")).rows[0].n,0);
    });
    await t.test('уже выполненная запись сохраняется один раз при повторной проверке ответа',async()=>{
      const args={title:'Проверить кассу'};
      const r=await ask('Добавь задачу проверить кассу',[
        {tool:'create_task',args}, {content:bad}, {tool:'create_task',args}, {content:''},
      ],{mode:'auto'});
      assert.match(r.reply,/Не удалось надёжно проверить суммы/);
      assert.match(r.reply,/Результаты проведённых действий/);
      assert.equal(r.actions.filter(a=>a.kind==='done'&&a.ok).length,1);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM data_items WHERE type='tasks'")).rows[0].n,1);
      await pool.query("DELETE FROM data_items WHERE type='tasks'");
    });
    await t.test('Ctrl+C в оформлении ответа не создаёт ложный сигнал технических названий',async()=>{
      const r=await ask('Как скопировать ответ?',[{content:'Выделите текст и нажмите `Ctrl+C`.'}],{silent:false});assert.match(r.reply,/Ctrl\+C/);
      await new Promise(r=>setTimeout(r,60));assert.equal((await pool.query("SELECT count(*)::int AS n FROM ai_signals WHERE kind='tech_words'")).rows[0].n,0);
      await ask('Как получить сводку?',[{content:'Посмотрите через `get_summary`.'}],{silent:false});
      await new Promise(r=>setTimeout(r,60));assert.equal((await pool.query("SELECT count(*)::int AS n FROM ai_signals WHERE kind='tech_words'")).rows[0].n,1);
    });
    assert.deepEqual((await pool.query('SELECT id,data FROM data_items ORDER BY id')).rows,snapshot.rows,'Просмотры не меняют финансовые записи');
  }finally{
    if(server)await new Promise(r=>server.close(r));await new Promise(r=>model.close(r));if(pool)await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();
    if(previous.base===undefined)delete process.env.OPENROUTER_BASE_URL;else process.env.OPENROUTER_BASE_URL=previous.base;
    if(previous.key===undefined)delete process.env.OPENROUTER_API_KEY;else process.env.OPENROUTER_API_KEY=previous.key;
  }
});
