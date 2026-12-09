import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FolderOpen,
  Loader2,
  MapPin,
  Plus,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle
} from 'lucide-react'
import {
  DEFAULT_PICKS_DAYS_OFF,
  type Dump,
  type Location,
  picksServerOf,
  type PicksSource,
  type PicksTestResult,
  type Settings,
  type VosStatus,
  type VosTestResult,
  type WesDbStatus,
  type WesDbTestResult
} from '../../../shared/types'
import { Badge, Button, Empty, Field, SegmentedControl, SettingsCard } from '../components/ui'
import { cx, inputBase, inputCls } from '../lib/cls'
import { api, useAnalyses, useLibrary, useSettings } from '../lib/hooks'
import { useNav } from '../lib/nav'
import {
  clockCheck,
  hoursText,
  isTimeZone,
  latestPerRobot,
  siteClocks,
  zoneOffsetMin,
  zoneSeasons
} from '../../../shared/timezone'
import { utcOffsetLabel } from '../../../shared/vos'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** IANA time zone names, suggested in the site time zone field. */
const TIME_ZONES = Intl.supportedValuesOf('timeZone')
/** This computer's time zone. */
const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone

function blankLocation(): Location {
  return {
    id: '',
    name: 'New location',
    libraryDir: '',
    vosServer: '',
    vosProtocol: 'https',
    vosUser: '',
    vosCertFingerprint: '',
    picksSource: 'dashboard',
    picksServer: '',
    centralServer: '',
    wesDbServer: '',
    wesDbUser: '',
    picksDaysOff: [...DEFAULT_PICKS_DAYS_OFF],
    // Most sites are set up from where they are, so start from this computer's time zone. Change it
    // for a remote site; saved locations are never touched.
    timeZone: HERE && isTimeZone(HERE) ? HERE : '',
    notes: ''
  }
}

export default function LocationsPage({ locationId }: { locationId?: string }): React.JSX.Element {
  const settings = useSettings()
  const [lib] = useLibrary()
  const [analyses] = useAnalyses()
  const { go } = useNav()

  const dumpCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const d of lib.dumps) m.set(d.locationId, (m.get(d.locationId) ?? 0) + 1)
    return m
  }, [lib.dumps])

  const analysisCounts = useMemo(() => {
    const dumpLoc = new Map(lib.dumps.map((d) => [d.id, d.locationId]))
    const m = new Map<string, number>()
    for (const a of analyses) {
      const id = a.locationId ?? dumpLoc.get(a.dumpId)
      if (id) m.set(id, (m.get(id) ?? 0) + 1)
    }
    return m
  }, [analyses, lib.dumps])

  const isNew = locationId === 'new'
  const locations = settings?.locations ?? []
  const selected = isNew
    ? undefined
    : (locations.find((l) => l.id === locationId) ??
      locations.find((l) => l.id === settings?.activeLocationId) ??
      locations[0])
  const fresh = useMemo(() => (isNew ? blankLocation() : null), [isNew])
  const draft = isNew ? fresh : (selected ?? null)

  if (!settings) return <div className="p-6 text-[13px] text-gray-500">Loading…</div>

  return (
    <div className="flex h-full bg-canvas">
      <section className="flex w-72 shrink-0 flex-col border-r border-black/[0.08] bg-canvas">
        <header className="app-drag space-y-2.5 border-b border-black/[0.07] bg-canvas/90 px-3.5 py-3 backdrop-blur-xl">
          <h1 className="text-[15px] font-semibold tracking-[-0.015em] text-gray-900">Locations</h1>
          <Button
            size="sm"
            variant="primary"
            icon={<Plus size={13} />}
            onClick={() => go({ page: 'locations', locationId: 'new' })}
          >
            New location
          </Button>
        </header>
        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
          {locations.map((loc) => {
            const isActive = settings.activeLocationId === loc.id
            const count = dumpCounts.get(loc.id) ?? 0
            const isSelected = selected?.id === loc.id && !isNew
            return (
              <button
                key={loc.id}
                onClick={() => go({ page: 'locations', locationId: loc.id })}
                className={cx(
                  'block w-full rounded-[9px] px-3 py-2.5 text-left transition-colors',
                  isSelected
                    ? 'bg-brand-500/[0.12] shadow-[inset_0_0_0_0.5px_rgba(245,108,0,0.18)]'
                    : 'hover:bg-black/[0.045]'
                )}
              >
                <div className="flex items-center gap-2">
                  <MapPin
                    size={13}
                    className={cx(
                      'shrink-0',
                      isActive || isSelected ? 'text-brand-500' : 'text-gray-400'
                    )}
                  />
                  <span
                    className={cx(
                      'min-w-0 flex-1 truncate text-[13px]',
                      isSelected ? 'font-semibold text-brand-900' : 'font-medium text-gray-900'
                    )}
                  >
                    {loc.name}
                  </span>
                  {isActive && <Badge color="#f56c00">Active</Badge>}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 pl-5 text-[11.5px] text-gray-500 tabular-nums">
                  <span>
                    {count} dump{count === 1 ? '' : 's'}
                  </span>
                  <span>·</span>
                  <span className="truncate font-mono text-[11px] text-gray-400">
                    {loc.vosServer.trim() || 'No VOS'}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      </section>
      <section className="min-w-0 flex-1 overflow-y-auto bg-canvas">
        {draft ? (
          <LocationEditor
            key={isNew ? 'new' : draft.id}
            initial={draft}
            settings={settings}
            dumps={draft.id ? lib.dumps.filter((d) => d.locationId === draft.id) : []}
            dumpCount={draft.id ? (dumpCounts.get(draft.id) ?? 0) : 0}
            analysisCount={draft.id ? (analysisCounts.get(draft.id) ?? 0) : 0}
            onSaved={(id) => go({ page: 'locations', locationId: id })}
            onDeleted={() => go({ page: 'locations' })}
          />
        ) : (
          <Empty icon={<MapPin size={30} strokeWidth={1.6} />} title="No locations">
            Create a location for each warehouse or site with its own VOS server, Picks dashboard,
            library folder and agent notes.
          </Empty>
        )}
      </section>
    </div>
  )
}

function LocationEditor({
  initial,
  settings,
  dumps,
  dumpCount,
  analysisCount,
  onSaved,
  onDeleted
}: {
  initial: Location
  settings: Settings
  /** This location's dumps, for its robots' time zones. */
  dumps: Dump[]
  dumpCount: number
  analysisCount: number
  onSaved: (id: string) => void
  onDeleted: () => void
}): React.JSX.Element {
  const [loc, setLoc] = useState<Location>(initial)
  const [savedSnapshot, setSavedSnapshot] = useState<Location>(initial)
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const [vosPassword, setVosPassword] = useState('')
  const [vosStatus, setVosStatus] = useState<VosStatus | null>(() =>
    initial.id ? null : { configured: false, hasPassword: false }
  )
  const [vosTest, setVosTest] = useState<VosTestResult | null>(null)
  const [vosTesting, setVosTesting] = useState(false)
  const [picksTest, setPicksTest] = useState<PicksTestResult | null>(null)
  const [picksTesting, setPicksTesting] = useState(false)
  const [wesPassword, setWesPassword] = useState('')
  const [wesStatus, setWesStatus] = useState<WesDbStatus | null>(() =>
    initial.id ? null : { configured: false, hasPassword: false }
  )
  const [wesTest, setWesTest] = useState<WesDbTestResult | null>(null)
  const [wesTesting, setWesTesting] = useState(false)

  useEffect(() => {
    if (!loc.id) return
    let live = true
    void api.vosStatus(loc.id).then((st) => {
      if (live) setVosStatus(st)
    })
    void api.wesDbStatus(loc.id).then((st) => {
      if (live) setWesStatus(st)
    })
    return () => {
      live = false
    }
  }, [loc.id])

  const set = <K extends keyof Location>(k: K, v: Location[K]): void => setLoc({ ...loc, [k]: v })
  const dirty =
    JSON.stringify(loc) !== JSON.stringify(savedSnapshot) || !!vosPassword || !!wesPassword
  const isActive = !!loc.id && settings.activeLocationId === loc.id
  const canDelete = !!loc.id && settings.locations.length > 1

  const testVos = async (fingerprint = loc.vosCertFingerprint): Promise<void> => {
    setVosTesting(true)
    setVosTest(null)
    try {
      setVosTest(
        await api.vosTest({
          locationId: loc.id,
          server: loc.vosServer,
          protocol: loc.vosProtocol,
          user: loc.vosUser,
          password: vosPassword,
          fingerprint
        })
      )
    } catch (e) {
      setVosTest({ ok: false, message: e instanceof Error ? e.message : String(e) })
    } finally {
      setVosTesting(false)
    }
  }

  const save = async (): Promise<void> => {
    setError('')
    if (loc.timeZone.trim() && !isTimeZone(loc.timeZone)) {
      setError(`"${loc.timeZone.trim()}" is not a time zone name`)
      return
    }
    try {
      const { location: saved } = await api.saveLocation(loc)
      setLoc(saved)
      setSavedSnapshot(saved)
      let note = 'Saved'
      if (vosPassword) {
        try {
          await api.vosSetPassword(saved.id, vosPassword)
          setVosPassword('')
          setVosStatus(await api.vosStatus(saved.id))
        } catch (e) {
          note = `Saved, but not the VOS password: ${e instanceof Error ? e.message : String(e)}`
        }
      }
      if (wesPassword) {
        try {
          await api.wesDbSetPassword(saved.id, wesPassword)
          setWesPassword('')
          setWesStatus(await api.wesDbStatus(saved.id))
        } catch (e) {
          note = `Saved, but not the database password: ${e instanceof Error ? e.message : String(e)}`
        }
      }
      setMsg(note)
      setTimeout(() => setMsg(''), 4000)
      if (!initial.id) onSaved(saved.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const handleDelete = async (): Promise<void> => {
    if (!canDelete) return
    const fallback = settings.locations.find((l) => l.id !== loc.id)
    const detail = [
      'Files on disk are not deleted.',
      dumpCount > 0 &&
        `${dumpCount} dump${dumpCount === 1 ? '' : 's'} in this location's library folder will no longer be listed in the app (linked dumps move to "${fallback?.name ?? 'Default'}").`,
      analysisCount > 0 &&
        `${analysisCount} existing analys${analysisCount === 1 ? 'is' : 'es'} will be moved to "${fallback?.name ?? 'Default'}".`
    ]
      .filter(Boolean)
      .join(' ')
    const ok = await api.confirm(`Delete location "${loc.name}"?`, detail, 'Delete')
    if (!ok) return
    await api.deleteLocation(loc.id)
    onDeleted()
  }

  return (
    <div className="flex min-h-full flex-col">
      <header className="app-drag sticky top-0 z-10 flex min-h-[56px] flex-wrap items-center gap-2.5 border-b border-black/[0.08] bg-canvas/85 px-6 py-2.5 backdrop-blur-xl">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-brand-500/[0.12] text-brand-600">
          <MapPin size={16} />
        </span>
        <input
          className={cx(inputCls, 'min-w-44 flex-1 text-[15px] font-semibold')}
          value={loc.name}
          onChange={(e) => set('name', e.target.value)}
          placeholder="Location name (e.g. Dallas, Warehouse B)"
        />
        {msg && <span className="text-[12.5px] font-medium text-emerald-600">{msg}</span>}
        {error && <span className="text-[12.5px] font-medium text-red-600">{error}</span>}
        {loc.id && !isActive && (
          <Button
            size="sm"
            icon={<Check size={13} />}
            onClick={() => void api.setActiveLocation(loc.id)}
            title="Switch the app to this location"
          >
            Use this location
          </Button>
        )}
        <Button
          size="sm"
          variant="primary"
          icon={<Save size={13} />}
          disabled={!dirty && !!loc.id}
          onClick={() => void save()}
        >
          Save
        </Button>
        {canDelete && (
          <Button
            size="sm"
            variant="danger"
            icon={<Trash2 size={13} />}
            title="Delete this location"
            onClick={() => void handleDelete()}
          />
        )}
      </header>

      <div className="mx-auto w-full max-w-3xl space-y-6 p-6">
        <SettingsCard title="Log library">
          <div className="p-4">
            <Field
              label="Library folder"
              hint={
                loc.id
                  ? 'Where dumps added for this location are copied, and archives are extracted.'
                  : 'Where dumps added for this location are copied, and archives are extracted. Leave empty to create a dedicated folder inside the app data directory.'
              }
            >
              <div className="flex gap-2">
                <input
                  className={cx(inputCls, 'font-mono text-[12px]')}
                  placeholder={loc.id ? '' : 'Automatic dedicated folder on Save'}
                  value={loc.libraryDir}
                  onChange={(e) => set('libraryDir', e.target.value)}
                />
                <Button
                  onClick={async () => {
                    const p = await api.pickFolder(
                      `Choose library folder for ${loc.name || 'location'}`
                    )
                    if (p) set('libraryDir', p)
                  }}
                >
                  Browse
                </Button>
                {loc.libraryDir.trim() && (
                  <Button
                    variant="ghost"
                    icon={<FolderOpen size={14} />}
                    onClick={() => api.openPath(loc.libraryDir)}
                  />
                )}
              </div>
            </Field>
          </div>
        </SettingsCard>

        <SettingsCard
          title="Time zone"
          description="The site's local time. Each dump's robot clock is checked against it at the time the robot collected its logs: the Log dumps list flags robots on another time, and the agent is told about them."
        >
          <div className="space-y-4 p-4">
            <Field label="Site time zone" group hint={<ZoneHint zone={loc.timeZone} />}>
              <div className="flex gap-2">
                <input
                  className={cx(inputCls, 'font-mono')}
                  list="site-time-zones"
                  placeholder="e.g. America/New_York"
                  value={loc.timeZone}
                  onChange={(e) => set('timeZone', e.target.value)}
                  aria-label="Site time zone"
                />
                <datalist id="site-time-zones">
                  {TIME_ZONES.map((z) => (
                    <option key={z} value={z} />
                  ))}
                </datalist>
                {HERE && loc.timeZone.trim() !== HERE && (
                  <Button
                    title="Use this computer's time zone, if it is at this site"
                    onClick={() => set('timeZone', HERE)}
                  >
                    Use {HERE}
                  </Button>
                )}
              </div>
            </Field>
            <RobotClocks dumps={dumps} location={loc} />
          </div>
        </SettingsCard>

        <SettingsCard
          title="VOS (Vehicle Operation Suit)"
          description="Reads each robot's Error History from this location's VOS server, shows it next to the dump and gives the errors around the collection time to the agent. Read-only: nothing is changed in VOS."
        >
          <div className="space-y-4 p-4">
            <Field
              label="Server"
              hint="The address you log in to in the VOS app (host:port). Detect reads it from the installed VOS app."
            >
              <div className="flex gap-2">
                <select
                  className={cx(inputBase, 'w-24 shrink-0')}
                  value={loc.vosProtocol}
                  onChange={(e) => set('vosProtocol', e.target.value as Location['vosProtocol'])}
                >
                  <option value="https">https</option>
                  <option value="http">http</option>
                </select>
                <input
                  className={cx(inputCls, 'font-mono')}
                  placeholder="192.168.54.162:11015"
                  value={loc.vosServer}
                  onChange={(e) => set('vosServer', e.target.value)}
                />
                <Button
                  icon={<Search size={13} />}
                  onClick={async () => {
                    const d = await api.vosDetect()
                    if (d) {
                      setLoc({
                        ...loc,
                        vosServer: d.server,
                        vosProtocol: d.protocol,
                        vosUser: d.user || loc.vosUser
                      })
                      setVosTest(null)
                    } else {
                      setVosTest({ ok: false, message: 'The VOS app settings were not found' })
                    }
                  }}
                >
                  Detect
                </Button>
              </div>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="User">
                <input
                  className={inputCls}
                  value={loc.vosUser}
                  onChange={(e) => set('vosUser', e.target.value)}
                  autoComplete="off"
                />
              </Field>
              <Field
                label="Password"
                hint={
                  vosStatus?.hasPassword ? (
                    <>
                      A password is saved for this location (encrypted with{' '}
                      {api.platform === 'darwin' ? 'your macOS Keychain' : 'your Windows login'}).{' '}
                      <button
                        type="button"
                        className="font-medium text-brand-600 hover:underline"
                        onClick={async () => {
                          await api.vosSetPassword(loc.id, '')
                          setVosStatus(await api.vosStatus(loc.id))
                        }}
                      >
                        Forget it
                      </button>
                    </>
                  ) : api.platform === 'darwin' ? (
                    'Saved encrypted in your macOS Keychain when you click Save.'
                  ) : (
                    'Saved encrypted with your Windows login when you click Save.'
                  )
                }
              >
                <input
                  className={inputCls}
                  type="password"
                  autoComplete="new-password"
                  placeholder={vosStatus?.hasPassword ? '•••••••• (saved)' : ''}
                  value={vosPassword}
                  onChange={(e) => setVosPassword(e.target.value)}
                />
              </Field>
            </div>
            <div className="flex items-center gap-3">
              <Button
                size="sm"
                disabled={vosTesting || !loc.vosServer.trim()}
                icon={vosTesting ? <Loader2 size={13} className="animate-spin" /> : undefined}
                onClick={() => void testVos()}
              >
                Test connection
              </Button>
              {loc.vosCertFingerprint && (
                <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-gray-600">
                  <ShieldCheck size={13} className="shrink-0 text-emerald-600" />
                  <span className="truncate" title={loc.vosCertFingerprint}>
                    Trusted certificate {loc.vosCertFingerprint.slice(0, 24)}…
                  </span>
                  <button
                    className="shrink-0 font-medium text-brand-600 hover:underline"
                    onClick={() => set('vosCertFingerprint', '')}
                  >
                    Forget
                  </button>
                </span>
              )}
            </div>
            {vosTest && (
              <div
                className={cx(
                  'flex items-start gap-2 text-[13px]',
                  vosTest.ok ? 'text-emerald-600' : 'text-red-600'
                )}
              >
                {vosTest.ok ? (
                  <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
                ) : (
                  <XCircle size={15} className="mt-0.5 shrink-0" />
                )}
                <span>
                  {vosTest.message}
                  {vosTest.ok && (
                    <span className="text-gray-500"> Click Save to keep these settings.</span>
                  )}
                </span>
              </div>
            )}
            {vosTest && !vosTest.ok && vosTest.untrustedCert && (
              <div className="space-y-2 rounded-[10px] border border-amber-500/25 bg-amber-500/[0.08] p-3.5 text-[13px]">
                <div className="flex items-center gap-2 font-semibold text-amber-800">
                  <ShieldAlert size={15} />
                  {vosTest.untrustedCert.changed ? 'Certificate changed' : 'Untrusted certificate'}
                </div>
                <dl className="selectable grid grid-cols-[90px_1fr] gap-x-3 gap-y-0.5 text-[12px]">
                  <dt className="text-gray-500">Subject</dt>
                  <dd className="break-all text-gray-900">
                    {vosTest.untrustedCert.subject || '—'}
                  </dd>
                  <dt className="text-gray-500">Issuer</dt>
                  <dd className="break-all text-gray-900">{vosTest.untrustedCert.issuer || '—'}</dd>
                  <dt className="text-gray-500">Expires</dt>
                  <dd className="text-gray-900">{vosTest.untrustedCert.validTo}</dd>
                  <dt className="text-gray-500">Fingerprint</dt>
                  <dd className="break-all font-mono text-gray-800">
                    {vosTest.untrustedCert.fingerprint}
                  </dd>
                </dl>
                <p className="text-[12px] text-gray-600">
                  VOS servers usually use a self-signed certificate. Trust it only if this is your
                  VOS server: the app will then accept exactly this certificate for this
                  location&apos;s VOS and nothing else.
                </p>
                <Button
                  size="sm"
                  icon={<ShieldCheck size={13} />}
                  onClick={() => {
                    const fp = vosTest.untrustedCert!.fingerprint
                    set('vosCertFingerprint', fp)
                    void testVos(fp)
                  }}
                >
                  Trust this certificate and test again
                </Button>
              </div>
            )}
          </div>
        </SettingsCard>

        <SettingsCard
          title="Quicktron Picks"
          description="Live pick counts, open work, Floor screen and Big TV views for this location, from its Quicktron Picks dashboard server or straight from Quicktron Central Control."
        >
          <div className="space-y-3.5 p-4">
            <Field
              label="Source"
              group
              hint={
                loc.picksSource === 'central'
                  ? 'Counts completed orders (by delivery time) in Central Control. No R4 counts, inventory or shelf/bin split.'
                  : 'R4 & Quicktron pick counts, inventory and open work by order type from the dashboard server.'
              }
            >
              <div>
                <SegmentedControl<PicksSource>
                  ariaLabel="Quicktron Picks source"
                  options={[
                    { value: 'dashboard', label: 'Picks dashboard server' },
                    { value: 'central', label: 'Central Control' }
                  ]}
                  value={loc.picksSource}
                  onChange={(v) => {
                    set('picksSource', v)
                    setPicksTest(null)
                  }}
                />
              </div>
            </Field>
            {loc.picksSource === 'central' ? (
              <Field
                label="Central Control"
                hint="The address you open Central Control at in the browser (e.g. http://10.0.2.253). Leave empty if this location has none."
              >
                <input
                  className={cx(inputCls, 'font-mono')}
                  placeholder="http://10.0.2.253"
                  value={loc.centralServer}
                  onChange={(e) => {
                    set('centralServer', e.target.value)
                    setPicksTest(null)
                  }}
                />
              </Field>
            ) : (
              <Field
                label="Server URL"
                hint="The HTTP address of this location's Quicktron Picks server (e.g. http://192.168.54.148:7001). Leave empty if this location has none."
              >
                <input
                  className={cx(inputCls, 'font-mono')}
                  placeholder="http://192.168.54.148:7001"
                  value={loc.picksServer}
                  onChange={(e) => {
                    set('picksServer', e.target.value)
                    setPicksTest(null)
                  }}
                />
              </Field>
            )}
            <Field
              label="Days off"
              group
              hint="Days with little or no picking: left out of the averages and shown lighter in the charts."
            >
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAYS.map((name, d) => {
                  const off = loc.picksDaysOff.includes(d)
                  return (
                    <button
                      key={name}
                      type="button"
                      aria-pressed={off}
                      onClick={() =>
                        set(
                          'picksDaysOff',
                          off
                            ? loc.picksDaysOff.filter((x) => x !== d)
                            : [...loc.picksDaysOff, d].sort((a, b) => a - b)
                        )
                      }
                      className={cx(
                        'min-w-[44px] rounded-[6px] px-2 py-1 text-[12px] font-medium ring-1 transition-colors ring-inset',
                        off
                          ? 'bg-brand-500 text-white ring-brand-500'
                          : 'bg-white text-gray-600 ring-black/10 hover:text-gray-900'
                      )}
                    >
                      {name}
                    </button>
                  )
                })}
              </div>
            </Field>
            <div className="flex items-center gap-3">
              <Button
                size="sm"
                disabled={picksTesting || !picksServerOf(loc)}
                icon={picksTesting ? <Loader2 size={13} className="animate-spin" /> : undefined}
                onClick={async () => {
                  setPicksTesting(true)
                  setPicksTest(null)
                  try {
                    setPicksTest(await api.picksTest(loc.picksSource, picksServerOf(loc)))
                  } catch (e) {
                    setPicksTest({
                      ok: false,
                      message: e instanceof Error ? e.message : String(e)
                    })
                  } finally {
                    setPicksTesting(false)
                  }
                }}
              >
                Test connection
              </Button>
            </div>
            {picksTest && (
              <div
                className={cx(
                  'flex items-start gap-2 text-[13px]',
                  picksTest.ok ? 'text-emerald-600' : 'text-red-600'
                )}
              >
                {picksTest.ok ? (
                  <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
                ) : (
                  <XCircle size={15} className="mt-0.5 shrink-0" />
                )}
                <span>
                  {picksTest.message}
                  {picksTest.ok && (
                    <span className="text-gray-500"> Click Save to keep these settings.</span>
                  )}
                </span>
              </div>
            )}
          </div>
        </SettingsCard>

        <SettingsCard
          title="WES database (MySQL)"
          description="Where the WES reports read picking orders, station entries and operator logins (the evo_wes_picking and evo_station schemas). Read-only: the reports only run fixed SELECT queries."
        >
          <div className="space-y-4 p-4">
            <Field
              label="Server"
              hint="The MySQL server of this location's WES, as host:port (3306 when the port is left out). Leave empty if this location has none."
            >
              <input
                className={cx(inputCls, 'font-mono')}
                placeholder="10.0.2.253:3306"
                value={loc.wesDbServer}
                onChange={(e) => {
                  set('wesDbServer', e.target.value)
                  setWesTest(null)
                }}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="User">
                <input
                  className={inputCls}
                  value={loc.wesDbUser}
                  onChange={(e) => {
                    set('wesDbUser', e.target.value)
                    setWesTest(null)
                  }}
                  autoComplete="off"
                />
              </Field>
              <Field
                label="Password"
                hint={
                  wesStatus?.hasPassword ? (
                    <>
                      A password is saved for this location (encrypted with{' '}
                      {api.platform === 'darwin' ? 'your macOS Keychain' : 'your Windows login'}).{' '}
                      <button
                        type="button"
                        className="font-medium text-brand-600 hover:underline"
                        onClick={async () => {
                          await api.wesDbSetPassword(loc.id, '')
                          setWesStatus(await api.wesDbStatus(loc.id))
                        }}
                      >
                        Forget it
                      </button>
                    </>
                  ) : api.platform === 'darwin' ? (
                    'Saved encrypted in your macOS Keychain when you click Save.'
                  ) : (
                    'Saved encrypted with your Windows login when you click Save.'
                  )
                }
              >
                <input
                  className={inputCls}
                  type="password"
                  autoComplete="new-password"
                  placeholder={wesStatus?.hasPassword ? '•••••••• (saved)' : ''}
                  value={wesPassword}
                  onChange={(e) => {
                    setWesPassword(e.target.value)
                    setWesTest(null)
                  }}
                />
              </Field>
            </div>
            <div className="flex items-center gap-3">
              <Button
                size="sm"
                disabled={wesTesting || !loc.wesDbServer.trim()}
                icon={wesTesting ? <Loader2 size={13} className="animate-spin" /> : undefined}
                onClick={async () => {
                  setWesTesting(true)
                  setWesTest(null)
                  try {
                    setWesTest(
                      await api.wesDbTest({
                        locationId: loc.id,
                        server: loc.wesDbServer,
                        user: loc.wesDbUser,
                        password: wesPassword
                      })
                    )
                  } catch (e) {
                    setWesTest({ ok: false, message: e instanceof Error ? e.message : String(e) })
                  } finally {
                    setWesTesting(false)
                  }
                }}
              >
                Test connection
              </Button>
            </div>
            {wesTest && (
              <div
                className={cx(
                  'flex items-start gap-2 text-[13px]',
                  wesTest.ok ? 'text-emerald-600' : 'text-red-600'
                )}
              >
                {wesTest.ok ? (
                  <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
                ) : (
                  <XCircle size={15} className="mt-0.5 shrink-0" />
                )}
                <span>
                  {wesTest.message}
                  {wesTest.ok && dirty && (
                    <span className="text-gray-500"> Click Save to keep these settings.</span>
                  )}
                </span>
              </div>
            )}
          </div>
        </SettingsCard>

        <SettingsCard
          title="Notes for the agent"
          description="Site knowledge added to the agent's instructions for every analysis of a dump from this location — e.g. floor layout, worn aisles, local network or hardware quirks."
        >
          <div className="p-4">
            <textarea
              className={cx(inputCls, 'h-32 resize-y font-mono text-[12px]')}
              value={loc.notes}
              onChange={(e) => set('notes', e.target.value)}
              placeholder={
                'e.g.\n- Floor codes near dock 4 are known to be worn.\n- Wi-Fi AP handoff drops occasionally in aisle 12.'
              }
            />
          </div>
        </SettingsCard>
      </div>
    </div>
  )
}

/** What the site time zone field holds: its offset now, and whether it changes for summer. */
function ZoneHint({ zone }: { zone: string }): React.JSX.Element {
  const [at] = useState(() => Date.now())
  const z = zone.trim()
  if (!z)
    return (
      <>
        Where the site is, as an IANA name (e.g. America/Chicago). Without it, each robot is
        compared with the offset most of this location&apos;s robots log in.
      </>
    )
  if (!isTimeZone(z))
    return <span className="text-red-600">Not a time zone name: pick one from the list.</span>
  const now = zoneOffsetMin(z, at)
  const seasons = zoneSeasons(z, new Date(at).getFullYear())
  return (
    <>
      Now {now === null ? '?' : utcOffsetLabel(now)}.{' '}
      {seasons && seasons.winter !== seasons.summer ? (
        <>
          It has daylight saving time ({utcOffsetLabel(seasons.winter)} in winter,{' '}
          {utcOffsetLabel(seasons.summer)} in summer). Robots set to a fixed offset
          (pts_info.timeZone, e.g. UTC-5:00) do not change with it, so check them again after it
          changes.
        </>
      ) : (
        'The same all year.'
      )}
    </>
  )
}

/** This location's robots by the UTC offset they log in (latest dump of each), against the site's. */
function RobotClocks({
  dumps,
  location
}: {
  dumps: Dump[]
  location: Location
}): React.JSX.Element {
  const { go } = useNav()
  const groups = useMemo(() => {
    const site = siteClocks(dumps)
    const loc = isTimeZone(location.timeZone) ? location : { ...location, timeZone: '' }
    const checks = new Map(
      latestPerRobot(dumps).map((d) => [d.ip ?? d.name, clockCheck(d, loc, site)])
    )
    return site.groups.map((g) => {
      const c = checks.get(g.robots[0])
      return {
        ...g,
        off: g.robots.some((r) => checks.get(r)?.status === 'off'),
        delta: c && c.status !== 'unknown' ? c.robotMin - c.siteMin : 0
      }
    })
  }, [dumps, location])

  return (
    <div className="space-y-1.5">
      <span className="block text-[12px] font-medium text-gray-700">
        Robots at this location (latest dump of each)
      </span>
      {groups.length === 0 ? (
        <p className="text-[12px] text-gray-400">No dumps here with a known UTC offset yet.</p>
      ) : (
        <ul className="divide-y divide-black/[0.06] rounded-[8px] ring-1 ring-black/[0.08] ring-inset">
          {groups.map((g) => (
            <li key={g.offsetMin} className="flex items-start gap-3 px-3 py-2 text-[12.5px]">
              <span
                className={cx(
                  'inline-flex w-[76px] shrink-0 items-center gap-1 font-medium tabular-nums',
                  g.off ? 'text-amber-700' : 'text-gray-900'
                )}
              >
                {g.off && <AlertTriangle size={12} />}
                {utcOffsetLabel(g.offsetMin)}
              </span>
              <span className="w-16 shrink-0 text-gray-500 tabular-nums">
                {g.robots.length} robot{g.robots.length === 1 ? '' : 's'}
              </span>
              <span className="selectable min-w-0 flex-1 font-mono text-[11.5px] text-gray-700">
                {g.robots.join(', ')}
              </span>
              {g.off && (
                <span className="shrink-0 text-[11.5px] text-amber-700">
                  {hoursText(g.delta)} {g.delta < 0 ? 'behind' : 'ahead'}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11.5px] leading-snug text-gray-500">
        Only robots with a dump in the library are listed.{' '}
        {location.vosServer.trim() && (
          <button
            type="button"
            className="font-medium text-brand-600 hover:underline"
            onClick={() => go({ page: 'tools', tool: 'timezones' })}
          >
            Check every robot through VOS
          </button>
        )}
      </p>
    </div>
  )
}
