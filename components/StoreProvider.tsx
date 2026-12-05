'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Store = {
  done: Record<string, 1>;
  best: Record<string, { score: number; total: number }>;
  wrong: Record<string, 1>;
};

const KEY = 'oop-review-v1';
const EMPTY: Store = { done: {}, best: {}, wrong: {} };

type Ctx = { store: Store; ready: boolean; update: (fn: (s: Store) => Store) => void };
const StoreCtx = createContext<Ctx>({ store: EMPTY, ready: false, update: () => {} });

export function StoreProvider({ children }: { children: ReactNode }) {
  const [store, setStore] = useState<Store>(EMPTY);
  const [ready, setReady] = useState(false);

  // Progress lives in this browser only. Read it after mount so server and client markup match.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) setStore({ ...EMPTY, ...JSON.parse(raw) });
    } catch {
      /* storage unavailable: stay in memory */
    }
    setReady(true);
  }, []);

  const update = useCallback((fn: (s: Store) => Store) => {
    setStore((prev) => {
      const next = fn(prev);
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const value = useMemo(() => ({ store, ready, update }), [store, ready, update]);
  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}

export const useStore = () => useContext(StoreCtx);
