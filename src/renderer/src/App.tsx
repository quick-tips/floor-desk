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
import { api, useAnalyses, useJobs, useLibrary, useRobotTypes, useSettings } from './lib/hooks'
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

type NavItem = { page: Route['page']; label: string; icon: React.ReactNode }

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Workspace',
    items: [
      { page: 'logs', label: 'Log dumps', icon: <FolderTree size={16} strokeWidth={1.85} /> },
      { page: 'vos', label: 'VOS errors', icon: <History size={16} strokeWidth={1.85} /> },
      { page: 'picks', label: 'Quicktron picks', icon: <BarChart3 size={16} strokeWidth={1.85} /> },
      { page: 'analyses', label: 'Analyses', icon: <ScrollText size={16} strokeWidth={1.85} /> }
    ]
  },
  {
    label: 'Configure',
    items: [
      { page: 'skills', label: 'Skills', icon: <Sparkles size={16} strokeWidth={1.85} /> },
      { page: 'robots', label: 'Robot types', icon: <Bot size={16} strokeWidth={1.85} /> },
      { page: 'locations', label: 'Locations', icon: <MapPin size={16} strokeWidth={1.85} /> }
    ]
  }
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
  const isMac = api.platform === 'darwin'

  const nav = useMemo(
    () => ({
      route,
      go: setRoute,
      newAnalysis: (dumpId: string, prefill?: AnalysisPrefill) => setNewFor({ dumpId, prefill })
    }),
    [route]
  )

  const renderItem = (n: NavItem): React.JSX.Element => {
    const active = route.page === n.page
    return (
      <button
        key={n.page}
        onClick={() => setRoute({ page: n.page } as Route)}
        className={cx(
          'flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-[6.5px] text-[13px] transition-colors',
          active
            ? 'bg-brand-500/[0.12] font-medium text-brand-700 [&>svg]:text-brand-500'
            : 'text-gray-700 hover:bg-black/[0.045] hover:text-gray-900 [&>svg]:text-gray-500'
        )}
      >
        {n.icon}
        <span className="min-w-0 flex-1 truncate text-left">{n.label}</span>
        {n.page === 'analyses' && runningCount > 0 && (
          <span className="rounded-full bg-brand-500 px-1.5 py-[1px] text-[11px] font-semibold leading-tight text-white tabular-nums">
            {runningCount}
          </span>
        )}
        {n.page === 'robots' && newModels > 0 && (
          <span
            className="rounded-full bg-brand-500/15 px-1.5 py-[1px] text-[11px] font-semibold leading-tight text-brand-700 tabular-nums"
            title="Robot models in your dumps that no robot type matches"
          >
            {newModels} new
          </span>
        )}
        {n.page === 'logs' && busyJobs > 0 && (
          <span
            className="h-2 w-2 animate-pulse rounded-full bg-brand-500"
            title="Import running"
          />
        )}
      </button>
    )
  }

  return (
    <NavCtx.Provider value={nav}>
      <PromptProvider>
        <div className="flex h-full">
          <aside
            className={cx(
              'flex w-[224px] shrink-0 flex-col border-r border-black/[0.08]',
              isMac ? 'bg-sidebar/75 backdrop-blur-2xl' : 'bg-sidebar'
            )}
          >
            <div
              className={cx(
                'app-drag flex items-center gap-2.5 px-3.5 pb-3',
                isMac ? 'pt-10' : 'pt-4'
              )}
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-gradient-to-b from-[#ff8826] to-[#ec6800] text-white shadow-[0_1px_3px_rgba(236,104,0,0.34),inset_0_0.5px_0_rgba(255,255,255,0.35)]">
                <ScanSearch size={15} strokeWidth={2.2} />
              </span>
              <div className="min-w-0 truncate text-[13.5px] font-semibold tracking-[-0.015em] text-gray-900">
                Robot Log Analyzer
              </div>
            </div>

            <LocationSwitcher settings={settings} dumps={lib.dumps} />

            <nav className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2.5 pt-1 pb-3">
              {NAV_GROUPS.map((g) => (
                <div key={g.label} className="space-y-0.5">
                  <div className="px-2.5 pb-1 text-[11px] font-semibold tracking-[0.01em] text-gray-500/90">
                    {g.label}
                  </div>
                  {g.items.map(renderItem)}
                </div>
              ))}
            </nav>

            <div className="border-t border-black/[0.07] p-2.5">
              {renderItem({
                page: 'settings',
                label: 'Settings',
                icon: <SettingsIcon size={16} strokeWidth={1.85} />
              })}
            </div>
          </aside>

          <main className="min-w-0 flex-1 bg-white">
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
