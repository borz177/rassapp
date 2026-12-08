export interface SignaturePlacement { page:number; x:number; y:number; width:number; height:number; role:'buyer'|'guarantor'; }
export const measureContractSignatures = (host:HTMLElement, page=0):SignaturePlacement[] => {
  const sheet = host.getBoundingClientRect();
  if (!sheet.width || !sheet.height) return [];
  return Array.from(host.querySelectorAll<HTMLElement>('[data-buyer-signature],[data-guarantor-signature]')).map(element=>{
    const r=element.getBoundingClientRect();
    return {page,x:(r.left-sheet.left)/sheet.width,y:(r.top-sheet.top)/sheet.height,width:r.width/sheet.width,height:r.height/sheet.height,role:(element.hasAttribute('data-guarantor-signature')?'guarantor':'buyer') as 'buyer'|'guarantor'};
  }).filter(r=>r.width>0 && r.height>0 && r.x>=0 && r.y>=0 && r.x+r.width<=1.000001 && r.y+r.height<=1.000001);
};
