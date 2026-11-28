import { useMemo, useState } from 'react'
import { Bot, Plus, Save, ScanSearch, Sparkles, Trash2, X } from 'lucide-react'
import { RobotType, RULE_FIELDS } from '../../../shared/types'
import { Badge, Button, Empty, Field, SettingsCard } from '../components/ui'
import { cx, inputBase, inputCls } from '../lib/cls'
import { api, useLibrary, useRobotTypes, useSkills } from '../lib/hooks'
import { useNav } from '../lib/nav'
import { suggestType, unmatchedModels } from '../lib/robot'

const COLORS = [
  '#007aff',
  '#34c759',
  '#ff9f0a',
  '#ff2d55',
  '#af52de',
  '#ff3b30',
  '#30b0c7',
  '#f56c00'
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
    <div className="flex h-full bg-canvas">
      <section className="flex w-72 shrink-0 flex-col border-r border-black/[0.08] bg-canvas">
        <header className="app-drag space-y-2.5 border-b border-black/[0.07] bg-canvas/90 px-3.5 py-3 backdrop-blur-xl">
          <h1 className="text-[15px] font-semibold tracking-[-0.015em] text-gray-900">
            Robot types
          </h1>
          <Button
            size="sm"
            variant="primary"
            icon={<Plus size={13} />}
            onClick={() => go({ page: 'robots', typeId: 'new' })}
          >
            New robot type
          </Button>
        </header>
        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
          {types.map((t) => {
            const isSelected = selected?.id === t.id && typeId !== 'new'
            return (
              <button
                key={t.id}
                onClick={() => go({ page: 'robots', typeId: t.id })}
                className={cx(
                  'block w-full rounded-[9px] px-3 py-2.5 text-left transition-colors',
                  isSelected
                    ? 'bg-brand-500/[0.12] shadow-[inset_0_0_0_0.5px_rgba(245,108,0,0.18)]'
                    : 'hover:bg-black/[0.045]'
                )}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full ring-2 ring-white"
                    style={{ background: t.color }}
                  />
                  <span
                    className={cx(
                      'flex-1 truncate text-[13px]',
                      isSelected ? 'font-semibold text-brand-900' : 'font-medium text-gray-900'
                    )}
                  >
                    {t.name}
                  </span>
                  <span className="text-[11.5px] text-gray-400 tabular-nums">
                    {counts.get(t.id) ?? 0} dump{counts.get(t.id) === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="mt-0.5 pl-4.5 text-[11.5px] text-gray-500 tabular-nums">
                  {t.skills.length} skill{t.skills.length === 1 ? '' : 's'} · {t.rules.length} rule
                  {t.rules.length === 1 ? '' : 's'}
                </div>
              </button>
            )
          })}
          {newModels.length > 0 && (
            <div className="mt-2 space-y-2 rounded-[10px] border border-amber-500/25 bg-amber-500/[0.08] p-3">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-amber-800">
                <ScanSearch size={13} />
                New models found in your dumps
              </div>
              {newModels.map((m) => (
                <div key={m.model} className="flex items-center gap-2 text-[12px]">
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-mono font-medium text-gray-900">{m.model}</span>
                    <span className="text-gray-500">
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
                    Create
                  </Button>
                </div>
              ))}
            </div>
          )}
          {noParams > 0 && (
            <div className="p-2.5 text-[11.5px] leading-snug text-amber-700">
              {noParams} dump{noParams === 1 ? ' has' : 's have'} no params-v9.json. Set their type
              on the Log dumps page or add a &quot;dump folder path&quot; rule.
            </div>
          )}
        </div>
      </section>
      <section className="min-w-0 flex-1 overflow-y-auto bg-canvas">
        {draft ? (
          <TypeEditor
            key={isNew ? `new:${prefill?.name ?? ''}` : draft.id}
            initial={draft}
            onSaved={(id) => go({ page: 'robots', typeId: id })}
            onDeleted={() => go({ page: 'robots' })}
          />
        ) : (
          <Empty icon={<Bot size={30} strokeWidth={1.6} />} title="No robot types">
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
    <div className="flex min-h-full flex-col">
      <header className="app-drag sticky top-0 z-10 flex min-h-[56px] flex-wrap items-center gap-3 border-b border-black/[0.08] bg-canvas/85 px-6 py-2.5 backdrop-blur-xl">
        <label
          className="relative flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-black/[0.12] bg-white shadow-2xs"
          title="Pick badge color"
        >
          <span className="h-5 w-5 rounded-full" style={{ background: t.color }} />
          <input
            type="color"
            value={t.color}
            onChange={(e) => set('color', e.target.value)}
            className="absolute inset-0 cursor-pointer opacity-0"
          />
        </label>
        <input
          className={cx(inputCls, 'min-w-44 flex-1 text-[15px] font-semibold')}
          value={t.name}
          onChange={(e) => set('name', e.target.value)}
        />
        {msg && <span className="text-[12.5px] font-medium text-emerald-600">{msg}</span>}
        <Button
          size="sm"
          variant="primary"
          icon={<Save size={13} />}
          disabled={!dirty && !!t.id}
          onClick={save}
        >
          Save
        </Button>
        {t.id && (
          <Button
            size="sm"
            variant="danger"
            icon={<Trash2 size={13} />}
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
      </header>

      <div className="mx-auto w-full max-w-3xl space-y-6 p-6">
        <SettingsCard title="General">
          <div className="grid grid-cols-2 gap-4 p-4">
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
        </SettingsCard>

        <SettingsCard
          title="Detection rules"
          description="A dump gets this type when any rule matches (case-insensitive regular expression). Values come from params-v9.json."
        >
          <div className="space-y-3 p-4">
            {t.rules.map((r, i) => (
              <div key={i} className="flex items-center gap-2">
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
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-red-500/10 hover:text-red-600"
                  onClick={() =>
                    set(
                      'rules',
                      t.rules.filter((_, j) => j !== i)
                    )
                  }
                >
                  <X size={14} />
                </button>
              </div>
            ))}
            <Button
              size="sm"
              icon={<Plus size={12} />}
              onClick={() => set('rules', [...t.rules, { field: 'robot_type_name', pattern: '' }])}
            >
              Add rule
            </Button>
          </div>
          <div className="space-y-2 bg-canvas/45 px-4 py-3 text-[12px]">
            <div className="text-gray-700 tabular-nums">
              Matches <b>{matches.length}</b> of {lib.dumps.length} dumps in the library
              {matches.length > 0 && (
                <span className="text-gray-500">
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
              <div className="flex flex-wrap items-center gap-1 text-gray-500">
                <span>Robot types seen in your dumps:</span>
                {knownValues.map((v) => (
                  <Badge key={v} className="font-mono">
                    {v}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </SettingsCard>

        <SettingsCard
          title="Skills for this robot type"
          description="Pre-selected when you start an analysis of this robot type (you can still change them per analysis)."
        >
          <div className="p-4">
            {skills.length === 0 ? (
              <p className="text-[13px] text-gray-500">No skills in the library yet.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {skills.map((s) => {
                  const on = t.skills.includes(s.id)
                  return (
                    <label
                      key={s.id}
                      className={cx(
                        'flex cursor-pointer gap-2.5 rounded-[9px] border p-2.5 transition-colors',
                        on
                          ? 'border-brand-500/35 bg-brand-500/[0.07]'
                          : 'border-black/[0.08] bg-canvas/50 hover:border-black/[0.15] hover:bg-canvas'
                      )}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 shrink-0"
                        checked={on}
                        onChange={(e) =>
                          set(
                            'skills',
                            e.target.checked
                              ? [...t.skills, s.id]
                              : t.skills.filter((x) => x !== s.id)
                          )
                        }
                      />
                      <span className="min-w-0">
                        <span className="flex items-center gap-1 text-[13px] font-medium text-gray-900">
                          <Sparkles size={12} className="shrink-0 text-brand-500" />
                          <span className="truncate">{s.id}</span>
                        </span>
                        <span className="mt-0.5 line-clamp-2 text-[11.5px] text-gray-500">
                          {s.description}
                        </span>
                      </span>
                    </label>
                  )
                })}
              </div>
            )}
          </div>
        </SettingsCard>

        <SettingsCard
          title="Notes for the agent"
          description="Site or robot knowledge added to the agent's instructions for every analysis of this type — e.g. time zone of the site, known quirks, who to escalate to."
        >
          <div className="p-4">
            <textarea
              className={cx(inputCls, 'h-32 resize-y font-mono text-[12px]')}
              value={t.notes}
              onChange={(e) => set('notes', e.target.value)}
              placeholder={
                'e.g.\n- Site A robots log in local time UTC-6.\n- Floor codes in aisle 12 are known to be worn.'
              }
            />
          </div>
        </SettingsCard>
      </div>
    </div>
  )
}
