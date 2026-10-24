import { useCallback, useEffect, useRef, useState } from 'react'
import { josa, type SkillDistributionRow } from '@waggle/contracts'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import { originGroup } from '@/lib/skill-origin'

/**
 * `admin` — 조직 설정(R-117 · R-118). 시안 Org1. 기획서 `docs-v2/06-screens/admin.md`.
 *
 * **전원이 쓸 수 있는 스킬을 배포한다.** 팀원은 실행만 하고 고치지 못한다 —
 * 그래서 무엇이 배포되어 있는지는 관리자가 늘 볼 수 있어야 한다.
 *
 * 배포 목록은 `GET /api/skills/distribution`(관리자만)이다. 스킬 목록(`GET /api/skills`)은
 * «배포된 것 + 내 것» 이라 팀원이 만든 절차가 후보로 올라오지 않았다(§6).
 * 배포·내리기는 **먼저 확인을 받는다**(§4 #2 · #5) — 전원의 `/이름` 이 생기거나 사라지는 일이다.
 *
 * 사람 목록은 여기서 «누가 있는지»만 말한다. 비활성 계정도 남긴다 —
 * 지우면 과거 이슈의 담당이 «누구»인지 말할 수 없다.
 */

type Skill = SkillDistributionRow
interface Member { id: string; name: string; loginId: string; role: string; active: boolean }
interface Invite { token: string; expiresAt: string }
type Note = { tone: 'ok' | 'bad'; text: string }

/**
 * 초대 링크의 주소.
 *
 * **지금 이 창의 주소를 그대로 쓴다.** 서버가 만들지 않는 이유는, 서버는 사람이 어느
 * 주소로 들어오는지 모르기 때문이다 — 웹은 정적 호스트에 있고 앱은 전용 스킴에 있다.
 * 관리자가 보고 있는 주소가 팀원이 쓸 주소와 같다.
 */
function inviteUrl(token: string): string {
  const base = window.location.href.split('#')[0]
  return `${base}#/entry?invite=${encodeURIComponent(token)}`
}

const ROLE_LABEL: Record<string, string> = { admin: '관리자', lead: '팀장', member: '팀원' }

const thCls = 'px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary'

/**
 * 저장·실패 안내 한 줄 — 낭독 영역은 비어 있어도 자리에 둔다(글과 함께 생기는 영역은 낭독기가 놓친다).
 * 되면 `status`, 안 되면 `alert`. 글이 없으면 높이가 없다(`skills.tsx` 와 같은 모양).
 */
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

export function Admin() {
  const [skills, setSkills] = useState<Skill[]>([])
  /** 배포 목록 — 로딩 · 받음 · 못 받음 · 서버 끊김(§5). 끊기면 배포·내리기를 잠근다. */
  const [list, setList] = useState<'loading' | 'ready' | 'failed' | 'offline'>('loading')
  const [members, setMembers] = useState<Member[]>([])
  const [note, setNote] = useState<Note | null>(null)
  const [preview, setPreview] = useState<Skill | null>(null)
  const [confirm, setConfirm] = useState<{ skill: Skill; publish: boolean } | null>(null)
  const [acting, setActing] = useState(false)
  const [draft, setDraft] = useState({ loginId: '', name: '', role: 'member' })
  const [issued, setIssued] = useState<{ loginId: string; name: string; url: string; expiresAt: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const me = getMe()
  const isAdmin = me?.user.role === 'admin'

  const load = useCallback(async () => {
    const [s, m] = await Promise.allSettled([
      api.get<Skill[]>('/api/skills/distribution'),
      api.get<Member[]>('/api/members'),
    ])
    if (s.status === 'fulfilled') { setSkills(s.value); setList('ready') }
    else setList((s.reason as ApiError).isOffline ? 'offline' : 'failed')
    if (m.status === 'fulfilled') setMembers(m.value)
  }, [])

  // 관리자가 아니면 부르지 않는다 — 배포 목록은 관리자만 받는다(받아 봐야 403 이다).
  useEffect(() => { if (isAdmin) void load() }, [load, isAdmin])

  // 권한이 없으면 «있는데 못 쓴다»고 말하지 않는다 — 무엇이 필요한지만 말한다
  if (!isAdmin) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2">
        <p className="m-0 text-body text-foreground">조직 설정은 관리자만 볼 수 있습니다.</p>
        <p className="m-0 text-body-sm text-ink-secondary">전원에게 배포할 스킬을 정하는 곳입니다.</p>
      </div>
    )
  }

  const offline = list === 'offline'
  const published = skills.filter((s) => s.published)
  const candidates = skills.filter((s) => !s.published)
  const nameOf = (id: string | null) => (id ? members.find((m) => m.id === id)?.name : undefined) ?? '—'

  /* ── 팀 계정 ───────────────────────────────────────
   *
   * 초대 링크는 **여기서 한 번만** 보인다. 서버는 토큰의 해시만 갖고 있으므로
   * 이 화면을 떠나면 다시 볼 수 없다 — 잃어버리면 링크를 다시 만든다.
   */
  const addMember = async () => {
    const loginId = draft.loginId.trim().toLowerCase()
    if (!loginId || !draft.name.trim()) {
      setNote({ tone: 'bad', text: '아이디와 이름을 입력하세요.' })
      return
    }
    setBusy(true)
    try {
      const r = await api.post<{ member: Member; invite: Invite }>('/api/members', {
        loginId, name: draft.name.trim(), role: draft.role,
      })
      setIssued({ loginId: r.member.loginId, name: r.member.name, url: inviteUrl(r.invite.token), expiresAt: r.invite.expiresAt })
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

  /** 비밀번호를 새로 지어 주지 않는다 — 링크를 주고 본인이 정하게 한다. */
  const reissueInvite = async (m: Member) => {
    try {
      const r = await api.post<{ loginId: string; name: string; invite: Invite }>(`/api/members/${m.id}/invite`, {})
      setIssued({ loginId: r.loginId, name: m.name, url: inviteUrl(r.invite.token), expiresAt: r.invite.expiresAt })
      setNote(null)
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).text })
    }
  }

  /** 확인 대화상자의 «전원에게 배포» · «내리기». 실패하면 대화상자를 닫고 이유를 한 줄로 남긴다. */
  const act = async (skill: Skill, publish: boolean) => {
    setActing(true)
    try {
      if (publish) await api.post(`/api/skills/${skill.id}/publish`, {})
      else await api.delete(`/api/skills/${skill.id}/publish`)
      setNote({ tone: 'ok', text: publish ? `«${skill.name}»${josa(skill.name, '을/를')} 전원에게 배포했습니다.` : `«${skill.name}»${josa(skill.name, '을/를')} 내렸습니다.` })
      if (preview?.id === skill.id) setPreview(null)
      await load()
    } catch (e) {
      const err = e as ApiError
      if (err.isOffline) setList('offline')
      else setNote({ tone: 'bad', text: err.text })
    } finally {
      setActing(false)
      setConfirm(null)
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 flex-none text-heading text-foreground">조직 설정</h1>
        <span className="min-w-0 truncate text-body-sm text-ink-secondary">
          전원이 쓸 수 있는 스킬을 배포합니다.
        </span>
        <div className="flex-1" />
        <span className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">관리자만</span>
      </header>

      <NoteLine note={note} />

      <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
        <AiStatus onError={(m) => setNote({ tone: 'bad', text: m })} />

        {/* §5 저하 — 서버가 끊기면 배포·내리기를 잠그고 왜인지 말한다. */}
        {offline && (
          <p role="status" className="m-0 mb-3 flex items-center gap-2 rounded-lg border border-border bg-warning-surface px-3 py-2 text-body-sm text-warning">
            <Icon paths={icons.warning} size={15} className="flex-none" />
            서버에 연결할 수 없어 배포를 바꿀 수 없습니다.
          </p>
        )}

        {list === 'loading' && <div className="h-32 animate-w-pulse rounded-lg border border-border bg-card" aria-hidden="true" />}

        {/* §5 오류 — 그 자리에서 다시 부른다. */}
        {list === 'failed' && (
          <p role="alert" className="m-0 flex items-center gap-2 rounded-lg border border-border bg-danger-surface px-3 py-2 text-body-sm text-danger">
            <Icon paths={icons.warning} size={15} className="flex-none" />
            불러오지 못했습니다.
            <button onClick={() => { setList('loading'); void load() }} className="underline">다시 시도</button>
          </p>
        )}

        {/* §5 empty — 배포된 것도 후보도 없으면 두 칸 대신 한 줄로 말한다. */}
        {list === 'ready' && skills.length === 0 && (
          <p className="m-0 text-body-sm text-ink-secondary">아직 배포된 스킬이 없습니다. 팀원이 만든 절차가 여기 후보로 올라옵니다.</p>
        )}

        {/* 끊긴 뒤에도 받아 둔 목록은 그대로 보인다 — 버튼만 잠긴다 */}
        {(list === 'ready' || offline) && skills.length > 0 && (
          <>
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
                        {['이름', '출처', '만든 사람', '배포일', '실행 수', '작업'].map((h) => <th key={h} className={thCls}>{h}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {published.map((s) => (
                        <tr key={s.id} className="border-b border-line">
                          <td className="px-2 py-1.5 text-foreground">{s.name}</td>
                          {/* 함께 실려 오는 것은 내려도 부팅 때 되살아나지 않는다 — 어느 쪽인지 보여야 누를지 정한다 */}
                          <td className="px-2 py-1.5 text-ink-secondary">{originGroup(s.origin).label}</td>
                          <td className="px-2 py-1.5 text-ink-secondary">{nameOf(s.ownerId)}</td>
                          {/* 서버가 아는 배포 시각이 없으면 지어내지 않는다 */}
                          <td className="whitespace-nowrap px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">
                            {s.publishedAt ? new Date(s.publishedAt).toLocaleDateString('ko-KR') : '—'}
                          </td>
                          <td className="px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{s.runCount}</td>
                          <td className="px-2 py-1.5">
                            <button
                              onClick={() => setConfirm({ skill: s, publish: false })}
                              disabled={offline || acting}
                              className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-50"
                            >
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
                        {['이름', '만든 사람', '작업'].map((h) => <th key={h} className={thCls}>{h}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {candidates.map((s) => (
                        <tr key={s.id} className="border-b border-line">
                          <td className="px-2 py-1.5 text-foreground">{s.name}</td>
                          <td className="px-2 py-1.5 text-ink-secondary">{nameOf(s.ownerId)}</td>
                          <td className="flex gap-1 px-2 py-1.5">
                            {/* 남의 개인 스킬은 스킬 화면에서 열리지 않는다 — 배포 목록이 실어 온 단계 제목을 그 자리에서 펼친다 */}
                            <button
                              onClick={() => setPreview(preview?.id === s.id ? null : s)}
                              aria-expanded={preview?.id === s.id}
                              className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset"
                            >
                              내용 보기
                            </button>
                            <button
                              onClick={() => setConfirm({ skill: s, publish: true })}
                              disabled={offline || acting}
                              className="rounded-md bg-accent px-2.5 py-0.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50"
                            >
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
                  <span className="text-body-sm font-semibold text-foreground">{preview.name}</span>
                  <div className="flex-1" />
                  <button onClick={() => setPreview(null)} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:text-foreground">닫기</button>
                </div>
                {preview.descript && <p className="m-0 mt-1 text-body-sm text-ink-secondary">{preview.descript}</p>}
                {preview.steps.length === 0
                  ? <p className="m-0 mt-2 text-body-sm text-warning">단계가 없어 배포해도 아무 일도 하지 않습니다.</p>
                  : (
                    <ol className="m-0 mt-2 list-decimal pl-5 text-body-sm text-foreground">
                      {preview.steps.map((st, i) => <li key={i} className="py-0.5">{st.title || '(제목 없음)'}</li>)}
                    </ol>
                  )}
              </div>
            )}
          </>
        )}

        {confirm && (
          <ConfirmDialog
            title={confirm.skill.name}
            body={confirm.publish
              ? '전원 목록에 나타납니다. 팀원은 실행만 할 수 있습니다.'
              : '목록에서 사라집니다. 이미 이 절차로 만든 산출물의 근거는 그대로 남습니다.'}
            confirmLabel={confirm.publish ? '전원에게 배포' : '내리기'}
            busy={acting}
            onCancel={() => { if (!acting) setConfirm(null) }}
            onConfirm={() => void act(confirm.skill, confirm.publish)}
          />
        )}

        <section className="mt-6">
          <div className="flex items-center gap-2">
            <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">사람</h2>
            <span className="font-mono text-mono-sm text-ink-secondary">{members.length}</span>
            <span className="h-px flex-1 bg-line" />
          </div>
          {/*
            초대 링크 — **비밀번호는 관리자가 모른다.**

            예전에는 관리자가 만든 비밀번호가 여기 떴고, 그걸 메신저로 보내는 것이
            유일한 전달 경로였다. 그러면 두 가지가 따라온다: 관리자가 남의 비밀번호를
            아는 상태가 만들어지고, **비밀번호를 채팅에 붙이는 관행이 제품 때문에** 생긴다.
            링크를 보내고 본인이 정하게 하면 둘 다 없어진다.
          */}
          {issued && (
            <div className="mt-2 rounded-md border border-accent bg-accent-surface px-3 py-2">
              <p className="m-0 text-body-sm text-foreground">
                <strong>{issued.name}</strong>({issued.loginId})의 초대 링크입니다.
                <strong> 이 화면에만 보입니다</strong> — 본인에게 전달하세요. 비밀번호는 본인이 정합니다.
              </p>
              <div className="mt-1 flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-sm bg-code-surface px-2 py-1 font-mono text-mono-sm text-foreground">{issued.url}</code>
                <button
                  onClick={() => { void navigator.clipboard?.writeText(issued.url) }}
                  className="flex-none rounded-md border border-line px-2 py-1 text-body-sm text-ink-secondary hover:text-foreground"
                >복사</button>
                <button
                  onClick={() => setIssued(null)}
                  className="flex-none rounded-md px-2 py-1 text-body-sm text-ink-secondary hover:text-foreground"
                >닫기</button>
              </div>
              <p className="m-0 mt-1 text-label text-ink-secondary">
                {new Date(issued.expiresAt).toLocaleString('ko-KR')} 까지 유효하고, 한 번 쓰면 끝납니다.
              </p>
            </div>
          )}

          {/* 팀원 추가 — 여기가 없어서 시드가 만든 3명이 전부였다. 칸마다 이름을 단다(자리표시 글자는 이름이 아니다). */}
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-dashed border-line px-3 py-2">
            <input
              value={draft.loginId}
              onChange={(e) => setDraft({ ...draft, loginId: e.target.value })}
              placeholder="아이디 (영소문자)"
              aria-label="아이디"
              className="w-40 rounded-md border border-line bg-card px-2 py-1 text-body-sm text-foreground"
            />
            <input
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="이름"
              aria-label="이름"
              className="w-32 rounded-md border border-line bg-card px-2 py-1 text-body-sm text-foreground"
            />
            <select
              value={draft.role}
              onChange={(e) => setDraft({ ...draft, role: e.target.value })}
              aria-label="역할"
              className="rounded-md border border-line bg-card px-2 py-1 text-body-sm text-foreground"
            >
              {Object.entries(ROLE_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
            <button
              onClick={() => void addMember()}
              disabled={busy}
              className="rounded-md bg-accent px-3 py-1 text-body-sm font-semibold text-accent-fg hover:bg-accent-hover disabled:opacity-50"
            >{busy ? '추가하는 중' : '팀원 추가'}</button>
            {/*
              **초대 링크를 만든다.** 여기 「비밀번호는 서버가 만들어 한 번 보여 줍니다」
              라고 적혀 있었는데, 이 화면은 비밀번호를 만들지도 보여 주지도 않는다 —
              링크를 주고 본인이 정한다(위의 `issued` 안내가 그렇게 말한다).
              화면이 스스로에 대해 틀린 말을 하고 있었다.
            */}
            <span className="text-body-sm text-ink-secondary">초대 링크가 만들어집니다. 비밀번호는 본인이 정합니다.</span>
          </div>

          <table className="mt-2 w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line text-left">
                {['이름', '아이디', '역할', '상태', '작업'].map((h) => <th key={h} className={thCls}>{h}</th>)}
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
                      aria-label={`${m.name} 역할`}
                      className="rounded-md border border-line bg-card px-1.5 py-0.5 text-body-sm text-foreground"
                    >
                      {Object.entries(ROLE_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                    </select>
                  </td>
                  <td className="px-2 py-1.5">
                    {/* 상태와 버튼이 둘 다 「사용 안 함」이었다 — 한 줄에서 같은 말이
                        하나는 사실을, 하나는 행위를 가리켰다. */}
                    {m.active
                      ? <span className="text-ink-secondary">활성</span>
                      : (
                        <span className="inline-flex items-center gap-1 text-ink-secondary">
                          <Icon paths={icons.lock} size={10} className="flex-none" />
                          정지됨
                        </span>
                      )}
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        onClick={() => void reissueInvite(m)}
                        className="rounded-md px-2 py-0.5 text-body-sm text-ink-secondary hover:bg-inset hover:text-foreground"
                      >초대 링크 다시 만들기</button>
                      <button
                        onClick={() => void patchMember(m, { active: !m.active })}
                        className="rounded-md px-2 py-0.5 text-body-sm text-ink-secondary hover:bg-inset hover:text-foreground"
                      >{m.active ? '정지' : '다시 사용'}</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="m-0 mt-1 text-body-sm text-ink-secondary">
            계정은 삭제할 수 없습니다. 쓰지 않는 계정은 정지하세요.
          </p>
        </section>
      </div>
    </div>
  )
}

/**
 * 배포·내리기 확인(§4 #2 · #5 · §8 «포커스 트랩 · Esc 취소»).
 *
 * 열리면 **«취소»에 포커스**가 간다 — Enter 한 번에 전원의 목록이 바뀌지 않게. Tab 은 대화상자 안에서만
 * 돌고, Esc · 바깥 누르기는 취소다. 닫히면 열기 전에 있던 자리로 포커스를 돌려놓는다.
 */
function ConfirmDialog({ title, body, confirmLabel, busy, onCancel, onConfirm }: {
  title: string
  body: string
  confirmLabel: string
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    cancel.current?.focus()
    return () => { if (before?.isConnected) before.focus() }
  }, [])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onCancel(); return }
    if (e.key !== 'Tab') return
    const items = [...(box.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])]
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4" onClick={onCancel}>
      <div
        ref={box}
        role="dialog" aria-modal="true" aria-labelledby="admin-confirm-title" aria-describedby="admin-confirm-body"
        onKeyDown={onKeyDown}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-line bg-panel p-4"
      >
        <h2 id="admin-confirm-title" className="m-0 text-body font-semibold text-foreground">{title}</h2>
        <p id="admin-confirm-body" className="m-0 mt-2 text-body-sm text-foreground">{body}</p>
        <div className="mt-3 flex justify-end gap-2">
          <button ref={cancel} onClick={onCancel} disabled={busy} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset disabled:opacity-50">
            취소
          </button>
          <button onClick={onConfirm} disabled={busy} className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50">
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * AI 진단 — **바꾸지 않는다. 보여 주기만 한다.**
 *
 * 주소·모델은 서버 환경변수라 화면에서 못 바꾼다(A-18). 그 결정은 그대로 두되,
 * 「지금 무엇에 붙어 있는가」조차 화면이 말하지 않던 상태는 고친다 — 모델을 바꾼 뒤
 * 「AI가 이상하다」는 말이 오면 관리자가 서버에 들어가 `.env` 를 열어 봐야 했다.
 *
 * 「연결됨」만 보여 주지 않는다. 주소가 살아 있어도 **모델 이름이 그 서버에 없으면**
 * 실제 요청에서만 실패하고 화면에는 「근거 없음」으로 보인다. 그래서 한 번 불러 보는
 * 버튼을 같이 둔다 — 기획(F-01)이 원래 설치 마법사에 두려던 그 버튼이다.
 */
interface AiStatusData {
  baseUrl: string
  hasApiKey: boolean
  modelCode: string
  modelText: string
  maxTokens: number
  contextTokens: number
  reachable: boolean
  latencyMs: number
  vision: 'auto' | 'on' | 'off'
  visionMaxImages: number
}

function AiStatus({ onError }: { onError: (m: string) => void }) {
  const [data, setData] = useState<AiStatusData | null>(null)
  const [probe, setProbe] = useState<{ ok: boolean; answer?: string; error?: string; latencyMs: number } | null>(null)
  const [vision, setVision] = useState<{ supported: boolean; latencyMs: number } | null>(null)
  const [busy, setBusy] = useState<'probe' | 'vision' | null>(null)

  const load = useCallback(async () => {
    try { setData(await api.get<AiStatusData>('/api/admin/llm-status')) }
    catch (e) { onError((e as ApiError).text) }
  }, [onError])

  useEffect(() => { void load() }, [load])

  if (!data) return null

  const rows: Array<[string, string]> = [
    ['주소', data.baseUrl],
    ['키', data.hasApiKey ? '설정됨' : '없음'],
    ['코드 모델', data.modelCode],
    ['글 모델', data.modelText],
    ['출력 상한', `${data.maxTokens.toLocaleString()} 토큰`],
    ['맥락 창', data.contextTokens === 0 ? '모델이 알려 주는 대로' : `${data.contextTokens.toLocaleString()} 토큰`],
    ['그림', data.vision === 'off' ? '보내지 않음' : data.vision === 'on' ? '보냄(고정)' : '자동 판정'],
  ]

  return (
    <section className="mb-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">AI</h2>
        <span
          className={cn(
            'rounded-sm px-1.5 py-0.5 text-label',
            data.reachable ? 'bg-inset text-foreground' : 'bg-danger-surface text-danger',
          )}
        >
          {data.reachable ? `연결됨 · ${data.latencyMs}ms` : '연결 안 됨'}
        </span>
        <span className="h-px flex-1 bg-line" />
        <button
          onClick={async () => {
            setBusy('probe'); setProbe(null)
            try { setProbe(await api.post('/api/admin/llm-probe', {})) }
            catch (e) { onError((e as ApiError).text) }
            finally { setBusy(null) }
          }}
          disabled={busy !== null}
          className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
        >
          {busy === 'probe' ? '부르는 중' : '이 모델로 한 번 시험'}
        </button>
        <button
          onClick={async () => {
            setBusy('vision'); setVision(null)
            try { setVision(await api.post('/api/admin/vision-probe', {})) }
            catch (e) { onError((e as ApiError).text) }
            finally { setBusy(null) }
          }}
          disabled={busy !== null}
          className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
        >
          {busy === 'vision' ? '확인하는 중' : '그림을 읽는지 확인'}
        </button>
      </div>

      <dl className="m-0 mt-2 grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 rounded-lg border border-line bg-panel p-3">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="m-0 text-label text-ink-secondary">{k}</dt>
            <dd className="m-0 break-all font-mono text-mono-sm text-foreground">{v}</dd>
          </div>
        ))}
      </dl>

      {probe && (
        <p className={cn('m-0 mt-2 rounded-md border border-line p-2 text-body-sm',
          probe.ok ? 'bg-panel text-foreground' : 'bg-danger-surface text-danger')}>
          {probe.ok
            ? `답했습니다 (${probe.latencyMs}ms) — ${probe.answer}`
            : `부르지 못했습니다 (${probe.latencyMs}ms) — ${probe.error}`}
        </p>
      )}

      {vision && (
        <p className="m-0 mt-2 rounded-md border border-line bg-panel p-2 text-body-sm text-foreground">
          {vision.supported
            ? `그림을 읽습니다 — 한 번에 ${data.visionMaxImages}장까지 싣습니다.`
            : '그림을 읽지 못합니다. 스크린샷을 붙여도 글자만 갑니다.'}
        </p>
      )}

      <p className="m-0 mt-2 text-label text-ink-secondary">
        이 값들은 서버 설정입니다. 바꾸려면 <span className="font-mono">infra/compose/.env</span> 를 고치고 스택을 다시 띄우세요.
      </p>
    </section>
  )
}
