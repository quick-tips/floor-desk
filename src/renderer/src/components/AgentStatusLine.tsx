import { Fragment } from "react";
import type { AgentStatus } from "../../../shared/types";
import { cx } from "../lib/cls";
import { resetLabel } from "../lib/format";
import { t } from "../lib/i18n";

/** An agent as its last check found it: version, sign-in, and how much of each plan limit is used. */
export function AgentStatusLine({
  status,
  checking
}: {
  status: AgentStatus | null
  checking: boolean
}): React.JSX.Element {
  if (!status) {
    return (
      <div className="text-[12px] text-gray-400">
        {checking ? t('Checking…') : t('Not checked.')}
      </div>
    )
  }
  return (
    <div className="space-y-2 rounded-[9px] bg-canvas/75 p-3 text-[12px] text-gray-600">
      <div className="flex items-baseline gap-2">
        <span
          className={cx(
            'inline-block h-2 w-2 shrink-0 rounded-full',
            status.ready ? 'bg-emerald-500' : 'bg-amber-500'
          )}
        />
        <span>
          <strong className="font-semibold text-gray-900">
            {status.version ? `${status.name} ${status.version}` : status.name}
          </strong>
          {' — '}
          {status.detail}
          {checking && <span className="text-gray-400"> · {t('checking again…')}</span>}
        </span>
      </div>
      {status.usage.length > 0 && (
        <div className="grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto_minmax(0,7rem)] items-center gap-x-3 gap-y-1.5 pl-4">
          {status.usage.map((u) => (
            <Fragment key={u.label}>
              <span className="truncate text-gray-700">{u.label}</span>
              <span className="h-1.5 overflow-hidden rounded-full bg-black/[0.08]">
                <span
                  className={cx(
                    'block h-full rounded-full transition-all',
                    u.percentUsed >= 90
                      ? 'bg-red-500'
                      : u.percentUsed >= 70
                        ? 'bg-amber-500'
                        : 'bg-brand-500'
                  )}
                  style={{ width: `${Math.min(100, u.percentUsed)}%` }}
                />
              </span>
              <span className="font-medium text-gray-700 tabular-nums">
                {t('{percent}% used', { percent: u.percentUsed })}
              </span>
              <span className="truncate text-gray-400">
                {u.resetsAt ? t('resets {when}', { when: resetLabel(u.resetsAt) }) : ''}
              </span>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  )
}
