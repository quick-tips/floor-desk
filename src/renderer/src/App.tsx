import { useMemo, useState } from 'react'
import {
  BarChart3,
  Bot,
  FolderTree,
  History,
  MapPin,
  ScanSearch,
  ScrollText,
  Settings as SettingsIcon,
  Sparkles
} from 'lucide-react'
import { PromptProvider } from './components/ui'
import LocationSwitcher from './components/LocationSwitcher'
import { cx } from './lib/cls'
import { AnalysisPrefill, NavCtx, Route } from './lib/nav'
import { useAnalyses, useJobs, useLibrary, useRobotTypes, useSettings } from './lib/hooks'
import { unmatchedModels } from './lib/robot'
import LogsPage from './pages/LogsPage'
import AnalysesPage from './pages/AnalysesPage'
import SkillsPage from './pages/SkillsPage'
import RobotTypesPage from './pages/RobotTypesPage'
import LocationsPage from './pages/LocationsPage'
import SettingsPage from './pages/SettingsPage'
import NewAnalysisModal from './pages/NewAnalysisModal'
import VosErrorsPage from './pages/VosErrorsPage'
import PicksPage from './pages/PicksPage'

const NAV: { page: Route['page']; label: string; icon: React.ReactNode }[] = [
  { page: 'logs', label: 'Log dumps', icon: <FolderTree size={18} /> },
  { page: 'vos', label: 'VOS errors', icon: <History size={18} /> },
  { page: 'picks', label: 'Quicktron picks', icon: <BarChart3 size={18} /> },
  { page: 'analyses', label: 'Analyses', icon: <ScrollText size={18} /> },
  { page: 'skills', label: 'Skills', icon: <Sparkles size={18} /> },
  { page: 'robots', label: 'Robot types', icon: <Bot size={18} /> },
  { page: 'locations', label: 'Locations', icon: <MapPin size={18} /> },
  { page: 'settings', label: 'Settings', icon: <SettingsIcon size={18} /> }
]

function App(): React.JSX.Element {
  const [route, setRoute] = useState<Route>({ page: 'logs' })
  const [newFor, setNewFor] = useState<{ dumpId: string; prefill?: AnalysisPrefill } | null>(null)
  const settings = useSettings()
  const [analyses] = useAnalyses()
  const jobs = useJobs()
  const runningCount = analyses.filter((a) => a.status === 'running').length
  const busyJobs = jobs.filter((j) => j.status === 'running').length
  const [lib] = useLibrary()
  const [types] = useRobotTypes()
  const newModels = unmatchedModels(lib.dumps, types).length
  const activeLocId = settings?.activeLocationId ?? ''

  const nav = useMemo(
    () => ({
      route,
      go: setRoute,
      newAnalysis: (dumpId: string, prefill?: AnalysisPrefill) => setNewFor({ dumpId, prefill })
    }),
    [route]
  )

  return (
    <NavCtx.Provider value={nav}>
      <PromptProvider>
        <div className="flex h-full">
          <aside className="flex w-52 shrink-0 flex-col bg-chrome">
            <div className="flex items-center gap-2.5 px-4 pb-3 pt-5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-brand-500 text-white">
                <ScanSearch size={17} />
              </span>
              <div className="text-sm font-semibold tracking-tight text-white">
                Robot Log Analyzer
              </div>
            </div>
            <LocationSwitcher settings={settings} dumps={lib.dumps} />
            <nav className="flex-1 space-y-0.5 px-2">
              {NAV.map((n) => (
                <button
                  key={n.page}
                  onClick={() => setRoute({ page: n.page } as Route)}
                  className={cx(
                    'flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors',
                    route.page === n.page
                      ? 'bg-white/10 text-white shadow-[inset_3px_0_0_var(--color-brand-500)] [&>svg]:text-brand-400'
                      : 'text-white/65 hover:bg-white/5 hover:text-white'
                  )}
                >
                  {n.icon}
                  <span className="flex-1 text-left">{n.label}</span>
                  {n.page === 'analyses' && runningCount > 0 && (
                    <span className="rounded-full bg-brand-500 px-1.5 text-[11px] font-semibold text-white">
                      {runningCount}
                    </span>
                  )}
                  {n.page === 'robots' && newModels > 0 && (
                    <span
                      className="rounded-full bg-amber-400 px-1.5 text-[11px] font-semibold text-gray-950"
                      title="Robot models in your dumps that no robot type matches"
                    >
                      {newModels} new
                    </span>
                  )}
                  {n.page === 'logs' && busyJobs > 0 && (
                    <span
                      className="h-2 w-2 animate-pulse rounded-full bg-amber-400"
                      title="Import running"
                    />
                  )}
                </button>
              ))}
            </nav>
          </aside>
          <main className="min-w-0 flex-1">
            {route.page === 'logs' && <LogsPage dumpId={route.dumpId} />}
            {route.page === 'vos' && (
              <VosErrorsPage
                key={`${activeLocId}|${route.robot?.vin ?? ''}|${route.at ?? ''}`}
                robot={route.robot}
                at={route.at}
              />
            )}
            {route.page === 'picks' && <PicksPage key={activeLocId} />}
            {route.page === 'analyses' && <AnalysesPage analysisId={route.analysisId} />}
            {route.page === 'skills' && <SkillsPage skillId={route.skillId} />}
            {route.page === 'robots' && (
              <RobotTypesPage typeId={route.typeId} prefill={route.prefill} />
            )}
            {route.page === 'locations' && <LocationsPage locationId={route.locationId} />}
            {route.page === 'settings' && <SettingsPage />}
          </main>
        </div>
        {newFor && (
          <NewAnalysisModal
            dumpId={newFor.dumpId}
            prefill={newFor.prefill}
            onClose={() => setNewFor(null)}
            onCreated={(id) => {
              setNewFor(null)
              setRoute({ page: 'analyses', analysisId: id })
            }}
          />
        )}
      </PromptProvider>
    </NavCtx.Provider>
  )
}

export default App
