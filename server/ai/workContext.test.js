const {test} = require('node:test');
const assert = require('node:assert/strict');
const W = require('./workContext');
const {guardActionReply} = require('./replySafety');
const now = Date.parse('2026-12-08T10:00:00Z');
const draft = {newCustomer:{name:'Учебный Первый Примерович',phone:'+79000000001',passportSeries:'00 12',passportNumber:'003456'},productName:'Ноутбук',buyPrice:90000,months:10,markupPercent:20,accountId:'account-a',downPayment:0};
const history = state => [{role:'assistant',text:'Уточните данные',workContext:state}];
const saved = () => { const w=W.create([],'',now);w.draft(draft,['срок'],'card');return w.export(); };

test('рабочий черновик сохраняет незаполненные поля, нули и не хранит фотографии',()=>{
  const w=W.create([],'',now);
  w.draft({...draft,months:undefined,guarantorPhoto:2,photo:'base64',unknown:'ignored'},['срок']);
  assert.equal(w.export().draft.months,undefined);
  assert.equal(w.export().draft.newCustomer.passportNumber,'003456');
  assert.equal(w.export().draft.guarantorPhoto,undefined);
  assert.equal(w.export().draft.photo,undefined);
  assert.equal(w.export().draft.unknown,undefined);
  assert.deepEqual(w.export().missing,['срок']);
});

test('однозначное изменение срока не меняет клиента, паспорт, счёт и суммы, даже если модель их переписала',()=>{
  const w=W.create(history(saved()),'Сделай срок 8 месяцев',now);
  const next=w.mergeDraft({newCustomer:{name:'Другой Человек'},buyPrice:1,accountId:'other',markupPercent:80,months:3,sendToWhatsApp:true});
  assert.deepEqual(next,{...draft,months:8});
  assert.equal(saved().draft.months,10,'Память не мутирует исходные записи');
});

test('смена наценки убирает прежнюю цену, новый клиент и отмена не наследуют условия другого человека',()=>{
  const state=saved();state.draft.totalPrice=108000;
  let w=W.create(history(state),'Наценка 30%',now);
  assert.deepEqual(w.mergeDraft({}),{...draft,markupPercent:30});
  w=W.create(history(state),'Оформи на другого клиента',now);
  assert.deepEqual(w.mergeDraft({newCustomer:{name:'Учебный Другой Примерович'},productName:'Телефон'}),{newCustomer:{name:'Учебный Другой Примерович'},productName:'Телефон'});
  for(const text of ['Новый договор','Отмени черновик','Начнём заново']) {
    w=W.create(history(state),text,now);
    assert.equal(w.state.draft,undefined);
    assert.deepEqual(w.mergeDraft({productName:'Другой товар'}),{productName:'Другой товар'});
  }
});

test('рабочий контекст ограничен временем и версией; поля из неизвестного формата не используются',()=>{
  const state=saved();
  assert.equal(W.create(history(state),'',now+13*3600000).state.draft,undefined);
  assert.equal(W.create(history({...state,version:99}),'',now).state.draft,undefined);
  assert.equal(W.create(history({...state,updatedAt:now+3600000}),'',now).state.draft,undefined);
  assert.equal(W.create(history(null),'',now).state.draft,undefined);
  const malformed=W.create(history({...state,report:{investor:'a',from:{},to:12},task:{name:{}},missing:[1,null,'срок']}),'',now).state;
  assert.deepEqual(malformed.report,{investor:'a'});assert.deepEqual(malformed.missing,['срок']);assert.equal(malformed.task,undefined);
});

test('короткий финансовый вопрос меняет только месяц, сохраняет инвестора и счёт; год не угадывается',()=>{
  const report={investor:'investor-a',accountId:'account-a',from:'2026-08-01',to:'2026-08-31'};
  assert.deepEqual(W.reportFollowup('А за сентябрь?',report,'2026-12-08'),{args:{...report,from:'2026-09-01',to:'2026-09-30'}});
  assert.equal(W.reportFollowup('А за февраль 2024?',report,'2026-12-08').args.to,'2024-02-29');
  assert.match(W.reportFollowup('А за сентябрь?',{investor:'a'},'2026-12-08').clarification,/какой год/);
  assert.match(W.reportFollowup('За январь 2027',report,'2026-12-08').clarification,/не наступил/);
  assert.equal(W.reportFollowup('А за сентябрь прими платёж',report,'2026-12-08'),null);
  const w=W.create([],'',now);
  w.tool('investor_profit',report,JSON.stringify({investorId:'investor-a',accounts:[]}));
  assert.deepEqual(w.state.report,report);
  w.tool('investor_profit',{},JSON.stringify({ambiguous:[{id:'a'},{id:'b'}]}));
  assert.equal(w.state.report,undefined);
});

test('по всем требует уточнения адресатов и не расширяет счёт отчёта молча',()=>{
  assert.equal(W.scopeClarification('По всем',{task:{name:'send_reminder'}}).options.length,2);
  assert.equal(W.scopeClarification('По всем',{task:{name:'investor_profit'}}).options.length,2);
  assert.match(W.scopeClarification('По всем',{}).text,/Уточните/);
  assert.equal(W.scopeClarification('По всем',{task:{name:'remind_all_overdue'}}),null);
});

test('прибыль показывается как начисленная с предварительной частью, не как выплаченная',()=>{
  const reply=W.financialReply({investor:'Учебный Инвестор',period:{from:'2026-12-01',to:'2026-12-31'},totalInPeriod:1500,accounts:[{account:'Первый',earnedInPeriod:1000,preliminaryInPeriod:1000},{account:'Второй',earnedInPeriod:500}]});
  assert.match(reply,/Начисленная прибыль/);assert.match(reply,/01\.12\.2026/);assert.match(reply,/Первый: 1.000 ₽/);assert.match(reply,/предварительно/);assert.match(reply,/не подтверждение выплаты/);
  assert.equal(W.financialReply({ambiguous:[]}),null);
  assert.equal(W.financialReply({investor:'a',accounts:[{}],totalInPeriod:10}),null);
});

test('повтор после обрыва/выполнения/подготовки не запускает действие; очередь WhatsApp не выдаётся за отправку',()=>{
  assert.match(W.retryReply('Повтори',{status:'failed'}),/проверьте историю/);
  assert.match(W.retryReply('Продолжи',{status:'done',uncertain:true}),/не подтверждён/);
  assert.match(W.retryReply('Попробуй ещё раз',{status:'done',done:true}),/уже выполнено/);
  assert.match(W.retryReply('Повтори',{status:'done',pending:true}),/ждёт подтверждения/);
  assert.equal(W.retryReply('Запиши новый платёж 1000',{status:'failed'}),null);
  const checked=guardActionReply({text:'Отправил напоминание клиенту',claimsDone:true,actions:[{kind:'done',ok:true,queued:true}]});
  assert.match(checked.text,/очередь WhatsApp/);assert.match(checked.text,/ещё не подтверждена/);
});
