const {mskDay,isDay,openRows}=require('./collections');
const {table,money,reportTable}=require('./reportTables');
const {profileText}=require('./dayReply');

const missing='Выбранная запись недоступна. Сбросьте выбор и откройте её заново.';
const safe=x=>String(x||'').replace(/[|*#\r\n]/g,' ').slice(0,100);
function createScreenSummary({loadItem,customerOverview,pool,promises,shopProblem,investorProfit,summary,disabledTools}) {
  return async (userId,screen,text,readClient)=>{
    const {kind,id,from,to}=screen;
    if(!['reports','customers','sales','investors','products','accounts'].includes(kind))return missing;
    if((kind!=='reports'||id!==undefined) && (typeof id!=='string'||!id||id.length>150))return missing;
    const row=id?await loadItem(userId,kind==='reports'?'accounts':kind,id):null;
    if(id&&(!row||row.id!==id||row.isArchived))return missing;
    const q=text.trim().toLowerCase().replace(/ё/g,'е').replace(/[?!.]+$/,'').trim();
    // Контекст экрана задаётся только после чтения записи владельца.
    if(readClient && (kind==='customers'||kind==='sales' && row.type==='INSTALLMENT')){
      const customerId=kind==='sales'?row.customerId:row.id;
      if(!customerId || kind==='sales' && screen.customerId!==customerId)return missing;
      const result=await readClient({customerId,contractId:kind==='sales'?row.id:null});
      if(result)return result;
    }
    if(!/^(?:(?:покажи|показать|дай) )?(?:сводк[ау]|остаток|долг|информацию|отчет|прибыль|просрочк[ау]|сколько (?:он |она )?(?:должен|должна|осталось)|платежи|график|следующий платеж)(?: по (?:нему|ней|этому договору|счету))?$/.test(q))
      return 'Выбран просмотр. Нажмите «Сводка» для отчёта или «Сбросить», чтобы продолжить обычный диалог. Действий не выполнено.';
    const disabled=disabledTools();
    if(kind==='products'){
      if(await shopProblem(userId))return missing;
      return '### '+safe(row.name)+'\n\n'+table(['Показатель','Значение'],[
        ['Остаток',Number(row.stock||0)+' '+safe(row.unit)],['Минимум',row.minStock??'—'],['Цена',money(row.price)]]);
    }
    if(kind==='investors'){
      if(disabled.has('investor_profit'))return missing;
      const today=mskDay();
      const result=await investorProfit(userId,{investor:id,from:today.slice(0,8)+'01',to:today});
      return reportTable('investor_profit',result)||'Не удалось подтвердить начисления за текущий месяц.';
    }
    if(kind==='sales'||kind==='customers'){
      if(disabled.has('customer_overview'))return missing;
      const sale=kind==='sales'?row:null;
      const customerId=sale?sale.customerId:id;
      if(!customerId || sale&&screen.customerId!==customerId)return missing;
      const {customers}=JSON.parse(await customerOverview(userId,{},customerId));
      const customer=customers?.find(c=>c.id===customerId);
      if(!customer)return missing;
      if(sale){
        const next=sale.status==='ACTIVE'?openRows(sale):[];
        return ['### '+safe(customer.name)+' · '+safe(sale.productName),
          table(['Показатель','Сумма'],[['Сумма договора',money(sale.totalAmount)],['Остаток',money(sale.remainingAmount)]]),
          next.length?table(['Дата по графику','К оплате'],next.map(p=>[p.day.split('-').reverse().join('.'),money(p.open)])):'Нет открытых платежей.'].join('\n\n');
      }
      const rows=(await pool.query("SELECT type,data FROM data_items WHERE user_id=$1 AND type IN ('sales','customerRecords') AND data->>'customerId'=$2",[userId,id])).rows;
      const data=type=>rows.filter(r=>r.type===type).map(r=>r.data);
      const customerRecords=data('customerRecords');
      return profileText({customer,sales:data('sales'),customerRecords,promises:await promises.list(userId,customerRecords)});
    }
    if(disabled.has('get_summary'))return missing;
    if(kind==='reports'&&(!isDay(from)||!isDay(to)||from>to))return missing;
    const today=mskDay();
    const period=kind==='reports'?{from,to}:{from:today.slice(0,8)+'01',to:today};
    const result=await summary(userId,{...period,...(id?{accountId:id}:{})});
    return result.ok&&reportTable('get_summary',result.text,{scope:row?safe(row.name):'Все счета'})||'Не удалось получить сводку.';
  };
}
module.exports={createScreenSummary};
