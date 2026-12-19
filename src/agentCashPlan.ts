import {turnoverBreakdown} from './turnoverBreakdown';
import {saleProfitMargin} from '../shared/profit.js';
import {customerPaymentSchedule} from '../shared/customerPortal.js';

export type CashSource=Omit<Parameters<typeof turnoverBreakdown>[0],'accountIds'>;
export const cashQuestion=(q:string)=>/^(?:свободные деньги|прогноз (?:свободных денег|кассы)|сколько (?:я )?(?:могу|можно|доступно) (?:сейчас )?(?:(?:пустить|потратить|выделить) )?на закуп(?:ку)?(?:,? чтобы хватило на выплаты инвесторам)?)[?!.]*$/iu.test(q.trim());
const day=(d:number|string)=>new Date(d).toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'});
const round=(n:number)=>Math.round(n*100)/100;
// Как в кассе, sales уже разбиты на доли финансирования. Не взаимозачитываем
// невыплаченную прибыль одного участника с переплатой другому.
export function agentCashPlan(input:CashSource,id:string,days:number){
  const account=input.accounts.find(a=>a.id===id&&!a.isArchived);
  if(!account||account.type==='SHARED')throw new Error('Выберите доступный счёт.');
  const totals=turnoverBreakdown({...input,accountIds:[id]});
  const payouts=totals.perInvestor.reduce((n,p)=>n+Math.max(0,p.toPay),0);
  const ids=new Set(input.investors.map(i=>i.id));
  const today=day(input.now??Date.now());
  const end=day(Date.parse(today+'T12:00:00Z')+(days-1)*86400000);
  let scheduled=0,principal=0;
  for(const sale of input.sales){
    if(sale.accountId!==id||sale.type!=='INSTALLMENT'||sale.status!=='ACTIVE'||!sale.customerId||
      sale.customerId.startsWith('system_')||ids.has(sale.customerId))continue;
    if(!Number.isFinite(Number(sale.remainingAmount))||sale.remainingAmount==null)throw new Error('Уточните остаток по договору.');
    let left=Math.max(0,Number(sale.remainingAmount));
    for(const row of customerPaymentSchedule(sale)){
      const due=day(row.date);
      const part=Math.min(left,Number(row.amountToPay));
      left-=part;
      if(due<today||due>end)continue;
      scheduled+=part;
      // В прогноз закупа включаем только возвращаемую себестоимость.
      const margin=Number(sale.buyPrice)>0?saleProfitMargin(sale,input.profitFromPaymentsOnly):1;
      principal+=part*(1-Math.min(1,Math.max(0,margin)));
    }
  }
  if(![totals.cash,payouts,scheduled,principal].every(Number.isFinite))throw new Error('Не удалось проверить данные счёта.');
  return {cash:totals.cash,payouts:round(payouts),scheduled:round(scheduled),principal:round(principal),end};
}

// Только гипотетический расход. Запрос не должен попадать в оформление договора.
export function purchaseQuestion(text:string):number|null {
  const q=text.toLowerCase().replace(/ё/g,'е').replace(/[?!.,]+\s*$/,'').trim().replace(/\s+/gu,' ');
  const match=q.match(/^(?:(?:если я |если )?(?:сегодня )?(?:оформлю (?:рассрочку|договор) с закупом|сделаю закуп|закуплю товар|потрачу на закуп)|закуп|хватит ли (?:мне )?(?:денег )?на закуп)(?: на)? (\d{1,3}(?: \d{3})+|\d+)(?:[,.](\d{1,2}))? *(тыс(?:яч[аиу]?)?\.?|млн|миллион(?:а|ов)?|к)? *(?:₽|руб(?:лей|ля|\.)?)?(?:,? *хватит ли (?:мне )?(?:денег )?на выплаты(?: инвесторам)?)?$/u);
  if(!match)return null;
  const amount=Number(match[1].replace(/ /g,'')+'.'+(match[2]||'0'))*(!match[3]?1:match[3].startsWith('м')?1e6:1000);
  return amount>0&&amount<1e12?round(amount):null;
}
export function purchaseForecast(p:{cash:number;payouts:number;principal:number},reserve:number,other:number,buy:number){
  if(![reserve,other,buy].every(n=>Number.isFinite(n)&&n>=0))throw new Error('Уточните суммы');
  const free=round(p.cash-p.payouts-reserve-other);
  const now=round(free-buy);
  return {free,now,scenarios:[0,70,100].map(pct=>({pct,amount:round(now+p.principal*pct/100)}))};
}
