import { useState } from "react";
import { MapPin } from "lucide-react";
import { Button } from "./ui";
import { api, useVosAppPrompt } from "../lib/hooks";
import { ipcError } from "../lib/format";
import { useNav } from "../lib/nav";
import { t } from "../lib/i18n";

/**
 * The offer made when the installed VOS app signs in to another VOS server (src/main/vosAppWatch.ts):
 * add a new site as a location, named after its VOS project, or switch to the location of a site
 * visited before; or, once the app switched (by itself with Settings → VOS, or to a location just
 * added), what it did and the way back.
 */
export default function VosAppPromptCard(): React.JSX.Element | null {
  const prompt = useVosAppPrompt()
  const { go } = useNav()
  const [error, setError] = useState('')
  if (!prompt) return null
  const d = prompt.detected
  const site = d.name || d.server

  /** Adds the site as a location, switches to it and opens it (to trust its certificate, say). */
  const add = async (): Promise<void> => {
    try {
      const loc = await api.addVosAppLocation()
      go({ page: 'locations', locationId: loc.id })
    } catch (e) {
      setError(ipcError(e))
    }
  }

  /** Switches to a location; `always` also switches by itself from now on. */
  const switchTo = async (id: string, always = false): Promise<void> => {
    try {
      if (always) await api.saveSettings({ vosAppAutoSwitch: true })
      await api.setActiveLocation(id)
      void api.dismissVosAppPrompt()
    } catch (e) {
      setError(ipcError(e))
    }
  }

  const notNow = (
    <Button
      size="sm"
      title={t('Asks again when the VOS app signs in to another server')}
      onClick={() => void api.dismissVosAppPrompt()}
    >
      {t('Not now')}
    </Button>
  )

  let title: string
  let body: string
  let actions: React.JSX.Element
  if (prompt.kind === 'create') {
    title = t('New VOS site: {site}', { site })
    body = d.projectCode
      ? t(
          'The VOS app signed in to {server}, whose project {code} no location has. Add it as a location? It is named after its VOS project and switched to.',
          { server: d.server, code: d.projectCode }
        )
      : t(
          'The VOS app signed in to {server}, a VOS server no location has. Add it as a location? It is switched to, and named after its VOS project once the server answers.',
          { server: d.server }
        )
    actions = (
      <>
        <Button size="sm" variant="primary" onClick={() => void add()}>
          {t('Add location')}
        </Button>
        {notNow}
      </>
    )
  } else if (prompt.kind === 'switch') {
    title = t('The VOS app is at {name}', { name: prompt.locationName })
    body = t('The VOS app signed in to the VOS server of {name}. Switch FloorDesk to it?', {
      name: prompt.locationName
    })
    actions = (
      <>
        <Button size="sm" variant="primary" onClick={() => void switchTo(prompt.locationId)}>
          {t('Switch to {name}', { name: prompt.locationName })}
        </Button>
        <Button
          size="sm"
          title={t(
            'From now on, switch to the location whose VOS server the VOS app signs in to without asking (Settings → VOS)'
          )}
          onClick={() => void switchTo(prompt.locationId, true)}
        >
          {t('Always switch')}
        </Button>
        {notNow}
      </>
    )
  } else {
    title = t('Switched to {name}', { name: prompt.locationName })
    body = t('The VOS app signed in to the VOS server of {name}, so FloorDesk switched to it.', {
      name: prompt.locationName
    })
    actions = (
      <>
        <Button size="sm" variant="primary" onClick={() => void api.dismissVosAppPrompt()}>
          {t('OK')}
        </Button>
        {prompt.previousId && (
          <Button size="sm" onClick={() => void switchTo(prompt.previousId)}>
            {t('Back to {name}', { name: prompt.previousName })}
          </Button>
        )}
      </>
    )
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
            {title}
          </div>
          <div className="mt-1 text-[12.5px] leading-snug text-gray-600">{body}</div>
          {error && <div className="mt-1.5 text-[12px] text-red-600">{error}</div>}
          <div className="mt-3 flex flex-wrap gap-2">{actions}</div>
        </div>
      </div>
    </div>
  )
}
