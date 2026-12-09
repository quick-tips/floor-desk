import { createContext, useContext } from 'react'
import type { RobotType, VosRobot } from '../../../shared/types'

export type Route =
  | { page: 'logs'; dumpId?: string }
  | { page: 'vos'; robot?: VosRobot; at?: string }
  | { page: 'picks' }
  | { page: 'wes' }
  | { page: 'analyses'; analysisId?: string }
  | { page: 'skill' }
  | { page: 'robots'; typeId?: string; prefill?: Partial<RobotType> }
  | { page: 'locations'; locationId?: string }
  | { page: 'tools'; tool: ToolId }
  | { page: 'settings' }

/** The pages of the sidebar's Tools section. */
export type ToolId = 'timezones'

/** Values to pre-fill in the "new analysis" dialog. */
export interface AnalysisPrefill {
  template?: 'root' | 'fault' | 'health' | 'custom'
  faultCodes?: string
  incidentTime?: string
}

export interface Nav {
  route: Route
  go: (r: Route) => void
  /** Open the "new analysis" dialog for a dump. */
  newAnalysis: (dumpId: string, prefill?: AnalysisPrefill) => void
}

export const NavCtx = createContext<Nav>({
  route: { page: 'logs' },
  go: () => undefined,
  newAnalysis: () => undefined
})

export function useNav(): Nav {
  return useContext(NavCtx)
}
