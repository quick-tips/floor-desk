import { createContext, useContext } from 'react'
import type { RobotType } from '../../../shared/types'

export type Route =
  | { page: 'logs'; dumpId?: string }
  | { page: 'analyses'; analysisId?: string }
  | { page: 'skills'; skillId?: string }
  | { page: 'robots'; typeId?: string; prefill?: Partial<RobotType> }
  | { page: 'settings' }

export interface Nav {
  route: Route
  go: (r: Route) => void
  /** Open the "new analysis" dialog for a dump. */
  newAnalysis: (dumpId: string) => void
}

export const NavCtx = createContext<Nav>({
  route: { page: 'logs' },
  go: () => undefined,
  newAnalysis: () => undefined
})

export function useNav(): Nav {
  return useContext(NavCtx)
}
