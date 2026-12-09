import {useEffect,useRef,useState} from 'react';
import {api} from '../../services/api';
import type {Account} from '../../types';
import type {PoolPayoutSnapshot} from '../payoutAvailability';
import {isMonthlyPool} from '../../shared/profit.js';

export function usePoolPayoutSnapshot(account:Account|undefined,enabled:boolean,onChanged?:((data:any)=>void)){
  const [retry,setRetry]=useState(0),[state,setState]=useState<{key:string;data:PoolPayoutSnapshot|null;error:string}>({key:'',data:null,error:''});
  const changed=useRef(onChanged);changed.current=onChanged;
  const id=enabled&&account&&isMonthlyPool(account)?account.id:'';
  const key=id?`${id}:${account?.poolAccounting?.revision||0}:${retry}`:'';
  useEffect(()=>{
    if(!id)return;let alive=true;
    setState({key,data:null,error:''});
    api.poolRequest(id).then(result=>{
      if(!alive)return;
      if(result.account?.id!==id||!Number.isFinite(result.cash)||!result.balances)throw new Error('Не удалось проверить доступную сумму пула.');
      if(Number(result.account.poolAccounting?.revision||0)<Number(account?.poolAccounting?.revision||0))throw new Error('Остатки пула изменились. Обновите расчёт.');
      if(result.settlementIssues?.length)throw new Error('Сначала проверьте расчёт пула в кассе. Не удалось подтвердить остатки.');
      if(result.changed)changed.current?.(result.changed);
      setState({key,data:result,error:''});
    }).catch(error=>{if(alive)setState({key,data:null,error:error.message||'Не удалось проверить остатки пула.'});});
    return()=>{alive=false;};
  },[key]);
  return {monthly:!!id,data:key&&state.key===key?state.data:null,error:key&&state.key===key?state.error:'',loading:!!key&&(state.key!==key||!state.data&&!state.error),reload:()=>setRetry(value=>value+1)};
}
