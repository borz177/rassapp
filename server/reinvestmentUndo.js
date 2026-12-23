const domain = require('./api/domain');
const fail = (status,message) => {throw Object.assign(new Error(message),{status});};
const cents = value => Math.round(value*100);

// Обратная запись текущей датой. Прошлые доли и начисления сохраняются.
function reverseReinvestment(P, account, investor, entryId, id, now) {
  const pooled=!!account.poolAccounting;
  const entries=pooled?account.poolAccounting.reinvestments:account.cashEntries||[];
  const original=entries.find(r=>r.id===entryId && (pooled||r.kind==='REINVEST'));
  if(!original || original.amount<=0 || original.reversalOf)fail(404,'Реинвестиция не найдена.');
  if(entries.some(r=>r.reversalOf===entryId))fail(409,'Эта реинвестиция уже отменена. Обновите данные.');
  if(!Number.isFinite(original.amount)||!Number.isSafeInteger(cents(original.amount))||!Number.isFinite(P.poolTime(original.date))||P.poolTime(original.date)>now)
    fail(409,'Проверьте запись реинвестиции.');
  const date=new Date(now).toISOString();
  if(original.investorId){
    if(!investor||investor.id!==original.investorId)fail(409,'Инвестор не найден.');
    const periods=investor.investmentPeriods?.length?investor.investmentPeriods:[{
      id:'legacy',joinedDate:investor.joinedDate,leftPoolDate:investor.leftPoolDate,initialAmount:investor.initialAmount,
    }];
    const period=periods.find(p=>P.periodActiveAt(p,now));
    if(!period||!Number.isFinite(period.initialAmount)||!Number.isFinite(investor.initialAmount)||!Number.isFinite(P.getInvestorAmountAt(investor,now))||cents(period.initialAmount)<cents(original.amount)||cents(P.getInvestorAmountAt(investor,now))<cents(original.amount))
      fail(409,'Недостаточно капитала для отмены. Проверьте возвраты вложений.');
    period.initialAmount=(cents(period.initialAmount)-cents(original.amount))/100;
    period.capitalChanges=[...(period.capitalChanges||[]),{id:'cap_'+id,sourceId:id,date,delta:-original.amount}];
    investor.investmentPeriods=periods;
    investor.initialAmount=(cents(investor.initialAmount)-cents(original.amount))/100;
  }
  const reverse={id,date,amount:-original.amount,reversalOf:entryId,
    ...(original.fromManager ? {fromManager:true} : {}),
    ...(pooled?{investorId:original.investorId,...(original.managerAmount?{managerAmount:-original.managerAmount}:{})}
      :{kind:'REINVEST',...(original.investorId?{investorId:original.investorId}:{})})};
  entries.push(reverse);
  return reverse;
}

async function cancelCashReinvestment(deps,user,body={}) {
  if(!['manager','admin'].includes(user.role))fail(403,'Доступно владельцу счёта.');
  const {accountId,entryId,requestId,revision,confirmed}=body;
  if(typeof accountId!=='string'||typeof entryId!=='string'||!entryId||typeof requestId!=='string'
    ||!/^[a-f0-9-]{36}$/i.test(requestId)||!Number.isInteger(revision)||revision<0||confirmed!==true)
    fail(400,'Подтвердите отмену реинвестиции.');
  const [P,personal,investment,sub,limits]=await Promise.all([import('../shared/profit.js'),import('../shared/personalCash.js'),
    import('../shared/accountInvestment.js'),deps.getSubscriptionState(user.id),deps.getInvestorLimitState(user.id),domain.ready]);
  if(sub.expired||limits.lockedAccountIds.includes(accountId))fail(403,'Счёт недоступен.');
  const db=await deps.pool.connect();
  try{
    await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='10s'");
    const current=(await db.query('SELECT role,blocked FROM users WHERE id=$1 FOR UPDATE',[user.id])).rows[0];
    if(!current||current.blocked||!['manager','admin'].includes(current.role))fail(403,'Нет доступа к счёту.');
    const rows=(await db.query(`SELECT type,data FROM data_items WHERE user_id=$1 AND type IN
      ('accounts','investors','partnerships','sales','expenses') ORDER BY id FOR UPDATE`,[user.id])).rows;
    const list=type=>rows.filter(r=>r.type===type).map(r=>r.data);
    const a=list('accounts').find(a=>a.id===accountId);
    if(!a||a.isArchived||(!personal.isPersonalCashAccount(a)&&!P.isInvestorCash(a))||a.poolAccounting
      ||list('partnerships').some(p=>p.accountId===a.id))fail(403,'Выберите личный счёт или отдельный счёт инвестора.');
    const investors=[];
    const previous=list('accounts').flatMap(a=>(a.cashEntries||[]).filter(r=>r.id===requestId).map(r=>({account:a.id,entry:r})));
    if(previous.length){
      if(previous.length!==1||previous[0].account!==a.id||previous[0].entry.reversalOf!==entryId)fail(409,'Запрос уже использован для другой операции.');
    }else{
      if((a.cashEntries?.length||0)!==revision)fail(409,'Данные счёта изменились. Обновите данные.');
      const original=a.cashEntries?.find(r=>r.id===entryId&&r.kind==='REINVEST'&&r.amount>0);
      if(!original)fail(404,'Реинвестиция не найдена.');
      const i=original.investorId?list('investors').find(i=>i.id===original.investorId):undefined;
      if(original.investorId){
        if(a.ownerId!==original.investorId||limits.lockedIds?.includes(original.investorId))fail(403,'Инвестор недоступен.');
        if(list('accounts').some(other=>other.id!==a.id&&(other.ownerId===original.investorId||other.poolMemberIds?.includes(original.investorId))))
          fail(409,'Вклад связан с другим счётом или пулом. Сначала проверьте состав.');
      }else if(cents(investment.accountInvestment(a,domain.expandFundedSales(list('sales')),list('expenses')).left)<cents(original.amount))
        fail(409,'Недостаточно капитала для отмены. Проверьте возвраты вложений.');
      reverseReinvestment(P,a,i,entryId,requestId,deps.now?deps.now():Date.now());
      if(i)investors.push(i);
      for(const [type,item] of [['accounts',a],...investors.map(i=>['investors',i])]){
        const saved=await db.query('UPDATE data_items SET data=$3,updated_at=NOW() WHERE user_id=$1 AND type=$2 AND data->>\'id\'=$4',
          [user.id,type,JSON.stringify(item),item.id]);
        if(saved.rowCount!==1)fail(409,'Данные изменились. Обновите данные.');
      }
    }
    // Повтор после потери ответа возвращает и актуальный вклад.
    if(a.ownerId&&!investors.length){const i=list('investors').find(i=>i.id===a.ownerId);if(i)investors.push(i);}
    await db.query('COMMIT');return {accounts:[a],investors};
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
}
module.exports={reverseReinvestment,cancelCashReinvestment};
