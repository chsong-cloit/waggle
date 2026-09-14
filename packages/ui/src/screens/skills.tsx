import { useCallback, useEffect, useState } from 'react'
import { josa } from '@waggle/contracts'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'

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

  const common = skills.filter((s) => s.published)
  const mine = skills.filter((s) => !s.published && s.ownerId === me?.user.id)

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <nav aria-label="스킬" className="flex w-56 flex-none flex-col border-r border-border bg-panel">
        <div className="flex flex-none items-center gap-2 border-b border-line px-3 py-2">
          <span className="text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">스킬</span>
          <div className="flex-1" />
          <button
            onClick={() => setCreating(true)}
            disabled={offline}
            className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            새 스킬
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {skills.length === 0 && (
            <p className="m-0 px-1 py-2 text-body-sm text-ink-secondary">
              아직 스킬이 없습니다. 같은 걸 세 번쯤 비슷하게 만들었으면 절차로 고정하세요.
            </p>
          )}
          {common.length > 0 && (
            <>
              <p className="m-0 px-1 pb-1 pt-2 text-label tracking-[0.06em] text-ink-secondary">공통 (관리자 배포)</p>
              {common.map((s) => <SkillLink key={s.id} s={s} on={openId === s.id} onClick={() => setOpenId(s.id)} />)}
            </>
          )}
          {mine.length > 0 && (
            <>
              <p className="m-0 px-1 pb-1 pt-3 text-label tracking-[0.06em] text-ink-secondary">내 것</p>
              {mine.map((s) => <SkillLink key={s.id} s={s} on={openId === s.id} onClick={() => setOpenId(s.id)} />)}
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

function SkillDetail({
  skillId, isAdmin, meId, offline, onChanged,
}: { skillId: string; isAdmin: boolean; meId: string | null; offline: boolean; onChanged: () => void }) {
  const [skill, setSkill] = useState<SkillFull | null>(null)
  const [steps, setSteps] = useState<Step[]>([])
  const [validation, setValidation] = useState<ValidateResult | null>(null)
  const [test, setTest] = useState<TestResult | null>(null)
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const s = await api.get<SkillFull>(`/api/skills/${skillId}`)
      setSkill(s)
      setSteps(s.currentSteps ?? [])
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).message })
    }
  }, [skillId])

  useEffect(() => { void load() }, [load])

  if (!skill) return <div className="flex min-h-0 flex-1 items-center justify-center text-body-sm text-ink-secondary">불러오는 중입니다.</div>

  // 팀원은 실행만 한다 — 편집 컨트롤을 회색으로 남기지 않고 그리지 않는다
  const canEdit = !skill.published ? skill.ownerId === meId : isAdmin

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
      await api.post(`/api/skills/${skillId}/versions`, { steps })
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
              try {
                const c = await api.post<{ id: string }>('/api/skills', { name: `${skill.name} (내 것)`, descript: skill.descript })
                await api.post(`/api/skills/${c.id}/versions`, { steps })
                onChanged()
                setNote({ tone: 'ok', text: '내 것으로 복제했습니다.' })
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

        <div className="flex items-center gap-2">
          <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">단계</h2>
          <span className="font-mono text-mono-sm text-ink-secondary">{steps.length}</span>
          <span className="h-px flex-1 bg-line" />
        </div>

        {steps.length === 0
          ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">아직 단계가 없습니다.</p>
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
