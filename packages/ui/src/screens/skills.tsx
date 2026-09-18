import { useCallback, useEffect, useMemo, useState } from 'react'
import { josa } from '@waggle/contracts'
import { api, ApiError } from '@/lib/api'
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
  inputs?: unknown
  grounds?: string[]
  ask?: string
  check?: string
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
      setOffline(err.isOffline); setFailed(err.message)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  /**
   * **찾을 수 있어야 고를 수 있다.** 함께 실려 오는 스킬이 예순 장을 넘으면서 목록이
   * 한 화면을 넘겼다 — 이름으로 거르고, 출처로 묶어 접어 둔다.
   */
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
            <p className="m-0 px-1 py-2 text-body-sm text-ink-secondary">
              아직 스킬이 없습니다. 같은 걸 세 번쯤 비슷하게 만들었으면 절차로 고정하세요.
            </p>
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
            <p className="m-0 text-body-sm text-ink-secondary">같은 걸 세 번쯤 비슷하게 만들었으면 절차로 고정합니다.</p>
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

/**
 * 출처 한 묶음 — 접어 둔다.
 *
 * 함께 실려 오는 BMAD 만 예순 장이 넘는다. 전부 펴 두면 자기가 만든 스킬이 스크롤
 * 저 아래로 밀린다. **찾는 중에는 접지 않는다** — 걸러 놓고 또 펴게 하면 두 번 일이다.
 */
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
        {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}
        <label className="mt-3 block text-label text-ink-secondary">이름</label>
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="주간 보고" className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground" />
        <label className="mt-2 block text-label text-ink-secondary">설명</label>
        <input value={descript} onChange={(e) => setDescript(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground" />
        <div className="mt-3 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">취소</button>
          <button
            onClick={async () => {
              if (!name.trim()) { setErr('스킬 이름을 입력하세요.'); return }
              try {
                const s = await api.post<{ id: string }>('/api/skills', { name: name.trim(), descript })
                onCreated(s.id)
              } catch (e) { setErr((e as ApiError).message) }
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
    } catch (e) { setErr((e as ApiError).message) }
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

/**
 * 딸린 파일 — **눌러야 가져온다.**
 *
 * BMAD 스킬 한 장에 파일이 스무 장까지 딸린다(단계·템플릿·체크리스트). 상세를 열 때
 * 전부 받으면 목록을 훑는 것만으로 수 MB 가 오간다. 목록은 크기까지만, 내용은 고른 한 장만.
 */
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
    } catch (e) { setErr((e as ApiError).message) }
  }

  return (
    <section className="mb-4">
      <div className="flex items-center gap-2">
        <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">딸린 파일</h2>
        <span className="font-mono text-mono-sm text-ink-secondary">{files.length}</span>
        <span className="h-px flex-1 bg-line" />
      </div>
      <p className="m-0 mt-1 text-body-sm text-ink-secondary">
        본문이 가리키는 자료입니다. 스킬을 돌릴 때 필요한 것만 읽습니다 — 한꺼번에 싣지 않습니다.
      </p>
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
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const s = await api.get<SkillFull>(`/api/skills/${skillId}`)
      setSkill(s)
      setSteps(s.currentSteps ?? [])
      setBody(s.currentBody ?? '')
      setEditingBody(false)
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).message })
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
      await api.post(`/api/skills/${skillId}/versions`, { steps, body })
      setNote({ tone: 'ok', text: '새 버전으로 저장했습니다.' })
      await load(); onChanged()
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).message })
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">{skill.name}</h1>
        {skill.published && <span className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">공통</span>}
        {skill.origin && (
          <span className="rounded-sm border border-line px-1.5 py-0.5 text-label text-ink-secondary">
            {origin.label}{origin.version ? ` ${origin.version}` : ''}
          </span>
        )}
        <div className="flex-1" />

        {canEdit && (
          <>
            <button
              onClick={async () => {
                try { setValidation(await api.post<ValidateResult>(`/api/skills/${skillId}/validate`, {})); setTest(null) }
                catch (e) { setNote({ tone: 'bad', text: (e as ApiError).message }) }
              }}
              disabled={offline}
              className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
            >
              검사
            </button>
            <button
              onClick={async () => {
                try { setTest(await api.post<TestResult>(`/api/skills/${skillId}/test`, { inputs: {} })); setValidation(null) }
                catch (e) { setNote({ tone: 'bad', text: (e as ApiError).message }) }
              }}
              disabled={offline}
              className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
            >
              한 번 돌려보기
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
                setNote({ tone: 'ok', text: '내 것으로 복제했습니다. 왼쪽 «내 것»에서 고치세요.' })
              } catch (e) { setNote({ tone: 'bad', text: (e as ApiError).message }) }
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
              catch (e) { setNote({ tone: 'bad', text: (e as ApiError).message }) }
            }}
            disabled={offline}
            className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            공통으로 배포
          </button>
        )}
      </header>

      {note && (
        <p className={cn(
          'm-0 flex-none border-b border-line px-4 py-2 text-body-sm',
          note.tone === 'ok' ? 'bg-inset text-foreground' : 'bg-danger-surface text-danger',
        )}>
          {note.text}
        </p>
      )}

      <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
        {!canEdit && (
          <p className="m-0 mb-3 text-body-sm text-ink-secondary">
            공통 스킬은 관리자가 배포합니다. 고치려면 복제해서 내 것으로 가져가세요.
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
            <p className="m-0 mt-2 text-label text-ink-secondary">
              시험 결과는 저장되지 않고 버려집니다 — 초안 오염 금지.
            </p>
          </div>
        )}

        {/*
          **본문이 절차인 스킬이 있다.** 밖에서 온 스킬(Claude 스킬·BMAD)은 단계 칸을 안 쓰고
          본문에 전부 적는다. 본문을 안 그리면 그 스킬들은 화면에서 «빈 스킬» 로 보인다.
        */}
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
                  {editingBody ? '그려 보기' : '고치기'}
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
                : <p className="m-0 mt-2 text-body-sm text-ink-secondary">본문이 없습니다. 절차를 글로 적으면 그대로 모델에게 갑니다.</p>}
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
            <p className="m-0 mt-2 text-body-sm text-ink-secondary">
              {body ? '단계 선언 없이 본문이 절차입니다. 나눠 두고 싶으면 단계를 더하세요.' : '아직 단계가 없습니다.'}
            </p>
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
                          <input
                            value={s.title ?? ''}
                            onChange={(e) => setSteps((p) => p.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))}
                            aria-label={`${i + 1}단계 제목`}
                            className="w-full rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground"
                          />
                        )
                        : <p className="m-0 text-body-sm text-foreground">{s.title}</p>}

                      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-label text-ink-secondary">
                        <span>근거 — {s.grounds?.length ? s.grounds.join(' · ') : <span className="text-warning">선언 없음</span>}</span>
                        <span>되묻기 — {s.ask || '없음'}</span>
                        <span>검사 — {s.check || <span className="text-warning">없음</span>}</span>
                      </div>
                    </div>
                    {canEdit && (
                      <div className="flex flex-none gap-1">
                        {/* 순서는 드래그만으로 정하지 않는다 — 마우스 없이 완주해야 한다(R-82) */}
                        <button onClick={() => move(i, -1)} disabled={i === 0} aria-label={`${i + 1}단계 위로`} className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60">위로</button>
                        <button onClick={() => move(i, 1)} disabled={i === steps.length - 1} aria-label={`${i + 1}단계 아래로`} className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60">아래로</button>
                        <button onClick={() => setSteps((p) => p.filter((_, j) => j !== i))} aria-label={`${i + 1}단계 지우기`} className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset">지우기</button>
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

        {canEdit && (
          <p className="m-0 mt-4 text-body-sm text-ink-secondary">
            {skill.name}{josa(skill.name, '을/를')} 저장하면 새 버전이 됩니다 — 이전 버전은 남아 있고, 그때 돌린 실행은 그때의 버전을 가리킵니다.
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
