require('./no-paid-ai.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const load=file=>{const output=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;const context={exports:{}};vm.runInNewContext(output,context);return context.exports;};
const {aiMessageBlocks,hasReportTable}=load('src/aiMessageBlocks.ts');
const {groupQualityCases}=load('src/aiQualityCases.ts');
const {reportTable}=require('../server/ai/reportTables');
test('готовый отчёт сохраняет все суммы, итог и колонки после разбора; экранированное имя не ломает таблицу',()=>{
 const report=reportTable('sales_breakdown',{groups:[{name:'Товар | X',contracts:1,totalAmount:1200,collected:300,profitReceived:100,remaining:900}],totals:{contracts:1,totalAmount:1200,collected:300,profitReceived:100,remaining:900},groupsCount:1});
 const table=aiMessageBlocks(report).find(b=>b.kind==='table');assert.equal(table.rows[0][0],'Товар | X');assert.equal(table.headers.length,6);assert.equal(table.rows[1][0],'Итого');assert.equal(table.rows[0].length,6);assert.equal(table.right[1],true);assert(hasReportTable(report));
});
test('старые ответы, списки и опасный HTML остаются текстом, без появления таблицы',()=>{
 const blocks=aiMessageBlocks('Готово\n- Платёж\n- Договор\n<img src=x onerror=alert(1)>');assert.equal(blocks[1].items.length,2);assert.equal(blocks.at(-1).text,'<img src=x onerror=alert(1)>');assert(!hasReportTable('Товар | Цена\nкакой-то текст'));
});
test('сигналы группируются по запросу; одинаковые обезличенные старые вопросы не склеиваются',()=>{
 const signals=[{id:1,run_id:'r1',kind:'model_fallback'},{id:2,run_id:'r1',kind:'request_error'},{id:3,run_id:'r2',kind:'request_error'},{id:4,question:'[ФИО]'},{id:5,question:'[ФИО]'}];
 const cases=groupQualityCases(signals);assert.equal(cases.length,4);assert.equal(cases[0].signals.length,2);assert.equal(signals.length,5);
});
const {aiWorkflowStatus}=load('src/aiWorkflowStatus.ts');
test('результат задачи разделяет деньги, отправку и очередь; неопределённость не выдаётся за успех',()=>{
 const actions=[{id:'p',kind:'done',tool:'create_payment',title:'Платёж',ok:true},{id:'r',kind:'send_doc',doc:'receipt',title:'Чек',state:'error',result:'Отправка не подтверждена'},{id:'q',kind:'done',tool:'send_reminder',title:'Напоминание',ok:true,queued:true}];
 const steps=aiWorkflowStatus(actions);assert.equal(steps[0].status,'Выполнено');assert.equal(steps[1].status,'Нужна проверка');assert.equal(steps[2].status,'В очереди');
});

test('Карточки оплаты и чека · подтверждение, ожидание, отказ и неизвестный результат',()=>{
  const React=require('react');
  const {renderToStaticMarkup}=require('react-dom/server');
  const output=ts.transpileModule(fs.readFileSync('components/AIActionCard.tsx','utf8'),{
    fileName:'AIActionCard.tsx',compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}
  }).outputText;
  const workflow=load('src/aiWorkflowStatus.ts');
  const context={exports:{},require:path=>path==='../src/aiWorkflowStatus'?workflow:
    path==='./AccountingAuditCard'?{default:()=>null}:require(path)};
  vm.runInNewContext(output,context);
  const pay={id:'p',title:'Платёж',kind:'confirm',tool:'create_payment',withReceipt:true,summary:'Проверка'};
  const doc={id:'r',title:'Чек',kind:'send_doc',doc:'receipt',dependsOn:'p',boundReceipt:true};
  const show=(action,extra={})=>renderToStaticMarkup(React.createElement(context.exports.default,{
    action,whatsappEnabled:true,separateReceipt:true,choicesActive:true,
    waitingPayment:workflow.waitingForPayment(action,[pay,doc]),...extra
  }));
  assert.match(show(pay),/Принять и отправить чек/);
  assert.doesNotMatch(show(doc),/<button/);
  pay.state='done';
  assert.doesNotMatch(show(pay),/Отправить чек/);
  assert.match(show(doc),/Отправить чек/);
  const failure={...doc,state:'error',result:'Чек не отправлен.'};
  assert.match(show(failure),/Повторить только чек/);
  for(const html of [show(failure,{choicesActive:false}),show({...failure,needsReview:true})]){
    assert.match(html,/Открыть договор/);
    assert.doesNotMatch(html,/Повторить только чек/);
  }
  assert.doesNotMatch(show({...doc,state:'done',queued:true,result:'Чек в очереди WhatsApp.'}),/<button|✓/);
  pay.state='undone';
  assert.doesNotMatch(show(doc),/<button/);
});
