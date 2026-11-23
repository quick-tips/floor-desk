import { useMemo, useState } from 'react'
import { Bot, Plus, Save, ScanSearch, Sparkles, Trash2, X } from 'lucide-react'
import { RobotType, RULE_FIELDS } from '../../../shared/types'
import { Badge, Button, Empty, Field } from '../components/ui'
import { cx, inputBase, inputCls } from '../lib/cls'
import { api, useLibrary, useRobotTypes, useSkills } from '../lib/hooks'
import { useNav } from '../lib/nav'
import { suggestType, unmatchedModels } from '../lib/robot'

const COLORS = [
  '#38bdf8',
  '#34d399',
  '#fbbf24',
  '#f472b6',
  '#a78bfa',
  '#fb7185',
  '#2dd4bf',
  '#f97316'
]

function blank(): RobotType {
  return {
    id: '',
    name: 'New robot type',
    vendor: '',
    description: '',
    color: COLORS[Math.floor(Math.random() * COLORS.length)],
    rules: [{ field: 'robot_type_name', pattern: '' }],
    skills: [],
    notes: ''
  }
}

export default function RobotTypesPage({
  typeId,
  prefill
}: {
  typeId?: string
  prefill?: Partial<RobotType>
}): React.JSX.Element {
  const [types] = useRobotTypes()
  const [lib] = useLibrary()
  const { go } = useNav()
  const isNew = typeId === 'new'
  const selected = isNew ? undefined : (types.find((t) => t.id === typeId) ?? types[0])
  // a fresh (optionally pre-filled) type each time "New robot type" is opened
  const fresh = useMemo(() => (isNew ? { ...blank(), ...prefill } : null), [isNew, prefill])
  const draft = isNew ? fresh : (selected ?? null)

  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const d of lib.dumps) {
      const id = d.overrideTypeId ?? d.detectedTypeId
      if (id) m.set(id, (m.get(id) ?? 0) + 1)
    }
    return m
  }, [lib.dumps])
  const unassigned = lib.dumps.filter((d) => !(d.overrideTypeId ?? d.detectedTypeId))
  const newModels = unmatchedModels(lib.dumps, types)
  const noParams = unassigned.length - newModels.reduce((n, m) => n + m.dumps.length, 0)

  return (
    <div className="flex h-full">
      <section className="flex w-72 shrink-0 flex-col border-r border-slate-800">
        <header className="space-y-2 border-b border-slate-800 p-3">
          <h1 className="text-lg font-semibold">Robot types</h1>
          <Button
            size="sm"
            variant="primary"
            icon={<Plus size={13} />}
            onClick={() => go({ page: 'robots', typeId: 'new' })}
          >
            New robot type
          </Button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {types.map((t) => (
            <button
              key={t.id}
              onClick={() => go({ page: 'robots', typeId: t.id })}
              className={cx(
                'block w-full border-b border-slate-800/70 px-3 py-2.5 text-left',
                selected?.id === t.id && typeId !== 'new' ? 'bg-sky-950/40' : 'hover:bg-slate-900'
              )}
            >
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: t.color }} />
                <span className="flex-1 truncate text-sm text-slate-100">{t.name}</span>
                <span className="text-xs text-slate-500">
                  {counts.get(t.id) ?? 0} dump{counts.get(t.id) === 1 ? '' : 's'}
                </span>
              </div>
              <div className="mt-0.5 pl-4.5 text-xs text-slate-500">
                {t.skills.length} skill{t.skills.length === 1 ? '' : 's'} · {t.rules.length} rule
                {t.rules.length === 1 ? '' : 's'}
              </div>
            </button>
          ))}
          {newModels.length > 0 && (
            <div className="space-y-2 border-b border-slate-800 bg-amber-950/20 p-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-amber-300">
                <ScanSearch size={13} />
                New models found in your dumps
              </div>
              {newModels.map((m) => (
                <div key={m.model} className="flex items-center gap-2 text-xs">
                  <span className="flex-1 truncate">
                    <span className="font-mono text-slate-100">{m.model}</span>
                    <span className="text-slate-500">
                      {' '}
                      · {m.dumps.length} dump{m.dumps.length === 1 ? '' : 's'}
                      {m.family ? ` · ${m.family}` : ''}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    onClick={() =>
                      go({
                        page: 'robots',
                        typeId: 'new',
                        prefill: suggestType(m, lib.dumps, types)
                      })
                    }
                  >
                    Create type
                  </Button>
                </div>
              ))}
            </div>
          )}
          {noParams > 0 && (
            <div className="p-3 text-xs text-amber-300/80">
              {noParams} dump{noParams === 1 ? ' has' : 's have'} no params-v9.json. Set their type
              on the Log dumps page or add a &quot;dump folder path&quot; rule.
            </div>
          )}
        </div>
      </section>
      <section className="min-w-0 flex-1 overflow-y-auto">
        {draft ? (
          <TypeEditor
            key={isNew ? `new:${prefill?.name ?? ''}` : draft.id}
            initial={draft}
            onSaved={(id) => go({ page: 'robots', typeId: id })}
            onDeleted={() => go({ page: 'robots' })}
          />
        ) : (
          <Empty icon={<Bot size={40} />} title="No robot types">
            Create one per kind of robot. Each type has detection rules (matched against
            params-v9.json) and the skills the agent gets.
          </Empty>
        )}
      </section>
    </div>
  )
}

function TypeEditor({
  initial,
  onSaved,
  onDeleted
}: {
  initial: RobotType
  onSaved: (id: string) => void
  onDeleted: () => void
}): React.JSX.Element {
  const [t, setT] = useState<RobotType>(initial)
  const [skills] = useSkills()
  const [lib] = useLibrary()
  const [msg, setMsg] = useState('')
  const set = <K extends keyof RobotType>(k: K, v: RobotType[K]): void => setT({ ...t, [k]: v })
  const dirty = JSON.stringify(t) !== JSON.stringify(initial)

  // live preview of which dumps the rules would match
  const matches = useMemo(() => {
    const ok = (value: string | undefined, pattern: string): boolean => {
      if (!value || !pattern) return false
      try {
        return new RegExp(pattern, 'i').test(value)
      } catch {
        return false
      }
    }
    return lib.dumps.filter((d) =>
      t.rules.some((r) => {
        const v =
          r.field === 'path'
            ? d.path
            : r.field === 'agv_model'
              ? d.robot.agvModel
              : r.field === 'robot_type_name'
                ? d.robot.robotTypeName
                : r.field === 'robot_type'
                  ? d.robot.robotType
                  : r.field === 'robot_type_code'
                    ? d.robot.robotTypeCode
                    : d.robot.robotCode
        return ok(v, r.pattern)
      })
    )
  }, [lib.dumps, t.rules])

  const knownValues = useMemo(() => {
    const vals = new Set<string>()
    for (const d of lib.dumps) {
      const r = d.robot
      if (r.robotTypeName || r.robotType)
        vals.add([r.robotTypeName, r.robotType, r.robotTypeCode].filter(Boolean).join(' / '))
    }
    return [...vals]
  }, [lib.dumps])

  const save = async (): Promise<void> => {
    const list = await api.saveRobotType(t)
    const saved = t.id ? list.find((x) => x.id === t.id) : list[list.length - 1]
    setMsg('Saved')
    setTimeout(() => setMsg(''), 2000)
    if (saved) onSaved(saved.id)
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <div className="flex items-center gap-3">
        <input
          type="color"
          value={t.color}
          onChange={(e) => set('color', e.target.value)}
          className="h-8 w-8 cursor-pointer rounded border-0 bg-transparent"
        />
        <input
          className={cx(inputCls, 'text-lg font-semibold')}
          value={t.name}
          onChange={(e) => set('name', e.target.value)}
        />
        <span className="text-sm text-emerald-400">{msg}</span>
        <Button
          variant="primary"
          icon={<Save size={15} />}
          disabled={!dirty && !!t.id}
          onClick={save}
        >
          Save
        </Button>
        {t.id && (
          <Button
            variant="danger"
            icon={<Trash2 size={15} />}
            onClick={async () => {
              if (
                await api.confirm(
                  `Delete robot type "${t.name}"?`,
                  'Dumps of this type become unassigned. Skills are not deleted.',
                  'Delete'
                )
              ) {
                await api.deleteRobotType(t.id)
                onDeleted()
              }
            }}
          />
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Vendor">
          <input
            className={inputCls}
            value={t.vendor}
            onChange={(e) => set('vendor', e.target.value)}
            placeholder="e.g. Quicktron"
          />
        </Field>
        <Field label="Description">
          <input
            className={inputCls}
            value={t.description}
            onChange={(e) => set('description', e.target.value)}
          />
        </Field>
      </div>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Detection rules</h3>
        <p className="text-xs text-slate-500">
          A dump gets this type when <b>any</b> rule matches (case-insensitive regular expression).
          Values come from the dump&apos;s params-v9.json. You can always override the type per
          dump.
        </p>
        {t.rules.map((r, i) => (
          <div key={i} className="flex gap-2">
            <select
              className={cx(inputBase, 'w-72 shrink-0')}
              value={r.field}
              onChange={(e) =>
                set(
                  'rules',
                  t.rules.map((x, j) =>
                    j === i ? { ...x, field: e.target.value as typeof r.field } : x
                  )
                )
              }
            >
              {RULE_FIELDS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
            <input
              className={cx(inputCls, 'font-mono')}
              value={r.pattern}
              placeholder="regex, e.g. ^M5$"
              onChange={(e) =>
                set(
                  'rules',
                  t.rules.map((x, j) => (j === i ? { ...x, pattern: e.target.value } : x))
                )
              }
            />
            <button
              className="text-slate-500 hover:text-rose-300"
              onClick={() =>
                set(
                  'rules',
                  t.rules.filter((_, j) => j !== i)
                )
              }
            >
              <X size={16} />
            </button>
          </div>
        ))}
        <Button
          size="sm"
          icon={<Plus size={13} />}
          onClick={() => set('rules', [...t.rules, { field: 'robot_type_name', pattern: '' }])}
        >
          Add rule
        </Button>
        <div className="text-xs text-slate-400">
          Matches {matches.length} of {lib.dumps.length} dumps in the library
          {matches.length > 0 && (
            <span className="text-slate-500">
              {' '}
              (
              {matches
                .slice(0, 4)
                .map((d) => d.name)
                .join(', ')}
              {matches.length > 4 ? ', …' : ''})
            </span>
          )}
        </div>
        {knownValues.length > 0 && (
          <div className="text-xs text-slate-500">
            Robot types seen in your dumps:{' '}
            {knownValues.map((v) => (
              <Badge key={v} className="mr-1 font-mono">
                {v}
              </Badge>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Skills for this robot type</h3>
        <p className="text-xs text-slate-500">
          Pre-selected when you start an analysis of this robot type (you can still change them per
          analysis).
        </p>
        {skills.length === 0 && (
          <p className="text-sm text-slate-500">No skills in the library yet.</p>
        )}
        <div className="grid grid-cols-2 gap-1.5">
          {skills.map((s) => (
            <label
              key={s.id}
              className={cx(
                'flex cursor-pointer gap-2 rounded-md border p-2',
                t.skills.includes(s.id)
                  ? 'border-sky-700 bg-sky-950/40'
                  : 'border-slate-800 hover:border-slate-700'
              )}
            >
              <input
                type="checkbox"
                className="mt-0.5"
                checked={t.skills.includes(s.id)}
                onChange={(e) =>
                  set(
                    'skills',
                    e.target.checked ? [...t.skills, s.id] : t.skills.filter((x) => x !== s.id)
                  )
                }
              />
              <span className="min-w-0">
                <span className="flex items-center gap-1 text-sm">
                  <Sparkles size={12} className="text-sky-400" />
                  {s.id}
                </span>
                <span className="line-clamp-2 text-xs text-slate-500">{s.description}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Notes for the agent</h3>
        <p className="text-xs text-slate-500">
          Site or robot knowledge added to the agent&apos;s instructions for every analysis of this
          type — e.g. time zone of the site, known quirks, who to escalate to.
        </p>
        <textarea
          className={cx(inputCls, 'h-32 resize-y font-mono text-xs')}
          value={t.notes}
          onChange={(e) => set('notes', e.target.value)}
          placeholder={
            'e.g.\n- Site A robots log in local time UTC-6.\n- Floor codes in aisle 12 are known to be worn.'
          }
        />
      </section>
    </div>
  )
}
