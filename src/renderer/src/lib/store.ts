import { useSyncExternalStore } from "react";

/**
 * State by key (a location, a download…), kept at module level: it outlives the page or dialog that
 * shows it, and is there again when that is opened again.
 */
export interface Store<T> {
  get: (key: string) => T
  set: (key: string, state: T) => void
  /** Changes some of an object's fields. */
  patch: (key: string, fields: Partial<T>) => void
  subscribe: (listener: () => void) => () => void
}

export function storeOf<T>(initial: T): Store<T> {
  const states = new Map<string, T>()
  const listeners = new Set<() => void>()
  const get = (key: string): T => states.get(key) ?? initial
  const set = (key: string, state: T): void => {
    states.set(key, state)
    listeners.forEach((l) => l())
  }
  return {
    get,
    set,
    patch: (key, fields) => set(key, { ...get(key), ...fields }),
    subscribe: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    }
  }
}

/** The state under `key`, kept up to date. */
export function useStored<T>(store: Store<T>, key: string): T {
  return useSyncExternalStore(store.subscribe, () => store.get(key))
}
