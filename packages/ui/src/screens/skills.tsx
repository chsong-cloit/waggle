import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import { Markdown } from '@/components/markdown'
import { groupByOrigin, originGroup } from '@/lib/skill-origin'
import { SkillImport } from '@/screens/skill-import'

/**
 * `skills` — 스킬(R-70~R-76). 시안 Skill1~4.
 *
 * **같은 걸 세 번쯤 비슷하게 만들었으면 절차로 고정한다.** 스킬은 그 절차다.
 *
 * 팀원은 **실행만 하고 고치지 못한다** — 편집 버튼을 회색으로 두지 않고
 * 아예 그리지 않는다(A-13.1: 비활성 ≠ 부재).
 *
 * 검사는 «형식이 올바르지 않습니다»로 끝내지 않는다. 어느 줄이 왜 틀렸고
 * 그대로 두면 무엇이 벌어지는지까지 말한다(시안 Skill3).
 */

interface Skill {
  id: string
  name: string
  descript: string
  published: boolean
  ownerId: string
  currentVersionId: string | null
  /** 어디서 왔나 — `waggle` · `bmad/bmm@6.11.0` · `가져오기: …`. 없으면 화면에서 만든 것. */
  origin?: string | null
}

interface Step {
  title: string
  /** 받을 값 이름들 — 목록. 옛 편집기가 남긴 판은 객체일 수 있다(`names` 가 둘 다 읽는다). */
  inputs?: unknown
  /** 근거 이름들 — 목록. 옛 판은 객체일 수 있다. */
  grounds?: unknown
  ask?: string
  check?: string
  /** 가져온 스킬의 단계 지시문 — 화면은 안 그리고 그대로 돌려보낸다(contracts `SkillStepInput`). */
  note?: string
}

/** 단계의 `inputs`·`grounds` 를 이름 목록으로 읽는다 — 목록이든 옛 객체든(서버 `asList` 와 같은 규칙). */
function names(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))
  if (v && typeof v === 'object') return Object.keys(v as Record<string, unknown>)
  return []
}

/** 칸에 친 글 → 이름 목록. 쉼표·가운뎃점으로 나눈다. */
const splitNames = (raw: string) => raw.split(/[,·]/).map((x) => x.trim()).filter(Boolean)

/**
 * 저장 직전에 고친 칸을 목록으로 다듬는다. 치는 동안에는 친 글을 한 덩어리로 들고 있다
 * (쉼표를 치는 순간 빈 이름이 지워져 다음 이름을 못 치는 일이 없게). 글자 목록이 아닌 옛 값은 손대지 않는다.
 */
function tidyStep(st: Step): Step {
  const tidy = (v: unknown) => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? splitNames(v.join(',')) : v)
  return { ...st, inputs: tidy(st.inputs), grounds: tidy(st.grounds) }
}

/**
 * 저장·실패 안내 한 줄 — 낭독 영역은 비어 있어도 자리에 둔다(글과 함께 생기는 영역은 낭독기가 놓친다).
 * 되면 `status`, 안 되면 `alert`. 글이 없으면 높이가 없다.
 */
type Note = { tone: 'ok' | 'bad'; text: string }

function NoteLine({ note }: { note: Note | null }) {
  const line = (tone: Note['tone']) => note?.tone === tone && (
    <p className={cn(
      'm-0 border-b border-line px-4 py-2 text-body-sm',
      tone === 'ok' ? 'bg-inset text-foreground' : 'bg-danger-surface text-danger',
    )}>
      {note.text}
    </p>
  )
  return (
    <>
      <div role="status" className="flex-none">{line('ok')}</div>
      <div role="alert" className="flex-none">{line('bad')}</div>
    </>
  )
}

interface SkillFull extends Skill {
  currentSteps: Step[]
  /** `SKILL.md` 의 본문 — 단계 칸에 안 들어가는 절차. 밖에서 온 스킬은 여기에 전부 있다. */
  currentBody: string
  /**
   * 딸린 파일 — 목록만. 내용은 눌렀을 때 한 장씩 가져온다.
   *
   * **없을 수 있다.** 화면과 서버는 따로 올라간다 — 이 칸을 아직 안 주는 서버를 보는
   * 화면이 실제로 있었고, 그때 `skill.files.length` 가 렌더 도중 터져서 창이 통째로
   * 비었다(React 19 는 경계가 없으면 뿌리째 내린다). 아래 `versions?` 와 같은 이유다.
   */
  files?: Array<{ path: string; bytes: number }>
  versions?: Array<{ id: string; seq: number }>
}

interface ValidateResult {
  valid: boolean
  stepCount: number
  errors: Array<{ line: number; message: string; why: string }>
}

interface TestResult {
  dryRun: boolean
  stepCount: number
  steps: Array<{ seq: number; title: string; ask?: string; check?: string }>
}

/** 검색·딥링크로 들어오면 그 스킬이 이미 열려 있어야 한다. */
export function Skills({ initialSkillId }: { initialSkillId?: string } = {}) {
  const [skills, setSkills] = useState<Skill[]>([])
  const [openId, setOpenId] = useState<string | null>(initialSkillId ?? null)
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [creating, setCreating] = useState(false)
  const [importing, setImporting] = useState(false)
  const [q, setQ] = useState('')

  const me = getMe()
  const isAdmin = me?.user.role === 'admin'

  const load = useCallback(async () => {
    try {
      const list = await api.get<Skill[]>('/api/skills')
      setSkills(list)
      setOffline(false); setFailed(null)
      setOpenId((cur) => cur ?? list[0]?.id ?? null)
    } catch (e) {
      const err = e as ApiError
      setOffline(err.isOffline); setFailed(errorText(err))
    }
  }, [])

  useEffect(() => { void load() }, [load])

  /** 함께 실려 오는 스킬이 예순 장을 넘는다 — 이름으로 거르고 출처로 묶는다. */
  const hit = (s: Skill) => {
    const t = q.trim().toLowerCase()
    return t === '' || s.name.toLowerCase().includes(t) || s.descript.toLowerCase().includes(t)
  }
  const common = useMemo(() => groupByOrigin(skills.filter((s) => s.published && hit(s))), [skills, q])
  const mine = useMemo(() => groupByOrigin(skills.filter((s) => !s.published && s.ownerId === me?.user.id && hit(s))), [skills, q, me?.user.id])
  const found = common.reduce((n, g) => n + g.items.length, 0) + mine.reduce((n, g) => n + g.items.length, 0)

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <nav aria-label="스킬" className="flex w-56 flex-none flex-col border-r border-border bg-panel">
        <div className="flex flex-none items-center gap-2 border-b border-line px-3 py-2">
          <span className="text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">스킬</span>
          <div className="flex-1" />
          <button
            onClick={() => setImporting(true)}
            disabled={offline}
            className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            가져오기
          </button>
          <button
            onClick={() => setCreating(true)}
            disabled={offline}
            className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            새 스킬
          </button>
        </div>
        <div className="flex-none border-b border-line px-2 py-1.5">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="스킬 찾기"
            placeholder="이름·설명으로 찾기"
            className="w-full rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {skills.length === 0 && (
            <p className="m-0 px-1 py-2 text-body-sm text-ink-secondary">아직 스킬이 없습니다.</p>
          )}
          {skills.length > 0 && found === 0 && (
            <p className="m-0 px-1 py-2 text-body-sm text-ink-secondary">«{q}» 에 맞는 스킬이 없습니다.</p>
          )}
          {common.length > 0 && (
            <>
              <p className="m-0 px-1 pb-1 pt-2 text-label tracking-[0.06em] text-ink-secondary">공통 (관리자 배포)</p>
              {common.map((g) => (
                <OriginSection
                  key={g.group.key} group={g.group} items={g.items} openId={openId}
                  onPick={setOpenId} searching={q.trim() !== ''}
                />
              ))}
            </>
          )}
          {mine.length > 0 && (
            <>
              <p className="m-0 px-1 pb-1 pt-3 text-label tracking-[0.06em] text-ink-secondary">내 것</p>
              {mine.map((g) => (
                <OriginSection
                  key={g.group.key} group={g.group} items={g.items} openId={openId}
                  onPick={setOpenId} searching={q.trim() !== ''}
                />
              ))}
            </>
          )}
        </div>
      </nav>

      {!openId
        ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2">
            <p className="m-0 text-body text-foreground">{failed && !offline ? failed : '스킬을 고르거나 새로 만드세요.'}</p>
            <p className="m-0 text-body-sm text-ink-secondary">스킬은 세션에서 <code className="font-mono text-mono-sm">/이름</code> 으로 부릅니다.</p>
          </div>
        )
        : <SkillDetail key={openId} skillId={openId} isAdmin={isAdmin} meId={me?.user.id ?? null} offline={offline} onChanged={() => void load()} />}

      {creating && (
        <NewSkill
          onCancel={() => setCreating(false)}
          onCreated={(id) => { setCreating(false); setOpenId(id); void load() }}
        />
      )}

      {importing && (
        <SkillImport
          isAdmin={isAdmin}
          onClose={() => setImporting(false)}
          onImported={(id) => { if (id) setOpenId(id); void load() }}
        />
      )}
    </div>
  )
}

/** 출처 한 묶음 — 접어 둔다. 찾는 중에는 접지 않는다. */
function OriginSection({
  group, items, openId, onPick, searching,
}: {
  group: { key: string; label: string; version: string | null }
  items: Skill[]
  openId: string | null
  onPick: (id: string) => void
  searching: boolean
}) {
  const [open, setOpen] = useState(false)
  const shown = open || searching || items.some((s) => s.id === openId)
  return (
    <div className="mt-1">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={shown}
        className="flex w-full items-center gap-1 rounded-md px-1 py-0.5 text-left text-label text-ink-secondary hover:bg-inset hover:text-foreground"
      >
        <span aria-hidden="true">{shown ? '▾' : '▸'}</span>
        <span className="truncate">{group.label}</span>
        {group.version && <span className="font-mono text-mono-sm">{group.version}</span>}
        <span className="flex-1" />
        <span className="font-mono text-mono-sm">{items.length}</span>
      </button>
      {shown && items.map((s) => <SkillLink key={s.id} s={s} on={openId === s.id} onClick={() => onPick(s.id)} />)}
    </div>
  )
}

function SkillLink({ s, on, onClick }: { s: Skill; on: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-current={on ? 'page' : undefined}
      className={cn(
        'flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-body-sm',
        on ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset hover:text-foreground',
      )}
    >
      <span className="truncate">{s.name}</span>
    </button>
  )
}

function NewSkill({ onCancel, onCreated }: { onCancel: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('')
  const [descript, setDescript] = useState('')
  const [err, setErr] = useState<string | null>(null)
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="새 스킬">
      <div className="w-full max-w-sm rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">새 스킬</h2>
        <div role="alert">{err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}</div>
        <label htmlFor="wg-newskill-name" className="mt-3 block text-label text-ink-secondary">이름</label>
        <input id="wg-newskill-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="주간 보고" className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground" />
        <label htmlFor="wg-newskill-desc" className="mt-2 block text-label text-ink-secondary">설명</label>
        <input id="wg-newskill-desc" value={descript} onChange={(e) => setDescript(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground" />
        <div className="mt-3 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">취소</button>
          <button
            onClick={async () => {
              if (!name.trim()) { setErr('스킬 이름을 입력하세요.'); return }
              try {
                const s = await api.post<{ id: string }>('/api/skills', { name: name.trim(), descript })
                onCreated(s.id)
              } catch (e) { setErr(errorText(e)) }
            }}
            disabled={!name.trim()}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            만들기
          </button>
        </div>
      </div>
    </div>
  )
}

// ────────────────────────── 스킬 한 장 ──────────────────────────

/**
 * 지난 버전 — 눌러서 그때의 단계를 본다.
 *
 * 지금 버전과 비교할 수 있어야 「무엇이 바뀌었나」에 답한다. 한 판씩 펴 보는
 * 것만으로도 충분하다 — 나란히 대조까지 가면 이 화면이 문서 화면이 된다.
 */
function VersionHistory({ skillId, versions }: { skillId: string; versions: Array<{ id: string; seq: number }> }) {
  const [openSeq, setOpenSeq] = useState<number | null>(null)
  const [steps, setSteps] = useState<Step[] | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const show = async (seq: number) => {
    if (openSeq === seq) { setOpenSeq(null); return }
    setOpenSeq(seq); setSteps(null); setErr(null)
    try {
      const r = await api.get<{ steps?: Step[] }>(`/api/skills/${skillId}/versions/${seq}`)
      setSteps(r.steps ?? [])
    } catch (e) { setErr(errorText(e)) }
  }

  return (
    <section className="mt-4 border-t border-line pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">지난 버전</h2>
        {[...versions].sort((a, b) => b.seq - a.seq).map((v) => (
          <button
            key={v.id}
            onClick={() => void show(v.seq)}
            aria-pressed={openSeq === v.seq}
            className={cn('rounded-md border px-2 py-0.5 text-label',
              openSeq === v.seq ? 'border-accent bg-accent-surface text-foreground' : 'border-line text-ink-secondary hover:bg-inset')}
          >
            v{v.seq}
          </button>
        ))}
      </div>
      {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}
      {openSeq !== null && !steps && !err && <p className="m-0 mt-2 text-body-sm text-ink-secondary">불러오는 중입니다.</p>}
      {openSeq !== null && steps && (
        steps.length === 0
          ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">그 버전에는 단계가 없습니다.</p>
          : (
            <ol className="m-0 mt-2 list-none">
              {steps.map((st, i) => (
                <li key={i} className="border-b border-line py-1 text-body-sm last:border-b-0">
                  <span className="mr-2 font-mono text-mono-sm text-ink-secondary">{i + 1}</span>
                  <span className="text-foreground">{st.title}</span>
                  {st.check && <span className="ml-2 text-label text-ink-secondary">검사 — {st.check}</span>}
                </li>
              ))}
            </ol>
          )
      )}
    </section>
  )
}

/** 스킬 파일 — **눌러야 가져온다.** 상세를 열 때 전부 받으면 수 MB 가 오간다. */
function SkillFiles({ skillId, files }: { skillId: string; files: Array<{ path: string; bytes: number }> }) {
  const [open, setOpen] = useState<string | null>(null)
  const [text, setText] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const show = async (path: string) => {
    if (open === path) { setOpen(null); return }
    setOpen(path); setText(null); setErr(null)
    try {
      const r = await api.get<{ content: string }>(`/api/skills/${skillId}/file?path=${encodeURIComponent(path)}`)
      setText(r.content)
    } catch (e) { setErr(errorText(e)) }
  }

  return (
    <section className="mb-4">
      <div className="flex items-center gap-2">
        <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">파일</h2>
        <span className="font-mono text-mono-sm text-ink-secondary">{files.length}</span>
        <span className="h-px flex-1 bg-line" />
      </div>
      <ul className="m-0 mt-2 list-none">
        {files.map((f) => (
          <li key={f.path} className="border-b border-line last:border-b-0">
            <button
              onClick={() => void show(f.path)}
              aria-expanded={open === f.path}
              className="flex w-full items-center gap-2 px-0 py-1 text-left"
            >
              <span className="min-w-0 flex-1 truncate font-mono text-mono-sm text-foreground">{f.path}</span>
              <span className="flex-none font-mono text-mono-sm text-ink-secondary">
                {f.bytes < 1024 ? `${f.bytes}B` : `${Math.round(f.bytes / 1024)}KB`}
              </span>
            </button>
            {open === f.path && (
              <div className="pb-2">
                {err && <p className="m-0 text-body-sm text-danger">{err}</p>}
                {!err && text === null && <p className="m-0 text-body-sm text-ink-secondary">불러오는 중입니다.</p>}
                {text !== null && (
                  <pre className="m-0 max-h-96 overflow-auto rounded-md border border-line bg-code-surface px-2 py-1.5 font-mono text-mono-sm text-foreground">
                    {text}
                  </pre>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function SkillDetail({
  skillId, isAdmin, meId, offline, onChanged,
}: { skillId: string; isAdmin: boolean; meId: string | null; offline: boolean; onChanged: () => void }) {
  const [skill, setSkill] = useState<SkillFull | null>(null)
  const [steps, setSteps] = useState<Step[]>([])
  const [body, setBody] = useState('')
  const [editingBody, setEditingBody] = useState(false)
  const [validation, setValidation] = useState<ValidateResult | null>(null)
  const [test, setTest] = useState<TestResult | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  /**
   * 읽기 순번 — 늦게 온 옛 응답을 버린다. 개발 서버는 StrictMode 라 첫 읽기가 두 번 나가고, 받은 응답으로
   * 단계·본문을 통째로 다시 채우므로 늦은 첫 응답이 방금 고친 것을 지울 수 있다.
   */
  const seq = useRef(0)

  const load = useCallback(async () => {
    const mine = ++seq.current
    try {
      const s = await api.get<SkillFull>(`/api/skills/${skillId}`)
      if (mine !== seq.current) return
      setSkill(s)
      setSteps(s.currentSteps ?? [])
      setBody(s.currentBody ?? '')
      setEditingBody(false)
    } catch (e) {
      if (mine !== seq.current) return
      setNote({ tone: 'bad', text: errorText(e) })
    }
  }, [skillId])

  useEffect(() => { void load() }, [load])

  if (!skill) return <div className="flex min-h-0 flex-1 items-center justify-center text-body-sm text-ink-secondary">불러오는 중입니다.</div>

  /**
   * 팀원은 실행만 한다 — 편집 컨트롤을 회색으로 남기지 않고 그리지 않는다.
   *
   * **주인만이다.** 전에는 배포된 스킬을 관리자면 고칠 수 있는 것처럼 그렸는데, 서버는
   * 소유자에게만 판을 열어 준다 — 함께 실려 오는 스킬(주인 없음)에서 「저장」을 누르면
   * 403 이 났다. 고치는 길은 복제다.
   */
  const canEdit = skill.ownerId === meId
  const origin = originGroup(skill.origin)

  const move = (i: number, d: -1 | 1) => {
    setSteps((p) => {
      const n = [...p]
      const j = i + d
      if (j < 0 || j >= n.length) return p
      ;[n[i], n[j]] = [n[j], n[i]]
      return n
    })
  }

  const saveVersion = async () => {
    try {
      await api.post(`/api/skills/${skillId}/versions`, { steps: steps.map(tidyStep), body })
      setNote({ tone: 'ok', text: '새 버전으로 저장했습니다.' })
      await load(); onChanged()
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
        {/* 긴 이름이 오른쪽 버튼을 창 밖으로 밀어내던 자리 — 이름이 줄어든다 */}
        <h1 className="m-0 min-w-0 truncate text-heading text-foreground" title={skill.name}>{skill.name}</h1>
        {skill.published && <span className="flex-none rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">공통</span>}
        {skill.origin && (
          <span className="flex-none whitespace-nowrap rounded-sm border border-line px-1.5 py-0.5 text-label text-ink-secondary">
            {origin.label}{origin.version ? ` ${origin.version}` : ''}
          </span>
        )}
        <div className="flex-1" />

        {canEdit && (
          <>
            <button
              onClick={async () => {
                // 한 번도 저장하지 않은 스킬은 서버가 판이 없다고 거절한다 — 그 사정을 그대로(카탈로그 밖 코드라
                // `message` 는 «알 수 없는 오류입니다.» 다).
                try { setValidation(await api.post<ValidateResult>(`/api/skills/${skillId}/validate`, {})); setTest(null) }
                catch (e) { setNote({ tone: 'bad', text: errorText(e) }) }
              }}
              disabled={offline}
              className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
            >
              검사
            </button>
            <button
              onClick={async () => {
                try { setTest(await api.post<TestResult>(`/api/skills/${skillId}/test`, { inputs: {} })); setValidation(null) }
                catch (e) { setNote({ tone: 'bad', text: errorText(e) }) }
              }}
              disabled={offline}
              className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
            >
              시험 실행
            </button>
            <button
              onClick={() => void saveVersion()}
              disabled={offline}
              className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
            >
              저장
            </button>
          </>
        )}
        {!canEdit && (
          <button
            onClick={async () => {
              // **서버가 통째로 복제한다.** 화면에서 「만들기 + 단계 저장」으로 하면
              // 본문과 딸린 파일이 빠진 껍데기가 생긴다 — BMAD 스킬이 그랬다.
              try {
                await api.post<{ id: string }>(`/api/skills/${skillId}/clone`, {})
                onChanged()
                setNote({ tone: 'ok', text: '내 것으로 복제했습니다.' })
              } catch (e) { setNote({ tone: 'bad', text: errorText(e) }) }
            }}
            disabled={offline}
            className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            복제해서 내 것으로
          </button>
        )}
        {isAdmin && !skill.published && (
          <button
            onClick={async () => {
              try { await api.post(`/api/skills/${skillId}/publish`, {}); await load(); onChanged() }
              catch (e) { setNote({ tone: 'bad', text: errorText(e) }) }
            }}
            disabled={offline}
            className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            공통으로 배포
          </button>
        )}
      </header>

      <NoteLine note={note} />

      <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
        {!canEdit && (
          <p className="m-0 mb-3 text-body-sm text-ink-secondary">
            고치려면 복제해서 내 것으로 가져가세요.
          </p>
        )}

        {/* 검사 결과 — 어느 줄이 왜 틀렸는지 지목한다 */}
        {validation && (
          <div className={cn('mb-4 rounded-lg border p-3', validation.valid ? 'border-line bg-inset' : 'border-danger bg-danger-surface')}>
            <p className="m-0 text-body-sm font-semibold text-foreground">
              {validation.valid ? '검사 결과 — 문제 없음' : `검사 결과 — ${validation.errors.length}건`}
            </p>
            {!validation.valid && (
              <ul className="m-0 mt-2 list-none">
                {validation.errors.map((e, i) => (
                  <li key={i} className="flex items-start gap-2 py-1 text-body-sm">
                    <Icon paths={icons.warning} size={13} className="mt-0.5 flex-none text-danger" />
                    <div className="min-w-0 flex-1">
                      <p className="m-0 text-foreground">{e.message}</p>
                      <p className="m-0 text-label text-ink-secondary">{e.why}</p>
                    </div>
                    <a href={`#step-${e.line}`} className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-foreground no-underline hover:bg-panel">
                      그 줄로 이동
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* 시험 실행 — 결과는 저장되지 않는다(초안 오염 금지) */}
        {test && (
          <div className="mb-4 rounded-lg border border-dashed border-line-strong bg-inset p-3">
            <div className="flex items-center gap-2">
              <span className="text-body-sm font-semibold text-foreground">시험 실행</span>
              <span className="rounded-sm border border-line px-1.5 py-0.5 text-label text-ink-secondary">저장되지 않음</span>
              <div className="flex-1" />
              <button onClick={() => setTest(null)} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:text-foreground">닫기</button>
            </div>
            <ol className="m-0 mt-2 list-none">
              {test.steps.map((s) => (
                <li key={s.seq} className="flex items-center gap-2 border-b border-line py-1 last:border-b-0 text-body-sm">
                  <span className="w-4 flex-none font-mono text-mono-sm text-ink-secondary">{s.seq}</span>
                  <span className="flex-1 text-foreground">{s.title}</span>
                  {s.ask && <span className="text-label text-ink-secondary">되묻기</span>}
                  {s.check && <span className="text-label text-ink-secondary">검사</span>}
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* 밖에서 온 스킬은 단계 칸 없이 본문에 절차를 적는다 — 본문을 안 그리면 «빈 스킬» 로 보인다. */}
        {(body || canEdit) && (
          <section className="mb-4">
            <div className="flex items-center gap-2">
              <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">본문</h2>
              <span className="font-mono text-mono-sm text-ink-secondary">{body.length.toLocaleString('ko-KR')}자</span>
              <span className="h-px flex-1 bg-line" />
              {canEdit && (
                <button
                  onClick={() => setEditingBody((v) => !v)}
                  className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset"
                >
                  {editingBody ? '미리 보기' : '고치기'}
                </button>
              )}
            </div>
            {editingBody
              ? (
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={16}
                  aria-label="스킬 본문"
                  className="mt-2 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-mono-sm text-foreground"
                />
              )
              : body
                ? <div className="mt-2 rounded-lg border border-line bg-canvas px-3 py-2"><Markdown text={body} /></div>
                : <p className="m-0 mt-2 text-body-sm text-ink-secondary">본문이 없습니다.</p>}
          </section>
        )}

        {(skill.files?.length ?? 0) > 0 && <SkillFiles skillId={skill.id} files={skill.files ?? []} />}

        <div className="flex items-center gap-2">
          <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">단계</h2>
          <span className="font-mono text-mono-sm text-ink-secondary">{steps.length}</span>
          <span className="h-px flex-1 bg-line" />
        </div>

        {steps.length === 0
          ? (
            <p className="m-0 mt-2 text-body-sm text-ink-secondary">{body ? '본문에 절차가 있습니다.' : '아직 단계가 없습니다.'}</p>
          )
          : (
            <ol className="m-0 mt-2 list-none">
              {steps.map((s, i) => (
                <li key={i} id={`step-${i + 1}`} className="border-b border-line py-2">
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 w-4 flex-none font-mono text-mono-sm text-ink-secondary">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      {canEdit
                        ? (
                          <>
                            <input
                              value={s.title ?? ''}
                              onChange={(e) => setSteps((p) => p.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))}
                              aria-label={`${i + 1}단계 제목`}
                              className="w-full rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground"
                            />
                            <StepFields
                              n={i + 1}
                              step={s}
                              onChange={(patch) => setSteps((p) => p.map((x, j) => (j === i ? { ...x, ...patch } : x)))}
                            />
                          </>
                        )
                        : (
                          <>
                            <p className="m-0 text-body-sm text-foreground">{s.title}</p>
                            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-label text-ink-secondary">
                              <span>입력 — {names(s.inputs).length ? names(s.inputs).join(' · ') : '없음'}</span>
                              <span>근거 — {names(s.grounds).length ? names(s.grounds).join(' · ') : <span className="text-warning">없음</span>}</span>
                              <span>되묻기 — {s.ask || '없음'}</span>
                              <span>검사 — {s.check || <span className="text-warning">없음</span>}</span>
                            </div>
                          </>
                        )}
                    </div>
                    {canEdit && (
                      <div className="flex flex-none gap-1">
                        {/* 순서는 드래그만으로 정하지 않는다 — 마우스 없이 완주해야 한다(R-82) */}
                        <button onClick={() => move(i, -1)} disabled={i === 0} aria-label={`${i + 1}단계 위로`} className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60">위로</button>
                        <button onClick={() => move(i, 1)} disabled={i === steps.length - 1} aria-label={`${i + 1}단계 아래로`} className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60">아래로</button>
                        <button onClick={() => setSteps((p) => p.filter((_, j) => j !== i))} aria-label={`${i + 1}단계 삭제`} className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset">삭제</button>
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}

        {canEdit && (
          <button
            onClick={() => setSteps((p) => [...p, { title: '', grounds: [], ask: '', check: '' }])}
            className="mt-3 rounded-md border border-dashed border-line-strong px-2.5 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            단계 추가
          </button>
        )}

        {canEdit && steps.length > 0 && (
          <p className="m-0 mt-2 text-label text-ink-secondary">
            입력·근거는 쉼표로 나눠 여러 개를 적습니다.
          </p>
        )}

        {canEdit && (
          <p className="m-0 mt-4 text-body-sm text-ink-secondary">
            저장하면 새 버전이 됩니다.
          </p>
        )}

        {/*
          **남아 있다고 말했으면 보여 줘야 한다.**

          위 문장은 「이전 버전은 남아 있다」고 약속하는데, 그걸 열어 볼 자리가
          없었다 — 라우트는 있었고 부르는 화면만 없었다. 되짚기가 안 되는 약속은
          약속이 아니다.
        */}
        {(skill.versions?.length ?? 0) > 1 && <VersionHistory skillId={skill.id} versions={skill.versions ?? []} />}
      </div>
    </div>
  )
}

/**
 * 단계 칸 넷 — **무엇을 입력받고 · 무엇을 근거로 보고 · 어디서 되묻고 · 무엇으로 검사할지**(SURFACES §3.10, 시안 Skill2).
 *
 * 전에는 제목만 고칠 수 있고 나머지는 «없음» 글자로만 보였다. «검사» 는 근거와 검사 규칙이 빈 단계를
 * 틀렸다고 하므로, 화면에서 만든 스킬은 «검사» 를 통과할 길이 없었다.
 * 칸 이름은 보이는 라벨(«근거»)이고, 낭독은 몇 단계인지까지 붙인다(«1단계 근거») — 단계가 여럿이면 라벨만으로는 어느 단계인지 모른다.
 */
function StepFields({ n, step, onChange }: { n: number; step: Step; onChange: (patch: Partial<Step>) => void }) {
  const id = `wg-step-${n}`
  const field = 'min-w-0 rounded-md border border-line bg-canvas px-2 py-0.5 text-label text-foreground'
  const label = 'text-label text-ink-secondary'
  return (
    <div className="mt-1.5 grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1">
      <label htmlFor={`${id}-inputs`} className={label}>입력</label>
      <input
        id={`${id}-inputs`}
        aria-label={`${n}단계 입력`}
        value={names(step.inputs).join(', ')}
        onChange={(e) => onChange({ inputs: [e.target.value] })}
        className={field}
      />
      <label htmlFor={`${id}-grounds`} className={label}>근거</label>
      <input
        id={`${id}-grounds`}
        aria-label={`${n}단계 근거`}
        value={names(step.grounds).join(', ')}
        onChange={(e) => onChange({ grounds: [e.target.value] })}
        className={field}
      />
      <label htmlFor={`${id}-ask`} className={label}>되묻기</label>
      <input
        id={`${id}-ask`}
        aria-label={`${n}단계 되묻기`}
        value={step.ask ?? ''}
        onChange={(e) => onChange({ ask: e.target.value })}
        className={field}
      />
      <label htmlFor={`${id}-check`} className={label}>검사</label>
      <input
        id={`${id}-check`}
        aria-label={`${n}단계 검사`}
        value={step.check ?? ''}
        onChange={(e) => onChange({ check: e.target.value })}
        className={field}
      />
    </div>
  )
}
