import { History, MapPin, Settings as SettingsIcon } from "lucide-react";
import { ALL_LOCATIONS, type Settings } from "../../../shared/types";
import { activeLocationOf, api } from "../lib/hooks";
import { useNav } from "../lib/nav";
import { t } from "../lib/i18n";
import { Button, Empty } from "./ui";

/**
 * What a page about one location's VOS shows while there is none to ask: every location is shown
 * (pick one), or the active one has no VOS server (set it up).
 */
export default function VosNeeded({
  settings,
  chooseTitle,
  choose,
  connect
}: {
  settings: Settings
  chooseTitle: string
  /** Why a location has to be picked. */
  choose: string
  /** What connecting VOS gives here. */
  connect: string
}): React.JSX.Element {
  const { go } = useNav()
  const loc = activeLocationOf(settings)

  if (settings.activeLocationId === ALL_LOCATIONS) {
    return (
      <Empty icon={<MapPin size={30} strokeWidth={1.6} />} title={chooseTitle}>
        {choose}
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {settings.locations.map((l) => (
            <Button
              key={l.id}
              icon={<MapPin size={13} />}
              onClick={() => void api.setActiveLocation(l.id)}
            >
              <span>{l.name}</span>
              <span className="font-mono text-[11.5px] text-gray-400">
                {l.vosServer.trim() || t('not set up')}
              </span>
            </Button>
          ))}
        </div>
      </Empty>
    )
  }

  return (
    <Empty
      icon={<History size={30} strokeWidth={1.6} />}
      title={
        loc ? t('VOS is not connected for {name}', { name: loc.name }) : t('VOS is not connected')
      }
    >
      {connect}
      <div className="mt-3">
        <Button
          variant="primary"
          icon={<SettingsIcon size={13} />}
          onClick={() => go({ page: 'locations', locationId: loc?.id })}
        >
          {t('Set up VOS')}
        </Button>
      </div>
    </Empty>
  )
}
