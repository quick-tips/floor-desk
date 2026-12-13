import { createElement, Fragment, type ReactNode } from 'react'
import { t } from '../../../shared/i18n'

export { dateLocale, getLanguage, t, tc, tl, tp } from '../../../shared/i18n'

/**
 * t() with elements for its {name}s, for text with links or bold words in it:
 * tj('Run {cmd} first', { cmd: <code>agy</code> }).
 */
export function tj(text: string, parts: Record<string, ReactNode>): ReactNode {
  const out: ReactNode[] = []
  const re = /\{(\w+)\}/g
  const s = t(text)
  let last = 0
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (!(m[1] in parts)) continue
    if (m.index > last) out.push(s.slice(last, m.index))
    out.push(parts[m[1]])
    last = m.index + m[0].length
  }
  if (last < s.length) out.push(s.slice(last))
  return createElement(Fragment, null, ...out)
}
