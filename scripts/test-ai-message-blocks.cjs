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
