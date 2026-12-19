// Отдельная модель гипотетических продаж. Не читает учёт и не создаёт договоров.
const {money,table}=require('./reportTables');
const defaults={term:6,markup:30,reinvest:100,delay:10,expenses:0,share:100,months:12};
const params={term:'срок',markup:'наценка',reinvest:'реинвест(?:ирование)?',delay:'(?:задержка|просрочка)',expenses:'расходы',share:'(?:моя )?доля',months:'горизонт'};
const example='Пример — «Капитал 1 млн, срок 6, наценка 30%, реинвест 80%, задержка 10%, расходы 20 тыс, доля 70%, горизонт 12». Для подбора вложения замените капитал на «Цель 250 тыс в месяц».';
const num=String.raw`(\d+(?:[ \u00a0]\d{3})*(?:[.,]\d+)?)`;
const unit=String.raw`\s*(млн|миллион[а-я]*|тыс[а-я]*|к(?![а-я]))?`;
const value=(n,u)=>Number(n.replace(/\s/g,'').replace(',','.'))*(!u?1:u.startsWith('м')?1e6:1e3);
function parse(text){
  const q=text.trim().toLowerCase().replace(/ё/g,'е');
  if(!/^(?:расчет капитала|сценарий (?:прибыли|вложений)|капитал\s*[:\d]|цель\s*[:\d])|сколько (?:нужно |надо )?(?:вложить|капитала|инвестировать)|сколько будет в обороте|если (?:я )?(?:вложу|вложить|реинвестир)/.test(q))return null;
  const goal=/цель|сколько (?:нужно |надо )?(?:вложить|капитала|инвестировать)/.test(q);
  const first=q.split(/(?:срок|наценк|реинвест|задержк|просрочк|расходы|доля|горизонт)\s*[:=]?\s*\d/)[0];
  const m=first.match(new RegExp(num+'(?:'+unit+'\\s*[-–—]\\s*'+num+')?'+unit,'u'));
  if(!m || /^(?:\s*(?:мес|год|лет|%))/.test(first.slice(m.index+m[0].length)) || /минус|[-−]\s*\d/.test(first.slice(0,m.index+1)))return {error:example};
  const amounts=[value(m[1],m[2]||m[4])];
  if(m[3])amounts.push(value(m[3],m[4]));
  const options={...defaults};
  for(const [key,label] of Object.entries(params)){
    const match=q.match(new RegExp(label+'\\s*[:=]?\\s*'+num+(key==='expenses'?unit:''),'u'));
    if(match)options[key]=value(match[1],match[2]);
    else if(new RegExp(label+'\\s*[:=]?\\s*[-−]','u').test(q))return {error:example};
  }
  const horizon=q.match(/через (\d+) мес/);
  if(horizon)options.months=Number(horizon[1]);
  const {term,months,delay,reinvest,expenses,share,markup}=options;
  if(![term,months].every(n=>Number.isInteger(n)&&n>=1&&n<=60)||[delay,reinvest,share].some(n=>n<0||n>100)||
    share<=0||markup<=0||markup>300||expenses>1e9||amounts.some(n=>n<=0||n>1e11))return {error:example};
  return {goal,amounts,options};
}

// Каждый месяц весь вернувшийся основной долг снова выдаётся. Часть каждого
// платежа приходит на месяц позже. Убытки уменьшают доступный капитал.
function project(capital,o){
  const due=Array(o.months+2).fill(0);
  let cash=capital,net=0,total=0;
  for(let m=0;m<=o.months;m++){
    if(m){
      net=due[m]*o.markup/100*o.share/100-o.expenses;
      total+=net;
      const retained=net>0?net*o.reinvest/100:net;
      capital+=retained;
      cash+=due[m]+retained;
    }
    if(cash<=0)continue;
    const part=cash/o.term;
    for(let k=m+1;k<=Math.min(o.months,m+o.term);k++){
      due[k]+=part*(1-o.delay/100);
      due[k+1]+=part*o.delay/100;
    }
    cash=0;
  }
  return {capital,net,total};
}
function required(target,o){
  let low=0,high=1e12;
  if(project(high,o).net<target)return null;
  while(high-low>1){
    const mid=Math.floor((low+high)/2);
    if(project(mid,o).net>=target)high=mid;else low=mid;
  }
  return high;
}
function scenarioReply(text){
  const parsed=parse(text);
  if(!parsed)return null;
  if(parsed.error)return parsed.error;
  const {goal,amounts,options:o}=parsed;
  const rows=[];
  const rub=n=>Number.isSafeInteger(Math.round(n))?money(Math.round(n)):'Вне диапазона';
  for(const amount of amounts){
    for(const [name,delay] of [['Осторожный',Math.min(100,o.delay+15)],['Базовый',o.delay],['Быстрый',Math.max(0,o.delay-10)]]){
      const opt={...o,delay};
      const start=goal?required(amount,opt):amount;
      const r=start&&project(start,opt);
      rows.push([name+' · '+delay+'%',start?rub(start):'Недостижимо',r?rub(r.net):'—',r?rub(r.capital):'—']);
    }
  }
  return ['### Сценарий новых рассрочек',
    (goal?'Цель в последнем месяце':'Начальный капитал')+' · '+amounts.map(rub).join(' / '),
    table(['Сценарий · задержка','На старте','Прибыль за мес. '+o.months,'Капитал к концу'],rows),
    'Срок '+o.term+' мес. · наценка '+o.markup+'% за весь срок · ваша доля наценки '+o.share+'% · расходы '+rub(o.expenses)+'/мес. · реинвестирование '+o.reinvest+'%.',
    'Первый платёж через месяц. Указанная доля платежей задерживается на месяц. Тело платежей сразу возвращается в оборот. Капитал включает невозвращённый основной долг. Прибыль показана до реинвестирования.',
    'Условный расчёт без потерь и простоев. Действующие договоры исключены. В кассе ничего не изменено.',example].join('\n\n');
}
module.exports={scenarioReply,project,required,parse,defaults};
