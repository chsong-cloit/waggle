import { useCallback, useEffect, useState } from 'react'
import { josa } from '@waggle/contracts'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'

/**
 * `admin` — 조직 설정(R-117 · R-118). 시안 Org1.
 *
 * **전원이 쓸 수 있는 스킬을 배포한다.** 팀원은 실행만 하고 고치지 못한다 —
 * 그래서 무엇이 배포되어 있는지는 관리자가 늘 볼 수 있어야 한다.
 *
 * 사람 목록은 여기서 «누가 있는지»만 말한다. 비활성 계정도 남긴다 —
 * 지우면 과거 이슈의 담당이 «누구»인지 말할 수 없다.
 */

interface Skill {
  id: string
  name: string
  descript: string
  published: boolean
  ownerId: string
  createdAt: string
}
interface Member { id: string; name: string; loginId: string; role: string; active: boolean }

const ROLE_LABEL: Record<string, string> = { admin: '관리자', lead: '팀장', member: '팀원' }

export function Admin() {
  const [skills, setSkills] = useState<Skill[]>([])
  const [members, setMembers] = useState<Member[]>([])
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [preview, setPreview] = useState<{ skill: Skill; steps: Array<{ title: string }> } | null>(null)
  const [draft, setDraft] = useState({ loginId: '', name: '', role: 'member' })
  const [issued, setIssued] = useState<{ loginId: string; name: string; password: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const me = getMe()
  const isAdmin = me?.user.role === 'admin'

  const load = useCallback(async () => {
    const [s, m] = await Promise.allSettled([
      api.get<Skill[]>('/api/skills'),
      api.get<Member[]>('/api/members'),
    ])
    if (s.status === 'fulfilled') setSkills(s.value)
    if (m.status === 'fulfilled') setMembers(m.value)
    if (s.status === 'rejected') setNote({ tone: 'bad', text: (s.reason as ApiError).message })
  }, [])

  useEffect(() => { void load() }, [load])

  // 권한이 없으면 «있는데 못 쓴다»고 말하지 않는다 — 무엇이 필요한지만 말한다
  if (!isAdmin) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2">
        <p className="m-0 text-body text-foreground">조직 설정은 관리자만 볼 수 있습니다.</p>
        <p className="m-0 text-body-sm text-ink-secondary">전원에게 배포되는 스킬을 정하는 곳입니다.</p>
      </div>
    )
  }

  const published = skills.filter((s) => s.published)
  const candidates = skills.filter((s) => !s.published)
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? '—'

  /* ── 팀 계정 ───────────────────────────────────────
   *
   * 발급된 비밀번호는 **여기서 한 번만** 보인다. 서버가 평문을 갖고 있지 않으므로
   * 이 화면을 떠나면 다시 볼 수 없다 — 그래서 지우기 전에 사람이 닫아야 한다.
   */
  const addMember = async () => {
    const loginId = draft.loginId.trim().toLowerCase()
    if (!loginId || !draft.name.trim()) {
      setNote({ tone: 'bad', text: '아이디와 이름을 입력해 주세요.' })
      return
    }
    setBusy(true)
    try {
      const r = await api.post<{ member: Member; password: string }>('/api/members', {
        loginId, name: draft.name.trim(), role: draft.role,
      })
      setIssued({ loginId: r.member.loginId, name: r.member.name, password: r.password })
      setDraft({ loginId: '', name: '', role: 'member' })
      setNote(null)
      await load()
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).text })
    } finally {
      setBusy(false)
    }
  }

  const patchMember = async (m: Member, body: { role?: string; active?: boolean }) => {
    try {
      await api.patch(`/api/members/${m.id}`, body)
      await load()
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).text })
    }
  }

  const resetPassword = async (m: Member) => {
    try {
      const r = await api.post<{ loginId: string; password: string }>(`/api/members/${m.id}/password`, {})
      setIssued({ loginId: r.loginId, name: m.name, password: r.password })
      setNote(null)
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).text })
    }
  }

  const act = async (skill: Skill, publish: boolean) => {
    try {
      if (publish) await api.post(`/api/skills/${skill.id}/publish`, {})
      else await api.delete(`/api/skills/${skill.id}/publish`)
      setNote({ tone: 'ok', text: publish ? `«${skill.name}»${josa(skill.name, '을/를')} 전원에게 배포했습니다.` : `«${skill.name}»${josa(skill.name, '을/를')} 내렸습니다.` })
      await load()
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).message })
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">조직 설정</h1>
        <span className="text-body-sm text-ink-secondary">
          전원이 쓸 수 있는 스킬을 배포합니다. 팀원은 실행만 하고 고치지 못합니다.
        </span>
        <div className="flex-1" />
        <span className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">관리자만</span>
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
        <section>
          <div className="flex items-center gap-2">
            <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">배포됨</h2>
            <span className="font-mono text-mono-sm text-ink-secondary">{published.length}</span>
            <span className="h-px flex-1 bg-line" />
          </div>
          {published.length === 0
            ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">배포된 스킬이 없습니다. 아래에서 선택해 전원에게 배포하세요.</p>
            : (
              <table className="mt-2 w-full border-collapse text-body-sm">
                <thead>
                  <tr className="border-b border-line text-left">
                    {['이름', '만든 사람', '작업'].map((h) => (
                      <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {published.map((s) => (
                    <tr key={s.id} className="border-b border-line">
                      <td className="px-2 py-1.5 text-foreground">{s.name}</td>
                      <td className="px-2 py-1.5 text-ink-secondary">{nameOf(s.ownerId)}</td>
                      <td className="px-2 py-1.5">
                        <button onClick={() => void act(s, false)} className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset">
                          내리기
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </section>

        <section className="mt-5">
          <div className="flex items-center gap-2">
            <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">배포 후보</h2>
            <span className="font-mono text-mono-sm text-ink-secondary">{candidates.length}</span>
            <span className="h-px flex-1 bg-line" />
          </div>
          {candidates.length === 0
            ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">아직 후보가 없습니다.</p>
            : (
              <table className="mt-2 w-full border-collapse text-body-sm">
                <thead>
                  <tr className="border-b border-line text-left">
                    {['이름', '만든 사람', '작업'].map((h) => (
                      <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {candidates.map((s) => (
                    <tr key={s.id} className="border-b border-line">
                      <td className="px-2 py-1.5 text-foreground">{s.name}</td>
                      <td className="px-2 py-1.5 text-ink-secondary">{nameOf(s.ownerId)}</td>
                      <td className="flex gap-1 px-2 py-1.5">
                        <button
                          onClick={async () => {
                            try {
                              const full = await api.get<{ currentSteps: Array<{ title: string }> }>(`/api/skills/${s.id}`)
                              setPreview({ skill: s, steps: full.currentSteps ?? [] })
                            } catch (e) { setNote({ tone: 'bad', text: (e as ApiError).message }) }
                          }}
                          className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset"
                        >
                          내용 보기
                        </button>
                        <button onClick={() => void act(s, true)} className="rounded-md bg-accent px-2.5 py-0.5 text-label font-medium text-accent-fg hover:bg-accent-hover">
                          전원에게 배포
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </section>

        {preview && (
          <div className="mt-3 rounded-lg border border-line bg-panel p-3">
            <div className="flex items-center gap-2">
              <span className="text-body-sm font-semibold text-foreground">{preview.skill.name}</span>
              <div className="flex-1" />
              <button onClick={() => setPreview(null)} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:text-foreground">닫기</button>
            </div>
            {preview.skill.descript && <p className="m-0 mt-1 text-body-sm text-ink-secondary">{preview.skill.descript}</p>}
            {preview.steps.length === 0
              ? <p className="m-0 mt-2 text-body-sm text-warning">단계가 없습니다. 배포해도 아무 일도 하지 않습니다.</p>
              : (
                <ol className="m-0 mt-2 list-decimal pl-5 text-body-sm text-foreground">
                  {preview.steps.map((st, i) => <li key={i} className="py-0.5">{st.title || '(제목 없음)'}</li>)}
                </ol>
              )}
          </div>
        )}

        <section className="mt-6">
          <div className="flex items-center gap-2">
            <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">사람</h2>
            <span className="font-mono text-mono-sm text-ink-secondary">{members.length}</span>
            <span className="h-px flex-1 bg-line" />
          </div>
          {/* 발급된 비밀번호 — 서버는 평문을 갖고 있지 않으므로 이 자리가 유일하다. */}
          {issued && (
            <div className="mt-2 rounded-md border border-accent bg-accent-surface px-3 py-2">
              <p className="m-0 text-body-sm text-foreground">
                <strong>{issued.name}</strong>({issued.loginId})의 비밀번호입니다. <strong>이 화면에만 보입니다</strong> — 본인에게 전달하세요.
              </p>
              <div className="mt-1 flex items-center gap-2">
                <code className="rounded-sm bg-code-surface px-2 py-1 font-mono text-mono text-foreground">{issued.password}</code>
                <button
                  onClick={() => { void navigator.clipboard?.writeText(issued.password) }}
                  className="rounded-md border border-line px-2 py-1 text-body-sm text-ink-secondary hover:text-foreground"
                >복사</button>
                <div className="flex-1" />
                <button
                  onClick={() => setIssued(null)}
                  className="rounded-md px-2 py-1 text-body-sm text-ink-secondary hover:text-foreground"
                >닫기</button>
              </div>
            </div>
          )}

          {/* 팀원 추가 — 여기가 없어서 시드가 만든 3명이 전부였다. */}
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-dashed border-line px-3 py-2">
            <input
              value={draft.loginId}
              onChange={(e) => setDraft({ ...draft, loginId: e.target.value })}
              placeholder="아이디 (영소문자)"
              className="w-40 rounded-md border border-line bg-card px-2 py-1 text-body-sm text-foreground"
            />
            <input
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="이름"
              className="w-32 rounded-md border border-line bg-card px-2 py-1 text-body-sm text-foreground"
            />
            <select
              value={draft.role}
              onChange={(e) => setDraft({ ...draft, role: e.target.value })}
              className="rounded-md border border-line bg-card px-2 py-1 text-body-sm text-foreground"
            >
              {Object.entries(ROLE_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
            <button
              onClick={() => void addMember()}
              disabled={busy}
              className="rounded-md bg-accent px-3 py-1 text-body-sm font-semibold text-on-accent disabled:opacity-50"
            >{busy ? '추가하는 중' : '팀원 추가'}</button>
            <span className="text-body-sm text-ink-secondary">비밀번호는 서버가 만들어 한 번 보여 줍니다.</span>
          </div>

          <table className="mt-2 w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line text-left">
                {['이름', '아이디', '역할', '상태', '관리'].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id} className={cn('border-b border-line', !m.active && 'opacity-60')}>
                  <td className="px-2 py-1.5 text-foreground">{m.name}</td>
                  <td className="px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{m.loginId}</td>
                  <td className="px-2 py-1.5">
                    <select
                      value={m.role}
                      onChange={(e) => void patchMember(m, { role: e.target.value })}
                      className="rounded-md border border-line bg-card px-1.5 py-0.5 text-body-sm text-foreground"
                    >
                      {Object.entries(ROLE_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                    </select>
                  </td>
                  <td className="px-2 py-1.5">
                    {m.active
                      ? <span className="text-ink-secondary">쓰는 중</span>
                      : (
                        <span className="inline-flex items-center gap-1 text-ink-secondary">
                          <Icon paths={icons.lock} size={10} className="flex-none" />
                          사용 안 함
                        </span>
                      )}
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        onClick={() => void resetPassword(m)}
                        className="rounded-md px-2 py-0.5 text-body-sm text-ink-secondary hover:bg-inset hover:text-foreground"
                      >비밀번호 재발급</button>
                      <button
                        onClick={() => void patchMember(m, { active: !m.active })}
                        className="rounded-md px-2 py-0.5 text-body-sm text-ink-secondary hover:bg-inset hover:text-foreground"
                      >{m.active ? '사용 안 함' : '다시 쓰기'}</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="m-0 mt-1 text-body-sm text-ink-secondary">
            지우는 기능은 없습니다. 쓰지 않는 계정도 목록에 남습니다 — 지우면 과거 이슈의 담당이 누구였는지 말할 수 없습니다.
          </p>
        </section>
      </div>
    </div>
  )
}
