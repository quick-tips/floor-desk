import { useCallback, useEffect, useState } from 'react'
import type { RlaEventChannel } from '../../../shared/api'
import type {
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
