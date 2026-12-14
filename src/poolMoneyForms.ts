import type {Account} from '../types';
import {isMonthlyPool,poolDay} from '../shared/profit.js';
import {dateFromInput,toInputDate} from './saleMath';

export type MoneyActionContext={accountId?:string|null;investorId?:string;poolPayout?:boolean;payoutType?:'INVESTMENT'|'PROFIT';category?:string;sourceType?:'INVESTOR'|'OTHER'};

/** Та же дата, что при подтверждении расхода: сейчас либо полдень прошлого дня.
 * Полночь исключила бы из доступного капитала сегодняшнее пополнение. */
export function moneyOperationTime(value:string,now=Date.now()){
  const date=dateFromInput(value);
  if(toInputDate(date)===toInputDate(new Date(now)))return now;
  date.setHours(12,0,0,0);
  return date.getTime();
}

/** Формы используют существующую атомарную операцию месячного пула. */
export function poolCapitalRequest(data:any,accounts:Account[]){
  const account=accounts.find(item=>item.id===data.accountId);
  if(!account||!isMonthlyPool(account)||!data.investorId)return null;
  const kind=data.type==='INVESTOR_DEPOSIT'?'DEPOSIT':data.type==='INVESTOR_WITHDRAWAL'&&data.payoutType==='INVESTMENT'?'WITHDRAW':null;
  // День стабилен при повторе запроса после обрыва связи; время назначает сервер.
  const date=typeof data.date==='string'&&Number.isFinite(Date.parse(data.date))?poolDay(data.date):data.date;
  return kind?{accountId:account.id,body:{investorId:data.investorId,amount:Number(data.amount),date,kind}}:null;
}
