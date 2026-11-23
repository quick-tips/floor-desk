import { useCallback, useEffect, useState } from 'react'
import type { RlaEventChannel } from '../../../shared/api'
import type {
  AgentModel,
  AnalysisMeta,
  Job,
  LibraryState,
  RobotType,
  Settings,
  SkillSummary
} from '../../../shared/types'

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

export function useSkills(): [SkillSummary[], () => void] {
  const [d, r] = useIpcData(api.listSkills, ['skills:changed'], [] as SkillSummary[])
  return [d, r]
}

export function useAnalyses(): [AnalysisMeta[], () => void] {
  const [d, r] = useIpcData(api.listAnalyses, ['analyses:changed'], [] as AnalysisMeta[])
  return [d, r]
}

export function useJobs(): Job[] {
  const [d] = useIpcData(api.getJobs, ['jobs:changed'], [] as Job[])
  return d
}

export function useSettings(): Settings | null {
  const [d] = useIpcData<Settings | null>(api.getSettings, [], null)
  return d
}

export interface AgyModels {
  models: AgentModel[]
  loading: boolean
  error?: string
  refresh: () => void
}

/** Models from `agy models`, loaded while `enabled` is true (the main process caches them). */
export function useAgyModels(enabled: boolean): AgyModels {
  // bumped by refresh(); the result remembers which request it answers
  const [request, setRequest] = useState(0)
  const [result, setResult] = useState<{
    request: number
    models: AgentModel[]
    error?: string
  } | null>(null)
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    api
      .agyModels(request > 0)
      .then((r) => !cancelled && setResult({ request, ...r }))
      .catch(
        (e) =>
          !cancelled &&
          setResult({ request, models: [], error: e instanceof Error ? e.message : String(e) })
      )
    return () => {
      cancelled = true
    }
  }, [enabled, request])
  return {
    models: result?.models ?? [],
    loading: enabled && result?.request !== request,
    error: result?.error,
    refresh: () => setRequest((n) => n + 1)
  }
}
