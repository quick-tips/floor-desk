import { useEffect, useMemo, useState } from "react";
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
} from "lucide-react";
import { type Dump, type Location, type Settings, type VosStatus, type VosTestResult } from "../../../shared/types";
import { FloorPicksCard } from "../components/FloorPicksCard";
import { usePaneWidth } from "../components/PaneResizer";
import { Badge, Button, Empty, Field, SettingsCard } from "../components/ui";
import { cx, inputBase, inputCls } from "../lib/cls";
import { api, useAnalyses, useLibrary, useSettings } from "../lib/hooks";
import { useNav } from "../lib/nav";
import {
  clockCheck,
  hoursText,
  isTimeZone,
  latestPerRobot,
  siteClocks,
  zoneOffsetMin,
  zoneSeasons
} from "../../../shared/timezone";
import { utcOffsetLabel } from "../../../shared/vos";
import { ipcError } from "../lib/format";
import { t, tp } from "../lib/i18n";

/** IANA time zone names, suggested in the site time zone field. */
const TIME_ZONES = Intl.supportedValuesOf('timeZone')
/** This computer's time zone. */
const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone

function blankLocation(): Location {
  return {
    id: '',
    // the VOS project's, once its server answers
    name: '',
    libraryDir: '',
    vosServer: '',
    vosProjectCode: '',
    vosProtocol: 'https',
    vosUser: '',
    vosCertFingerprint: '',
    floorPicksServer: '',
    floorPicksUser: '',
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
  const list = usePaneWidth('locations', { def: 288, min: 220, max: 520 })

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

  if (!settings) return <div className="p-6 text-[13px] text-gray-500">{t('Loading…')}</div>

  return (
    <div className="flex h-full bg-canvas">
      <section
        style={{ width: list.width }}
        className="relative flex shrink-0 flex-col border-r border-black/[0.08] bg-canvas"
      >
        <header className="app-drag space-y-2.5 border-b border-black/[0.07] bg-canvas/90 px-3.5 py-3 backdrop-blur-xl">
          <h1 className="text-[15px] font-semibold tracking-[-0.015em] text-gray-900">
            {t('Locations')}
          </h1>
          <Button
            size="sm"
            variant="primary"
            icon={<Plus size={13} />}
            onClick={() => go({ page: 'locations', locationId: 'new' })}
          >
            {t('New location')}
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
                  {isActive && <Badge color="#f56c00">{t('Active')}</Badge>}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 pl-5 text-[11.5px] text-gray-500 tabular-nums">
                  <span className="shrink-0">{tp(count, '{n} dump', '{n} dumps')}</span>
                  <span>·</span>
                  <span
                    className="truncate font-mono text-[11px] text-gray-400"
                    title={loc.vosServer.trim() || undefined}
                  >
                    {loc.vosProjectCode || loc.vosServer.trim() || t('No VOS')}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
        {list.handle}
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
          <Empty icon={<MapPin size={30} strokeWidth={1.6} />} title={t('No locations')}>
            {t(
              'Add a location for each VOS server: each is a site, named after its VOS project, with its own library folder and agent notes.'
            )}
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
  const { go } = useNav()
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
  const [floorPicksPassword, setFloorPicksPassword] = useState('')
  /** The installed VOS app saved a password for this server and user (used without one here). */
  const [vosAppPassword, setVosAppPassword] = useState(false)
  /** The VOS project the server entered answers with: the location's name and identity. */
  const [project, setProject] = useState<ProjectState | null>(null)

  /** The location as saved: kept up to date when its server's project is noted in the background. */
  const saved = loc.id ? settings.locations.find((l) => l.id === loc.id) : undefined
  /** Whether the server entered is the saved one (not one being typed). */
  const isSavedServer = (l: Location): boolean =>
    !!saved && l.vosServer.trim() === saved.vosServer.trim() && l.vosProtocol === saved.vosProtocol

  // The server's project names the location: read it whenever the server changes.
  useEffect(() => {
    const server = loc.vosServer.trim()
    let live = true
    const timer = setTimeout(
      () => {
        if (!server) {
          setProject(null)
          return
        }
        setProject({ state: 'reading' })
        void api.vosProject(server, loc.vosProtocol, loc.id || undefined).then(
          (r) => {
            if (!live) return
            if (r.ok) {
              setProject({ state: 'read', ...r.project })
              setLoc((l) => ({
                ...l,
                vosProjectCode: r.project.code,
                name: r.project.name.trim() || r.project.code
              }))
              return
            }
            setProject({ state: 'failed', message: r.message })
            // The saved server keeps the project it had; another one's is not known.
            setLoc((l) =>
              saved && isSavedServer(l)
                ? { ...l, vosProjectCode: saved.vosProjectCode, name: saved.name }
                : { ...l, vosProjectCode: '', name: server }
            )
          },
          (e) => {
            if (live) setProject({ state: 'failed', message: ipcError(e) })
          }
        )
      },
      server ? 500 : 0
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again only for another server
  }, [loc.vosServer, loc.vosProtocol, loc.id])

  useEffect(() => {
    if (!loc.id) return
    let live = true
    void api.vosStatus(loc.id).then((st) => {
      if (live) setVosStatus(st)
    })
    return () => {
      live = false
    }
  }, [loc.id])

  useEffect(() => {
    let live = true
    void api.vosAppHasPassword(loc.vosServer, loc.vosUser).then(
      (has) => {
        if (live) setVosAppPassword(has)
      },
      () => {
        if (live) setVosAppPassword(false)
      }
    )
    return () => {
      live = false
    }
  }, [loc.vosServer, loc.vosUser])

  const set = <K extends keyof Location>(k: K, v: Location[K]): void => setLoc({ ...loc, [k]: v })
  const dirty =
    JSON.stringify(loc) !== JSON.stringify(saved ?? savedSnapshot) ||
    !!vosPassword ||
    !!floorPicksPassword
  const isActive = !!loc.id && settings.activeLocationId === loc.id
  const canDelete = !!loc.id && settings.locations.length > 1
  /** Another location with this VOS server's project: each VOS server is one location. */
  const twin = loc.vosProjectCode
    ? settings.locations.find((l) => l.id !== loc.id && l.vosProjectCode === loc.vosProjectCode)
    : undefined
  /** The saved server now answers with another project than the location's. */
  const otherProject =
    !!saved?.vosProjectCode && !!loc.vosProjectCode && saved.vosProjectCode !== loc.vosProjectCode
  const canSave =
    (dirty || !loc.id) &&
    !twin &&
    // another server's project decides what the location is: wait for it
    !(project?.state === 'reading' && !isSavedServer(loc)) &&
    (!!loc.id || !!loc.vosServer.trim())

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
      setVosTest({ ok: false, message: ipcError(e) })
    } finally {
      setVosTesting(false)
    }
  }

  const save = async (): Promise<void> => {
    setError('')
    if (loc.timeZone.trim() && !isTimeZone(loc.timeZone)) {
      setError(t('"{zone}" is not a time zone name', { zone: loc.timeZone.trim() }))
      return
    }
    try {
      const { location: saved } = await api.saveLocation(loc)
      setLoc(saved)
      setSavedSnapshot(saved)
      let note = t('Saved')
      if (vosPassword) {
        try {
          await api.vosSetPassword(saved.id, vosPassword)
          setVosPassword('')
          setVosStatus(await api.vosStatus(saved.id))
        } catch (e) {
          note = t('Saved, but not the VOS password: {error}', { error: ipcError(e) })
        }
      }
      if (floorPicksPassword) {
        try {
          await api.floorPicksSetPassword(saved.id, floorPicksPassword)
          setFloorPicksPassword('')
        } catch (e) {
          note = t('Saved, but not the FloorPicks password: {error}', { error: ipcError(e) })
        }
      }
      setMsg(note)
      setTimeout(() => setMsg(''), 4000)
      if (!initial.id) onSaved(saved.id)
    } catch (e) {
      setError(ipcError(e))
    }
  }

  const handleDelete = async (): Promise<void> => {
    if (!canDelete) return
    const fallback = settings.locations.find((l) => l.id !== loc.id)
    const fallbackName = fallback?.name ?? 'Default'
    const detail = [
      t('Files on disk are not deleted.'),
      dumpCount > 0 &&
        tp(
          dumpCount,
          `{n} dump in this location's library folder will no longer be listed in the app (linked dumps move to "{fallback}").`,
          `{n} dumps in this location's library folder will no longer be listed in the app (linked dumps move to "{fallback}").`,
          { fallback: fallbackName }
        ),
      analysisCount > 0 &&
        tp(
          analysisCount,
          '{n} existing analysis will be moved to "{fallback}".',
          '{n} existing analyses will be moved to "{fallback}".',
          { fallback: fallbackName }
        )
    ]
      .filter(Boolean)
      .join(' ')
    const ok = await api.confirm(
      t('Delete location "{name}"?', { name: loc.name }),
      detail,
      t('Delete')
    )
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
        <div className="min-w-44 flex-1">
          <div className="truncate text-[15px] font-semibold tracking-[-0.015em] text-gray-900">
            {loc.name.trim() || t('New location')}
          </div>
          <div className="truncate text-[11.5px] text-gray-500">
            {loc.vosProjectCode
              ? t('VOS project {code}', { code: loc.vosProjectCode })
              : loc.vosServer.trim()
                ? t('Named after its VOS project once its server answers')
                : t('Named after the VOS project of its server')}
          </div>
        </div>
        {msg && <span className="text-[12.5px] font-medium text-emerald-600">{msg}</span>}
        {error && <span className="text-[12.5px] font-medium text-red-600">{error}</span>}
        {loc.id && !isActive && (
          <Button
            size="sm"
            icon={<Check size={13} />}
            onClick={() => void api.setActiveLocation(loc.id)}
            title={t('Switch the app to this location')}
          >
            {t('Use this location')}
          </Button>
        )}
        <Button
          size="sm"
          variant="primary"
          icon={<Save size={13} />}
          disabled={!canSave}
          onClick={() => void save()}
        >
          {t('Save')}
        </Button>
        {canDelete && (
          <Button
            size="sm"
            variant="danger"
            icon={<Trash2 size={13} />}
            title={t('Delete this location')}
            onClick={() => void handleDelete()}
          />
        )}
      </header>

      <div className="mx-auto w-full max-w-3xl space-y-6 p-6">
        <SettingsCard
          title={t('VOS (Vehicle Operation Suit)')}
          description={t(
            "Each location is one VOS server: its project code tells the sites apart, and its project name is the location's. Each robot's Error History is read from it, shown next to the dump and given to the agent around the collection time. Read-only: nothing is changed in VOS."
          )}
        >
          <div className="space-y-4 p-4">
            <Field
              label={t('Server')}
              hint={t(
                'The address you log in to in the VOS app (host:port). Detect reads it and the user from the installed VOS app.'
              )}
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
                  placeholder="192.168.1.10:11015"
                  value={loc.vosServer}
                  onChange={(e) => set('vosServer', e.target.value)}
                />
                <Button
                  icon={<Search size={13} />}
                  onClick={async () => {
                    const d = await api.vosDetect()
                    if (d) {
                      // the server's project is read again for it, and names the location
                      setLoc({
                        ...loc,
                        vosServer: d.server,
                        vosProtocol: d.protocol,
                        vosUser: d.user || loc.vosUser
                      })
                      setVosTest(null)
                    } else {
                      setVosTest({ ok: false, message: t('The VOS app settings were not found') })
                    }
                  }}
                >
                  {t('Detect')}
                </Button>
              </div>
            </Field>
            <ProjectLine
              project={project}
              twin={twin}
              otherProject={otherProject ? saved?.vosProjectCode : undefined}
              name={loc.name}
              onOpen={(id) => go({ page: 'locations', locationId: id })}
            />
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('User')}>
                <input
                  className={inputCls}
                  value={loc.vosUser}
                  onChange={(e) => set('vosUser', e.target.value)}
                  autoComplete="off"
                />
              </Field>
              <Field
                label={t('Password')}
                hint={
                  vosStatus?.hasPassword ? (
                    <>
                      {t('A password is saved for this location (encrypted with {how}).', {
                        how:
                          api.platform === 'darwin'
                            ? t('your macOS Keychain')
                            : t('your Windows login')
                      })}{' '}
                      {vosAppPassword && (
                        <>{t('It is used instead of the one the VOS app saved.')} </>
                      )}
                      <button
                        type="button"
                        className="font-medium text-brand-600 hover:underline"
                        onClick={async () => {
                          await api.vosSetPassword(loc.id, '')
                          setVosStatus(await api.vosStatus(loc.id))
                        }}
                      >
                        {t('Forget it')}
                      </button>
                    </>
                  ) : vosAppPassword ? (
                    t(
                      'Signs in with the password the VOS app saved for this server and user, read from the VOS app each time. Type one here to use another.'
                    )
                  ) : api.platform === 'darwin' ? (
                    t('Saved encrypted in your macOS Keychain when you click Save.')
                  ) : (
                    t('Saved encrypted with your Windows login when you click Save.')
                  )
                }
              >
                <input
                  className={inputCls}
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    vosStatus?.hasPassword
                      ? t('•••••••• (saved)')
                      : vosAppPassword
                        ? t('•••••••• (from the VOS app)')
                        : ''
                  }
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
                {t('Test connection')}
              </Button>
              {loc.vosCertFingerprint && (
                <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-gray-600">
                  <ShieldCheck size={13} className="shrink-0 text-emerald-600" />
                  <span className="truncate" title={loc.vosCertFingerprint}>
                    {t('Trusted certificate {fingerprint}…', {
                      fingerprint: loc.vosCertFingerprint.slice(0, 24)
                    })}
                  </span>
                  <button
                    className="shrink-0 font-medium text-brand-600 hover:underline"
                    onClick={() => set('vosCertFingerprint', '')}
                  >
                    {t('Forget')}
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
                    <span className="text-gray-500">
                      {' '}
                      {t('Click Save to keep these settings.')}
                    </span>
                  )}
                </span>
              </div>
            )}
            {vosTest && !vosTest.ok && vosTest.untrustedCert && (
              <div className="space-y-2 rounded-[10px] border border-amber-500/25 bg-amber-500/[0.08] p-3.5 text-[13px]">
                <div className="flex items-center gap-2 font-semibold text-amber-800">
                  <ShieldAlert size={15} />
                  {vosTest.untrustedCert.changed
                    ? t('Certificate changed')
                    : t('Untrusted certificate')}
                </div>
                <dl className="selectable grid grid-cols-[90px_1fr] gap-x-3 gap-y-0.5 text-[12px]">
                  <dt className="text-gray-500">{t('Subject')}</dt>
                  <dd className="break-all text-gray-900">
                    {vosTest.untrustedCert.subject || '—'}
                  </dd>
                  <dt className="text-gray-500">{t('Issuer')}</dt>
                  <dd className="break-all text-gray-900">{vosTest.untrustedCert.issuer || '—'}</dd>
                  <dt className="text-gray-500">{t('Expires')}</dt>
                  <dd className="text-gray-900">{vosTest.untrustedCert.validTo}</dd>
                  <dt className="text-gray-500">{t('Fingerprint')}</dt>
                  <dd className="break-all font-mono text-gray-800">
                    {vosTest.untrustedCert.fingerprint}
                  </dd>
                </dl>
                <p className="text-[12px] text-gray-600">
                  {t(
                    "VOS servers usually use a self-signed certificate. Trust it only if this is your VOS server: the app will then accept exactly this certificate for this location's VOS and nothing else."
                  )}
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
                  {t('Trust this certificate and test again')}
                </Button>
              </div>
            )}
          </div>
        </SettingsCard>

        <FloorPicksCard
          location={loc}
          onChange={set}
          password={floorPicksPassword}
          onPassword={setFloorPicksPassword}
        />

        <SettingsCard title={t('Log library')}>
          <div className="p-4">
            <Field
              label={t('Library folder')}
              hint={
                loc.id
                  ? t('Where dumps added for this location are copied, and archives are extracted.')
                  : t(
                      'Where dumps added for this location are copied, and archives are extracted. Leave empty to create a dedicated folder inside the app data directory.'
                    )
              }
            >
              <div className="flex gap-2">
                <input
                  className={cx(inputCls, 'font-mono text-[12px]')}
                  placeholder={loc.id ? '' : t('Automatic dedicated folder on Save')}
                  value={loc.libraryDir}
                  onChange={(e) => set('libraryDir', e.target.value)}
                />
                <Button
                  onClick={async () => {
                    const p = await api.pickFolder(
                      t('Choose library folder for {name}', { name: loc.name || t('location') })
                    )
                    if (p) set('libraryDir', p)
                  }}
                >
                  {t('Browse')}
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
          title={t('Time zone')}
          description={t(
            "The site's local time. Each dump's robot clock is checked against it at the time the robot collected its logs: the Log dumps list flags robots on another time, and the agent is told about them."
          )}
        >
          <div className="space-y-4 p-4">
            <Field label={t('Site time zone')} group hint={<ZoneHint zone={loc.timeZone} />}>
              <div className="flex gap-2">
                <input
                  className={cx(inputCls, 'font-mono')}
                  list="site-time-zones"
                  placeholder={t('e.g. America/New_York')}
                  value={loc.timeZone}
                  onChange={(e) => set('timeZone', e.target.value)}
                  aria-label={t('Site time zone')}
                />
                <datalist id="site-time-zones">
                  {TIME_ZONES.map((z) => (
                    <option key={z} value={z} />
                  ))}
                </datalist>
                {HERE && loc.timeZone.trim() !== HERE && (
                  <Button
                    title={t("Use this computer's time zone, if it is at this site")}
                    onClick={() => set('timeZone', HERE)}
                  >
                    {t('Use {zone}', { zone: HERE })}
                  </Button>
                )}
              </div>
            </Field>
            <RobotClocks dumps={dumps} location={loc} />
          </div>
        </SettingsCard>

        <SettingsCard
          title={t('Notes for the agent')}
          description={t(
            "Site knowledge added to the agent's instructions for every analysis of a dump from this location — e.g. floor layout, worn aisles, local network or hardware quirks."
          )}
        >
          <div className="p-4">
            <textarea
              className={cx(inputCls, 'h-32 resize-y font-mono text-[12px]')}
              value={loc.notes}
              onChange={(e) => set('notes', e.target.value)}
              placeholder={t(
                'e.g.\n- Floor codes near dock 4 are known to be worn.\n- Wi-Fi AP handoff drops occasionally in aisle 12.'
              )}
            />
          </div>
        </SettingsCard>
      </div>
    </div>
  )
}

type ProjectState =
  | { state: 'reading' }
  | { state: 'read'; code: string; name: string }
  | { state: 'failed'; message: string }

/** The VOS project the server entered answers with, and what that means for the location. */
function ProjectLine({
  project,
  twin,
  otherProject,
  name,
  onOpen
}: {
  project: ProjectState | null
  /** Another location with the same project. */
  twin?: Location
  /** The location's project code, when its server now answers with another project. */
  otherProject?: string
  /** The location's name, as the project gives it. */
  name: string
  onOpen: (locationId: string) => void
}): React.JSX.Element | null {
  if (!project) return null
  if (project.state === 'reading') {
    return (
      <div className="flex items-center gap-2 text-[12.5px] text-gray-500">
        <Loader2 size={13} className="animate-spin" />
        {t('Reading the VOS project…')}
      </div>
    )
  }
  if (project.state === 'failed') {
    return (
      <div className="flex items-start gap-2 text-[12.5px] text-amber-700">
        <AlertTriangle size={14} className="mt-0.5 shrink-0" />
        <span>{t("Couldn't read the VOS project: {error}", { error: project.message })}</span>
      </div>
    )
  }
  return (
    <div className="space-y-1.5 text-[12.5px]">
      <div className="flex items-center gap-2 text-gray-700">
        <CheckCircle2 size={14} className="shrink-0 text-emerald-600" />
        <span className="min-w-0">
          {t('VOS project {name}, code {code}', { name: project.name || '—', code: project.code })}
        </span>
      </div>
      {twin ? (
        <div className="flex flex-wrap items-center gap-2 text-red-600">
          <XCircle size={14} className="shrink-0" />
          <span>
            {t('This VOS server is the location {name} already: each VOS server is one location.', {
              name: twin.name
            })}
          </span>
          <button
            type="button"
            className="font-medium text-brand-600 hover:underline"
            onClick={() => onOpen(twin.id)}
          >
            {t('Open {name}', { name: twin.name })}
          </button>
        </div>
      ) : (
        otherProject && (
          <div className="flex items-start gap-2 text-amber-700">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span>
              {t(
                'This location was the VOS project {old}. Saving makes it {name}, the project this server is now.',
                { old: otherProject, name }
              )}
            </span>
          </div>
        )
      )}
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
        {t(
          "Where the site is, as an IANA name (e.g. America/Chicago). Without it, each robot is compared with the offset most of this location's robots log in."
        )}
      </>
    )
  if (!isTimeZone(z))
    return (
      <span className="text-red-600">{t('Not a time zone name: pick one from the list.')}</span>
    )
  const now = zoneOffsetMin(z, at)
  const seasons = zoneSeasons(z, new Date(at).getFullYear())
  return (
    <>
      {t('Now {offset}.', { offset: now === null ? '?' : utcOffsetLabel(now) })}{' '}
      {seasons && seasons.winter !== seasons.summer
        ? t(
            'It has daylight saving time ({winter} in winter, {summer} in summer). Robots set to a fixed offset (pts_info.timeZone, e.g. UTC-5:00) do not change with it, so check them again after it changes.',
            { winter: utcOffsetLabel(seasons.winter), summer: utcOffsetLabel(seasons.summer) }
          )
        : t('The same all year.')}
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
        {t('Robots at this location (latest dump of each)')}
      </span>
      {groups.length === 0 ? (
        <p className="text-[12px] text-gray-400">
          {t('No dumps here with a known UTC offset yet.')}
        </p>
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
                {tp(g.robots.length, '{n} robot', '{n} robots')}
              </span>
              <span className="selectable min-w-0 flex-1 font-mono text-[11.5px] text-gray-700">
                {g.robots.join(', ')}
              </span>
              {g.off && (
                <span className="shrink-0 text-[11.5px] text-amber-700">
                  {g.delta < 0
                    ? t('{hours} behind', { hours: hoursText(g.delta, t) })
                    : t('{hours} ahead', { hours: hoursText(g.delta, t) })}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11.5px] leading-snug text-gray-500">
        {t('Only robots with a dump in the library are listed.')}{' '}
        {location.vosServer.trim() && (
          <button
            type="button"
            className="font-medium text-brand-600 hover:underline"
            onClick={() => go({ page: 'tools', tool: 'timezones' })}
          >
            {t('Check every robot through VOS')}
          </button>
        )}
      </p>
    </div>
  )
}
