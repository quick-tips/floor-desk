import { useState } from "react";

/** What a table is sorted by: a column, in its own order or the other way round. */
export interface Sort<K extends string> {
  key: K
  desc: boolean
}

function load<K extends string>(name: string, keys: readonly K[]): Sort<K> | null {
  try {
    const s = JSON.parse(localStorage.getItem(name) ?? 'null')
    return keys.includes(s?.key) && typeof s.desc === 'boolean' ? s : null
  } catch {
    return null // nothing saved, or storage unavailable
  }
}

/**
 * A table's sort, as it was chosen last time (kept in this computer's browser storage as `name`).
 * Sorting by the same column again flips the order; another column starts as `initial` does.
 */
export function useSort<K extends string>(
  name: string,
  keys: readonly K[],
  initial: Sort<K>
): [Sort<K>, (key: K) => void] {
  const [sort, setSort] = useState(() => load(name, keys) ?? initial)
  const sortBy = (key: K): void => {
    const next = { key, desc: sort.key === key ? !sort.desc : initial.desc }
    setSort(next)
    try {
      localStorage.setItem(name, JSON.stringify(next))
    } catch {
      // the sort just isn't remembered
    }
  }
  return [sort, sortBy]
}
