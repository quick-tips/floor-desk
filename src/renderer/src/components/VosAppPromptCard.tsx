import { useState } from 'react'
import { MapPin } from 'lucide-react'
import type { Location } from '../../../shared/types'
import { Button } from './ui'
import { api, useVosAppPrompt } from '../lib/hooks'
import { ipcError } from '../lib/format'
import { useNav } from '../lib/nav'
import { t } from '../lib/i18n'

/**
 * The offer made when the installed VOS app signs in to another VOS server (src/main/vosAppWatch.ts):
 * create a location for it, filled in from the VOS app, or switch to the location that has it.
 */
export default function VosAppPromptCard(): React.JSX.Element | null {
  const prompt = useVosAppPrompt()
  const { go } = useNav()
  const [error, setError] = useState('')
  if (!prompt) return null
  const d = prompt.detected
  const site = d.name || d.server

  const create = (): void => {
    const prefill: Partial<Location> = {
      vosServer: d.server,
      vosProtocol: d.protocol,
      vosUser: d.user
    }
    if (d.name) prefill.name = d.name
    go({ page: 'locations', locationId: 'new', prefill })
    void api.dismissVosAppPrompt()
  }

  const switchTo = async (id: string): Promise<void> => {
    try {
      await api.setActiveLocation(id)
      void api.dismissVosAppPrompt()
    } catch (e) {
      setError(ipcError(e))
    }
  }

  return (
    <div
      role="alertdialog"
      aria-labelledby="vos-app-prompt-title"
      className="fixed right-4 bottom-4 z-40 w-[360px] rounded-[12px] border border-black/[0.08] bg-white p-4 shadow-[0_10px_30px_rgba(0,0,0,0.14)]"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-brand-500/[0.12] text-brand-600">
          <MapPin size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <div id="vos-app-prompt-title" className="text-[13px] font-semibold text-gray-900">
            {prompt.kind === 'create'
              ? t('New VOS site: {site}', { site })
              : t('The VOS app is at {name}', { name: prompt.locationName })}
          </div>
          <div className="mt-1 text-[12.5px] leading-snug text-gray-600">
            {prompt.kind === 'create'
              ? t(
                  'The VOS app signed in to {server}, which no location uses. Create a location for it? Its server, user and name are filled in from the VOS app.',
                  { server: d.server }
                )
              : t('The VOS app signed in to the VOS server of {name}. Switch FloorDesk to it?', {
                  name: prompt.locationName
                })}
          </div>
          {error && <div className="mt-1.5 text-[12px] text-red-600">{error}</div>}
          <div className="mt-3 flex flex-wrap gap-2">
            {prompt.kind === 'create' ? (
              <Button size="sm" variant="primary" onClick={create}>
                {t('Create location')}
              </Button>
            ) : (
              <Button size="sm" variant="primary" onClick={() => void switchTo(prompt.locationId)}>
                {t('Switch to {name}', { name: prompt.locationName })}
              </Button>
            )}
            <Button
              size="sm"
              title={t('Asks again when the VOS app signs in to another server')}
              onClick={() => void api.dismissVosAppPrompt()}
            >
              {t('Not now')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
