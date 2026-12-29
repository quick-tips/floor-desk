// Locations → FloorPicks: the site's FloorPicks server, through which the agent reads the robot
// system's own history (src/main/floorPicks.ts).

import { useEffect, useState } from 'react'
import { CheckCircle2, Loader2, XCircle } from 'lucide-react'
import type { FloorPicksTestResult, Location } from '../../../shared/types'
import { cx, inputCls } from '../lib/cls'
import { ipcError } from '../lib/format'
import { api } from '../lib/hooks'
import { t } from '../lib/i18n'
import { Button, Field, SettingsCard } from './ui'

export function FloorPicksCard({
  location,
  onChange,
  password,
  onPassword
}: {
  /** As entered, saved or not. */
  location: Location
  onChange: (key: 'floorPicksServer' | 'floorPicksUser', value: string) => void
  /** The password typed: '' again once the page saved it. */
  password: string
  onPassword: (password: string) => void
}): React.JSX.Element {
  const [hasPassword, setHasPassword] = useState(false)
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<FloorPicksTestResult | null>(null)

  useEffect(() => {
    if (!location.id || password) return
    let live = true
    void api.floorPicksHasPassword(location.id).then((has) => {
      if (live) setHasPassword(has)
    })
    return () => {
      live = false
    }
  }, [location.id, password])

  const test = async (): Promise<void> => {
    setTesting(true)
    setResult(null)
    try {
      setResult(
        await api.floorPicksTest({
          locationId: location.id,
          server: location.floorPicksServer,
          user: location.floorPicksUser,
          password
        })
      )
    } catch (e) {
      setResult({ ok: false, message: ipcError(e) })
    } finally {
      setTesting(false)
    }
  }

  return (
    <SettingsCard
      title="FloorPicks"
      description={t(
        "The robot system's own record of this site's robots, read through its FloorPicks web app: pauses and warnings VOS doesn't keep, and what every robot was doing at the same moment. The agent asks for it when it needs it. Read-only."
      )}
    >
      <div className="space-y-4 p-4">
        <Field
          label={t('Address')}
          hint={t('As you open it in a browser. Leave it empty if this site has none.')}
        >
          <input
            className={cx(inputCls, 'font-mono')}
            placeholder="http://192.168.1.20:8080"
            value={location.floorPicksServer}
            onChange={(e) => {
              onChange('floorPicksServer', e.target.value)
              setResult(null)
            }}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('User')} hint={t('Only if FloorPicks asks for a login.')}>
            <input
              className={inputCls}
              value={location.floorPicksUser}
              onChange={(e) => onChange('floorPicksUser', e.target.value)}
              autoComplete="off"
            />
          </Field>
          <Field
            label={t('Password')}
            hint={
              hasPassword ? (
                <>
                  {t('A password is saved for this location (encrypted with {how}).', {
                    how:
                      api.platform === 'darwin' ? t('your macOS Keychain') : t('your Windows login')
                  })}{' '}
                  <button
                    type="button"
                    className="font-medium text-brand-600 hover:underline"
                    onClick={async () => {
                      await api.floorPicksSetPassword(location.id, '')
                      setHasPassword(false)
                    }}
                  >
                    {t('Forget it')}
                  </button>
                </>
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
              placeholder={hasPassword ? t('•••••••• (saved)') : ''}
              value={password}
              onChange={(e) => onPassword(e.target.value)}
            />
          </Field>
        </div>
        <Button
          size="sm"
          disabled={testing || !location.floorPicksServer.trim()}
          icon={testing ? <Loader2 size={13} className="animate-spin" /> : undefined}
          onClick={() => void test()}
        >
          {t('Test connection')}
        </Button>
        {result && (
          <div
            className={cx(
              'flex items-start gap-2 text-[13px]',
              result.ok ? 'text-emerald-600' : 'text-red-600'
            )}
          >
            {result.ok ? (
              <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
            ) : (
              <XCircle size={15} className="mt-0.5 shrink-0" />
            )}
            <span>
              {result.message}
              {result.ok && (
                <span className="text-gray-500"> {t('Click Save to keep these settings.')}</span>
              )}
            </span>
          </div>
        )}
      </div>
    </SettingsCard>
  )
}
