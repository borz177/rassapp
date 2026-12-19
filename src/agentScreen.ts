import {useLayoutEffect} from 'react';

export type AgentScreen = {
  kind:'customers'|'sales'|'investors'|'products'|'accounts'|'reports';
  id?:string; label:string; from?:string; to?:string; customerId?:string;
};

// Некоторые страницы остаются смонтированы под текущей. Читаем только видимую.
const sources=new Map<string,AgentScreen>();
export function useAgentScreen(view:string, screen:AgentScreen|null) {
  useLayoutEffect(()=>{
    if(!screen)return;
    sources.set(view,screen);
    return ()=>{if(sources.get(view)===screen)sources.delete(view);};
  },[view,screen]);
}
export const currentAgentScreen=(view:string)=>sources.get(view);
