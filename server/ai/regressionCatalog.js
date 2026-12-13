// Каталог сценариев, воспроизводимых без внешней модели и без клиентских данных.
// Это наличие проверки в коде, а не утверждение, что production прошёл ai:gate.
module.exports=[
 {id:'report-scope',title:'Счёт и период при коротком уточнении',kinds:['guard_report_scope'],file:'financialContext.test.js'},
 {id:'semantic-money',title:'Начислено, выплачено и доступно к выводу',kinds:['guard_financial_meaning'],file:'financialContext.test.js'},
 {id:'customer-choice',title:'Одноимённые клиенты и несколько договоров',kinds:['guard_customer_choice'],file:'financialContext.test.js'},
 {id:'partial-task',title:'Платёж и отправка чека завершаются отдельно',kinds:['honesty_fix','ungrounded_action'],file:'financialContext.test.js'},
 {id:'provider-report',title:'Готовый отчёт при сбое провайдера',kinds:['model_fallback','request_error','empty_reply'],file:'responseQuality.test.js'},
 {id:'grounded-amounts',title:'Неподтверждённая сумма не показывается',kinds:['ungrounded_number','ungrounded_after_retry'],file:'responseQuality.test.js'},
];
