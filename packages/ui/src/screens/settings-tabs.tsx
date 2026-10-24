import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  NOTIFICATION_EVENTS, NOTIFICATION_RECIPIENTS, TYPE_LABEL,
  type NotificationEvent, type NotificationRecipient, type PermissionAction, type RuleSetField, type RuleTriggerKind,
} from '@waggle/contracts'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Icon, icons } from '@/components/icon'

/**
 * 프로젝트 설정의 나머지 탭들 — 시안 Set5~Set12.
 *
 * 설정 화면 전체가 **fail-closed** 다(project-settings.tsx). 서버가 끊기면 편집을 잠근다.
 * 여기 탭들도 같은 규칙을 따르며, 저장에 실패하면 **화면 값을 되돌린다** — 서버가
 * 받지 않은 값을 화면이 들고 있으면 다음에 열었을 때 조용히 사라진다.
 */

interface Member { id: string; name: string; active: boolean }

const inputCls = 'w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground'
const btnCls = 'rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60'
const thCls = 'px-2 py-1.5 text-left text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary'

function useMembers(): Member[] {
  const [members, setMembers] = useState<Member[]>([])
  useEffect(() => { void api.get<Member[]>('/api/members').then(setMembers).catch(() => undefined) }, [])
  return members
}

/**
 * 낭독 영역 — **비어 있어도 자리에 둔다**(글과 함께 생기는 영역은 낭독기가 놓친다, `skills.tsx` 와 같은 규칙).
 * 비었을 때는 흐름에서 빠져(`absolute`) 세로 틈을 만들지 않는다. 되면 `status`, 안 되면 `alert`.
 */
export function LiveRegion({ role, children }: { role: 'status' | 'alert'; children: ReactNode }) {
  return <div role={role} className={children ? undefined : 'absolute'}>{children}</div>
}

/** 저장 결과를 한 줄로. 성공은 조용히 사라지고, 실패는 남는다. 둘 다 낭독 영역 안에 그린다. */
function Note({ note }: { note: { tone: 'ok' | 'bad'; text: string } | null }) {
  const line = (tone: 'ok' | 'bad') => note?.tone === tone && (
    <p className={cn(
      'm-0 flex items-center gap-2 rounded-lg border px-3 py-2 text-body-sm',
      tone === 'ok' ? 'border-line bg-inset text-foreground' : 'border-border bg-danger-surface text-danger',
    )}>
      {tone === 'bad' && <Icon paths={icons.warning} size={14} className="flex-none" />}
      {note.text}
    </p>
  )
  return (
    <>
      <LiveRegion role="status">{line('ok')}</LiveRegion>
      <LiveRegion role="alert">{line('bad')}</LiveRegion>
    </>
  )
}

/**
 * 줄의 이름 — 마지막으로 **저장된** 이름이다. 줄마다 같은 «삭제»·«이름» 이 서면 낭독으로는 어느 줄인지
 * 모른다. 그런데 고치는 중인 값을 이름에 붙이면 칸의 이름이 글자를 칠 때마다 바뀐다 — 그래서 저장된 값.
 */
function useSavedNames(): [Record<string, string>, (rows: Array<{ id: string; name: string }>) => void, (id: string, name: string) => void] {
  const [names, setNames] = useState<Record<string, string>>({})
  const reset = useCallback((rows: Array<{ id: string; name: string }>) => setNames(Object.fromEntries(rows.map((r) => [r.id, r.name]))), [])
  const put = useCallback((id: string, name: string) => setNames((n) => ({ ...n, [id]: name })), [])
  return [names, reset, put]
}

// ═══════════════════════════ 이슈 타입 (Set5) ═══════════════════════════

interface TypeDef { id: string; key: string; name: string; level: string; icon: string; active: boolean; builtin: boolean }

/** 레벨 이름 — 표에 `standard` 가 그대로 찍히면 읽는 사람이 코드를 봐야 한다. */
const LEVEL_LABEL: Record<string, string> = { epic: '에픽', standard: '이슈', subtask: '하위 이슈' }

export function TypesTab({ projectId, locked }: { projectId: string; locked: boolean }) {
  const [types, setTypes] = useState<TypeDef[]>([])
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState({ key: '', name: '', level: 'standard' })
  const [names, resetNames] = useSavedNames()

  const load = useCallback(async () => {
    const t = await api.get<TypeDef[]>(`/api/projects/${projectId}/issue-types`)
    setTypes(t)
    resetNames(t)
    // 사용 건수 — 타입을 끌 수 있는지 판단하는 근거이자 화면에 그대로 뜨는 숫자다
    const entries = await Promise.all(t.map(async (d) => {
      try {
        const r = await api.post<{ total: number }>('/api/issues/query', {
          q: { kind: 'group', join: 'and', nodes: [{ kind: 'cond', field: 'type', op: '=', values: [TYPE_LABEL[d.key] ?? d.name] }] },
          limit: 1,
        })
        return [d.key, r.total] as const
      } catch { return [d.key, 0] as const }
    }))
    setCounts(Object.fromEntries(entries))
  }, [projectId, resetNames])

  useEffect(() => { void load().catch((e) => setNote({ tone: 'bad', text: (e as ApiError).message })) }, [load])

  const patch = async (t: TypeDef, body: Record<string, unknown>) => {
    try {
      await api.patch(`/api/projects/${projectId}/issue-types/${t.id}`, body)
      setNote(null)
      await load()
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).message })
      await load()
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Note note={note} />
      <table className="w-full border-collapse text-body-sm">
        <thead>
          <tr className="border-b border-line">
            {['아이콘', '이름', '레벨', '사용', '작업'].map((h) => <th key={h} className={thCls}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {types.map((t) => (
            <tr key={t.id} className={cn('border-b border-line', !t.active && 'opacity-60')}>
              <td className="px-2 py-1.5">
                <input
                  value={t.icon}
                  disabled={locked}
                  onChange={(e) => setTypes((p) => p.map((x) => (x.id === t.id ? { ...x, icon: e.target.value } : x)))}
                  onBlur={(e) => { if (e.target.value !== t.icon) return; void patch(t, { icon: t.icon }) }}
                  aria-label={`${t.name} 아이콘`}
                  className="w-10 rounded border border-line bg-canvas px-1 py-0.5 text-center text-body-sm text-foreground"
                />
              </td>
              <td className="px-2 py-1.5">
                <input
                  value={t.name}
                  disabled={locked}
                  onChange={(e) => setTypes((p) => p.map((x) => (x.id === t.id ? { ...x, name: e.target.value } : x)))}
                  onBlur={() => void patch(t, { name: t.name })}
                  aria-label={`${t.key} 이름`}
                  className={inputCls}
                />
              </td>
              <td className="px-2 py-1.5">
                {t.builtin
                  ? <span className="text-ink-secondary">{LEVEL_LABEL[t.level] ?? t.level}</span>
                  : (
                    <select
                      value={t.level}
                      disabled={locked}
                      onChange={(e) => void patch(t, { level: e.target.value })}
                      aria-label={`${t.name} 레벨`}
                      className="rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground"
                    >
                      <option value="standard">{LEVEL_LABEL.standard}</option>
                      <option value="subtask">{LEVEL_LABEL.subtask}</option>
                    </select>
                  )}
              </td>
              <td className="px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{counts[t.key] ?? 0}</td>
              <td className="px-2 py-1.5">
                <button
                  onClick={() => void patch(t, { active: !t.active })}
                  disabled={locked}
                  aria-label={`${names[t.id] ?? t.name} ${t.active ? '끄기' : '켜기'}`}
                  className={btnCls}
                >
                  {t.active ? '끄기' : '켜기'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {adding
        ? (
          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-line p-3">
            <label className="flex-1">
              <span className="block text-label text-ink-secondary">키</span>
              <input value={draft.key} onChange={(e) => setDraft({ ...draft, key: e.target.value })} placeholder="spike" className={inputCls} />
            </label>
            <label className="flex-1">
              <span className="block text-label text-ink-secondary">이름</span>
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="스파이크" className={inputCls} />
            </label>
            <label>
              <span className="block text-label text-ink-secondary">레벨</span>
              {/* 이름을 따로 단다 — 감싼 라벨만 두면 고른 값까지 이름에 붙는다(«레벨 이슈»). */}
              <select value={draft.level} onChange={(e) => setDraft({ ...draft, level: e.target.value })} aria-label="레벨" className="rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground">
                <option value="standard">{LEVEL_LABEL.standard}</option>
                <option value="subtask">{LEVEL_LABEL.subtask}</option>
              </select>
            </label>
            <button
              onClick={async () => {
                if (!draft.key.trim() || !draft.name.trim()) { setNote({ tone: 'bad', text: '키와 이름을 모두 적어야 합니다.' }); return }
                try {
                  await api.post(`/api/projects/${projectId}/issue-types`, draft)
                  setDraft({ key: '', name: '', level: 'standard' }); setAdding(false); setNote(null); await load()
                } catch (e) { setNote({ tone: 'bad', text: (e as ApiError).message }) }
              }}
              className={btnCls}
            >
              만들기
            </button>
            <button onClick={() => setAdding(false)} className={btnCls}>취소</button>
          </div>
        )
        : <button onClick={() => setAdding(true)} disabled={locked} className={cn(btnCls, 'self-start')}>타입 추가</button>}
    </div>
  )
}

// ═══════════════════════════ 필드 (Set6) ═══════════════════════════

interface FieldDef { id: string; name: string; kind: string; options: string[]; required: boolean; appliesTo: string[] }

const FIELD_KINDS = [
  { id: 'text', label: '텍스트' }, { id: 'textarea', label: '여러 줄' }, { id: 'number', label: '숫자' },
  { id: 'select', label: '선택' }, { id: 'multiselect', label: '다중 선택' }, { id: 'date', label: '날짜' },
  { id: 'user', label: '사용자' }, { id: 'checkbox', label: '체크박스' }, { id: 'url', label: 'URL' },
] as const

export function FieldsTab({ projectId, locked }: { projectId: string; locked: boolean }) {
  const [fields, setFields] = useState<FieldDef[]>([])
  const [types, setTypes] = useState<TypeDef[]>([])
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState({ name: '', kind: 'text', required: false, appliesTo: [] as string[], options: '' })
  const [names, resetNames, putName] = useSavedNames()

  const load = useCallback(async () => {
    const [f, t] = await Promise.all([
      api.get<FieldDef[]>(`/api/projects/${projectId}/custom-fields`),
      api.get<TypeDef[]>(`/api/projects/${projectId}/issue-types`),
    ])
    setFields(f); setTypes(t); resetNames(f)
  }, [projectId, resetNames])

  useEffect(() => { void load().catch((e) => setNote({ tone: 'bad', text: (e as ApiError).message })) }, [load])

  return (
    <div className="flex flex-col gap-3">
      <Note note={note} />
      {fields.length === 0
        ? <p className="m-0 text-body-sm text-ink-secondary">아직 정의한 필드가 없습니다.</p>
        : (
          <table className="w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line">
                {['이름', '타입', '적용 타입', '필수', '작업'].map((h) => <th key={h} className={thCls}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {fields.map((f) => {
                const n = names[f.id] ?? f.name
                return (
                <tr key={f.id} className="border-b border-line">
                  <td className="px-2 py-1.5">
                    <input
                      value={f.name}
                      disabled={locked}
                      onChange={(e) => setFields((p) => p.map((x) => (x.id === f.id ? { ...x, name: e.target.value } : x)))}
                      onBlur={async () => {
                        try { await api.patch(`/api/projects/${projectId}/custom-fields/${f.id}`, { name: f.name }); putName(f.id, f.name) }
                        catch (e) { setNote({ tone: 'bad', text: (e as ApiError).message }); await load() }
                      }}
                      aria-label={`${n} 이름`}
                      className={inputCls}
                    />
                  </td>
                  <td className="px-2 py-1.5 text-ink-secondary">{FIELD_KINDS.find((k) => k.id === f.kind)?.label ?? f.kind}</td>
                  <td className="px-2 py-1.5 text-ink-secondary">
                    {f.appliesTo.length === 0 ? '전체' : f.appliesTo.map((k) => types.find((t) => t.key === k)?.name ?? k).join(' · ')}
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="checkbox"
                      checked={f.required}
                      disabled={locked}
                      onChange={async (e) => {
                        try { await api.patch(`/api/projects/${projectId}/custom-fields/${f.id}`, { required: e.target.checked }); await load() }
                        catch (err) { setNote({ tone: 'bad', text: (err as ApiError).message }) }
                      }}
                      aria-label={`${n} 필수`}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <button
                      onClick={async () => {
                        try { await api.delete(`/api/projects/${projectId}/custom-fields/${f.id}`); await load() }
                        catch (e) { setNote({ tone: 'bad', text: (e as ApiError).message }) }
                      }}
                      disabled={locked}
                      aria-label={`${n} 삭제`}
                      className={btnCls}
                    >
                      삭제
                    </button>
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
        )}

      {adding
        ? (
          <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
            <div className="flex gap-2">
              <label className="flex-1">
                <span className="block text-label text-ink-secondary">이름</span>
                <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={inputCls} />
              </label>
              <label>
                <span className="block text-label text-ink-secondary">타입</span>
                {/* 이름을 따로 단다 — 감싼 라벨만 두면 고른 값까지 이름에 붙는다(«타입 텍스트»). */}
                <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })} aria-label="타입" className="rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground">
                  {FIELD_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                </select>
              </label>
              <label className="flex items-end gap-1.5 pb-2 text-body-sm text-foreground">
                <input type="checkbox" checked={draft.required} onChange={(e) => setDraft({ ...draft, required: e.target.checked })} />
                필수
              </label>
            </div>
            {(draft.kind === 'select' || draft.kind === 'multiselect') && (
              <label>
                <span className="block text-label text-ink-secondary">선택지 (쉼표로 구분)</span>
                <input value={draft.options} onChange={(e) => setDraft({ ...draft, options: e.target.value })} placeholder="낮음, 보통, 높음" className={inputCls} />
              </label>
            )}
            <div>
              <span className="block text-label text-ink-secondary">적용 타입 — 고르지 않으면 전체</span>
              <div className="mt-1 flex flex-wrap gap-2">
                {types.map((t) => (
                  <label key={t.id} className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-body-sm text-foreground">
                    <input
                      type="checkbox"
                      checked={draft.appliesTo.includes(t.key)}
                      onChange={(e) => setDraft({
                        ...draft,
                        appliesTo: e.target.checked ? [...draft.appliesTo, t.key] : draft.appliesTo.filter((k) => k !== t.key),
                      })}
                    />
                    {t.name}
                  </label>
                ))}
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  if (!draft.name.trim()) { setNote({ tone: 'bad', text: '필드 이름을 적어야 합니다.' }); return }
                  try {
                    await api.post(`/api/projects/${projectId}/custom-fields`, {
                      name: draft.name.trim(), kind: draft.kind, required: draft.required,
                      appliesTo: draft.appliesTo,
                      options: draft.options.split(',').map((o) => o.trim()).filter(Boolean),
                    })
                    setDraft({ name: '', kind: 'text', required: false, appliesTo: [], options: '' })
                    setAdding(false); setNote(null); await load()
                  } catch (e) { setNote({ tone: 'bad', text: (e as ApiError).message }) }
                }}
                className={btnCls}
              >
                만들기
              </button>
              <button onClick={() => setAdding(false)} className={btnCls}>취소</button>
            </div>
          </div>
        )
        : <button onClick={() => setAdding(true)} disabled={locked} className={cn(btnCls, 'self-start')}>필드 추가</button>}
    </div>
  )
}

// ═══════════════════════════ 화면 배치 (Set7) ═══════════════════════════

interface LayoutRow { key: string; label: string; hidden?: boolean; required?: boolean }

/** 제목·설명은 숨길 수 없다 — 서버도 같은 판단을 한다(required_field_hidden). */
const UNHIDEABLE = new Set(['title', 'description'])

export function ScreensTab({ projectId, locked }: { projectId: string; locked: boolean }) {
  const [types, setTypes] = useState<TypeDef[]>([])
  const [typeKey, setTypeKey] = useState<string>('')
  const [rows, setRows] = useState<LayoutRow[]>([])
  const [fields, setFields] = useState<FieldDef[]>([])
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)

  useEffect(() => {
    void (async () => {
      const [t, f] = await Promise.all([
        api.get<TypeDef[]>(`/api/projects/${projectId}/issue-types`),
        api.get<FieldDef[]>(`/api/projects/${projectId}/custom-fields`),
      ])
      setTypes(t); setFields(f)
      setTypeKey((k) => k || t[0]?.key || '')
    })().catch((e) => setNote({ tone: 'bad', text: (e as ApiError).message }))
  }, [projectId])

  const builtIn = useMemo((): LayoutRow[] => ([
    { key: 'title', label: '제목' },
    { key: 'description', label: '설명' },
    { key: 'dod', label: '완료 조건' },
    { key: 'attachments', label: '첨부' },
    { key: 'size', label: '크기' },
    { key: 'labels', label: '라벨' },
  ]), [])

  const load = useCallback(async (key: string) => {
    if (!key) return
    const r = await api.get<{ typeKey: string; layout: LayoutRow[] }>(`/api/projects/${projectId}/screens/${key}`)
    const applicable = fields.filter((f) => f.appliesTo.length === 0 || f.appliesTo.includes(key))
      .map((f) => ({ key: f.id, label: f.name, required: f.required }))
    const all = [...builtIn, ...applicable]
    // 저장된 순서를 먼저 놓고, 새로 생긴 필드를 뒤에 붙인다 — 저장하지 않은 필드가 사라지지 않게
    const saved = (r.layout ?? []).filter((s) => all.some((a) => a.key === s.key))
    const rest = all.filter((a) => !saved.some((s) => s.key === a.key))
    setRows([...saved.map((s) => ({ ...all.find((a) => a.key === s.key)!, hidden: s.hidden })), ...rest])
  }, [projectId, fields, builtIn])

  useEffect(() => { void load(typeKey).catch((e) => setNote({ tone: 'bad', text: (e as ApiError).message })) }, [load, typeKey])

  const move = (i: number, d: -1 | 1) => {
    setRows((p) => {
      const n = [...p]
      const j = i + d
      if (j < 0 || j >= n.length) return p
      ;[n[i], n[j]] = [n[j], n[i]]
      return n
    })
  }

  const save = async () => {
    try {
      await api.put(`/api/projects/${projectId}/screens/${typeKey}`, {
        layout: rows.map((r) => ({ key: r.key, hidden: !!r.hidden })),
      })
      setNote({ tone: 'ok', text: '저장했습니다.' })
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).message })
      await load(typeKey)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Note note={note} />
      <div className="flex gap-1" role="group" aria-label="이슈 타입">
        {types.map((t) => (
          <button
            key={t.key}
            onClick={() => setTypeKey(t.key)}
            aria-pressed={typeKey === t.key}
            className={cn('rounded-md px-2.5 py-1 text-label', typeKey === t.key ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset')}
          >
            {t.name}
          </button>
        ))}
      </div>

      <ul className="m-0 list-none">
        {rows.map((r, i) => (
          <li key={r.key} className="flex items-center gap-2 border-b border-line py-1.5 text-body-sm">
            <span className="flex-1 text-foreground">{r.label}</span>
            {r.required && <span className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">필수</span>}
            {UNHIDEABLE.has(r.key)
              ? <span className="text-label text-ink-secondary">항상 보임</span>
              : (
                <label className="flex items-center gap-1.5 text-label text-ink-secondary">
                  <input
                    type="checkbox"
                    checked={!!r.hidden}
                    disabled={locked}
                    onChange={(e) => setRows((p) => p.map((x, j) => (j === i ? { ...x, hidden: e.target.checked } : x)))}
                    aria-label={`${r.label} 숨김`}
                  />
                  숨김
                </label>
              )}
            {/* 드래그만으로 순서를 정하게 하지 않는다 — 마우스 없이도 완주해야 한다(R-82) */}
            <button onClick={() => move(i, -1)} disabled={locked || i === 0} aria-label={`${r.label} 위로`} className={btnCls}>위로</button>
            <button onClick={() => move(i, 1)} disabled={locked || i === rows.length - 1} aria-label={`${r.label} 아래로`} className={btnCls}>아래로</button>
          </li>
        ))}
      </ul>

      <button onClick={() => void save()} disabled={locked} className={cn(btnCls, 'self-start')}>저장</button>
    </div>
  )
}

// ═══════════════════════════ 보드 (Set8) ═══════════════════════════

interface StatusRow { id: string; name: string; category: string }
interface BoardConfig { swimlaneBy: string; wipLimits: Record<string, number>; quickFilters: string[]; cardFields: string[]; version: number }

const CARD_FIELDS = [
  { id: 'type', label: '타입' }, { id: 'assignee', label: '담당' }, { id: 'size', label: '크기' },
  { id: 'priority', label: '우선순위' }, { id: 'labels', label: '라벨' }, { id: 'due', label: '마감' },
  { id: 'epic', label: '에픽 칩' }, { id: 'component', label: '컴포넌트' },
] as const

export function BoardTab({ projectId, locked }: { projectId: string; locked: boolean }) {
  const [cfg, setCfg] = useState<BoardConfig | null>(null)
  const [statuses, setStatuses] = useState<StatusRow[]>([])
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)

  const load = useCallback(async () => {
    const [c, s] = await Promise.all([
      api.get<BoardConfig>(`/api/projects/${projectId}/board-config`),
      api.get<StatusRow[]>(`/api/projects/${projectId}/statuses`),
    ])
    setCfg(c); setStatuses(s)
  }, [projectId])

  useEffect(() => { void load().catch((e) => setNote({ tone: 'bad', text: (e as ApiError).message })) }, [load])

  const save = async (next: Partial<BoardConfig>) => {
    if (!cfg) return
    const merged = { ...cfg, ...next }
    setCfg(merged)
    try {
      const saved = await api.put<BoardConfig>(`/api/projects/${projectId}/board-config`, {
        swimlaneBy: merged.swimlaneBy, wipLimits: merged.wipLimits,
        quickFilters: merged.quickFilters, cardFields: merged.cardFields,
        version: cfg.version,
      })
      setCfg(saved)
      setNote(null)
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).message })
      await load()
    }
  }

  if (!cfg) return <p className="m-0 text-body-sm text-ink-secondary">불러오는 중입니다.</p>

  return (
    <div className="flex flex-col gap-5">
      <Note note={note} />

      <section>
        <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">카드를 묶는 기준</h2>
        <div className="mt-2 flex gap-1" role="group" aria-label="카드를 묶는 기준">
          {[{ id: 'epic', label: '에픽' }, { id: 'assignee', label: '담당' }, { id: 'priority', label: '우선순위' }, { id: 'none', label: '없음' }].map((o) => (
            <button
              key={o.id}
              onClick={() => void save({ swimlaneBy: o.id })}
              disabled={locked}
              aria-pressed={cfg.swimlaneBy === o.id}
              className={cn('rounded-md border px-2.5 py-1 text-label', cfg.swimlaneBy === o.id ? 'border-line-strong bg-inset font-semibold text-foreground' : 'border-line text-ink-secondary hover:bg-inset')}
            >
              {o.label}
            </button>
          ))}
        </div>
      </section>

      <section>
        <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">상태별 동시 진행 상한</h2>
        <ul className="m-0 mt-2 list-none">
          {statuses.map((s) => (
            <li key={s.id} className="flex items-center gap-3 border-b border-line py-1.5 text-body-sm">
              <span className="flex-1 text-foreground">{s.name}</span>
              <input
                type="number"
                min={1}
                value={cfg.wipLimits[s.id] ?? ''}
                disabled={locked}
                placeholder="—"
                onChange={(e) => setCfg({ ...cfg, wipLimits: { ...cfg.wipLimits, [s.id]: e.target.value ? Number(e.target.value) : 0 } })}
                onBlur={() => {
                  const limits = { ...cfg.wipLimits }
                  if (!limits[s.id]) delete limits[s.id]
                  void save({ wipLimits: limits })
                }}
                aria-label={`${s.name} WIP 상한`}
                className="w-20 rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground"
              />
            </li>
          ))}
        </ul>
        <p className="m-0 mt-1 text-body-sm text-ink-secondary">비우면 제한이 없습니다. 넘겨도 경고만 합니다.</p>
      </section>

      <section>
        <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">카드 표시 필드</h2>
        <div className="mt-2 flex flex-wrap gap-2">
          {CARD_FIELDS.map((f) => (
            <label key={f.id} className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-body-sm text-foreground">
              <input
                type="checkbox"
                checked={cfg.cardFields.includes(f.id)}
                disabled={locked}
                onChange={(e) => void save({
                  cardFields: e.target.checked ? [...cfg.cardFields, f.id] : cfg.cardFields.filter((x) => x !== f.id),
                })}
              />
              {f.label}
            </label>
          ))}
        </div>
        <p className="m-0 mt-1 text-body-sm text-ink-secondary">제목과 키는 항상 보입니다.</p>
      </section>
    </div>
  )
}

// ═══════════════════════════ 권한 (Set9) ═══════════════════════════

const ROLES = [{ id: 'admin', label: '관리자' }, { id: 'lead', label: '팀장' }, { id: 'member', label: '팀원' }] as const

/**
 * 표의 한 줄 = 스킴의 행위 하나 이상. 스킴은 **행위 → 역할** 모양이다(`@waggle/contracts` permission).
 * 예전에는 이 화면만 역할 → 행위(점형)로 저장해서, 한 번 저장하면 `/me` 가 읽는 표가 통째로 어긋났다.
 */
const ACTIONS: ReadonlyArray<{ keys: readonly PermissionAction[]; label: string }> = [
  { keys: ['issue_create', 'issue_edit'], label: '이슈 생성 · 편집' },
  { keys: ['issue_delete'], label: '이슈 삭제' },
  { keys: ['issue_transition'], label: '상태 전이' },
  { keys: ['comment_create'], label: '코멘트' },
  { keys: ['sprint_manage'], label: '스프린트 생성 · 닫기' },
  { keys: ['workflow_edit'], label: '프로젝트 설정 변경' },
  { keys: ['doc_approve'], label: '팀 문서 승격 승인' },
]

/** 역할로 낮출 수 없는 것 — 언제나 사람이 눌러야 한다(A-13). */
const ALWAYS_APPROVED = ['계획 승인', '되돌릴 수 없는 명령', 'AI 의 공유 상태 변경'] as const

export function PermissionsTab({ projectId, locked }: { projectId: string; locked: boolean }) {
  const [grants, setGrants] = useState<Record<string, string[]>>({})
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)

  const load = useCallback(async () => {
    const r = await api.get<{ grants: Record<string, string[]> }>(`/api/projects/${projectId}/permission-scheme`)
    setGrants(r.grants ?? {})
  }, [projectId])

  useEffect(() => { void load().catch((e) => setNote({ tone: 'bad', text: (e as ApiError).text })) }, [load])

  const has = (role: string, keys: readonly string[]) => keys.every((k) => (grants[k] ?? []).includes(role))
  /** 관리자는 체크박스로 낮추지 않는다 — 관리자에게서 권한을 뺏는 화면이 아니다(서버도 늘 채운다). */
  const hasAll = (role: string) => role === 'admin'

  const toggle = async (role: string, keys: readonly string[]) => {
    const on = !has(role, keys)
    const changed = Object.fromEntries(keys.map((k) => {
      const cur = (grants[k] ?? []).filter((r) => r !== role)
      return [k, on ? [...cur, role] : cur]
    }))
    const merged = { ...grants, ...changed }
    setGrants(merged)
    try {
      // 바꾼 행위만 보낸다 — 안 보낸 행위는 서버가 그대로 둔다.
      await api.post(`/api/projects/${projectId}/permission-scheme`, { rules: changed })
      setNote(null)
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).text })
      await load()
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Note note={note} />
      <table className="w-full border-collapse text-body-sm">
        <thead>
          <tr className="border-b border-line">
            <th className={thCls}>행위</th>
            {ROLES.map((r) => <th key={r.id} className={cn(thCls, 'text-center')}>{r.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {ACTIONS.map((a) => (
            <tr key={a.label} className="border-b border-line">
              <td className="px-2 py-1.5 text-foreground">{a.label}</td>
              {ROLES.map((r) => (
                <td key={r.id} className="px-2 py-1.5 text-center">
                  {hasAll(r.id)
                    ? <span className="text-label text-ink-secondary" title="관리자는 전 권한을 갖습니다">잠김</span>
                    : (
                      <input
                        type="checkbox"
                        checked={has(r.id, a.keys)}
                        disabled={locked}
                        onChange={() => void toggle(r.id, a.keys)}
                        aria-label={`${r.label} — ${a.label}`}
                      />
                    )}
                </td>
              ))}
            </tr>
          ))}
          {/* 역할로 못 낮추는 줄은 **면이 달라야** 위의 체크박스 줄과 섞이지 않는다 */}
          {ALWAYS_APPROVED.map((label, i) => (
            <tr key={label} className={cn('border-b border-line bg-inset', i === 0 && 'border-t-2 border-t-line-strong')}>
              <td className="px-2 py-1.5 text-foreground">{label}</td>
              {ROLES.map((r) => (
                <td key={r.id} className="px-2 py-1.5 text-center text-label text-ink-secondary">우회 불가</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="m-0 text-body-sm text-ink-secondary">
        회색 세 줄은 역할과 상관없이 늘 사람이 눌러야 합니다.
      </p>
    </div>
  )
}

// ═══════════════════════════ 알림 (Set10) ═══════════════════════════

/**
 * 표의 줄·칸은 **contracts 의 목록**(`NOTIFICATION_EVENTS` · `NOTIFICATION_RECIPIENTS`)이다 — 화면은 이름표만 단다.
 * 예전에는 화면이 이벤트 이름을 따로 들고(`issue.assigned` …) 프로젝트 생성·시드는 다른 이름(`assigned` …)을
 * 넣어서, 시드 프로젝트의 «담당 변경 — 담당자» 가 켜져 있는데 표에서는 꺼져 보였다. 옛 이름은 서버가 읽을 때 접는다.
 * `Record` 라 목록에 이벤트가 늘면 이름표를 안 단 채로는 빌드가 안 된다.
 */
const NOTI_LABEL: Record<NotificationEvent, string> = {
  'issue.created': '이슈 생성',
  'issue.transitioned': '상태 전이',
  'issue.commented': '코멘트',
  'issue.assigned': '담당 변경',
  'issue.due': '마감 임박',
  'doc.promotion_requested': '문서 승격 요청',
  'doc.promoted': '문서 승격 결과',
  'run.finished': '실행 완료 · 되묻기',
}
const NOTI_EVENTS = NOTIFICATION_EVENTS.map((id) => ({ id, label: NOTI_LABEL[id] }))

const RECIPIENT_LABEL: Record<NotificationRecipient, string> = {
  assignee: '담당자', reporter: '보고자', watchers: '지켜보는 사람', mentioned: '멘션된 사람', lead: '팀장',
}
const RECIPIENTS = NOTIFICATION_RECIPIENTS.map((id) => ({ id, label: RECIPIENT_LABEL[id] }))

export function NotificationsTab({ projectId, locked }: { projectId: string; locked: boolean }) {
  const [routes, setRoutes] = useState<Record<string, string[]>>({})
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)

  const load = useCallback(async () => {
    const r = await api.get<{ routes: Record<string, string[]> }>(`/api/projects/${projectId}/notification-scheme`)
    setRoutes(r.routes ?? {})
  }, [projectId])

  useEffect(() => { void load().catch((e) => setNote({ tone: 'bad', text: (e as ApiError).message })) }, [load])

  const toggle = async (event: string, who: string) => {
    const cur = routes[event] ?? []
    const merged = { ...routes, [event]: cur.includes(who) ? cur.filter((x) => x !== who) : [...cur, who] }
    setRoutes(merged)
    try {
      await api.post(`/api/projects/${projectId}/notification-scheme`, { rules: merged })
      setNote(null)
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).message })
      await load()
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Note note={note} />
      <table className="w-full border-collapse text-body-sm">
        <thead>
          <tr className="border-b border-line">
            <th className={thCls}>이벤트</th>
            {RECIPIENTS.map((r) => <th key={r.id} className={cn(thCls, 'text-center')}>{r.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {NOTI_EVENTS.map((e) => (
            <tr key={e.id} className="border-b border-line">
              <td className="px-2 py-1.5 text-foreground">{e.label}</td>
              {RECIPIENTS.map((r) => (
                <td key={r.id} className="px-2 py-1.5 text-center">
                  <input
                    type="checkbox"
                    checked={(routes[e.id] ?? []).includes(r.id)}
                    disabled={locked}
                    onChange={() => void toggle(e.id, r.id)}
                    aria-label={`${e.label} — ${r.label}`}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="m-0 text-body-sm text-ink-secondary">
        여기서 정한 것이 «나를 기다리는 것»에 뜹니다.
      </p>
    </div>
  )
}

// ═══════════════════════════ 자동화 (Set11) ═══════════════════════════

interface Rule {
  id: string; name: string; enabled: boolean
  trigger: { kind?: string; label?: string } | null
  actions: unknown[]
  _count?: { executions: number }
}
interface DryRun { affectedCount: number; sample: Array<{ id: string; key: string; title: string }> }
interface RuleRun { id: string; result: string; durationMs: number; detail: unknown; createdAt: string }

/** 지금 **실제로 도는** 트리거. 목록에 없는 것은 고를 수 없다 — 안 도는 선택지를 주지 않는다. */
const TRIGGERS = [
  { id: 'issue.created', label: '이슈가 생겼을 때' },
  { id: 'issue.transitioned', label: '상태가 바뀌었을 때' },
] as const satisfies ReadonlyArray<{ id: RuleTriggerKind; label: string }>

/** 지금 실제로 하는 액션. */
const ACTION_KINDS = [
  { id: 'set_field', label: '필드 값 바꾸기' },
  { id: 'comment', label: '코멘트 남기기' },
] as const

/** 규칙이 바꿔도 되는 필드 — 서버의 허용 목록(`RULE_SET_FIELDS`) 밖은 컴파일에서 걸린다. */
const RULE_FIELDS = [
  { id: 'priority', label: '우선순위' },
  { id: 'size', label: '크기' },
  { id: 'assigneeId', label: '담당' },
  { id: 'epicId', label: '에픽' },
  { id: 'sprintId', label: '스프린트' },
  { id: 'dueOn', label: '마감' },
] as const satisfies ReadonlyArray<{ id: RuleSetField; label: string }>

const RESULT_LABEL: Record<string, string> = {
  ok: '정상', failed: '실패', loop_blocked: '루프 차단', dry_run: '시험',
}

/** 실행 한 줄이 무엇을 했는지 한 문장으로. 원본 JSON 을 그대로 뱉지 않는다. */
function summarize(detail: unknown): string {
  const d = (detail ?? {}) as Record<string, unknown>
  if (typeof d.error === 'string') return d.error
  if (typeof d.note === 'string') return d.note
  if (typeof d.skipped === 'string') return `건너뜀 — ${d.skipped}`
  if (Array.isArray(d.applied)) return d.applied.length > 0 ? d.applied.join(' · ') : '바꾼 것 없음'
  return '—'
}

/**
 * 규칙 하나를 만든다.
 *
 * **고를 수 있는 것은 실제로 도는 것뿐이다.** 트리거·액션을 넓게 열어 두고 반만
 * 돌면, 사람은 안 도는 규칙을 만들어 놓고 며칠 뒤에 발견한다. 목록을 좁게 두는 편이
 * 「왜 안 돌지」를 겪게 하는 것보다 낫다.
 *
 * 처음에는 **꺼진 채로** 만든다(R-24) — 켜는 것은 시험 실행으로 영향을 본 다음이다.
 */
function NewRule({ projectId, onCancel, onDone }: { projectId: string; onCancel: () => void; onDone: () => void }) {
  const [name, setName] = useState('')
  const [trigger, setTrigger] = useState<string>(TRIGGERS[0].id)
  const [kind, setKind] = useState<string>(ACTION_KINDS[0].id)
  const [field, setField] = useState<string>(RULE_FIELDS[0].id)
  const [value, setValue] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const save = async () => {
    if (!name.trim()) { setErr('규칙 이름을 적으세요.'); return }
    const action = kind === 'comment'
      ? { kind: 'comment', body: body.trim() }
      : { kind: 'set_field', field, value: value.trim() === '' ? null : /^\d+$/.test(value.trim()) ? Number(value.trim()) : value.trim() }
    if (kind === 'comment' && !body.trim()) { setErr('남길 코멘트를 적으세요.'); return }
    setBusy(true); setErr(null)
    try {
      await api.post(`/api/projects/${projectId}/rules`, {
        name: name.trim(), trigger: { kind: trigger }, condition: [], actions: [action], enabled: false,
      })
      onDone()
    } catch (e) { setErr((e as ApiError).text); setBusy(false) }
  }

  return (
    <div className="rounded-md border border-line bg-panel p-2.5">
      <div className="flex items-center gap-2">
        <span className="text-body-sm font-semibold text-foreground">규칙 추가</span>
        <div className="flex-1" />
        <button onClick={onCancel} disabled={busy} className={btnCls}>취소</button>
        <button onClick={() => void save()} disabled={busy} className="rounded-md bg-accent px-2.5 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60">
          만들기
        </button>
      </div>
      <LiveRegion role="alert">{err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}</LiveRegion>

      <div className="mt-2 grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-x-2 gap-y-2">
        <label htmlFor="rule-name" className="text-label text-ink-secondary">이름</label>
        <input id="rule-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="버그는 최고 우선순위로"
          className="rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground" />

        <label htmlFor="rule-trigger" className="text-label text-ink-secondary">언제</label>
        <select id="rule-trigger" value={trigger} onChange={(e) => setTrigger(e.target.value)}
          className="rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground">
          {TRIGGERS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>

        <label htmlFor="rule-action" className="text-label text-ink-secondary">무엇을</label>
        <select id="rule-action" value={kind} onChange={(e) => setKind(e.target.value)}
          className="rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground">
          {ACTION_KINDS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>

        {kind === 'set_field' ? (
          <>
            <label htmlFor="rule-field" className="text-label text-ink-secondary">어느 필드</label>
            <select id="rule-field" value={field} onChange={(e) => setField(e.target.value)}
              className="rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground">
              {RULE_FIELDS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
            <label htmlFor="rule-value" className="text-label text-ink-secondary">어떤 값</label>
            <input id="rule-value" value={value} onChange={(e) => setValue(e.target.value)} placeholder="비우면 «없음» 으로 둡니다"
              className="rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground" />
          </>
        ) : (
          <>
            <label htmlFor="rule-body" className="text-label text-ink-secondary">코멘트</label>
            <textarea id="rule-body" rows={2} value={body} onChange={(e) => setBody(e.target.value)}
              placeholder="담당자를 정하세요."
              className="rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground" />
          </>
        )}
      </div>

      <p className="m-0 mt-2 text-label text-ink-secondary">
        꺼진 채로 만들어집니다. «시험 실행»으로 영향을 본 뒤 켜세요.
      </p>
    </div>
  )
}

export function AutomationTab({ projectId, locked }: { projectId: string; locked: boolean }) {
  const [rules, setRules] = useState<Rule[]>([])
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [dry, setDry] = useState<{ rule: Rule; result: DryRun } | null>(null)
  const [adding, setAdding] = useState(false)
  const [history, setHistory] = useState<{ rule: Rule; rows: RuleRun[] } | null>(null)

  const load = useCallback(async () => {
    setRules(await api.get<Rule[]>(`/api/projects/${projectId}/rules`))
  }, [projectId])

  useEffect(() => { void load().catch((e) => setNote({ tone: 'bad', text: (e as ApiError).text })) }, [load])

  const enabledCount = rules.filter((r) => r.enabled).length

  return (
    <div className="flex flex-col gap-3">
      <Note note={note} />
      {/*
        **할 수 있는 것만 적는다.** 트리거와 액션을 넓게 열어 두고 반만 돌면,
        사람은 안 도는 규칙을 만들어 놓고 며칠 뒤에 발견한다 — 그때 제품이 아니라
        자기 규칙을 의심한다. 지금 실제로 도는 것만 고를 수 있게 한다.
      */}
      <div className="flex items-center gap-2">
        <p className="m-0 min-w-0 flex-1 text-body-sm text-ink-secondary">
          이슈가 생기거나 상태가 바뀔 때 <b>필드 값을 바꾸거나 코멘트를 남깁니다.</b>
        </p>
        <button onClick={() => setAdding(true)} disabled={locked} className={btnCls}>규칙 추가</button>
      </div>

      {adding && <NewRule projectId={projectId} onCancel={() => setAdding(false)} onDone={() => { setAdding(false); void load() }} />}
      {rules.length === 0
        ? <p className="m-0 text-body-sm text-ink-secondary">아직 규칙이 없습니다.</p>
        : (
          <>
            <span className="font-mono text-mono-sm text-ink-secondary">{rules.length}개 중 {enabledCount}개 켜짐</span>
            <table className="w-full border-collapse text-body-sm">
              <thead>
                <tr className="border-b border-line">
                  {['이름', '상태', '실행', '작업'].map((h) => <th key={h} className={thCls}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.id} className="border-b border-line">
                    <td className="px-2 py-1.5 text-foreground">{r.name}</td>
                    <td className="px-2 py-1.5">
                      <span className={cn('rounded-sm px-1.5 py-0.5 text-label', r.enabled ? 'bg-inset text-foreground' : 'border border-dashed border-line text-ink-secondary')}>
                        {r.enabled ? '켜짐' : '꺼짐'}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">
                      {/* 횟수만 보이면 「7번 돌았다」가 무엇을 했는지 알 수 없다(R-25). 눌러서 연다. */}
                      {(r._count?.executions ?? 0) > 0
                        ? (
                          <button
                            onClick={async () => {
                              try { setHistory({ rule: r, rows: await api.get<RuleRun[]>(`/api/rules/${r.id}/executions`) }) }
                              catch (e) { setNote({ tone: 'bad', text: (e as ApiError).text }) }
                            }}
                            aria-label={`${r.name} 실행 이력 ${r._count?.executions ?? 0}건`}
                            className="text-ink-secondary underline-offset-2 hover:text-foreground hover:underline"
                          >
                            {r._count?.executions ?? 0}
                          </button>
                        )
                        : 0}
                    </td>
                    <td className="flex flex-wrap gap-1 px-2 py-1.5">
                      <button
                        onClick={async () => {
                          try { setDry({ rule: r, result: await api.post<DryRun>(`/api/rules/${r.id}/dry-run`) }) }
                          catch (e) { setNote({ tone: 'bad', text: (e as ApiError).text }) }
                        }}
                        aria-label={`${r.name} 시험 실행`}
                        className={btnCls}
                      >
                        시험 실행
                      </button>
                      <button
                        onClick={async () => {
                          try { await api.patch(`/api/projects/${projectId}/rules/${r.id}`, { enabled: !r.enabled }); await load() }
                          catch (e) { setNote({ tone: 'bad', text: (e as ApiError).text }) }
                        }}
                        disabled={locked}
                        aria-label={`${r.name} ${r.enabled ? '끄기' : '켜기'}`}
                        className={btnCls}
                      >
                        {r.enabled ? '끄기' : '켜기'}
                      </button>
                      <button
                        onClick={async () => {
                          try { await api.delete(`/api/projects/${projectId}/rules/${r.id}`); await load() }
                          catch (e) { setNote({ tone: 'bad', text: (e as ApiError).text }) }
                        }}
                        disabled={locked}
                        aria-label={`${r.name} 삭제`}
                        className={btnCls}
                      >
                        삭제
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

      {/*
        실행 이력 — 「언제 몇 번 돌았고 무엇을 바꿨는지」(R-25).
        **실패도 원인과 함께** 남는다. 성공만 보이면 안 돈 규칙과 실패한 규칙이 같아 보인다.
      */}
      {history && (
        <div className="rounded-md border border-line bg-panel p-2.5">
          <div className="flex items-center gap-2">
            <span className="text-body-sm font-semibold text-foreground">규칙 «{history.rule.name}» — 실행 이력</span>
            <div className="flex-1" />
            <button onClick={() => setHistory(null)} className={btnCls}>닫기</button>
          </div>
          {history.rows.length === 0
            ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">아직 실행된 적이 없습니다.</p>
            : (
              <table className="mt-2 w-full border-collapse text-body-sm">
                <thead>
                  <tr className="border-b border-line">
                    {['시각', '결과', '걸린 시간', '무엇을'].map((h) => <th key={h} className={thCls}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {history.rows.map((x) => (
                    <tr key={x.id} className="border-b border-line last:border-b-0 align-top">
                      <td className="whitespace-nowrap px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">
                        {new Date(x.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td className="px-2 py-1.5">
                        <span className={cn('rounded-sm px-1.5 py-0.5 text-label',
                          x.result === 'failed' ? 'bg-danger-surface text-danger'
                          : x.result === 'loop_blocked' ? 'bg-warning-surface text-warning'
                          : 'bg-inset text-ink-secondary')}>
                          {RESULT_LABEL[x.result] ?? x.result}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{x.durationMs}ms</td>
                      <td className="px-2 py-1.5 text-ink-secondary">{summarize(x.detail)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </div>
      )}

      {/* 시험 실행 — **실제로 바꾸지 않는다.** 몇 건인지가 아니라 «어느 것»인지를 보여 준다 */}
      {dry && (
        <div className="rounded-lg border border-dashed border-line-strong bg-inset p-3">
          <div className="flex items-center gap-2">
            <span className="text-body-sm font-semibold text-foreground">규칙 «{dry.rule.name}» — 시험 실행 결과</span>
            <span className="rounded-sm border border-line px-1.5 py-0.5 text-label text-ink-secondary">실제로 바꾸지 않음</span>
            <div className="flex-1" />
            <button onClick={() => setDry(null)} className={btnCls}>닫기</button>
          </div>
          <p className="m-0 mt-2 text-body-sm text-foreground">영향받을 이슈 {dry.result.affectedCount}건</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {dry.result.sample.map((s) => (
              <a key={s.id} href={`#/issue?key=${s.key}`} className="rounded-md border border-line bg-panel px-2 py-0.5 font-mono text-mono-sm text-ink-secondary no-underline hover:text-foreground">
                {s.key}
              </a>
            ))}
            {dry.result.affectedCount > dry.result.sample.length && (
              <span className="text-label text-ink-secondary">+{dry.result.affectedCount - dry.result.sample.length}건</span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ═══════════════════════════ 컴포넌트 (Set12) ═══════════════════════════

interface ComponentRow { id: string; name: string; descript: string; defaultAssignee: string | null }

export function ComponentsTab({ projectId, locked }: { projectId: string; locked: boolean }) {
  const [rows, setRows] = useState<ComponentRow[]>([])
  const members = useMembers()
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState({ name: '', descript: '', defaultAssignee: '' })
  const [names, resetNames, putName] = useSavedNames()

  const load = useCallback(async () => {
    const r = await api.get<ComponentRow[]>(`/api/projects/${projectId}/components`)
    setRows(r); resetNames(r)
  }, [projectId, resetNames])

  useEffect(() => { void load().catch((e) => setNote({ tone: 'bad', text: (e as ApiError).message })) }, [load])

  const patch = async (c: ComponentRow, body: Record<string, unknown>) => {
    try {
      await api.patch(`/api/projects/${projectId}/components/${c.id}`, body)
      if (typeof body.name === 'string') putName(c.id, body.name)
      setNote(null)
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).message })
      await load()
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Note note={note} />
      {rows.length === 0
        ? <p className="m-0 text-body-sm text-ink-secondary">아직 컴포넌트가 없습니다.</p>
        : (
          <table className="w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line">
                {['이름', '설명', '기본 담당', '작업'].map((h) => <th key={h} className={thCls}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const n = names[c.id] ?? c.name
                return (
                <tr key={c.id} className="border-b border-line">
                  <td className="px-2 py-1.5">
                    <input
                      value={c.name}
                      disabled={locked}
                      onChange={(e) => setRows((p) => p.map((x) => (x.id === c.id ? { ...x, name: e.target.value } : x)))}
                      onBlur={() => void patch(c, { name: c.name })}
                      aria-label={`${n} 이름`}
                      className={inputCls}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      value={c.descript}
                      disabled={locked}
                      onChange={(e) => setRows((p) => p.map((x) => (x.id === c.id ? { ...x, descript: e.target.value } : x)))}
                      onBlur={() => void patch(c, { descript: c.descript })}
                      aria-label={`${n} 설명`}
                      className={inputCls}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <select
                      value={c.defaultAssignee ?? ''}
                      disabled={locked}
                      onChange={(e) => {
                        const v = e.target.value || null
                        setRows((p) => p.map((x) => (x.id === c.id ? { ...x, defaultAssignee: v } : x)))
                        void patch(c, { defaultAssignee: v })
                      }}
                      aria-label={`${n} 기본 담당`}
                      className="w-full rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground"
                    >
                      <option value="">없음</option>
                      {members.filter((m) => m.active).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </td>
                  <td className="px-2 py-1.5">
                    <button
                      onClick={async () => {
                        try { await api.delete(`/api/projects/${projectId}/components/${c.id}`); await load() }
                        catch (e) { setNote({ tone: 'bad', text: (e as ApiError).message }) }
                      }}
                      disabled={locked}
                      aria-label={`${n} 삭제`}
                      className={btnCls}
                    >
                      삭제
                    </button>
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
        )}

      {adding
        ? (
          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-line p-3">
            <label className="flex-1">
              <span className="block text-label text-ink-secondary">이름</span>
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={inputCls} />
            </label>
            <label className="flex-1">
              <span className="block text-label text-ink-secondary">설명</span>
              <input value={draft.descript} onChange={(e) => setDraft({ ...draft, descript: e.target.value })} className={inputCls} />
            </label>
            <label>
              <span className="block text-label text-ink-secondary">기본 담당</span>
              {/* 이름을 따로 단다 — 감싼 라벨만 두면 고른 값까지 이름에 붙는다(«기본 담당 없음»). */}
              <select value={draft.defaultAssignee} onChange={(e) => setDraft({ ...draft, defaultAssignee: e.target.value })} aria-label="기본 담당" className="rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground">
                <option value="">없음</option>
                {members.filter((m) => m.active).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
            <button
              onClick={async () => {
                if (!draft.name.trim()) { setNote({ tone: 'bad', text: '컴포넌트 이름을 적어야 합니다.' }); return }
                try {
                  await api.post(`/api/projects/${projectId}/components`, {
                    name: draft.name.trim(), descript: draft.descript,
                    defaultAssignee: draft.defaultAssignee || undefined,
                  })
                  setDraft({ name: '', descript: '', defaultAssignee: '' }); setAdding(false); setNote(null); await load()
                } catch (e) { setNote({ tone: 'bad', text: (e as ApiError).message }) }
              }}
              className={btnCls}
            >
              만들기
            </button>
            <button onClick={() => setAdding(false)} className={btnCls}>취소</button>
          </div>
        )
        : <button onClick={() => setAdding(true)} disabled={locked} className={cn(btnCls, 'self-start')}>컴포넌트 추가</button>}
    </div>
  )
}
