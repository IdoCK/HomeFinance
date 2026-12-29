import { createContext, useContext, useEffect, useState } from 'react';

// Keep filters and navigation in this app window only. No ledger searches on disk.
export const ViewState = createContext<Map<string,unknown> | null>(null);

export function useViewState<T>(key: string, initial: T | (() => T)) {
  const store = useContext(ViewState);
  const [state, set] = useState(() => ({
    key, value: store?.has(key) ? store.get(key) as T :
      typeof initial === 'function' ? (initial as () => T)() : initial
  }));
  if (key !== state.key) set({
    key, value: store?.has(key) ? store.get(key) as T :
      typeof initial === 'function' ? (initial as () => T)() : initial
  });
  useEffect(() => { store?.set(key, state.value); },[key,state.value,store]);
  return [state.value, (next:T | ((old:T)=>T)) => set(prev => ({
    key, value: typeof next === 'function' ? (next as (old:T)=>T)(prev.value) : next
  }))] as const;
}
