import { useEffect, useRef, useState } from 'react';
import { contractSigningApi } from '../../services/contractSigning';
import type { SigningRequest } from '../contractSigning';

type Summary = Pick<SigningRequest, 'saleId' | 'status' | 'current' | 'version' | 'signedAt'>;
type Snapshot = { session: string; ids: string[]; values: Record<string, Summary>; refreshAt: number };

export function useSigningStatuses(ids: string[], enabled: boolean): Record<string, Summary> {
  const session = enabled ? localStorage.getItem('token') || '' : '';
  const key = JSON.stringify(ids);
  const latest = useRef<Snapshot | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  useEffect(() => {
    if (!session || !ids.length) {
      latest.current = null;
      setSnapshot(null);
      return;
    }
    let live = true;
    let running = false;
    let refreshRequested = false;
    let timer: number;
    const publish = (next: Snapshot | null) => {
      latest.current = next;
      setSnapshot(next);
    };
    const load = async (force = false) => {
      if (!live) return;
      if (force) latest.current = null;
      if (running) { refreshRequested ||= force; return; }
      if (document.visibilityState === 'hidden') {
        refreshRequested = true;
        return;
      }
      window.clearTimeout(timer);
      running = true;
      const prev = latest.current;
      // При прокрутке список только дополняется. Новая порция не продлевает
      // срок проверки старых статусов. При смене фильтра проверяем список заново.
      const prefix = !force && !refreshRequested && prev?.session === session && prev.refreshAt > Date.now()
        && prev.ids.length < ids.length && prev.ids.every((id, i) => ids[i] === id) ? prev : null;
      refreshRequested = false;
      if (!prefix && prev && prev.ids !== ids) publish(null);
      try {
        const items: Summary[] = [];
        for (let i = prefix?.ids.length || 0; i < ids.length; i += 200) {
          if (!live || (localStorage.getItem('token') || '') !== session) return;
          const batch = await contractSigningApi.summaries(ids.slice(i, i + 200));
          items.push(...batch.items);
        }
        if (!live || (localStorage.getItem('token') || '') !== session) return;
        const ttl = items.some(item => item.status === 'pending') ? 20000 : 60000;
        const refreshAt = Math.min(prefix?.refreshAt ?? Infinity, Date.now() + ttl);
        publish({ session, ids, values: { ...prefix?.values, ...Object.fromEntries(items.map(item => [item.saleId, item])) }, refreshAt });
      } catch {
        if (live) publish(null);
      } finally {
        running = false;
        if (live && (localStorage.getItem('token') || '') !== session) {
          // Сервер мог продлить токен во время запроса. Повторяем уже в новом контексте.
          publish({ session: '', ids: [], values: {}, refreshAt: 0 });
        } else if (live) {
          const delay = latest.current ? Math.max(0, latest.current.refreshAt - Date.now()) : 20000;
          timer = window.setTimeout(() => load(true), refreshRequested ? 0 : delay);
        }
      }
    };
    const refresh = () => { void load(true); };
    const resume = () => {
      if (!document.hidden && (refreshRequested || !latest.current || Date.now() >= latest.current.refreshAt)) refresh();
    };
    void load();
    window.addEventListener('contract-signing-changed', refresh);
    document.addEventListener('visibilitychange', resume);
    return () => {
      live = false;
      window.clearTimeout(timer);
      window.removeEventListener('contract-signing-changed', refresh);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [key, session, enabled]);

  return enabled && snapshot?.session === session ? snapshot.values : {};
}
