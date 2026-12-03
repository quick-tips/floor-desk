import { useEffect, useState } from 'react'
import { Check, Copy, Smartphone, Trash2 } from 'lucide-react'
import QRCode from 'qrcode'
import type { PhoneDevice } from '../../../shared/phone'
import { DEFAULT_PHONE_PORT } from '../../../shared/types'
import { cx, inputBase } from '../lib/cls'
import { api, usePhoneLinkStatus } from '../lib/hooks'
import { Button, Modal, SettingsCard, Toggle } from './ui'

const errorText = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

const when = (iso?: string): string =>
  iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''

/**
 * Settings → Phone link: FloorPilot (the companion phone app) works robots through this
 * computer's VOS login and starts Download & analyze here. Changes apply at once.
 */
export function PhoneLinkCard(): React.JSX.Element | null {
  const st = usePhoneLinkStatus()
  const [port, setPort] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [pairing, setPairing] = useState<{ deviceId: string; code: string } | null>(null)
  if (!st) return null

  const run = async (fn: () => Promise<unknown>): Promise<void> => {
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(errorText(e))
    }
  }
  const portText = port ?? String(st.port)
  const portValue = Number(portText)
  const portChanged = port !== null && portValue !== st.port
  const paired = st.devices.filter((d) => d.pairedAt)

  const line = !st.enabled
    ? 'Off: no phone can reach this app.'
    : st.listening
      ? `On: listening on port ${st.port} on ${st.addresses.length ? st.addresses.map((a) => a.address).join(', ') : 'this computer'}.`
      : st.error
        ? `Not listening: ${st.error}`
        : 'Starting…'

  return (
    <SettingsCard
      title="Phone link"
      description="FloorPilot (the companion phone app) works the robots through this computer's VOS login (status, commands, remote control) and starts Download & analyze here, so the report is ready when you are back. A paired phone can also copy the locations' VOS logins, passwords included, to sign in to VOS by itself."
    >
      <div className="flex items-center justify-between gap-4 p-4">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium text-gray-900">Let paired phones connect</div>
          <div
            className={cx(
              'mt-0.5 text-[11.5px]',
              st.enabled && !st.listening && st.error ? 'text-amber-700' : 'text-gray-500'
            )}
          >
            {line}
          </div>
        </div>
        <Toggle
          checked={st.enabled}
          onChange={(v) => void run(() => api.saveSettings({ phoneLink: v }))}
          ariaLabel="Phone link"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 p-4">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium text-gray-900">Port</div>
          <div className="mt-0.5 text-[11.5px] text-gray-500">
            On every network of this computer (default {DEFAULT_PHONE_PORT}). The first time,
            Windows asks whether to allow the app on private networks: allow it. On a network
            Windows calls public, phones cannot connect. On another network than the phone, install
            Tailscale on both: its address is offered to the phone too.
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <input
            className={cx(inputBase, 'w-24 tabular-nums')}
            inputMode="numeric"
            value={portText}
            onChange={(e) => setPort(e.target.value.replace(/\D/g, '').slice(0, 5))}
          />
          <Button
            size="sm"
            disabled={!portChanged}
            onClick={() =>
              void run(async () => {
                await api.saveSettings({ phonePort: portValue })
                setPort(null)
              })
            }
          >
            Apply
          </Button>
        </div>
      </div>

      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-gray-900">Phones</div>
            <div className="mt-0.5 text-[11.5px] text-gray-500">
              {paired.length
                ? 'Each has its own key. Forget a phone you no longer use, or one that was lost.'
                : 'None paired yet.'}
            </div>
          </div>
          <Button
            size="sm"
            variant="primary"
            icon={<Smartphone size={13} />}
            disabled={!st.listening}
            title={st.listening ? undefined : 'Turn the phone link on first'}
            onClick={() => void run(async () => setPairing(await api.pairPhone()))}
          >
            Pair a phone
          </Button>
        </div>
        {paired.map((d) => (
          <DeviceRow key={d.id} d={d} onForget={() => void run(() => api.forgetPhone(d.id))} />
        ))}
        {error && <div className="text-[12px] text-red-600">{error}</div>}
      </div>

      {pairing && (
        <PairDialog
          pairing={pairing}
          device={st.devices.find((d) => d.id === pairing.deviceId)}
          onClose={(keep) => {
            if (!keep) void api.forgetPhone(pairing.deviceId)
            setPairing(null)
          }}
        />
      )}
    </SettingsCard>
  )
}

function DeviceRow({ d, onForget }: { d: PhoneDevice; onForget: () => void }): React.JSX.Element {
  return (
    <div className="flex items-center gap-3 rounded-[8px] border border-black/[0.07] bg-gray-50/60 px-3 py-2">
      <Smartphone size={15} className="shrink-0 text-gray-500" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12.5px] font-medium text-gray-900">{d.name}</div>
        <div className="truncate text-[11px] text-gray-500">
          Paired {when(d.pairedAt)}
          {d.lastSeenAt && ` · last seen ${when(d.lastSeenAt)}`}
          {d.lastAddress && ` from ${d.lastAddress}`}
        </div>
      </div>
      <Button size="sm" variant="ghost" icon={<Trash2 size={12} />} onClick={onForget}>
        Forget
      </Button>
    </div>
  )
}

function PairDialog({
  pairing,
  device,
  onClose
}: {
  pairing: { deviceId: string; code: string }
  device?: PhoneDevice
  onClose: (keep: boolean) => void
}): React.JSX.Element {
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState(false)
  const done = !!device?.pairedAt

  useEffect(() => {
    void QRCode.toDataURL(pairing.code, { margin: 1, width: 240, errorCorrectionLevel: 'M' }).then(
      setQr
    )
  }, [pairing.code])

  return (
    <Modal
      title={done ? 'Phone paired' : 'Pair a phone'}
      width="max-w-md"
      onClose={() => onClose(done)}
      footer={
        <Button variant={done ? 'primary' : 'secondary'} onClick={() => onClose(done)}>
          {done ? 'Done' : 'Cancel'}
        </Button>
      }
    >
      {done ? (
        <div className="flex items-center gap-2.5 py-6 text-[13px] text-gray-800">
          <Check size={18} className="text-emerald-600" />
          <span>
            <b>{device?.name}</b> is paired. It can now reach this app whenever the phone link is
            on.
          </span>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-[12.5px] leading-relaxed text-gray-600">
            In FloorPilot on your phone, tap <b>Scan the pairing code</b> and scan this code within
            15 minutes. It becomes that phone&apos;s key, so don&apos;t share it: anyone who has it
            can act as that phone until you forget it here.
          </p>
          <div className="flex justify-center">
            {qr ? (
              <img src={qr} alt="Pairing code" className="h-60 w-60 rounded-[8px] border" />
            ) : (
              <div className="h-60 w-60" />
            )}
          </div>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-[6px] bg-black/[0.04] px-2 py-1 text-[11px] text-gray-600">
              {pairing.code}
            </code>
            <Button
              size="sm"
              icon={copied ? <Check size={12} /> : <Copy size={12} />}
              onClick={() => {
                void navigator.clipboard.writeText(pairing.code)
                setCopied(true)
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <p className="text-[11.5px] text-gray-500">
            No camera? Copy the code to the phone and paste it in the app instead. Waiting for the
            phone…
          </p>
        </div>
      )}
    </Modal>
  )
}
