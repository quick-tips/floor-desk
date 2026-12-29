import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { cx } from "../lib/cls";
import type { Sort } from "../lib/useSort";

/** A column header that sorts its table: click to sort by it, again to flip the order. */
export function SortHeader<K extends string>({
  label,
  title,
  k,
  sort,
  onSort,
  className
}: {
  label: string
  /** Says how the table is sorted, and what a click does. */
  title: string
  k: K
  sort: Sort<K>
  onSort: (k: K) => void
  className?: string
}): React.JSX.Element {
  const active = sort.key === k
  const Icon = !active ? ArrowUpDown : sort.desc ? ArrowDown : ArrowUp
  return (
    <th
      className={cx('px-2.5 py-2 font-semibold', className)}
      aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}
    >
      <button
        className={cx(
          'inline-flex items-center gap-1 transition-colors hover:text-gray-900',
          active && 'text-gray-900'
        )}
        title={title}
        onClick={() => onSort(k)}
      >
        {label}
        <Icon size={11} className={active ? 'text-brand-600' : 'opacity-40'} />
      </button>
    </th>
  )
}
