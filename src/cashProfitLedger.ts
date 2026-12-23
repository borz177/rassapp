import type { ReportMonths } from './monthlyPoolReport';
import { profitTransfers } from '../shared/profit.js';
import { isInvestorCash, isMonthlyPool, monthlyPoolApplies, poolMonthlyReports, inPoolProfitPeriod, paymentManagerOriginShares, monthlyManagerOriginShares, allocatePoolMoney, roundPoolProfitRows, poolAllocationDetails, poolTime } from '../shared/profit.js';
import type { Account, Customer, Expense, Investor, Sale } from '../types';
import { dateFromInput } from './saleMath';
import {
  CLIENT_DISCOUNT, getAccountShares, getInvestorProfitDeduction, getManagerProfitDeduction,
  isDownPaymentOf, moneyInProfit, paymentManagerPercent, paymentProfitShares, saleMoneyIn, saleProfitMargin,
} from './utils';

export type CashProfitKind = 'payout' | 'discount' | 'other' | 'reinvestment' | 'transfer';
export interface CashProfitDetail {
  id: string; date: string; amount: number; title: string;
  kind: 'income' | 'cost' | 'carry' | 'rounding';
  saleId?: string; customerName?: string; productName?: string; earningMonths?: string[];
}
export interface CashProfitRow {
  id: string; date: string; amount: number; title: string; accountName: string;
  accountId: string; saleId?: string; customerId?: string; customerName?: string; productName?: string;
  investorId?: string; investorName?: string; note?: string; fullAmount?: number;
  paymentAmount?: number; sharePercent?: number; beforeDiscount?: number;
  discountAmount?: number; discountImpact?: number;
  preliminary?: boolean; isDownPayment?: boolean; kind?: CashProfitKind; includedInAccruals?: boolean;
  month?: string; details?: CashProfitDetail[];
}
export interface CashProfitLedger {
  accruals: CashProfitRow[]; expenses: CashProfitRow[];
  received: number; paid: number; other: number; discountsDeducted: number;
  pending?: number; reinvested?: number; embeddedDiscounts: number; deducted: number; available: number;
}
const round = (n: number) => Math.round(n * 100) / 100;
const sum = (rows: CashProfitRow[]) => round(rows.reduce((n,r)=>n+r.amount,0));
const sorted = (rows: CashProfitRow[]) => [...rows].sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)||a.id.localeCompare(b.id));

/** Календарные границы пользователя: new Date('YYYY-MM-DD') начинал день в 03:00 МСК. */
export function inProfitPeriod(date: string, period: { start: string; end: string }): boolean {
  const value = dateFromInput(date).getTime();
  const start = period.start ? dateFromInput(period.start).getTime() : -Infinity;
  const end = period.end ? dateFromInput(period.end) : null;
  end?.setHours(23,59,59,999);
  return Number.isFinite(value) && value >= start && value <= (end?.getTime() ?? Infinity);
}

export function transfersInPeriod(account: Account, period: {start:string;end:string}) {
  const inside = isMonthlyPool(account) ? inPoolProfitPeriod : inProfitPeriod;
  return profitTransfers(account).filter(r => inside(r.date,period));
}

/** Отчёт строится из тех же строк, что карточки. Встроенные скидки — пояснение к
 * moneyInProfit, отдельного списания в available они не создают. */
export function combineCashProfitLedgers(ledgers: CashProfitLedger[]): CashProfitLedger {
  const accruals=sorted(ledgers.flatMap(l=>l.accruals)), expenses=sorted(ledgers.flatMap(l=>l.expenses));
  const received=sum(accruals), paid=sum(expenses.filter(e=>e.kind==='payout'));
  const other=sum(expenses.filter(e=>e.kind==='other'));
  const discountsDeducted=sum(expenses.filter(e=>e.kind==='discount'&&!e.includedInAccruals));
  const embeddedDiscounts=sum(expenses.filter(e=>e.includedInAccruals));
  const pending=sum(accruals.filter(a=>a.preliminary));
  const reinvested=sum(expenses.filter(e=>e.kind==='reinvestment'));
  const deducted=round(paid+other+discountsDeducted+reinvested);
  return {accruals,expenses,received,paid,other,discountsDeducted,embeddedDiscounts,pending,reinvested,deducted,available:round(received-deducted)};
}
const empty = (): CashProfitLedger => ({accruals:[],expenses:[],received:0,paid:0,other:0,discountsDeducted:0,embeddedDiscounts:0,deducted:0,available:0});

export function cashProfitLedgers({sales,expenses,accounts,investors,customers,period,accountId,profitFromPaymentsOnly=false,reportMonths}: {
  sales: Sale[]; expenses: Expense[]; accounts: Account[]; investors: Investor[]; customers: Customer[];
  period: {start:string;end:string}; accountId?: string; profitFromPaymentsOnly?: boolean;
  /** На странице отчётов нужны только суммы уже рассчитанных месяцев, без расшифровки каждой оплаты. */
  reportMonths?: ReportMonths;
}): {manager:CashProfitLedger; investors:Map<string,CashProfitLedger>; managerAccrualsByInvestor:Map<string,CashProfitLedger>} {
  const manager=empty(), per=new Map<string,CashProfitLedger>();
  // Только начисления от капитала участника. Общие выплаты себе сюда не попадают.
  const origins=new Map<string,CashProfitLedger>();
  const originLedger=(id:string)=>{let l=origins.get(id);if(!l){l=empty();origins.set(id,l);}return l;};
  const investorLedger=(id:string)=>{let l=per.get(id);if(!l){l=empty();per.set(id,l);}return l;};
  const accountOf=new Map(accounts.map(a=>[a.id,a])), customerOf=new Map(customers.map(c=>[c.id,c]));
  const saleOf=new Map(sales.map(s=>[s.id,s]));
  const scoped=(id:string)=>!accountId||accountId==='ALL'||accountId===id;
  for(const sale of sales){
    if(!scoped(sale.accountId)||sale.buyPrice<=0||sale.totalAmount<=sale.buyPrice)continue;
    const account=accountOf.get(sale.accountId);if(account?.type==='SHARED')continue;
    for(const p of saleMoneyIn(sale)){
      if(isMonthlyPool(account)&&poolTime(p.date)>Date.now())continue;
      if(monthlyPoolApplies(account,p.date)&&!account.poolAccounting.excludedSaleIds.includes(sale.id))continue;
      const discount=Math.max(0,Number('discountAmount' in p?p.discountAmount:0)||0);
      if((p.amount<=0&&!discount)||!inProfitPeriod(p.date,period))continue;
      const poolMode=account?.poolAccounting?.profitFromPaymentsOnly??profitFromPaymentsOnly;
      const profit=moneyInProfit(sale,p,poolMode);
      const cut=discount ? Math.max(0,(p.amount+discount)*saleProfitMargin(sale,poolMode)-profit) : 0;
      const common={date:p.date,accountId:sale.accountId,accountName:account?.name||'Без счёта',saleId:sale.id,
        customerId:sale.customerId,customerName:customerOf.get(sale.customerId)?.name||'Неизвестно',
        productName:sale.productName,paymentAmount:p.amount,isDownPayment:isDownPaymentOf(sale,p.id),
        note:sale.paymentPlan?.find(x=>x.id===p.id)?.note};
      const add=(ledger:CashProfitLedger,percent:number,recipient?:Investor)=>{
        if(percent<=0)return;
        const amount=profit*percent/100, impact=cut*percent/100;
        const id=`${sale.id}:${sale.accountId}:${p.id}:${recipient?.id||'manager'}`;
        const detail={...common,sharePercent:percent,investorId:recipient?.id,investorName:recipient?.name};
        if(Math.abs(amount)>0.000001||discount>0)ledger.accruals.push({id,...detail,amount,title:common.customerName,
          ...(discount>0?{discountAmount:discount,discountImpact:impact,beforeDiscount:amount+impact}:{})});
        if(discount>0)ledger.expenses.push({id:`discount:${id}`,...detail,title:'Скидка клиенту',kind:'discount',
          amount:impact,fullAmount:discount,includedInAccruals:true,beforeDiscount:amount+impact});
      };
      add(manager,paymentManagerPercent(account,investors,sale,p));
      if(account?.type==='POOL')for(const {investor,percentage} of paymentManagerOriginShares(account,investors,sale,p))add(originLedger(investor.id),percentage,investor);
      if(account)for(const {investor,percentage} of paymentProfitShares(account,investors,sale,p))add(investorLedger(investor.id),percentage,investor);
    }
  }
  for(const account of accounts.filter(a=>scoped(a.id)&&isMonthlyPool(a))){
    for(const report of reportMonths?.get(account.id) ?? poolMonthlyReports(account,investors,sales,expenses,Date.now(),profitFromPaymentsOnly)){
      if(!inPoolProfitPeriod(report.date,period))continue;
      const details=(id:string,amount?:number,percentage?:number,originId?:string):CashProfitDetail[]=>reportMonths ? [] : poolAllocationDetails(report,id,amount,percentage,originId).map(r=>{
        const sale=r.saleId?saleOf.get(r.saleId):undefined;
        const customerName=r.customerId?customerOf.get(r.customerId)?.name:undefined;
        return {...r,saleId:sale?.id,customerName,title:customerName||r.title||r.productName||'Поступление'};
      });
      for(const allocation of report.allocations){
        const recipient=investors.find(i=>i.id===allocation.id);
        const ledger=allocation.id==='__manager__'?manager:investorLedger(allocation.id);
        if(allocation.amount)ledger.accruals.push({id:`pool:${account.id}:${report.month}:${allocation.id}`,date:report.date,
          amount:allocation.amount,title:`Прибыль за ${report.month}`,accountId:account.id,accountName:account.name,
          investorId:recipient?.id,investorName:recipient?.name,preliminary:report.status!=='CLOSED',note:report.status==='CLOSED'?'Месяц рассчитан':'По данным на сегодня',
          month:report.month,details:details(allocation.id)});
        if(allocation.id==='__manager__'&&(allocation.amount||report.managerAllocations?.length)){
          const weights=monthlyManagerOriginShares(account,investors,report.month,Date.parse(report.asOf));
          for(const part of report.managerAllocations ?? allocatePoolMoney(allocation.amount,weights.map(w=>({id:w.investor.id,weight:w.percentage})))){
            if(!part.amount)continue;
            const investor=investors.find(i=>i.id===part.id);
            originLedger(part.id).accruals.push({id:`pool:${account.id}:${report.month}:manager-origin:${part.id}`,date:report.date,
              amount:part.amount,title:`Прибыль за ${report.month}`,accountId:account.id,accountName:account.name,
              investorId:part.id,investorName:investor?.name,preliminary:report.status!=='CLOSED',note:report.status==='CLOSED'?'Месяц рассчитан':'По данным на сегодня',
              month:report.month,details:details('__manager__',part.amount,weights.find(w=>w.investor.id===part.id)?.percentage||0,part.id)});
          }
        }
      }
    }
    for(const r of account.poolAccounting!.reinvestments){
      if(poolTime(r.date)>Date.now()||!inPoolProfitPeriod(r.date,period))continue;
      const entry={date:r.date,kind:'reinvestment' as const,accountId:account.id,accountName:account.name,investorId:r.investorId};
      const investorAmount=round(r.amount-(r.managerAmount||0));
      if(investorAmount)investorLedger(r.investorId).expenses.push({...entry,id:r.id,amount:investorAmount,title:r.reversalOf?'Отмена реинвестиции':'Реинвестировано'});
      if(r.managerAmount)manager.expenses.push({...entry,id:r.id+':manager',amount:r.managerAmount,
        investorName:investors.find(i=>i.id===r.investorId)?.name,
        title:r.fromManager ? (r.reversalOf?'Отмена перевода во вложение':'Во вложение инвестора')
          : r.reversalOf?'Отмена реинвестиции за управление':'В капитал владельца за управление'});
    }
  }
  for (const a of accounts) if (scoped(a.id)) for (const r of a.cashEntries || []) {
    if (r.kind === 'REINVEST' && (r.month ? inPoolProfitPeriod(r.date,period) : inProfitPeriod(r.date,period)))
      (r.investorId && !r.fromManager ? investorLedger(r.investorId) : manager).expenses.push({
      id:r.id, investorId:r.investorId, date:r.date, kind:'reinvestment',
      title:r.fromManager ? (r.reversalOf?'Отмена перевода во вложение':'Во вложение инвестора')
        : r.reversalOf?'Отмена реинвестиции':'Из прибыли в капитал',
      investorName:r.fromManager?investors.find(i=>i.id===r.investorId)?.name:undefined,
      amount:r.amount, accountId:a.id, accountName:a.name,
    });
  }
  for(const e of expenses){
    const account=accountOf.get(e.accountId);
    if(isMonthlyPool(account)&&poolTime(e.date)>Date.now())continue;
    if(!scoped(e.accountId)||!(monthlyPoolApplies(account,e.date)?inPoolProfitPeriod(e.date,period):inProfitPeriod(e.date,period)))continue;
    const sale=e.saleId?saleOf.get(e.saleId):undefined;
    const customerId=e.customerId||sale?.customerId;
    const base={date:e.date,title:e.title||e.category||'Расход',accountId:e.accountId,accountName:account?.name||'Без счёта',
      saleId:e.saleId,customerId,customerName:customerId?customerOf.get(customerId)?.name:undefined,
      productName:sale?.productName,note:e.description,fullAmount:Number(e.amount)||0};
    const append=(ledger:CashProfitLedger,amount:number,kind:CashProfitKind,recipient?:Investor)=>{
      if(amount<=0 || (amount<=0.009 && !isInvestorCash(account)))return;
      ledger.expenses.push({id:`expense:${e.id}:${recipient?.id||'manager'}`,...base,amount,kind,
        investorId:recipient?.id,investorName:recipient?.name});
    };
    // Адресная выплата имеет приоритет над устаревшим флагом fromProfit: одна запись — одно списание.
    const recipientId=e.investorId || (isInvestorCash(account) ? account?.ownerId : undefined);
    if(e.payoutType==='PROFIT'&&recipientId){
      const investor=investors.find(i=>i.id===recipientId);
      if(investor)append(investorLedger(investor.id),Number(e.amount)||0,'payout',investor);
      continue;
    }
    if(e.category==='Моя выплата'){
      if(e.managerPayoutSource!=='CAPITAL')append(manager,Number(e.amount)||0,'payout');
      continue;
    }
    if(!e.fromProfit||e.payoutType==='INVESTMENT')continue;
    const kind=e.category===CLIENT_DISCOUNT?'discount':'other';
    append(manager,getManagerProfitDeduction(e,account,investors),kind);
    for(const {investor} of getAccountShares(account,investors,e.date))append(investorLedger(investor.id),getInvestorProfitDeduction(e,account,investors,investor.id),kind,investor);
  }
  // Как при реинвестировании: инвестору округляем его долю, управляющему
  // достаётся разница. Иначе по половине копейки превращаются в две.
  const byAccount = new Map<string, {income:CashProfitRow[];costs:CashProfitRow[]}>();
  for(const ledger of [manager,...per.values()]){
    for(const row of [...ledger.accruals,...ledger.expenses]){
      if(!isInvestorCash(accountOf.get(row.accountId)) || row.includedInAccruals
        || row.kind==='reinvestment' || row.kind==='payout')continue;
      let group=byAccount.get(row.accountId);
      if(!group){group={income:[],costs:[]};byAccount.set(row.accountId,group);}
      (row.kind ? group.costs : group.income).push(row);
    }
  }
  for(const {income,costs} of byAccount.values())for(const group of [income,costs]){
    const members=group.filter(r=>r.investorId), own=group.filter(r=>!r.investorId);
    const ownCents=Math.round((sum(group)-sum(members))*100);
    const distribute=(rows:CashProfitRow[],target?:number)=>{
      if(!rows.length)return;
      const result=roundPoolProfitRows(rows,target);
      rows.forEach((r,index)=>{r.amount=result[index].amount;});
    };
    distribute(members);
    distribute(own,ownCents);
  }
  // Перевод уже в целых копейках. Он перераспределяет полученную прибыль,
  // не меняя базу начисления, выплаты и округление долей по платежам.
  for (const a of accounts) if (scoped(a.id)) for (const r of transfersInPeriod(a,period)) {
    const row = { ...r, accountId:a.id, accountName:a.name, kind:'transfer' as const,
      investorName:investors.find(i=>i.id===r.investorId)?.name };
    manager.accruals.push({...row,id:r.id+':manager',title:'Перевод инвестору',amount:-r.amount});
    investorLedger(r.investorId).accruals.push({...row,title:'Перевод от управляющего'});
  }
  // Дробные копейки распределяем между источниками вместе, включая сторно.
  // Иначе два источника по 0,005 ₽ показывали бы по копейке при общей 0,01 ₽.
  const roundedOrigins=roundPoolProfitRows([...origins].flatMap(([originId,l])=>l.accruals.map(r=>({...r,originId}))));
  for(const ledger of origins.values())ledger.accruals=[];
  for(const {originId,...row} of roundedOrigins)originLedger(originId).accruals.push(row);
  return {manager:combineCashProfitLedgers([manager]),investors:new Map([...per].map(([id,l])=>[id,combineCashProfitLedgers([l])])),
    managerAccrualsByInvestor:new Map([...origins].map(([id,l])=>[id,combineCashProfitLedgers([l])]))};
}
