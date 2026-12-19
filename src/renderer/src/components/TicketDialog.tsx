import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  Paperclip,
  Send,
  Sparkles,
  Square,
  Ticket,
  Undo2,
  X
} from 'lucide-react'
import {
  type AnalysisMeta,
  type AnalysisTicket,
  TICKET_PRIORITIES,
  type TicketPriority,
  type TicketProgress,
  type TicketSetup
} from '../../../shared/types'
import { cx, inputCls } from '../lib/cls'
import { api } from '../lib/hooks'
import { formatBytes, formatDateTime, ipcError } from '../lib/format'
import { t, tl } from '../lib/i18n'
import { ReportLanguageSelect } from './ReportLanguageSelect'
import { Badge, Button, Field, Modal } from './ui'

const PRIORITY_LABELS: Record<TicketPriority, string> = {
  P3: tl('P3 - Other'),
  P2: tl('P2 - Reply expected in 1 day'),
  P1: tl('P1 - Reply expected in 4 hours'),
  P0: tl('P0 - Most urgent')
}

/** Where a ticket stands, in VOS's words (its customerStatus). */
const STATUS: Record<string, [label: string, color: string]> = {
  DRAFT: [tl('Draft'), '#8e8e93'],
  SUBMITTED: [tl('Submitted'), '#007aff'],
  ACCEPTED: [tl('Accepted'), '#007aff'],
  PROCESSING: [tl('Processing'), '#ff9f0a'],
  WAITING_CUSTOMER: [tl('Waiting for customer'), '#ff9f0a'],
  SOLUTION_PROVIDED: [tl('Solution provided'), '#30a46c'],
  RESOLVED: [tl('Resolved'), '#30a46c'],
  CLOSED: [tl('Closed'), '#8e8e93'],
  CANCELLED: [tl('Cancelled'), '#8e8e93']
}

/** The contact last entered, kept for the next ticket. */
const CONTACT_KEY = 'rla.ticketContact'

/** The language descriptions were last rewritten in, offered for the next ticket. */
const LANGUAGE_KEY = 'rla.ticketLanguage'

interface Contact {
  name: string
  email: string
  phone: string
}

function savedContact(): Contact | null {
  try {
    const c = JSON.parse(localStorage.getItem(CONTACT_KEY) ?? 'null')
    return c && typeof c.name === 'string' && c.name
      ? { name: c.name, email: String(c.email ?? ''), phone: String(c.phone ?? '') }
      : null
  } catch {
    return null
  }
}

const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path

interface Form {
  title: string
  description: string
  priority: TicketPriority | ''
  occurredAt: string
  contact: Contact
  assigneeEmail: string
  report: boolean
  logs: boolean
  /** Paths of the dump's photos and videos to send. */
  media: string[]
  files: string[]
}

const startingForm = (s: TicketSetup): Form => ({
  title: s.title,
  description: s.description,
  priority: '',
  occurredAt: s.occurredAt,
  contact: savedContact() ?? { name: s.contactName, email: s.contactEmail, phone: '' },
  assigneeEmail: '',
  report: false,
  logs: !!s.logsName,
  media: s.media.filter((m) => m.kind === 'photo').map((m) => m.path),
  files: []
})

function progressText(p: TicketProgress | null): string {
  if (p?.step === 'packing') return t('Packing the logs…')
  if (p?.step === 'uploading') {
    return t('Uploading {name} ({n} of {total})…', {
      name: p.name ?? '',
      n: p.n ?? 1,
      total: p.total ?? 1
    })
  }
  return t('Submitting…')
}

/**
 * Submit ticket: the form of VOS's own Ticket Submission, filled in from the analysis. The ticket
 * goes to the location's project on the server VOS lists its tickets from (main/tickets.ts).
 */
export function TicketDialog({
  meta,
  onClose
}: {
  meta: AnalysisMeta
  onClose: () => void
}): React.JSX.Element {
  const [setup, setSetup] = useState<TicketSetup | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [busy, setBusy] = useState(false)
  const [rewriting, setRewriting] = useState(false)
  const [progress, setProgress] = useState<TicketProgress | null>(null)
  const [error, setError] = useState('')
  const [done, setDone] = useState<AnalysisTicket | null>(null)

  useEffect(() => {
    let cancelled = false
    api.ticketSetup(meta.id).then(
      (s) => {
        if (cancelled) return
        setSetup(s)
        setForm(startingForm(s))
      },
      (e) => !cancelled && setError(ipcError(e))
    )
    return () => {
      cancelled = true
    }
  }, [meta.id])

  useEffect(
    () =>
      api.on('ticket:progress', (id, p) => {
        if (id === meta.id) setProgress(p as TicketProgress)
      }),
    [meta.id]
  )

  const title = t('Submit ticket')
  // a ticket on its way stays in sight: what became of it is only said here
  const close = (): void => {
    if (!busy) onClose()
  }

  if (done) {
    return (
      <Modal
        title={title}
        onClose={onClose}
        width="max-w-md"
        footer={
          <>
            {error && (
              <span className="mr-auto self-center text-[12.5px] text-red-600">{error}</span>
            )}
            <Button variant="secondary" onClick={onClose}>
              {t('Close')}
            </Button>
            <Button
              variant="primary"
              icon={<ExternalLink size={13} />}
              onClick={() => api.openTicketInVos(done.caseNo).catch((e) => setError(ipcError(e)))}
            >
              {t('View in VOS')}
            </Button>
          </>
        }
      >
        <div className="flex gap-3">
          <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-emerald-600" />
          <div className="min-w-0 space-y-1.5 text-[13px]">
            <p className="font-medium text-gray-900">{t('The ticket was submitted.')}</p>
            <p className="selectable font-mono text-[12.5px] break-all text-gray-800">
              {done.caseNo}
            </p>
            <p className="leading-relaxed text-gray-500">
              {t(
                "VOS lists it under Ticket Submission when signed in to {name}. View in VOS opens it and copies the ticket's number, to paste into the search box there.",
                { name: setup?.projectName ?? '' }
              )}
            </p>
          </div>
        </div>
      </Modal>
    )
  }

  if (!setup || !form || setup.problem) {
    return (
      <Modal
        title={title}
        onClose={onClose}
        footer={
          <Button variant="secondary" onClick={onClose}>
            {t('Close')}
          </Button>
        }
      >
        <p
          className={cx(
            'text-[13px] leading-relaxed',
            error ? 'text-red-600' : setup?.problem ? 'text-gray-800' : 'text-gray-500'
          )}
        >
          {error || setup?.problem || t('Loading…')}
        </p>
      </Modal>
    )
  }

  // onto the form as it is by then: a rewritten description arrives while others are being edited
  const update = (patch: Partial<Form>): void => setForm((f) => f && { ...f, ...patch })
  const contact = (patch: Partial<Contact>): void =>
    update({ contact: { ...form.contact, ...patch } })
  const attached =
    (form.report ? 1 : 0) + (form.logs ? 1 : 0) + form.media.length + form.files.length
  const ready =
    !!form.title.trim() &&
    !!form.description.trim() &&
    !!form.priority &&
    !!form.occurredAt &&
    !!form.contact.name.trim() &&
    attached > 0

  const submit = async (): Promise<void> => {
    if (!form.priority) return
    setBusy(true)
    setError('')
    setProgress(null)
    try {
      const ticket = await api.submitTicket(meta.id, {
        title: form.title,
        description: form.description,
        priority: form.priority,
        occurredAt: form.occurredAt,
        contactName: form.contact.name,
        contactEmail: form.contact.email,
        contactPhone: form.contact.phone,
        assigneeEmail: form.assigneeEmail,
        report: form.report,
        logs: form.logs,
        files: [...form.media, ...form.files]
      })
      localStorage.setItem(CONTACT_KEY, JSON.stringify(form.contact))
      setDone(ticket)
    } catch (e) {
      setError(ipcError(e))
    } finally {
      setBusy(false)
    }
  }

  const attach = async (): Promise<void> => {
    const picked = await api.pickTicketFiles()
    if (picked.length) update({ files: [...new Set([...form.files, ...picked])] })
  }

  return (
    <Modal
      title={title}
      onClose={close}
      footer={
        <>
          {busy ? (
            <span className="mr-auto flex min-w-0 items-center gap-2 text-[12.5px] text-gray-600">
              <Loader2 size={13} className="shrink-0 animate-spin text-brand-500" />
              <span className="truncate">{progressText(progress)}</span>
            </span>
          ) : (
            error && <span className="mr-auto self-center text-[12.5px] text-red-600">{error}</span>
          )}
          <Button
            variant="secondary"
            // created on the server from here on: too late to take back
            disabled={busy && progress?.step === 'submitting'}
            onClick={() => (busy ? void api.cancelTicket(meta.id) : onClose())}
          >
            {t('Cancel')}
          </Button>
          <Button
            variant="primary"
            icon={<Send size={13} />}
            disabled={busy || rewriting || !ready}
            onClick={() => void submit()}
          >
            {t('Submit ticket')}
          </Button>
        </>
      }
    >
      <fieldset disabled={busy} className="space-y-4">
        <p className="text-[12.5px] leading-relaxed text-gray-600">
          {t(
            "To the support team, for {name} ({code}). VOS lists it under Ticket Submission, where the site's other tickets are and where the customer can see it too.",
            { name: setup.projectName, code: setup.projectCode }
          )}
        </p>
        <Field label={t('Title')}>
          <input
            className={inputCls}
            value={form.title}
            onChange={(e) => update({ title: e.target.value })}
          />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('Urgency')}>
            <select
              className={inputCls}
              value={form.priority}
              onChange={(e) => update({ priority: e.target.value as TicketPriority })}
            >
              <option value="" disabled>
                {t('Choose…')}
              </option>
              {TICKET_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {t(PRIORITY_LABELS[p])}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('Fault time')} hint={t("On this computer's clock")}>
            <input
              type="datetime-local"
              step={1}
              className={cx(inputCls, 'tabular-nums')}
              value={form.occurredAt.replace(' ', 'T')}
              onChange={(e) => {
                const v = e.target.value.replace('T', ' ')
                update({ occurredAt: v.length === 16 ? `${v}:00` : v.slice(0, 19) })
              }}
            />
          </Field>
          <Field label={t('Contact name')}>
            <input
              className={inputCls}
              value={form.contact.name}
              onChange={(e) => contact({ name: e.target.value })}
            />
          </Field>
          <Field label={t('Contact email (optional)')}>
            <input
              type="email"
              className={inputCls}
              value={form.contact.email}
              onChange={(e) => contact({ email: e.target.value })}
            />
          </Field>
          <Field label={t('Contact phone (optional)')}>
            <input
              type="tel"
              className={inputCls}
              value={form.contact.phone}
              onChange={(e) => contact({ phone: e.target.value })}
            />
          </Field>
          <Field label={t('Assignee email (optional)')}>
            <input
              type="email"
              className={inputCls}
              value={form.assigneeEmail}
              onChange={(e) => update({ assigneeEmail: e.target.value })}
            />
          </Field>
        </div>
        <DescriptionField
          id={meta.id}
          value={form.description}
          onChange={(description) => update({ description })}
          rewriting={rewriting}
          onRewriting={setRewriting}
        />
        <Field
          group
          label={t('Files')}
          hint={attached === 0 ? t('VOS takes no ticket without a file') : undefined}
        >
          <div className="divide-y divide-black/[0.06] rounded-[9px] border border-black/[0.1]">
            {setup.hasReport && (
              <FileCheck
                checked={form.report}
                onChange={(report) => update({ report })}
                name={t('The report')}
                note="report.md"
              />
            )}
            {setup.logsName && (
              <FileCheck
                checked={form.logs}
                onChange={(logs) => update({ logs })}
                name={t("The robot's logs")}
                note={t('{name}, can be hundreds of MB', { name: setup.logsName })}
              />
            )}
            {setup.media.map((m) => (
              <FileCheck
                key={m.path}
                checked={form.media.includes(m.path)}
                onChange={(on) =>
                  update({
                    media: on ? [...form.media, m.path] : form.media.filter((p) => p !== m.path)
                  })
                }
                name={m.name}
                note={formatBytes(m.size)}
              />
            ))}
            {form.files.map((p) => (
              <div key={p} className="flex items-center gap-2.5 px-3 py-2 text-[12.5px]">
                <Paperclip size={13} className="shrink-0 text-gray-400" />
                <span className="min-w-0 flex-1 truncate text-gray-900" title={p}>
                  {fileName(p)}
                </span>
                <button
                  type="button"
                  aria-label={t('Remove')}
                  title={t('Remove')}
                  className="rounded-md p-0.5 text-gray-400 hover:bg-black/[0.05] hover:text-gray-800"
                  onClick={() => update({ files: form.files.filter((x) => x !== p) })}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
            <div className="px-2 py-1.5">
              <Button
                size="sm"
                variant="ghost"
                icon={<Paperclip size={12} />}
                onClick={() => void attach()}
              >
                {t('Attach files…')}
              </Button>
            </div>
          </div>
        </Field>
      </fieldset>
    </Modal>
  )
}

/** The description, with the analysis' agent at hand to put it in another language or change it. */
function DescriptionField({
  id,
  value,
  onChange,
  rewriting,
  onRewriting
}: {
  id: string
  value: string
  onChange: (value: string) => void
  rewriting: boolean
  onRewriting: (on: boolean) => void
}): React.JSX.Element {
  const [language, setLanguage] = useState(() => localStorage.getItem(LANGUAGE_KEY) ?? '')
  const [idea, setIdea] = useState('')
  /** The new text so far, while it is being written. */
  const [live, setLive] = useState('')
  /** What each rewrite replaced and was asked, newest last. */
  const [past, setPast] = useState<{ value: string; idea: string }[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    const off = api.on('ticket:rewrite', (analysisId, text) => {
      if (analysisId === id) setLive(String(text))
    })
    return () => {
      off()
      void api.cancelTicketRewrite(id)
    }
  }, [id])

  const ready = !!idea.trim() || (!!language.trim() && !!value.trim())

  const rewrite = async (): Promise<void> => {
    if (!ready || rewriting) return
    onRewriting(true)
    setError('')
    setLive('')
    try {
      const text = await api.rewriteTicketDescription(id, { description: value, language, idea })
      if (text === null) return
      setPast((p) => [...p, { value, idea }])
      onChange(text)
      setIdea('')
      localStorage.setItem(LANGUAGE_KEY, language)
    } catch (e) {
      setError(ipcError(e))
    } finally {
      onRewriting(false)
    }
  }

  const undo = (): void => {
    const last = past[past.length - 1]
    setPast(past.slice(0, -1))
    onChange(last.value)
    setIdea(last.idea)
  }

  return (
    <Field
      group
      label={t('Description')}
      hint={t("Filled in from the analysis. Check it: it is the agent's conclusion.")}
    >
      <textarea
        aria-label={t('Description')}
        className={cx(
          inputCls,
          'h-52 resize-y leading-relaxed',
          rewriting && 'bg-gray-50 text-gray-500'
        )}
        readOnly={rewriting}
        value={rewriting && live ? live : value}
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="space-y-2 rounded-[9px] border border-black/[0.1] bg-gray-50/70 p-2.5">
        <textarea
          aria-label={t('What the AI should change')}
          className={cx(inputCls, 'resize-y leading-relaxed')}
          rows={2}
          readOnly={rewriting}
          placeholder={t(
            'Tell the AI what to change, e.g. make it shorter, add what to check on site'
          )}
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
          onKeyDown={(e) => {
            // an Enter that picks a word in an input method (Chinese, Japanese…) doesn't send
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void rewrite()
            }
          }}
        />
        <div className="flex items-start gap-2">
          <ReportLanguageSelect
            className="w-60"
            ariaLabel={t('Language of the description')}
            autoLabel={t('Keep its language')}
            disabled={rewriting}
            value={language}
            onChange={setLanguage}
          />
          <div className="flex-1" />
          {past.length > 0 && !rewriting && (
            <Button
              variant="ghost"
              icon={<Undo2 size={13} />}
              title={t('Back to the description before the last change by the AI')}
              onClick={undo}
            >
              {t('Undo')}
            </Button>
          )}
          {rewriting ? (
            <>
              <span className="flex h-8 items-center gap-2 text-[12.5px] text-gray-600">
                <Loader2 size={13} className="animate-spin text-brand-500" />
                {t('Rewriting…')}
              </span>
              <Button icon={<Square size={11} />} onClick={() => void api.cancelTicketRewrite(id)}>
                {t('Stop')}
              </Button>
            </>
          ) : (
            <Button
              icon={<Sparkles size={13} className="text-brand-500" />}
              disabled={!ready}
              onClick={() => void rewrite()}
            >
              {t('Rewrite with AI')}
            </Button>
          )}
        </div>
        {error && <p className="text-[12px] leading-snug text-red-600">{error}</p>}
      </div>
    </Field>
  )
}

function FileCheck({
  checked,
  onChange,
  name,
  note
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  name: string
  note: string
}): React.JSX.Element {
  return (
    <label className="flex items-center gap-2.5 px-3 py-2 text-[12.5px]">
      <input
        type="checkbox"
        className="accent-brand-500"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="shrink-0 text-gray-900">{name}</span>
      <span className="min-w-0 truncate text-[11.5px] text-gray-500">{note}</span>
    </label>
  )
}

/** The tickets submitted from an analysis, with where each stands; a click opens VOS's list. */
export function TicketChips({
  meta,
  className
}: {
  meta: AnalysisMeta
  className?: string
}): React.JSX.Element | null {
  const tickets = meta.tickets ?? []
  const count = tickets.length
  const [error, setError] = useState('')

  // where they stand now; offline, they show what was last known
  useEffect(() => {
    if (count) void api.refreshTickets(meta.id).catch(() => undefined)
  }, [meta.id, count])

  if (!count) return null
  return (
    <div className={cx('flex flex-wrap items-center gap-1.5 text-[12px]', className)}>
      {tickets.map((k) => {
        const [label, color] = STATUS[k.status] ?? [k.status, '#8e8e93']
        return (
          <button
            key={k.ticketId}
            className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-white py-0.5 pr-1 pl-2 text-gray-700 transition-colors hover:border-brand-500/40 hover:text-brand-700"
            title={`${k.title}\n${t('{priority}, submitted {when}', { priority: k.priority, when: formatDateTime(k.submittedAt) })}\n${t("Opens VOS's Ticket Submission and copies the ticket's number, to search for it there")}`}
            onClick={() => {
              setError('')
              api.openTicketInVos(k.caseNo).catch((e) => setError(ipcError(e)))
            }}
          >
            <Ticket size={12} />
            <span className="font-mono text-[11.5px]">{k.caseNo}</span>
            <Badge color={color}>{STATUS[k.status] ? t(label) : label}</Badge>
          </button>
        )
      })}
      {error && <span className="text-red-600">{error}</span>}
    </div>
  )
}
