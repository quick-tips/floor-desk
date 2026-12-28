import { cx, inputSmall } from '../lib/cls'
import { api } from '../lib/hooks'
import type { RobotFilter, RobotPick } from '../lib/robotFilter'
import { t, tp } from '../lib/i18n'

const selectCls = cx(inputSmall, 'max-w-40')

/**
 * The robot filters of a filter row: bot kinds (e.g. M5, C56; buttons for a few, else a list),
 * category, subcategory and robot. Each one offers what the ones before it leave.
 */
export default function RobotFilters({
  filter: f,
  pick,
  onPick
}: {
  /** robotFilter() of the robots and `pick`. */
  filter: RobotFilter
  pick: RobotPick
  onPick: (pick: RobotPick) => void
}): React.JSX.Element {
  /** Any other pick goes back to all of the robots it leaves. */
  const set = (patch: Partial<RobotPick>): void => onPick({ ...pick, id: '', ...patch })

  const pickKind = (k: string, several: boolean): void => {
    const on = f.kinds.includes(k)
    if (!k) set({ kinds: [] })
    else if (several) set({ kinds: on ? f.kinds.filter((x) => x !== k) : [...f.kinds, k] })
    else set({ kinds: on && f.kinds.length === 1 ? [] : [k] })
  }

  return (
    <>
      {f.allKinds.length > 0 &&
        (f.allKinds.length <= 6 ? (
          <div
            className="inline-flex items-center rounded-[8px] bg-black/[0.06] p-[2px]"
            role="group"
            aria-label={t('Bot kind')}
          >
            <button
              type="button"
              onClick={() => pickKind('', false)}
              className={cx(
                'rounded-[6px] px-2 py-0.5 text-[11.5px] font-medium transition-[background-color,color,box-shadow]',
                f.kinds.length === 0
                  ? 'bg-white text-gray-900 shadow-[0_1px_2px_rgba(0,0,0,0.10),0_0_0_0.5px_rgba(0,0,0,0.05)]'
                  : 'text-gray-600 hover:text-gray-900'
              )}
            >
              {t('All kinds')}
            </button>
            {f.allKinds.map(({ kind: k, count: n }) => {
              const on = f.kinds.includes(k)
              return (
                <button
                  key={k}
                  type="button"
                  title={tp(
                    n,
                    '{kind} ({n} robot) — {click} to pick several',
                    '{kind} ({n} robots) — {click} to pick several',
                    { kind: k, click: api.platform === 'darwin' ? t('⌘-click') : t('Ctrl-click') }
                  )}
                  onClick={(e) => pickKind(k, e.ctrlKey || e.metaKey)}
                  className={cx(
                    'flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-[11.5px] font-medium tabular-nums transition-[background-color,color,box-shadow]',
                    on
                      ? 'bg-white text-brand-700 shadow-[0_1px_2px_rgba(0,0,0,0.10),0_0_0_0.5px_rgba(0,0,0,0.05)]'
                      : 'text-gray-600 hover:text-gray-900'
                  )}
                >
                  <span className="font-mono">{k}</span>
                  <span className={on ? 'text-brand-500' : 'text-gray-400'}>{n}</span>
                </button>
              )
            })}
          </div>
        ) : (
          <select
            className={selectCls}
            value={f.kinds[0] ?? ''}
            title={t('Bot kind')}
            onChange={(e) => pickKind(e.target.value, false)}
          >
            <option value="">{t('All kinds')}</option>
            {f.allKinds.map(({ kind, count }) => (
              <option key={kind} value={kind}>
                {kind} ({count})
              </option>
            ))}
          </select>
        ))}
      <select
        className={selectCls}
        value={f.type}
        title={t('Robot primary category')}
        onChange={(e) => set({ type: e.target.value, subType: '' })}
      >
        <option value="">{t('All categories')}</option>
        {f.types.map((x) => (
          <option key={x} value={x}>
            {x}
          </option>
        ))}
      </select>
      <select
        className={selectCls}
        value={f.subType}
        title={t('Robot secondary category')}
        onChange={(e) => set({ subType: e.target.value })}
      >
        <option value="">{t('All subcategories')}</option>
        {f.subTypes.map((x) => (
          <option key={x} value={x}>
            {x}
          </option>
        ))}
      </select>
      <select
        className={cx(inputSmall, 'max-w-52')}
        value={f.id}
        title={t('Robot')}
        onChange={(e) => set({ id: e.target.value })}
      >
        <option value="">
          {f.narrowed ? t('All robots ({n})', { n: f.matching.length }) : t('All robots')}
        </option>
        {f.matching.map((r) => (
          <option key={r.id} value={r.id}>
            {r.code && r.ip ? `${r.code} (${r.ip})` : r.code || r.ip || r.id}
          </option>
        ))}
      </select>
    </>
  )
}
