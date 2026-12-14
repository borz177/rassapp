import type {Account,Expense,Investor,RetailSale,Sale,PoolMonthReport} from '../types';
import {investorCashProfit,isInvestorCash,poolProfitTransfer} from '../shared/profit.js';
import {accountInvestment,computeAccountBalances,getActivePeriodAt} from './utils';
import {turnoverBreakdown} from './turnoverBreakdown';
import {canReturnOwnCapital,type ExpensePreview} from './expensePreview';

type PoolBalance = { available:number; pending:number; earned:number; paid:number; reinvested:number };
export interface PoolPayoutSnapshot{
  account:Account;investors:Investor[];cash:number;
  balances:{investors:Record<string,PoolBalance>;manager:PoolBalance};
  reports:PoolMonthReport[];
  settlementIssues?:{message:string}[];
}
export interface PayoutAvailability{
  cash:number;investment:number;profit:number;investmentAvailable:number;profitAvailable:number;
  canReturnInvestment:boolean;preliminary:boolean;capitalBlocked:string;
}
/** Доступная сумма ограничена правом на выплату и деньгами выбранного счёта.
 * Доли и прибыль берём из расчёта кассы, для месячного пула — из его API. */
export function payoutAvailability({account,investor,accounts,sales,expenses,investors,retailSales=[],profitFromPaymentsOnly=false,pool,includeManagement=false,date,now=Date.now()}:{
 account:Account;investor?:Investor;accounts:Account[];sales:Sale[];expenses:Expense[];investors:Investor[];retailSales?:RetailSale[];profitFromPaymentsOnly?:boolean;pool?:PoolPayoutSnapshot;includeManagement?:boolean;date:number;now?:number;
}):PayoutAvailability{
  let cash:number,profit:number,preliminary=false;
  if(pool){
    cash=pool.cash;
    const balance=investor?pool.balances.investors[investor.id]:pool.balances.manager;
    if(!balance||!Number.isFinite(balance.available))throw new Error('Не удалось получить остаток выбранного участника.');
    profit=balance.available;preliminary=balance.pending>0;
    if (includeManagement && investor && pool.investors.some(i => i.id === investor.id && i.isOwner)) {
      profit = poolProfitTransfer(balance, pool.balances.manager, false).available;
      preliminary ||= pool.balances.manager.pending > 0;
    }
  }else{
    const accountBalances=computeAccountBalances(accounts,sales,expenses,retailSales);
    const totals=turnoverBreakdown({accounts,accountIds:[account.id],accountBalances,sales,expenses,investors,retailSales,profitFromPaymentsOnly,now});
    cash=totals.cash;profit=!investor||investor.isOwner?totals.manager.toWithdraw:totals.perInvestor.find(row=>row.id===investor.id)?.toPay||0;
    // В общем обороте владелец объединён с менеджером. Для выплаты нужно
    // проверить именно выбранный источник, иначе возможна повторная выплата.
    const member=investors.find(i=>i.id===account.ownerId);
    if (member && isInvestorCash(account) && (account.reinvestPlan || account.cashEntries?.length)) {
      const limits=investorCashProfit(account,member,sales,expenses,profitFromPaymentsOnly,now);
      profit=investor ? limits.investor : limits.manager;
    }
  }
  const member=investor&&(pool?.investors.find(row=>row.id===investor.id)||investor);
  const active=member&&getActivePeriodAt(member,date);
  const investment=member?Math.max(0,Math.min(Number(member.initialAmount)||0,Number(active?.initialAmount)||0)):accountInvestment(account,sales,expenses).left;
  const canReturnInvestment=!!investor||canReturnOwnCapital(account);
  const capitalBlocked=(pool?.reports?.at(-1)?.carryOut||0)>0?'Возврат вложений доступен после покрытия убытка пула.':'';
  const available=(amount:number)=>Math.max(0,Math.min(amount,Math.max(0,cash)));
  return {cash,investment,profit,investmentAvailable:canReturnInvestment&&!capitalBlocked?available(investment):0,profitAvailable:available(profit),canReturnInvestment,preliminary,capitalBlocked};
}

/** Выплата из месячного пула уменьшает только остаток выбранного получателя.
 * API включает текущий месяц; локальный прогноз кассы показывает закрытые месяцы. */
export function poolPayoutPreview(preview:ExpensePreview,expense:any,available:PayoutAvailability|null):ExpensePreview{
  const profit=expense.payoutType==='PROFIT'||expense.category==='Моя выплата'&&expense.managerPayoutSource==='PROFIT';
  if(!available||!profit&&expense.payoutType!=='INVESTMENT')return preview;
  const amount=Number(expense.amount),profitRow=preview.rows.find(row=>row.key!=='cash'&&row.key!=='capital');
  if(!profitRow||!Number.isFinite(amount))return preview;
  const round=(n:number)=>Math.round(n*100)/100;
  const recipient={...profitRow,before:available.profit,after:round(available.profit-amount)};
  const rows=preview.rows.map(row=>row.key==='cash'?{...row,before:available.cash,after:round(available.cash-amount)}:profit&&row===profitRow?recipient:row);
  const warnings=preview.warnings.filter(text=>text!=='На счёте будет минус.'&&(!profit||text!=='Прибыль уйдёт в минус.'));
  if(available.cash-amount<-.005)warnings.push('На счёте будет минус.');
  if(profit&&recipient.after<-.005)warnings.push('Прибыль уйдёт в минус.');
  const shares=profit?[recipient]:preview.shares,errors=[...preview.errors];
  if(!profit&&available.capitalBlocked)errors.push(available.capitalBlocked);
  else if(amount>(profit?available.profitAvailable:available.investmentAvailable)+.005)errors.push('Сумма больше доступной выплаты.');
  return {rows,shares,warnings,errors,signature:JSON.stringify({rows,shares,warnings,errors})};
}
