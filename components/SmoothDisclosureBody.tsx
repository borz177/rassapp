import React,{useEffect,useState} from 'react';
/** Содержимое остаётся смонтированным после первого раскрытия — поля не теряют ввод. */
export default function SmoothDisclosureBody({open,id,children,lazy=true}:{open:boolean;id:string;children:React.ReactNode;lazy?:boolean}){
  const [seen,setSeen]=useState(open);
  useEffect(()=>{if(open)setSeen(true);},[open]);
  return <div id={id} aria-hidden={!open} inert={!open||undefined} className={`grid transition-[grid-template-rows,opacity] duration-300 ease-in-out motion-reduce:transition-none ${open?'grid-rows-[1fr] opacity-100':'grid-rows-[0fr] opacity-0'}`}>
    <div className="min-h-0 overflow-hidden">{(!lazy||open||seen)&&children}</div>
  </div>;
}
