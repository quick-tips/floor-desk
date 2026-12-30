import { useCallback, useEffect, useRef, useState } from 'react'
import type { RlaEventChannel } from '../../../shared/api'
import type { PhoneLinkStatus } from '../../../shared/phone'
import {
  type AgentKind,
  type AgentModel,
  ALL_LOCATIONS,
  type AnalysisMeta,
  type Issue,
  type Job,
  type LibraryState,
  type Location,
  type RobotType,
  type Settings,
  type SkillInfo,
  type SkillSuggestion,
  type UpdateStatus,
  type VosAppPrompt
} from '../../../shared/types'
import { ipcError } from './format'

export const api = window.api

/** Fetch data over IPC and refetch whenever one of the given main-process events fires. */
function useIpcData<T>(
  fetcher: () => Promise<T>,
  channels: RlaEventChannel[],
  initial: T
): [T, () => void, boolean] {
  const [data, setData] = useState<T>(initial)
  const [loaded, setLoaded] = useState(false)
  const reload = useCallback(() => {
    void fetcher()
      .then((d) => {
        setData(d)
        setLoaded(true)
      })
      .catch(console.error)
  }, [fetcher])
  useEffect(() => {
    reload()
    const offs = channels.map((c) => api.on(c, reload))
    return () => offs.forEach((off) => off())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload, channels.join('|')])
  return [data, reload, loaded]
}

export function useLibrary(): [LibraryState, () => void] {
  const [d, r] = useIpcData(api.getLibrary, ['library:changed'], {
    dumps: [],
    hiddenCount: 0,
    scanning: false
  })
  return [d, r]
}

export function useRobotTypes(): [RobotType[], () => void] {
  const [d, r] = useIpcData(api.getRobotTypes, ['robotTypes:changed'], [] as RobotType[])
  return [d, r]
}

export function useSkill(): [SkillInfo | null, () => void, boolean] {
  return useIpcData<SkillInfo | null>(api.getSkill, ['skill:changed'], null)
}

/** Skill changes agents proposed, newest first. */
export function useSkillSuggestions(): SkillSuggestion[] {
  const [d] = useIpcData(
    api.listSkillSuggestions,
    ['skillSuggestions:changed'],
    [] as SkillSuggestion[]
  )
  return d
}

export function useAnalyses(): [AnalysisMeta[], () => void] {
  const [d, r] = useIpcData(api.listAnalyses, ['analyses:changed'], [] as AnalysisMeta[])
  return [d, r]
}

export function useIssues(): [Issue[], boolean] {
  const [d, , loaded] = useIpcData(api.listIssues, ['issues:changed'], [] as Issue[])
  return [d, loaded]
}

export function useJobs(): Job[] {
  const [d] = useIpcData(api.getJobs, ['jobs:changed'], [] as Job[])
  return d
}

export function useSettings(): Settings | null {
  const [d] = useIpcData<Settings | null>(api.getSettings, ['settings:changed'], null)
  return d
}

/** What to offer since the installed VOS app signed in to another VOS server, or null. */
export function useVosAppPrompt(): VosAppPrompt | null {
  const [d] = useIpcData<VosAppPrompt | null>(
    api.vosAppPrompt,
    ['vosApp:prompt', 'settings:changed'],
    null
  )
  return d
}

/** Where the app's own update stands; null until known. */
export function useUpdateStatus(): UpdateStatus | null {
  const [d] = useIpcData<UpdateStatus | null>(api.updateStatus, ['update:changed'], null)
  return d
}

/** The phone link: on or off, where it listens and the paired phones; null until known. */
export function usePhoneLinkStatus(): PhoneLinkStatus | null {
  const [d] = useIpcData<PhoneLinkStatus | null>(
    api.phoneLinkStatus,
    ['phone:changed', 'settings:changed'],
    null
  )
  return d
}

/** The selected concrete location, or null while "All locations" is active (or before load). */
export function activeLocationOf(s: Settings | null): Location | null {
  if (!s || s.activeLocationId === ALL_LOCATIONS) return null
  return s.locations.find((l) => l.id === s.activeLocationId) ?? s.locations[0] ?? null
}

/** Find a location by id, falling back to the first configured location if needed. */
export function locationById(s: Settings | null, id: string | undefined): Location | null {
  if (!s) return null
  if (id) {
    const found = s.locations.find((l) => l.id === id)
    if (found) return found
  }
  return s.locations[0] ?? null
}

/**
 * Calls `tick` every `seconds` (0 = never) while the app window is shown. A call that comes due
 * while the window is minimized or hidden is made as soon as it is shown again.
 */
export function useAutoRefresh(seconds: number, tick: () => void): void {
  const latest = useRef(tick)
  useEffect(() => {
    latest.current = tick
  })
  useEffect(() => {
    if (!(seconds > 0)) return
    let missed = false
    const id = setInterval(() => {
      if (document.hidden) missed = true
      else latest.current()
    }, seconds * 1000)
    const onVisibility = (): void => {
      if (document.hidden || !missed) return
      missed = false
      latest.current()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [seconds])
}

export interface AgentModels {
  models: AgentModel[]
  loading: boolean
  error?: string
  refresh: () => void
}

/**
 * An agent's models with the efforts each takes, loaded while `enabled` is true (the main process
 * caches them for 10 minutes; refresh asks the agent again).
 */
export function useAgentModels(agent: AgentKind, enabled: boolean): AgentModels {
  // bumped by refresh(); the result remembers which agent and request it answers
  const [request, setRequest] = useState(0)
  const [result, setResult] = useState<{
    agent: AgentKind
    request: number
    models: AgentModel[]
    error?: string
  } | null>(null)
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    api
      .agentModels(agent, request > 0)
      .then((r) => !cancelled && setResult({ agent, request, ...r }))
      .catch(
        (e) =>
          !cancelled &&
          setResult({
            agent,
            request,
            models: [],
            error: ipcError(e)
          })
      )
    return () => {
      cancelled = true
    }
  }, [agent, enabled, request])
  const current = result?.agent === agent ? result : null
  return {
    models: current?.models ?? [],
    loading: enabled && current?.request !== request,
    error: current?.error,
    refresh: () => setRequest((n) => n + 1)
  }
}
