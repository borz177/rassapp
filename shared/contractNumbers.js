/** Общая нумерация печати и кабинета. Порядок и фильтры прежние. */
export const contractNumbers = (sales,customers) => {
  const map={},customerIds=customers?new Set(customers.map(c=>c.id)):null;
  sales.filter(s=>!String(s.customerId||'').startsWith('system_')&&(!customerIds||!!s.customerId&&customerIds.has(s.customerId)))
    .sort((a,b)=>{const diff=new Date(a.startDate).getTime()-new Date(b.startDate).getTime();return diff!==0?diff:a.id.localeCompare(b.id);})
    .forEach((sale,idx)=>{map[sale.id]=String(idx+1).padStart(4,'0');});
  return map;
};
