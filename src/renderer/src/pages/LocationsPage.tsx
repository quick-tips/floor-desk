import { useEffect, useMemo, useState } from 'react'
import {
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
import type {
  Location,
  PicksTestResult,
  Settings,
  VosStatus,
  VosTestResult
} from '../../../shared/types'
import { Badge, Button, Empty, Field } from '../components/ui'
import { cx, inputBase, inputCls } from '../lib/cls'
import { api, useAnalyses, useLibrary, useSettings } from '../lib/hooks'
import { useNav } from '../lib/nav'

function blankLocation(): Location {
  return {
    id: '',
    name: 'New location',
    libraryDir: '',
    vosServer: '',
    vosProtocol: 'https',
    vosUser: '',
    vosCertFingerprint: '',
    picksServer: '',
    notes: ''
  }
}

export default function LocationsPage({
  locationId
}: {
  locationId?: string
}): React.JSX.Element {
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

  if (!settings) return <div className="p-6 text-sm text-gray-500">Loading…</div>

  return (
    <div className="flex h-full">
      <section className="flex w-72 shrink-0 flex-col border-r border-gray-200">
        <header className="space-y-2 border-b border-gray-200 p-3">
          <h1 className="text-lg font-semibold">Locations</h1>
          <Button
            size="sm"
            variant="primary"
            icon={<Plus size={13} />}
            onClick={() => go({ page: 'locations', locationId: 'new' })}
          >
            New location
          </Button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {locations.map((loc) => {
            const isActive = settings.activeLocationId === loc.id
            const count = dumpCounts.get(loc.id) ?? 0
            return (
              <button
                key={loc.id}
                onClick={() => go({ page: 'locations', locationId: loc.id })}
                className={cx(
                  'block w-full border-b border-gray-200 px-3 py-2.5 text-left',
                  selected?.id === loc.id && !isNew ? 'bg-brand-50' : 'hover:bg-gray-100'
                )}
              >
                <div className="flex items-center gap-2">
                  <MapPin
                    size={13}
                    className={cx('shrink-0', isActive ? 'text-brand-600' : 'text-gray-400')}
                  />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-gray-800">
                    {loc.name}
                  </span>
                  {isActive && (
                    <Badge className="border-brand-300 bg-brand-50 text-brand-700">Active</Badge>
                  )}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 pl-5 text-xs text-gray-500">
                  <span>
                    {count} dump{count === 1 ? '' : 's'}
                  </span>
                  <span>·</span>
                  <span className="truncate font-mono text-[11px]">
                    {loc.vosServer.trim() || 'No VOS'}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      </section>
      <section className="min-w-0 flex-1 overflow-y-auto">
        {draft ? (
          <LocationEditor
            key={isNew ? 'new' : draft.id}
            initial={draft}
            settings={settings}
            dumpCount={draft.id ? (dumpCounts.get(draft.id) ?? 0) : 0}
            analysisCount={draft.id ? (analysisCounts.get(draft.id) ?? 0) : 0}
            onSaved={(id) => go({ page: 'locations', locationId: id })}
            onDeleted={() => go({ page: 'locations' })}
          />
        ) : (
          <Empty icon={<MapPin size={40} />} title="No locations">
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
  dumpCount,
  analysisCount,
  onSaved,
  onDeleted
}: {
  initial: Location
  settings: Settings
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

  const set = <K extends keyof Location>(k: K, v: Location[K]): void => setLoc({ ...loc, [k]: v })
  const dirty = JSON.stringify(loc) !== JSON.stringify(savedSnapshot) || !!vosPassword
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
    <div className="mx-auto max-w-3xl space-y-8 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <MapPin size={18} className="shrink-0 text-brand-500" />
        <input
          className={cx(inputCls, 'min-w-44 flex-1 text-lg font-semibold')}
          value={loc.name}
          onChange={(e) => set('name', e.target.value)}
          placeholder="Location name (e.g. Dallas, Warehouse B)"
        />
        {msg && <span className="text-sm text-green-600">{msg}</span>}
        {error && <span className="text-sm text-red-600">{error}</span>}
        {loc.id && !isActive && (
          <Button
            icon={<Check size={14} />}
            onClick={() => void api.setActiveLocation(loc.id)}
            title="Switch the app to this location"
          >
            Use this location
          </Button>
        )}
        <Button
          variant="primary"
          icon={<Save size={15} />}
          disabled={!dirty && !!loc.id}
          onClick={() => void save()}
        >
          Save
        </Button>
        {canDelete && (
          <Button
            variant="danger"
            icon={<Trash2 size={15} />}
            title="Delete this location"
            onClick={() => void handleDelete()}
          />
        )}
      </div>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-gray-800">Log library</h2>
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
              className={cx(inputCls, 'font-mono text-xs')}
              placeholder={loc.id ? '' : 'Automatic dedicated folder on Save'}
              value={loc.libraryDir}
              onChange={(e) => set('libraryDir', e.target.value)}
            />
            <Button
              onClick={async () => {
                const p = await api.pickFolder(`Choose library folder for ${loc.name || 'location'}`)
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
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-gray-800">VOS (Vehicle Operation Suit)</h2>
          <p className="mt-0.5 text-xs text-gray-500">
            Reads each robot&apos;s Error History from this location&apos;s VOS server, shows it next
            to the dump and gives the errors around the collection time to the agent. Read-only:
            nothing is changed in VOS.
          </p>
        </div>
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
              icon={<Search size={14} />}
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
                    className="text-brand-600 hover:underline"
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
            disabled={vosTesting || !loc.vosServer.trim()}
            icon={vosTesting ? <Loader2 size={14} className="animate-spin" /> : undefined}
            onClick={() => void testVos()}
          >
            Test connection
          </Button>
          {loc.vosCertFingerprint && (
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-gray-600">
              <ShieldCheck size={13} className="shrink-0 text-green-600" />
              <span className="truncate" title={loc.vosCertFingerprint}>
                Trusted certificate {loc.vosCertFingerprint.slice(0, 24)}…
              </span>
              <button
                className="shrink-0 text-brand-600 hover:underline"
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
              'flex items-start gap-2 text-sm',
              vosTest.ok ? 'text-green-600' : 'text-red-600'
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
                <span className="text-gray-600"> Click Save to keep these settings.</span>
              )}
            </span>
          </div>
        )}
        {vosTest && !vosTest.ok && vosTest.untrustedCert && (
          <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm">
            <div className="flex items-center gap-2 font-medium text-amber-800">
              <ShieldAlert size={15} />
              {vosTest.untrustedCert.changed ? 'Certificate changed' : 'Untrusted certificate'}
            </div>
            <dl className="grid grid-cols-[90px_1fr] gap-x-3 gap-y-0.5 text-xs selectable">
              <dt className="text-gray-500">Subject</dt>
              <dd className="break-all">{vosTest.untrustedCert.subject || '—'}</dd>
              <dt className="text-gray-500">Issuer</dt>
              <dd className="break-all">{vosTest.untrustedCert.issuer || '—'}</dd>
              <dt className="text-gray-500">Expires</dt>
              <dd>{vosTest.untrustedCert.validTo}</dd>
              <dt className="text-gray-500">Fingerprint</dt>
              <dd className="break-all font-mono">{vosTest.untrustedCert.fingerprint}</dd>
            </dl>
            <p className="text-xs text-gray-600">
              VOS servers usually use a self-signed certificate. Trust it only if this is your VOS
              server: the app will then accept exactly this certificate for this location&apos;s VOS
              and nothing else.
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
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-gray-800">Quicktron Picks</h2>
          <p className="mt-0.5 text-xs text-gray-500">
            Live inventory, R4 &amp; Quicktron pick counts, open work by order type, Floor screen
            and Big TV views from this location&apos;s Quicktron Picks dashboard server.
          </p>
        </div>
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
        <div className="flex items-center gap-3">
          <Button
            disabled={picksTesting || !loc.picksServer.trim()}
            icon={picksTesting ? <Loader2 size={14} className="animate-spin" /> : undefined}
            onClick={async () => {
              setPicksTesting(true)
              setPicksTest(null)
              try {
                setPicksTest(await api.picksTest(loc.picksServer))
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
              'flex items-start gap-2 text-sm',
              picksTest.ok ? 'text-green-600' : 'text-red-600'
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
                <span className="text-gray-600"> Click Save to keep these settings.</span>
              )}
            </span>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-gray-800">Notes for the agent</h2>
        <p className="text-xs text-gray-500">
          Site knowledge added to the agent&apos;s instructions for every analysis of a dump from
          this location — e.g. site time zone, floor layout, worn aisles, local network or hardware
          quirks.
        </p>
        <textarea
          className={cx(inputCls, 'h-32 resize-y font-mono text-xs')}
          value={loc.notes}
          onChange={(e) => set('notes', e.target.value)}
          placeholder={
            'e.g.\n- Robots log in local time UTC-6 (America/Chicago).\n- Floor codes near dock 4 are known to be worn.\n- Wi-Fi AP handoff drops occasionally in aisle 12.'
          }
        />
      </section>
    </div>
  )
}
