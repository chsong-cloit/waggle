import { useCallback, useEffect, useRef, useState } from 'react'
import { PRIORITY_LABEL, RUN_KIND_LABEL, SIZES, TYPE_LABEL, josa, type IssueCodeRefs, type IssueDelegation, type IssueErrorView, type IssueErrors } from '@waggle/contracts'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useStream } from '@/lib/use-stream'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import { TypeBadge } from '@/components/primitives'
import { CandidateCard, type SplitCandidate } from '@/components/split-candidate'
import { AttachmentLink } from '@/components/attachment-link'
import { CodeRefsSection } from '@/components/code-refs'
import { IssueErrorsSection } from '@/components/issue-errors'
import { DelegationPanel } from '@/components/delegation-panel'
import { AttachmentDigestBody, DigestState, usePendingDigests, type AttachmentDigestRow } from '@/components/attachment-digest'

/**
 * `issue` — 이슈 한 장(R-22~R-28).
 *
 * 본문은 **한 장으로 이어 놓는다.** 한때 설명·하위·링크·활동·코멘트를 탭으로 갈라
 * 놓았는데, 탭은 「지금 안 보이는 것은 없는 것」으로 만든다 — 하위 이슈가 몇 개인지,
 * 누가 무슨 코멘트를 남겼는지 보려면 매번 눌러 봐야 했고, 이슈 하나를 파악하려면
 * 탭 다섯 개를 순회해야 했다. 이제 위에서 아래로 쭉 읽고, 머리의 절 이름은
 * **그 자리로 데려다주는 이정표**다 — 가르는 것이 아니라 건너뛰는 것이다.
 *
 * 옮기지 못할 때는 **막은 규칙을 전부** 보여 준다(시안 Issue7). 실패한 것만 보이면
 * 「3건 중 2건이 안 됐다」의 3이 어디서 온 숫자인지 알 수 없다.
 */

interface Child {
  id: string; key: string; title: string
  statusId: string | null; assigneeId: string | null
  priority: string; size: number | null; dueOn: string | null
}

interface Issue {
  id: string
  key: string
  type: string
  level: string
  title: string
  description: string
  dod: Array<{ id: string; text: string; checked: boolean }>
  statusId: string
  assigneeId: string | null
  reporterId: string
  epicId: string | null
  parentId: string | null
  sprintId: string | null
  priority: string
  size: number | null
  labels: string[]
  startsOn: string | null
  dueOn: string | null
  version: number
  children: Child[]
  /** 위로 가는 길 — 하위 이슈의 부모, 이슈의 상위 에픽. 없으면 `null`. */
  parent: { id: string; key: string; title: string; level: string; type: string } | null
  epic: { id: string; key: string; title: string } | null
}

interface Comment { id: string; authorId: string; body: string; mentions: string[]; editedAt: string | null; createdAt: string }
interface Activity { id: string; actorKind: string; actorId: string | null; actorLabel: string | null; field: string; before: unknown; after: unknown; createdAt: string }
interface LinkRow { id: string; type: string; direction: 'in' | 'out'; target?: { id: string; key: string; title: string } }
interface AttachmentRow extends AttachmentDigestRow { mimeType: string; createdAt: string }
interface TransitionOption { id: string; to: string; name: string }
interface StatusRow { id: string; name: string; category: string }
interface Member { id: string; name: string; active: boolean }
interface EpicRow { id: string; title: string }
interface SprintRow { id: string; name: string; state: string }

interface AiSummary {
  runCount: number
  drafts: Array<{ field: string; runId: string | null; createdAt: string }>
  runs: Array<{ id: string; kind: string; state: string }>
}

interface TransitionCheck { type: string; label: string; ok: boolean; message: string; goTo?: { kind: string; ref: string } }
interface DenyDetail { from: string; to: string; total: number; failedCount: number; checks: TransitionCheck[] }

type SectionId = 'body' | 'children' | 'links' | 'dev' | 'errors' | 'attachments' | 'comments' | 'activity'

/** 붙박이 이정표 높이(px). 절로 데려갈 때 이만큼 위를 남긴다 — 안 남기면 절의 머리가 이정표에 가린다. */
const NAV_HEIGHT = 48

/** 권한 스킴의 행위를 이 사람이 하나 — `/me` 의 `permissions`(서버가 막는 표와 같은 것, A-13.1). */
const may = (action: string): boolean => !!getMe()?.permissions?.some((p) => p === '*' || p === action)

const LINK_KIND_LABEL: Record<string, string> = {
  blocks: '이것을 막음', blocked_by: '이것에 막힘', relates: '관련', duplicates: '중복', duplicated_by: '중복됨',
}

export function IssueDetail({ issueKey }: { issueKey: string }) {
  const [issue, setIssue] = useState<Issue | null>(null)
  const [active, setActive] = useState<SectionId>('body')
  const [comments, setComments] = useState<Comment[]>([])
  const [activities, setActivities] = useState<Activity[]>([])
  const [links, setLinks] = useState<LinkRow[]>([])
  const [attachments, setAttachments] = useState<AttachmentRow[]>([])
  /** 코드 저장소에서 붙은 것(F-16). 못 읽었으면 `null` — 절을 그리지 않는다. */
  const [codeRefs, setCodeRefs] = useState<IssueCodeRefs | null>(null)
  /** 이 이슈가 된 오류 묶음(R-146) — 오류 추적 도구가 세운 이슈에만 있다 */
  const [errors, setErrors] = useState<IssueErrorView[]>([])
  /** 「AI에게 맡기기」 자리 — 서버에 작업 공간이 꺼져 있거나 못 읽었으면 그리지 않는다. */
  const [delegation, setDelegation] = useState<IssueDelegation | null>(null)
  const [transitions, setTransitions] = useState<TransitionOption[]>([])
  const [statuses, setStatuses] = useState<StatusRow[]>([])
  const [members, setMembers] = useState<Member[]>([])
  const [epics, setEpics] = useState<EpicRow[]>([])
  const [sprints, setSprints] = useState<SprintRow[]>([])

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [deny, setDeny] = useState<DenyDetail | null>(null)
  const [copied, setCopied] = useState(false)

  const scrollRef = useRef<HTMLDivElement>(null)
  const me = getMe()

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.get<Issue>(`/api/issues/${issueKey}`)
      setIssue(data)
      setOffline(false)
      const projectId = me?.projectId
      const [c, a, t, s, l, at, mem, ep, sp, cr, er, dg] = await Promise.allSettled([
        api.get<Comment[]>(`/api/issues/${data.id}/comments`),
        api.get<Activity[]>(`/api/issues/${data.id}/activity`),
        api.get<TransitionOption[]>(`/api/issues/${data.id}/transitions`),
        projectId ? api.get<StatusRow[]>(`/api/projects/${projectId}/statuses`) : Promise.reject(new Error('no project')),
        api.get<LinkRow[]>(`/api/issues/${data.id}/links`),
        api.get<AttachmentRow[]>(`/api/issues/${data.id}/attachments`),
        api.get<Member[]>('/api/members'),
        api.get<EpicRow[]>('/api/epics'),
        api.get<SprintRow[]>('/api/sprints'),
        api.get<IssueCodeRefs>(`/api/issues/${data.id}/code-refs`),
        api.get<IssueErrors>(`/api/issues/${data.id}/errors`),
        api.get<IssueDelegation>(`/api/issues/${data.id}/delegation`),
      ])
      if (c.status === 'fulfilled') setComments(c.value)
      if (a.status === 'fulfilled') setActivities(a.value)
      if (t.status === 'fulfilled') setTransitions(t.value)
      if (s.status === 'fulfilled') setStatuses(s.value)
      if (l.status === 'fulfilled') setLinks(l.value)
      if (at.status === 'fulfilled') setAttachments(at.value)
      if (mem.status === 'fulfilled') setMembers(mem.value)
      if (ep.status === 'fulfilled') setEpics(ep.value)
      if (sp.status === 'fulfilled') setSprints(sp.value)
      setCodeRefs(cr.status === 'fulfilled' ? cr.value : null)
      setErrors(er.status === 'fulfilled' ? er.value.errors : [])
      setDelegation(dg.status === 'fulfilled' ? dg.value : null)
    } catch (e) {
      const err = e as ApiError
      setOffline(err.isOffline)
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [issueKey, me?.projectId])

  useEffect(() => { void load() }, [load])

  // 남이 이 이슈(또는 그 하위)를 건드리면 따라간다 — 낡은 값 위에 저장해 충돌을 만들지 않게.
  // 이제 제목·담당 같은 고치기도 이벤트를 내므로, 남의 이슈가 바뀔 때마다 이 한 장을 통째로 다시 읽지 않는다.
  const current = useRef<Issue | null>(null)
  current.current = issue
  useStream(['issue'], (e) => {
    const id = (e.data as { id?: string } | null)?.id
    const cur = current.current
    if (!id || !cur || id === cur.id || cur.parentId === id || cur.children.some((c) => c.id === id)) void load()
  })

  /**
   * 지금 읽고 있는 절을 이정표가 따라간다. 절 목록을 의존성으로 넘기지 않고
   * 스크롤 때마다 DOM에서 읽는다 — 팀 필드가 뒤늦게 붙어 높이가 바뀌어도
   * 다시 재는 쪽이 맞다.
   */
  useEffect(() => {
    const box = scrollRef.current
    if (!box) return
    const onScroll = () => {
      const secs = [...box.querySelectorAll<HTMLElement>('[data-section]')]
      if (secs.length === 0) return
      // 바닥에 닿으면 마지막 절이다 — 짧은 절은 끝내 머리 밑까지 못 올라와서, 이 줄이 없으면 영영 안 켜진다
      const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 8
      // 이정표 바로 아래 한 줄을 기준선으로 삼는다 — 데려간 절이 곧바로 켜지도록 이정표 높이와 같은 수를 쓴다
      const line = box.scrollTop + NAV_HEIGHT + 12
      if (!atBottom) pinned.current = null
      /*
        단, **방금 누른 이정표가 화면 안에 있으면 그것이 «지금»이다.** 짧은 이슈에서 «코멘트»를 누르면 화면이
        바닥에 닿는데, 바닥 규칙이 그걸 «활동»으로 덮어써 누른 것과 켜진 것이 달랐다.
      */
      const pin = pinned.current ? secs.find((el) => el.dataset.section === pinned.current) : undefined
      const pinVisible = !!pin && pin.offsetTop >= box.scrollTop && pin.offsetTop < box.scrollTop + box.clientHeight
      const cur = atBottom
        ? (pinVisible ? pin! : secs[secs.length - 1])
        : (secs.filter((el) => el.offsetTop <= line).pop() ?? secs[0])
      setActive(cur.dataset.section as SectionId)
    }
    onScroll()
    box.addEventListener('scroll', onScroll, { passive: true })
    return () => box.removeEventListener('scroll', onScroll)
  }, [issue?.id])

  /**
   * 그 자리로 데려간다. **`behavior: 'smooth'` 를 쓰지 않는다** — 부드러운 스크롤이
   * 꺼진 런타임(일렉트론 · 애니메이션을 끈 환경)에서는 아무 일도 없이 조용히 지나가고,
   * 그러면 이정표를 눌러도 화면이 안 움직인다. 안 움직이는 이정표는 없는 것만 못하다.
   */
  const scrollToEl = useCallback((el: HTMLElement) => {
    scrollRef.current?.scrollTo({ top: Math.max(0, el.offsetTop - NAV_HEIGHT) })
  }, [])

  /** 이정표로 데려간 절 — 바닥에 닿아도 그 절을 «지금»으로 둔다(사람이 스스로 위로 올리면 풀린다). */
  const pinned = useRef<SectionId | null>(null)
  const jumpTo = useCallback((id: SectionId) => {
    pinned.current = id
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-section="${id}"]`)
    if (el) scrollToEl(el)
    setActive(id)
  }, [scrollToEl])

  /**
   * 거절 패널의 «이동» — 예전에는 `#field-…` 링크였다. 해시 라우터를 쓰는 앱에서
   * 그건 주소의 `?key=` 를 통째로 날려, 눌러서 간 자리를 새로고침하면 이슈가 사라졌다.
   * 주소는 두고 그 자리로 데려간다.
   */
  const jumpToField = useCallback((ref: string) => {
    const el = scrollRef.current?.querySelector<HTMLElement>(`#field-${CSS.escape(ref)}`)
    if (!el) return
    scrollToEl(el)
    // 잠깐 테를 두른다 — 어디로 데려왔는지 말하지 않으면 «이동»은 화면이 한 번 흔들린 것과 구별되지 않는다
    el.classList.add('ring-2', 'ring-accent-bar', 'rounded-md')
    setTimeout(() => el.classList.remove('ring-2', 'ring-accent-bar', 'rounded-md'), 1400)
  }, [scrollToEl])

  const patch = async (body: Record<string, unknown>) => {
    if (!issue) return
    try {
      const updated = await api.patch<Issue>(`/api/issues/${issue.id}`, { ...body, version: issue.version })
      setIssue((prev) => (prev ? { ...prev, ...updated } : prev))
      setError(null)
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  const move = async (to: string, override?: string) => {
    if (!issue) return
    setDeny(null)
    try {
      await api.post(`/api/issues/${issue.id}/transition`, {
        to, version: issue.version, ...(override ? { override: { reason: override } } : {}),
      })
      void load()
    } catch (e) {
      const err = e as ApiError
      const d = err.detail as DenyDetail | undefined
      if (err.code === 'transition_denied' && d?.checks) setDeny({ ...d, to: d.to })
      else setError(err.message)
    }
  }

  if (loading && !issue) return <p className="m-0 p-4 text-body-sm text-ink-secondary">불러오는 중입니다.</p>
  if (!issue) {
    return (
      <div className="p-4">
        <p className="m-0 text-body-sm text-danger">{error ?? '이슈를 찾을 수 없습니다.'}</p>
        <button onClick={() => void load()} className="mt-2 rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset">
          다시 시도
        </button>
      </div>
    )
  }

  const doneIds = statuses.filter((s) => s.category === 'done').map((s) => s.id)
  const doneChildren = issue.children.filter((c) => c.statusId && doneIds.includes(c.statusId)).length

  /**
   * 에픽은 하위 이슈를 갖지 않는다(R-38) — 에픽의 하위는 스토리·태스크이고
   * 그건 백로그·에픽 화면에서 단다. 여기에 탭을 그리면 «에픽에 하위 이슈 등록»이라는
   * 있어서는 안 되는 폼이 생기고, 눌러 봐야 서버가 거절한다.
   */
  const isEpic = issue.level === 'epic'
  /*
    «개발» 절 — 저장소가 연결돼 있거나 붙은 것이 있을 때만 있다. 연결이 없는 팀에게 빈 절을 그려 놓으면
    쓸 수 없는 것이 화면에 선다(A-17 — 비활성이 아니라 부재).
  */
  // 「AI에게 맡기기」 는 맡길 수 있는 저장소가 있거나 맡긴 적이 있을 때만 있다(비활성이 아니라 부재)
  const showDelegation = delegation !== null && delegation.enabled && (delegation.repos.length > 0 || delegation.current !== null)
  const showDev = codeRefs !== null && (codeRefs.connected || codeRefs.refs.length > 0 || showDelegation)
  const SECTIONS: Array<{ id: SectionId; label: string; count?: number }> = [
    { id: 'body', label: '본문' },
    ...(isEpic ? [] : [{ id: 'children' as SectionId, label: '하위 이슈', count: issue.children.length }]),
    { id: 'links', label: '링크', count: links.length },
    ...(showDev ? [{ id: 'dev' as SectionId, label: '개발', count: codeRefs.refs.length }] : []),
    // «오류» 절 — 오류 추적 도구가 세운 이슈에만 있다(없는 것을 빈 절로 세워 두지 않는다)
    ...(errors.length > 0 ? [{ id: 'errors' as SectionId, label: '오류', count: errors.length }] : []),
    { id: 'attachments', label: '첨부', count: attachments.length },
    { id: 'comments', label: '코멘트', count: comments.length },
    { id: 'activity', label: '활동', count: activities.length },
  ]

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
        <span className="font-mono text-mono-sm text-ink-secondary">{issue.key}</span>
        <TypeBadge type={issue.type} />
        {isEpic && (
          <a
            href={`#/epics?epic=${issue.id}`}
            className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary no-underline hover:bg-inset hover:text-foreground"
          >
            에픽 화면에서 열기: 기간, AI, 하위 이슈는 거기서
          </a>
        )}
        <button
          onClick={async () => {
            try { await navigator.clipboard.writeText(issue.key); setCopied(true); setTimeout(() => setCopied(false), 1500) }
            catch { setError('키를 복사하지 못했습니다.') }
          }}
          className="rounded-md px-1.5 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
        >
          {copied ? '복사했습니다' : '키 복사'}
        </button>
        <div className="flex-1" />
        {/* **이슈에서 코딩 세션을 연다.**
            에픽에 안 묶여 있어도 연다 — 급히 들어온 버그 하나를 고치려고 먼저 에픽부터
            만들게 하지 않는다. 대신 그 세션은 이 이슈 하나만 보고 간다.
            에픽 자체는 대상이 아니다: 에픽은 «하는 일»이 아니라 묶음이다. */}
        {!isEpic && (
          <button
            onClick={async () => {
              try {
                const s = await api.post<{ id: string }>('/api/sessions', { issueId: issue.id })
                window.location.hash = `#/code-session?session=${s.id}`
              } catch (e) { setError((e as ApiError).message) }
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset"
          >
            <Icon paths={icons['code-session']} size={13} className="flex-none text-ink-secondary" />
            AI로 짓기
          </button>
        )}
        {transitions.map((t) => (
          <button
            key={t.id}
            onClick={() => void move(t.to)}
            className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset"
          >
            {t.name}
          </button>
        ))}
      </header>

      {offline && (
        <p className="m-0 flex flex-none items-center gap-2 border-b border-line bg-warning-surface px-4 py-2 text-body-sm text-warning">
          <Icon paths={icons.warning} size={14} className="flex-none" />
          오프라인입니다. 마지막으로 받은 내용입니다. 연결되면 처리할 수 있습니다.
        </p>
      )}
      {error && (
        <p className="m-0 flex-none border-b border-line bg-danger-surface px-4 py-2 text-body-sm text-danger">{error}</p>
      )}

      {deny && (
        <DenyPanel
          deny={deny}
          statuses={statuses}
          onClose={() => setDeny(null)}
          onMoveTo={(to, reason) => void move(to, reason)}
          onGoToField={jumpToField}
        />
      )}

      <div className="flex min-h-0 min-w-0 flex-1">
        {/* 한 장으로 이어 붙인 본문. `relative` 는 이정표가 절의 위치를 재는 기준이다 — 빼면 스파이가 엉뚱한 절을 가리킨다. */}
        <div ref={scrollRef} className="relative min-h-0 min-w-0 flex-1 overflow-auto">
          {/*
            위로 가는 길. 하위 이슈를 열었을 때 **어느 이슈의 하위인지**가 없으면
            계층은 화면에서 끊긴다 — 키만 보고는 위가 무엇인지 알 수 없다.
          */}
          <Breadcrumb issue={issue} />

          <div className="flex items-start gap-2 px-4 pt-1">
            <TitleField value={issue.title} onSave={(v) => void patch({ title: v })} />
          </div>

          {/*
            탭이 아니라 **이정표**다 — 눌러도 아무것도 감추지 않고 그 자리로 데려간다.
            읽는 자리를 따라 스스로 옮겨 붙으므로, 지금 어디를 보고 있는지도 함께 말한다.
          */}
          <nav className="sticky top-0 z-10 mt-3 flex gap-1 border-b border-border bg-canvas px-4" aria-label="이슈 내용">
            {SECTIONS.map((sec) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => jumpTo(sec.id)}
                aria-current={active === sec.id ? 'true' : undefined}
                className={cn(
                  'flex items-center gap-1.5 border-b-2 px-3 py-2 text-body-sm',
                  active === sec.id ? 'border-b-accent-bar font-semibold text-foreground' : 'border-b-transparent text-ink-secondary hover:text-foreground',
                )}
              >
                {sec.label}
                {sec.count !== undefined && sec.count > 0 && (
                  <span className="font-mono text-mono-sm text-ink-secondary">{sec.count}</span>
                )}
              </button>
            ))}
          </nav>

          {/* 아래 여백은 장식이 아니다 — 마지막 절이 머리 밑까지 올라올 자리가 없으면 «코멘트»를 눌러도 화면이 안 움직인다. */}
          <div className="flex flex-col gap-4 px-4 pb-[30vh] pt-4">
            <Section id="body" title="본문">
              <BodySection issue={issue} onPatch={patch} />
            </Section>

            {!isEpic && (
              <Section
                id="children"
                title="하위 이슈"
                count={issue.children.length > 0 ? `${doneChildren} / ${issue.children.length}` : undefined}
              >
                <ChildrenSection
                  issue={issue} statuses={statuses} members={members}
                  onAdded={() => void load()}
                />
              </Section>
            )}

            <Section id="links" title="링크" count={links.length > 0 ? String(links.length) : undefined}>
              <LinksSection issue={issue} links={links} onChanged={() => void load()} />
              <CalendarLinks issueId={issue.id} />
            </Section>

            {showDev && (
              <Section id="dev" title="개발" count={codeRefs.refs.length > 0 ? String(codeRefs.refs.length) : undefined}>
                {showDelegation && delegation && (
                  <DelegationPanel
                    issueId={issue.id} slot={delegation} offline={offline}
                    onChanged={async () => setDelegation(await api.get<IssueDelegation>(`/api/issues/${issue.id}/delegation`))}
                  />
                )}
                <CodeRefsSection
                  issueId={issue.id} refs={codeRefs.refs}
                  onChanged={async () => setCodeRefs(await api.get<IssueCodeRefs>(`/api/issues/${issue.id}/code-refs`))}
                />
              </Section>
            )}

            {errors.length > 0 && (
              <Section id="errors" title="오류" count={String(errors.length)}>
                <IssueErrorsSection errors={errors} />
              </Section>
            )}

            <Section id="attachments" title="첨부" count={attachments.length > 0 ? String(attachments.length) : undefined}>
              <AttachmentsSection issue={issue} attachments={attachments} onChanged={() => void load()} />
            </Section>

            <Section id="comments" title="코멘트" count={comments.length > 0 ? String(comments.length) : undefined}>
              <CommentsSection
                issue={issue} comments={comments} members={members}
                onChanged={async () => setComments(await api.get<Comment[]>(`/api/issues/${issue.id}/comments`))}
              />
            </Section>

            <Section id="activity" title="활동" count={activities.length > 0 ? String(activities.length) : undefined}>
              <ActivitySection
                activities={activities} members={members}
                statuses={statuses} epics={epics} sprints={sprints}
              />
            </Section>
          </div>
        </div>

        <SidePanel
          issue={issue}
          statuses={statuses}
          onMove={(to) => void move(to)}
          members={members}
          epics={epics}
          sprints={sprints}
          meId={me?.user.id ?? null}
          onPatch={patch}
        />
      </div>
    </div>
  )
}

/**
 * 절 하나.
 *
 * **머리에 붙는 이름은 이정표의 이름과 글자 그대로 같다.** 한 장으로 편 뒤 한동안
 * 이정표는 «본문»이라 하고 그 자리 머리는 «설명»이라 했다 — 그러면 어디서 어디까지가
 * 한 절인지 읽을 수 없고, 화면은 제목 없는 글 뭉치가 된다.
 *
 * 테두리로 경계를 긋는 방식은 백로그의 묶음과 **같은 언어**다. 화면마다 다른 방식으로
 * 경계를 그으면 같은 앱으로 안 보인다.
 */
function Section({
  id, title, count, actions, children,
}: {
  id: SectionId
  title: string
  count?: string
  actions?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div data-section={id} className="rounded-lg border border-line">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-panel px-3 py-2">
        <h2 className="m-0 text-body-sm font-semibold text-foreground">{title}</h2>
        {count && <span className="font-mono text-mono-sm text-ink-secondary">{count}</span>}
        {actions && <><div className="flex-1" />{actions}</>}
      </div>
      <div className="px-3 py-3">{children}</div>
    </div>
  )
}

/**
 * 에픽 › 부모 이슈 › 지금.
 *
 * 없는 단은 그리지 않는다 — 에픽에 안 붙은 이슈에 «에픽 없음»을 적으면 계층이 아니라
 * 빈칸을 읽게 된다. 대신 **지금 어느 단인지**는 언제나 적는다.
 */
function Breadcrumb({ issue }: { issue: Issue }) {
  const level = issue.level === 'epic' ? '에픽' : issue.level === 'subtask' ? '하위 이슈' : '이슈'
  return (
    <nav aria-label="계층" className="flex flex-wrap items-center gap-1 px-4 pt-3 text-label text-ink-secondary">
      {issue.epic && (
        <>
          {/* 에픽 화면은 `?epic=` 으로 그 에픽을 골라 연다 — 목록 첫머리에 떨궈 놓으면 거기서 다시 찾아야 한다 */}
          <a href={`#/epics?epic=${issue.epic.id}`} className="rounded px-1 py-0.5 text-ink-secondary no-underline hover:bg-inset hover:text-foreground">
            에픽: {issue.epic.title}
          </a>
          <Icon paths={icons.chevronRight} size={10} className="flex-none" />
        </>
      )}
      {issue.parent && (
        <>
          <a
            href={`#/issue?key=${issue.parent.key}`}
            className="flex items-center gap-1 rounded px-1 py-0.5 text-ink-secondary no-underline hover:bg-inset hover:text-foreground"
          >
            <span className="font-mono text-mono-sm">{issue.parent.key}</span>
            <span className="max-w-60 truncate">{issue.parent.title}</span>
          </a>
          <Icon paths={icons.chevronRight} size={10} className="flex-none" />
        </>
      )}
      <span className="rounded-sm bg-inset px-1.5 py-0.5 text-foreground">{level}</span>
    </nav>
  )
}

// ─────────────────────────── 제목 ───────────────────────────

function TitleField({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value)
  /**
   * Escape 는 **버린다.** `setDraft(value)` 뒤 곧바로 `blur()` 하면 `onBlur` 가 아직 안 바뀐 `draft`(친 글)로 저장해,
   * 칸은 원래 제목인데 서버에는 버린 글이 남았다. 버린다는 표시를 따로 들고 간다.
   */
  const discard = useRef(false)
  useEffect(() => { setDraft(value) }, [value])
  return (
    <input
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (discard.current) { discard.current = false; return }
        if (draft.trim() && draft !== value) onSave(draft.trim())
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        if (e.key === 'Escape') { discard.current = true; setDraft(value); (e.target as HTMLInputElement).blur() }
      }}
      aria-label="제목"
      className="w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-heading text-foreground hover:border-line focus:border-line focus:bg-canvas"
    />
  )
}

// ─────────────────────────── 본문 절 ───────────────────────────

function BodySection({ issue, onPatch }: { issue: Issue; onPatch: (b: Record<string, unknown>) => Promise<void> }) {
  const [desc, setDesc] = useState(issue.description)
  const [aiBusy, setAiBusy] = useState(false)
  const [aiNote, setAiNote] = useState<string | null>(null)
  const descRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { setDesc(issue.description) }, [issue.description])

  /*
    **칸에 든 글이 저장된 글과 다르면 «저장 안 됨»을 말하고, 화면을 떠날 때 저장한다.**
    «AI로 채우기» 초안은 칸에 들어갈 뿐이라, 사람이 칸을 한 번 거쳐 떠나야 저장됐다 — 건드리지 않고 다른 화면으로
    가면 말없이 사라졌다. 초안을 넣자마자 저장하지 않는 것은 A-11 때문이다(공유 상태는 사람이 확정한다):
    사람이 읽고 고칠 자리(칸)로 포커스를 옮기고, 이 칸의 저장 규칙(«떠나면 저장»)을 그대로 따른다.
  */
  const unsaved = desc !== issue.description
  const pending = useRef<{ desc: string; saved: string; save: (d: string) => void }>({ desc, saved: issue.description, save: () => {} })
  pending.current = { desc, saved: issue.description, save: (d) => { void onPatch({ description: d }); markUsed(d) } }
  useEffect(() => () => {
    const p = pending.current
    if (p.desc !== p.saved) p.save(p.desc)
  }, [])

  /**
   * 방금 받은 초안 — **저장될 때 「썼다」를 남기려고** 들고 있는다.
   *
   * 채우기만 하고 안 저장할 수도 있으니 받자마자 «반영됨»으로 표시하면 거짓말이다.
   * 저장한 글이 초안 그대로일 때만 남긴다.
   */
  const [aiDraft, setAiDraft] = useState<{ runId: string; artifactId: string; text: string } | null>(null)

  const fillWithAi = async () => {
    setAiBusy(true); setAiNote(null)
    try {
      const r = await api.post<{
        runId: string | null
        drafts: Array<{ field: string; text: string | null; reason?: string; artifactId?: string; grounds: unknown[] }>
      }>(`/api/issues/${issue.id}/draft`, { fields: ['description'] })
      const d = r.drafts?.find((x) => x.field === 'description')
      if (!d) setAiNote('AI가 연결되지 않았습니다. 관리자에게 문의하세요.')
      // 이 초안의 근거는 상위 에픽과 같은 에픽의 이슈다(팀 문서가 아니다) — 에픽에 안 들어 있으면 읽을 것이 없다
      else if (d.reason === 'no_grounds') setAiNote('근거가 없습니다. 이 이슈가 에픽에 들어 있지 않아 읽을 것이 없습니다.')
      else if (d.reason) setAiNote('초안을 만들지 못했습니다.')
      else if (d.text) {
        setDesc(d.text)
        setAiDraft(r.runId && d.artifactId ? { runId: r.runId, artifactId: d.artifactId, text: d.text } : null)
        descRef.current?.focus()
      }
    } catch (e) {
      setAiNote((e as ApiError).message)
    } finally {
      setAiBusy(false)
    }
  }

  /**
   * 저장한 글이 초안 그대로면 되짚기에 «반영됨»을 남긴다. 실패해도 저장은 되돌리지 않는다 —
   * 다만 **숨기지는 않는다.** 조용히 삼키면 되짚기의 «반영 안 됨»이 거짓인 줄 아무도 모른다.
   */
  const markUsed = (saved: string) => {
    if (!aiDraft || saved !== aiDraft.text) return
    void api.post(`/api/runs/${aiDraft.runId}/artifacts/${aiDraft.artifactId}/accept`, {})
      .catch((e) => setAiNote((e as ApiError).text))
    setAiDraft(null)
  }

  return (
    <div className="flex flex-col gap-6">
      {/* 팀이 정의한 필드 — **이 타입에 적용되는 것만** 그린다(A-13.1).
          필드 이름을 화면이 알고 있으면(«재현 절차»·«환경») 팀이 필드를 하나 늘릴 때마다
          화면을 고쳐야 한다. 정의를 그대로 읽어 그린다. */}
      <CustomFields issue={issue} />

      <section>
        <div className="flex items-center gap-2">
          <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">설명</h2>
          {unsaved && <span className="text-label text-warning" aria-live="polite">저장 안 됨</span>}
          <span className="h-px flex-1 bg-line" />
          {/* 에픽 설명 AI는 에픽 화면(팀 문서 근거)이 정본 — 여기 것은 형제 이슈 기반이라 에픽엔 근거가 성립하지 않는다 */}
          {issue.level !== 'epic' && (
            <button
              onClick={() => void fillWithAi()}
              disabled={aiBusy}
              className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground disabled:opacity-60"
            >
              {aiBusy ? '채우는 중입니다. 십수 초 걸립니다' : 'AI로 채우기'}
            </button>
          )}
        </div>
        {aiNote && <p className="m-0 mt-1 text-body-sm text-warning">{aiNote}</p>}
        <textarea
          ref={descRef}
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          onBlur={() => { if (desc !== issue.description) { void onPatch({ description: desc }); markUsed(desc) } }}
          rows={6}
          aria-label="설명"
          className="mt-2 w-full rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-foreground"
        />
      </section>

      <DodSection issue={issue} onPatch={onPatch} />
    </div>
  )
}

interface FieldDef {
  id: string
  name: string
  kind: string
  options: string[]
  required: boolean
  appliesTo: string[]
}
interface FieldValue { fieldId: string; value: unknown }

/**
 * 팀이 정의한 필드 — `프로젝트 설정 › 필드`가 정한 것을 그대로 그린다.
 *
 * `appliesTo` 가 비어 있으면 전체 타입에 붙는 필드다. 이 이슈 타입에 해당하지 않는
 * 필드는 **그리지 않는다** — 회색으로 남기면 «있는데 못 쓴다»고 말하게 된다.
 */
function CustomFields({ issue }: { issue: Issue }) {
  const [defs, setDefs] = useState<FieldDef[]>([])
  const [values, setValues] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    const projectId = getMe()?.projectId
    void (async () => {
      const [d, v] = await Promise.allSettled([
        projectId ? api.get<FieldDef[]>(`/api/projects/${projectId}/custom-fields`) : Promise.reject(new Error('no project')),
        api.get<Array<FieldValue & { field: { name: string; kind: string } }>>(`/api/issues/${issue.id}/custom-fields`),
      ])
      if (d.status === 'fulfilled') setDefs(d.value)
      if (v.status === 'fulfilled') {
        setValues(Object.fromEntries(v.value.map((x) => [x.fieldId, x.value == null ? '' : String(x.value)])))
      }
    })()
  }, [issue.id])

  const mine = defs.filter((d) => d.appliesTo.length === 0 || d.appliesTo.includes(issue.type))
  if (mine.length === 0) return null

  const save = async (def: FieldDef, value: string) => {
    try {
      await api.patch(`/api/issues/${issue.id}/custom-fields`, { fieldId: def.id, value })
      setErr(null)
    } catch (e) {
      setErr(`${def.name}${josa(def.name, '을/를')} 저장하지 못했습니다. ${(e as ApiError).message}`)
    }
  }

  return (
    <>
      {err && <p className="m-0 text-body-sm text-danger">{err}</p>}
      {mine.map((def) => (
        <section key={def.id} id={`field-${def.id}`}>
          <div className="flex items-center gap-2">
            <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{def.name}</h2>
            {def.required && <span className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">필수</span>}
            {def.appliesTo.length > 0 && def.appliesTo.length < 4 && (
              <span className="text-label text-ink-secondary">
                {def.appliesTo.map((t) => TYPE_LABEL[t] ?? t).join(', ')} 전용
              </span>
            )}
            <span className="h-px flex-1 bg-line" />
          </div>
          <FieldInput
            def={def}
            value={values[def.id] ?? ''}
            onChange={(v) => setValues((p) => ({ ...p, [def.id]: v }))}
            onCommit={(v) => void save(def, v)}
          />
        </section>
      ))}
    </>
  )
}

const fieldCls = 'mt-2 w-full rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-foreground'

function FieldInput({
  def, value, onChange, onCommit,
}: { def: FieldDef; value: string; onChange: (v: string) => void; onCommit: (v: string) => void }) {
  if (def.kind === 'textarea') {
    return <textarea value={value} onChange={(e) => onChange(e.target.value)} onBlur={() => onCommit(value)} rows={4} aria-label={def.name} className={fieldCls} />
  }
  if (def.kind === 'select') {
    return (
      <select value={value} onChange={(e) => { onChange(e.target.value); onCommit(e.target.value) }} aria-label={def.name} className={fieldCls}>
        <option value="">고르지 않음</option>
        {def.options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    )
  }
  if (def.kind === 'checkbox') {
    return (
      <label className="mt-2 flex items-center gap-2 text-body-sm text-foreground">
        <input type="checkbox" checked={value === 'true'} onChange={(e) => { onChange(String(e.target.checked)); onCommit(String(e.target.checked)) }} />
        {def.name}
      </label>
    )
  }
  const type = def.kind === 'number' ? 'number' : def.kind === 'date' ? 'date' : def.kind === 'url' ? 'url' : 'text'
  return <input type={type} value={value} onChange={(e) => onChange(e.target.value)} onBlur={() => onCommit(value)} aria-label={def.name} className={fieldCls} />
}

/** 완료 조건 — 전이 검증 `dod_checked` 가 보는 바로 그 목록이다. */
function DodSection({ issue, onPatch }: { issue: Issue; onPatch: (b: Record<string, unknown>) => Promise<void> }) {
  const [adding, setAdding] = useState('')
  /**
   * dod 는 체크리스트 배열이 정본이다. 한때 에픽 AI 초안이 **문자열**을 저장해
   * 이 화면 전체가 백지로 죽었다(`dod.filter is not a function`). 깨진 값은
   * 숨기지 않고 보여 주고, 한 번에 체크리스트로 바꿀 길을 준다.
   */
  const raw = issue.dod as unknown
  const dod = Array.isArray(raw) ? issue.dod : []
  const corruptedText = !Array.isArray(raw) && typeof raw === 'string' && raw.trim() !== '' ? raw : null

  const toggle = (id: string) => {
    void onPatch({ dod: dod.map((d) => (d.id === id ? { ...d, checked: !d.checked } : d)) })
  }
  const add = () => {
    if (!adding.trim()) return
    void onPatch({ dod: [...dod, { id: `dod-${Date.now()}`, text: adding.trim(), checked: false }] })
    setAdding('')
  }
  const remove = (id: string) => void onPatch({ dod: dod.filter((d) => d.id !== id) })

  return (
    <section id="field-dod">
      <div className="flex items-center gap-2">
        <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">완료 조건</h2>
        <span className="font-mono text-mono-sm text-ink-secondary">
          {dod.length > 0 ? `${dod.filter((d) => d.checked).length} / ${dod.length}` : ''}
        </span>
        <span className="h-px flex-1 bg-line" />
      </div>
      {corruptedText && (
        <div className="mt-2 rounded-md border border-warning bg-warning-surface px-3 py-2">
          <p className="m-0 text-body-sm text-foreground">
            완료 조건이 체크리스트가 아니라 글로 저장돼 있습니다: <span className="text-ink-secondary">“{corruptedText}”</span>
          </p>
          <button
            onClick={() => void onPatch({ dod: [{ id: `dod-${Date.now()}`, text: corruptedText, checked: false }] })}
            className="mt-1.5 rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset"
          >
            체크리스트 항목으로 바꾸기
          </button>
        </div>
      )}
      {dod.length === 0
        ? !corruptedText && <p className="m-0 mt-2 text-body-sm text-ink-secondary">완료 조건이 없습니다.</p>
        : (
          <ul className="m-0 mt-2 list-none">
            {dod.map((d) => (
              <li key={d.id} className="flex items-center gap-2 py-1 text-body-sm">
                <input type="checkbox" checked={d.checked} onChange={() => toggle(d.id)} id={`dod-${d.id}`} />
                <label htmlFor={`dod-${d.id}`} className={cn('flex-1', d.checked && 'text-ink-secondary line-through')}>{d.text}</label>
                <button onClick={() => remove(d.id)} aria-label={`'${d.text}' 삭제`} className="rounded p-0.5 text-ink-secondary hover:text-foreground">
                  <Icon paths={icons.close} size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}
      <div className="mt-2 flex gap-2">
        <input
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') add() }}
          placeholder="완료 조건 추가"
          aria-label="완료 조건 추가"
          className="flex-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-body-sm text-foreground"
        />
        <button onClick={add} className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset">추가</button>
      </div>
    </section>
  )
}

// ─────────────────────── 하위 이슈 절 ───────────────────────

/** 새 하위 이슈의 초안. 타입은 없다 — 서버가 `subtask` 로 고정한다(R-38). */
interface ChildDraft {
  title: string
  assigneeId: string
  priority: string
  size: string
  dueOn: string
  description: string
}
const EMPTY_CHILD: ChildDraft = { title: '', assigneeId: '', priority: 'normal', size: '', dueOn: '', description: '' }

/** AI 가 낸 하위 이슈 후보 — **아직 만들어지지 않았다.** 사람이 고른 것만 만들어진다(R-87). */
interface SplitResult {
  runId: string
  candidates: SplitCandidate[]
  /** 비었을 때 **왜** 비었는가 — 에픽 쪼개기와 같은 갈래를 서버가 준다. */
  reason?: string
}

/**
 * 후보가 비었을 때의 한 줄. **AI 호출이 깨진 것과 낼 게 없었던 것은 다르다** —
 * 예전에는 둘 다 «시킬 말을 채우라»로 떠서, 사람은 멀쩡한 요청을 고쳐 쓰며 다시 기다렸다.
 * 문구는 에픽 화면의 같은 사유와 같다.
 */
function splitEmptyReason(reason?: string): string {
  switch (reason) {
    case 'llm_failed': return 'AI 호출이 실패했습니다. 잠시 뒤 다시 시도하세요.'
    case 'unparsable': return 'AI 답을 읽지 못했습니다. 다시 시도하세요.'
    default: return `후보를 만들지 못했습니다. 'AI에게 시킬 말'을 채우고 다시 눌러 보세요.`
  }
}

/**
 * 하위 이슈 — **이슈 한 건이다.**
 *
 * 제목만 받던 시절에는 등록하자마자 그 하위를 열어 담당·크기·기한을 다시 채워야 했다.
 * 등록 자리에서 채울 수 있는 것은 여기서 채운다. 나머지(라벨·완료 조건·링크)는
 * 하위 이슈 자신의 한 장에 있다 — 키를 누르면 같은 화면이 열린다.
 *
 * 손으로 적는 길 옆에 **AI로 쪼개는 길**을 둔다. 에픽의 «이슈로 쪼개기»와 같은 절차다 —
 * 요청을 자연어로 적고, 후보를 받고, 고른 것만 만들어지고, 10초 안에 되돌린다.
 */
/**
 * 이 이슈에 걸린 일정 (R-101 · 캘린더 상호 표시).
 *
 * 캘린더는 일정을 만들 때 「건 이슈의 상세에 «관련 일정»으로 상호 표시됩니다」라고
 * 약속한다. 그런데 거는 쪽만 있고 **보이는 쪽이 없었다** — 서버가 빈 배열을
 * 돌려주는 껍데기였고 화면은 부르지도 않았다.
 *
 * 하나도 없으면 아무것도 그리지 않는다. 「없습니다」 줄이 이슈마다 붙으면
 * 이 화면은 빈 절로만 길어진다.
 */
function CalendarLinks({ issueId }: { issueId: string }) {
  const [rows, setRows] = useState<Array<{ id: string; title: string; startsAt: string; allDay: boolean }>>([])

  useEffect(() => {
    void api.get<Array<{ id: string; title: string; startsAt: string; allDay: boolean }>>(`/api/issues/${issueId}/calendar-links`)
      .then(setRows).catch(() => setRows([]))
  }, [issueId])

  if (rows.length === 0) return null

  return (
    <div className="rounded-lg border border-line">
      {/* 이정표(`SECTIONS`)에는 넣지 않는다 — 걸린 일정이 없는 이슈가 대부분이라
          안 보이는 절로 데려가는 탭이 생긴다. 있을 때만 이 자리에 뜬다. */}
      <div className="flex items-center gap-2 border-b border-line bg-panel px-3 py-2">
        <h2 className="m-0 text-body-sm font-semibold text-foreground">관련 일정</h2>
        <span className="font-mono text-mono-sm text-ink-secondary">{rows.length}</span>
      </div>
      <div className="p-3">
      <ul className="m-0 list-none">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-2 border-b border-line py-1.5 text-body-sm last:border-b-0">
            <span className="flex-none font-mono text-mono-sm text-ink-secondary">
              {new Date(r.startsAt).toLocaleString('ko-KR', r.allDay
                ? { month: 'numeric', day: 'numeric' }
                : { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
            </span>
            <a href="#/calendar" className="min-w-0 flex-1 truncate text-foreground no-underline hover:underline">{r.title}</a>
          </li>
        ))}
      </ul>
      </div>
    </div>
  )
}

function ChildrenSection({
  issue, statuses, members, onAdded,
}: {
  issue: Issue
  statuses: StatusRow[]
  members: Member[]
  onAdded: () => void
}) {
  const [draft, setDraft] = useState<ChildDraft>(EMPTY_CHILD)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  // AI 쪼개기
  const [aiOpen, setAiOpen] = useState(false)
  const [instruction, setInstruction] = useState('')
  const [needsInstruction, setNeedsInstruction] = useState(false)
  const [splitting, setSplitting] = useState(false)
  const [split, setSplit] = useState<SplitResult | null>(null)
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [undoToken, setUndoToken] = useState<string | null>(null)

  const canSplit = issue.level !== 'subtask'

  useEffect(() => {
    if (!canSplit) return
    void api.get<{ needsInstruction?: boolean }>(`/api/issues/${issue.id}/split/eligibility`)
      .then((r) => setNeedsInstruction(!!r.needsInstruction))
      .catch(() => setNeedsInstruction(false))
  }, [issue.id, canSplit])

  const set = <K extends keyof ChildDraft>(k: K, v: ChildDraft[K]) => setDraft((d) => ({ ...d, [k]: v }))

  const add = async () => {
    if (!draft.title.trim()) { setErr('제목을 입력하세요.'); return }
    setBusy(true)
    try {
      await api.post('/api/issues', {
        parentId: issue.id,
        title: draft.title.trim(),
        description: draft.description.trim(),
        assigneeId: draft.assigneeId || null,
        priority: draft.priority,
        size: draft.size ? Number(draft.size) : null,
        dueOn: draft.dueOn || null,
      })
      setDraft(EMPTY_CHILD); setErr(null); setOpen(false); onAdded()
    } catch (e) {
      setErr((e as ApiError).text)
    } finally {
      setBusy(false)
    }
  }

  const runSplit = async () => {
    setSplitting(true); setErr(null)
    try {
      const said = instruction.trim()
      const res = await api.post<SplitResult>(`/api/issues/${issue.id}/split`, said ? { instruction: said } : {})
      setSplit(res)
      // 이미 있는 것과 겹치는 후보는 처음부터 빼 둔다 — 켜 두면 «만들기»가 중복을 만든다
      setPicked(new Set(res.candidates.map((c, i) => (c.duplicateOf ? -1 : i)).filter((i) => i >= 0)))
    } catch (e) {
      setErr((e as ApiError).text)
    } finally {
      setSplitting(false)
    }
  }

  const createPicked = async () => {
    if (!split || picked.size === 0) return
    setBusy(true)
    try {
      const items = split.candidates.filter((_, i) => picked.has(i))
        .map((c) => ({ title: c.title, description: c.description, dod: c.dod, size: c.size }))
      const res = await api.post<{ undoToken: string }>(`/api/issues/${issue.id}/split/create`, { items, runId: split?.runId })
      setSplit(null); setInstruction(''); setAiOpen(false)
      setUndoToken(res.undoToken)
      setTimeout(() => setUndoToken(null), 10_000)
      onAdded()
    } catch (e) {
      setErr((e as ApiError).text)
    } finally {
      setBusy(false)
    }
  }

  const patchCandidate = (i: number, patch: Partial<SplitCandidate>) => {
    if (!split) return
    const next = [...split.candidates]
    next[i] = { ...next[i], ...patch }
    setSplit({ ...split, candidates: next })
  }

  return (
    <section>
      {issue.children.length === 0
        ? <p className="m-0 text-body-sm text-ink-secondary">하위 이슈가 없습니다.</p>
        : (
          <table className="w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line text-left">
                {['키', '제목', '담당', '우선순위', '크기', '종료 예정', '상태', '차례'].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {issue.children.map((c) => {
                const st = statuses.find((s) => s.id === c.statusId)
                return (
                  <tr key={c.id} className="border-b border-line">
                    <td className="whitespace-nowrap px-2 py-1.5">
                      <a href={`#/issue?key=${c.key}`} className="font-mono text-mono-sm text-ink-secondary hover:text-foreground">{c.key}</a>
                    </td>
                    <td className="px-2 py-1.5">
                      <a href={`#/issue?key=${c.key}`} className="text-foreground no-underline hover:underline">{c.title}</a>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-foreground">
                      {members.find((m) => m.id === c.assigneeId)?.name ?? <span className="text-ink-secondary">담당 없음</span>}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-foreground">{PRIORITY_LABEL[c.priority] ?? c.priority}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{c.size ?? '-'}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{c.dueOn ?? '-'}</td>
                    <td className="whitespace-nowrap px-2 py-1.5">{st && <StatusDot name={st.name} category={st.category} />}</td>
                    {/*
                      **차례를 정할 수 있어야 한다.** 하위 이슈는 쪼갠 순서가 곧 할 순서인데,
                      키 순으로 고정되어 있어서 나중에 끼워 넣은 것이 늘 맨 뒤로 갔다.
                      라우트는 있었고 누를 자리가 없었다.
                    */}
                    <td className="whitespace-nowrap px-2 py-1.5 text-right">
                      <span className="inline-flex gap-1">
                        {([['위로', -1], ['아래로', 1]] as const).map(([label, dir]) => {
                          const at = issue.children.findIndex((x) => x.id === c.id)
                          const to = at + dir
                          return (
                            <button
                              key={label}
                              disabled={to < 0 || to >= issue.children.length}
                              aria-label={`${c.key} ${label}`}
                              onClick={async () => {
                                const next = issue.children.map((x) => x.id)
                                ;[next[at], next[to]] = [next[to]!, next[at]!]
                                try { await api.post(`/api/issues/${issue.id}/reorder-children`, { order: next }); onAdded() }
                                catch { /* 실패하면 순서는 그대로다 — 화면이 거짓말하지 않는다 */ }
                              }}
                              className="rounded-md border border-line px-1.5 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground disabled:opacity-40"
                            >
                              {label}
                            </button>
                          )
                        })}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}

      {err && <p className="m-0 mt-2 text-body-sm text-danger">{err}</p>}

      {/*
        하위 이슈는 **더 아래를 갖지 않는다**(R-38, 2단으로 끝난다).
        폼을 그려 두면 눌러 봐야 서버가 거절한다 — 못 하는 일은 애초에 안 보여 준다.
      */}
      {!canSplit
        ? <p className="m-0 mt-3 text-body-sm text-ink-secondary">하위 이슈는 더 아래를 갖지 않습니다.</p>
        : (
          <>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {!open && (
                <button
                  type="button"
                  onClick={() => setOpen(true)}
                  className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset"
                >
                  하위 이슈 등록
                </button>
              )}
              {!aiOpen && (
                <button
                  type="button"
                  onClick={() => setAiOpen(true)}
                  className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset"
                >
                  AI로 쪼개기
                </button>
              )}
            </div>

            {open && (
              <div className="mt-3 rounded-md border border-line bg-canvas p-3">
                <input
                  value={draft.title}
                  onChange={(e) => set('title', e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void add() }}
                  autoFocus
                  placeholder="제목"
                  aria-label="하위 이슈 제목"
                  className="w-full rounded-md border border-line bg-canvas px-2.5 py-1 text-body-sm text-foreground"
                />

                <div className="mt-2 grid grid-cols-2 gap-2">
                  <SubField label="담당">
                    <select value={draft.assigneeId} onChange={(e) => set('assigneeId', e.target.value)} aria-label="하위 이슈 담당" className={selectCls}>
                      <option value="">담당 없음</option>
                      {members.filter((m) => m.active).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </SubField>
                  <SubField label="우선순위">
                    <select value={draft.priority} onChange={(e) => set('priority', e.target.value)} aria-label="하위 이슈 우선순위" className={selectCls}>
                      {Object.entries(PRIORITY_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </SubField>
                  <SubField label="크기">
                    <select value={draft.size} onChange={(e) => set('size', e.target.value)} aria-label="하위 이슈 크기" className={selectCls}>
                      <option value="">미입력</option>
                      {SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </SubField>
                  <SubField label="종료 예정">
                    <input type="date" value={draft.dueOn} onChange={(e) => set('dueOn', e.target.value)} aria-label="하위 이슈 종료 예정" className={selectCls} />
                  </SubField>
                </div>

                <textarea
                  value={draft.description}
                  onChange={(e) => set('description', e.target.value)}
                  rows={3}
                  placeholder="설명"
                  aria-label="하위 이슈 설명"
                  className="mt-2 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
                />

                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void add()}
                    disabled={busy}
                    className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
                  >
                    {busy ? '등록 중' : '등록'}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setOpen(false); setDraft(EMPTY_CHILD); setErr(null) }}
                    className="rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset"
                  >
                    취소
                  </button>
                  <span className="text-body-sm text-ink-secondary">
                    하위 이슈로 만들어집니다. 상태, 에픽은 이 이슈를 따라갑니다.
                  </span>
                </div>
              </div>
            )}

            {/*
              **AI 에게 시킬 말.** 이슈 본문만 근거로 삼으면 설명이 빈 이슈에서는
              제목을 되풀이한 후보만 나온다. 무엇을 하려는지는 이 이슈를 세운 사람이 안다 —
              그 문장이 곧 근거이고, 근거 칩에 그대로 남는다.
            */}
            {aiOpen && (
              <div className="mt-3 rounded-md border border-dashed border-ai-line bg-ai-surface p-3">
                <label htmlFor={`split-${issue.id}`} className="text-label text-ink-secondary">
                  AI에게 시킬 말
                  {needsInstruction && <span className="text-warning">, 이 이슈에 읽을 내용이 없어 이 칸이 필요합니다</span>}
                </label>
                <textarea
                  id={`split-${issue.id}`}
                  rows={2}
                  value={instruction}
                  onChange={(e) => setInstruction(e.target.value)}
                  placeholder="예) 서버, 화면, 마이그레이션으로 나눠 주세요."
                  className="mt-1 w-full resize-y rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
                />
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void runSplit()}
                    disabled={splitting || (needsInstruction && !instruction.trim())}
                    className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50"
                  >
                    {splitting ? '후보를 만드는 중' : '하위 이슈 후보 만들기'}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setAiOpen(false); setErr(null) }}
                    className="rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset"
                  >
                    닫기
                  </button>
                  {splitting && <span className="text-label text-ink-secondary" aria-live="polite">1~3분 걸립니다. 끝나면 창이 뜹니다. 창을 떠나도 실행은 계속됩니다.</span>}
                </div>
              </div>
            )}
          </>
        )}

      {/* 후보 — 아직 만들어지지 않았다. 트레이 안에 그리면 스크롤 밑에 숨어 «아무 일도 안 일어난 것»이 된다. */}
      {split && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4"
          role="dialog" aria-modal="true" aria-label="하위 이슈 후보"
          onClick={() => setSplit(null)}
          onKeyDown={(e) => { if (e.key === 'Escape') setSplit(null) }}
        >
          <div
            className="flex max-h-[80vh] w-[680px] max-w-full flex-col overflow-hidden rounded-xl border border-dashed border-ai-line bg-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-none items-center gap-2 border-b border-line bg-ai-surface px-4 py-2.5">
              <span className="rounded-sm border border-ai-line px-1.5 py-0.5 text-label font-medium text-ai">AI 후보, 사람 확정 전</span>
              {/* 0건이면 «아직»이 아니라 끝난 것이다 — 머리가 왜 비었는지를 말한다(에픽 쪼개기와 같은 절차) */}
              <p className="m-0 min-w-0 flex-1 truncate text-body-sm text-foreground">
                {split.candidates.length > 0
                  ? <><b>후보 {split.candidates.length}건</b>: 아직 만들어지지 않았습니다.</>
                  : splitEmptyReason(split.reason)}
              </p>
              <button
                type="button"
                onClick={() => setSplit(null)}
                className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
              >
                닫기
              </button>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
              {split.candidates.map((c, i) => (
                <CandidateCard
                  key={i}
                  index={i}
                  candidate={c}
                  picked={picked.has(i)}
                  onToggle={(on) => {
                    const n = new Set(picked)
                    if (on) n.add(i); else n.delete(i)
                    setPicked(n)
                  }}
                  onPatch={(patch) => patchCandidate(i, patch)}
                />
              ))}
            </div>

            <div className="flex flex-none items-center justify-end gap-2 border-t border-line px-3 py-2">
              <span className="mr-auto text-label text-ink-secondary">고른 것만 만들어집니다. 10초 안에 되돌릴 수 있습니다.</span>
              <button
                type="button"
                onClick={() => void createPicked()}
                disabled={picked.size === 0 || busy}
                className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg disabled:opacity-50"
              >
                {busy ? '만드는 중' : `선택한 ${picked.size}건 만들기`}
              </button>
            </div>
          </div>
        </div>
      )}

      {undoToken && (
        <div
          className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-border-strong bg-card px-4 py-2.5 text-body-sm text-foreground shadow-lg"
          role="status" aria-live="polite"
        >
          하위 이슈를 만들었습니다.
          <button
            type="button"
            onClick={async () => {
              try { await api.post('/api/issues/split/undo', { undoToken }); setUndoToken(null); onAdded() }
              catch (e) { setErr((e as ApiError).text) }
            }}
            className="text-accent-strong underline"
          >
            되돌리기
          </button>
        </div>
      )}
    </section>
  )
}

function SubField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-label text-ink-secondary">{label}</span>
      {children}
    </label>
  )
}

// ────────────────────────── 링크 절 ──────────────────────────

function LinksSection({ issue, links, onChanged }: { issue: Issue; links: LinkRow[]; onChanged: () => void }) {
  const [kind, setKind] = useState('blocks')
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Array<{ id: string; key: string; title: string }>>([])
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!q.trim()) { setHits([]); return }
    const t = setTimeout(() => {
      void api.post<{ items: Array<{ id: string; key: string; title: string }> }>('/api/issues/query', {
        q: { kind: 'group', join: 'and', nodes: [{ kind: 'cond', field: 'text', op: '~', values: [q.trim()] }] },
        limit: 8,
      }).then((r) => setHits(r.items.filter((i) => i.id !== issue.id))).catch(() => setHits([]))
    }, 250)
    return () => clearTimeout(t)
  }, [q, issue.id])

  const add = async (targetId: string) => {
    try {
      await api.post(`/api/issues/${issue.id}/links`, { type: kind, targetId })
      setQ(''); setHits([]); setErr(null); onChanged()
    } catch (e) {
      setErr((e as ApiError).text)
    }
  }

  return (
    <section>
      {links.length === 0
        ? <p className="m-0 text-body-sm text-ink-secondary">이어 놓은 이슈가 없습니다.</p>
        : (
          <table className="w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line text-left">
                {['관계', '키', '제목', '작업'].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {links.map((l) => (
                <tr key={l.id} className="border-b border-line">
                  <td className="px-2 py-1.5">{LINK_KIND_LABEL[l.type] ?? l.type}</td>
                  <td className="px-2 py-1.5">
                    {l.target && <a href={`#/issue?key=${l.target.key}`} className="font-mono text-mono-sm text-ink-secondary hover:text-foreground">{l.target.key}</a>}
                  </td>
                  <td className="px-2 py-1.5">{l.target?.title ?? '-'}</td>
                  <td className="px-2 py-1.5">
                    <button
                      onClick={async () => {
                        try { await api.delete(`/api/issues/${issue.id}/links`, { type: l.type, targetId: l.target?.id ?? '' }); onChanged() }
                        catch (e) { setErr((e as ApiError).text) }
                      }}
                      className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
                    >
                      삭제
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

      {err && <p className="m-0 mt-2 text-body-sm text-danger">{err}</p>}

      <div className="mt-4">
        <h3 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">링크 추가</h3>
        <div className="mt-2 flex gap-2">
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            aria-label="관계 유형"
            className="rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground"
          >
            {Object.entries(LINK_KIND_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="키 또는 제목으로 검색"
            aria-label="이슈 검색"
            className="flex-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-body-sm text-foreground"
          />
        </div>
        {hits.length > 0 && (
          <ul className="m-0 mt-1 list-none rounded-md border border-line">
            {hits.map((h) => (
              <li key={h.id}>
                <button onClick={() => void add(h.id)} className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-body-sm hover:bg-inset">
                  <span className="font-mono text-mono-sm text-ink-secondary">{h.key}</span>
                  <span className="text-foreground">{h.title}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="m-0 mt-1 text-body-sm text-ink-secondary">자기 자신이나 이미 이어 놓은 이슈는 고를 수 없습니다.</p>
      </div>
    </section>
  )
}

// ────────────────────────── 활동 절 ──────────────────────────

const FIELD_LABEL: Record<string, string> = {
  status: '상태', statusId: '상태', assignee: '담당', assigneeId: '담당',
  title: '제목', description: '설명', priority: '우선순위', size: '크기',
  sprintId: '스프린트', epicId: '에픽', dueOn: '종료 예정', startsOn: '시작 예정',
  dod: '완료 조건', labels: '라벨', archived: '보관', bulk_update: '일괄 편집',
  transition_override: '예외 전이', comment: '코멘트', created: '만듦', parentId: '부모 이슈', type: '타입',
}

/** 값 없이 «무엇이 있었다»만 적는 기록 — `created` 의 `after` 는 키·제목 묶음이라 «비어 있음 → 변경»으로 찍혔다. */
const EVENT_ONLY = new Set(['created'])

const ACTOR_STYLE: Record<string, { label: string; cls: string }> = {
  human: { label: '사람', cls: 'bg-inset text-ink-secondary' },
  ai: { label: 'AI 실행', cls: 'bg-ai-surface text-ai' },
  system: { label: '자동 처리', cls: 'bg-panel text-ink-secondary' },
  automation: { label: '자동화', cls: 'bg-warning-surface text-warning' },
}

function ActivitySection({ activities, members, statuses, epics, sprints }: {
  activities: Activity[]
  members: Member[]
  statuses: StatusRow[]
  epics: EpicRow[]
  sprints: SprintRow[]
}) {
  /**
   * **이름을 되찾는다.**
   *
   * 활동 기록은 바뀐 값을 «있는 그대로» 담는다 — 상태·담당·에픽·스프린트는 그 값이
   * id 다. 그래서 화면에는 이렇게 떴다:
   *
   *   상태: 01M1AK8HXHZBRVPH51RCTR5K7F → 01M1AK8HXHMBJ2GRMN6H1JAFMB
   *
   * 기록이 남아 있어도 사람이 못 읽으면 남지 않은 것과 같다. 이 화면은 이미 상태·팀원·
   * 에픽·스프린트 목록을 들고 있으므로(오른쪽 레일이 그걸로 고르개를 그린다) 여기서 푼다.
   *
   * **못 찾으면 원래 값을 그대로 둔다.** 지워진 스프린트를 가리키는 옛 기록까지
   * 「알 수 없음」으로 덮으면, 그때 무엇이었는지 되짚을 단서가 사라진다.
   */
  const nameOf = (field: string, v: unknown): string | null => {
    if (typeof v !== 'string' || !v) return null
    switch (field) {
      case 'status': case 'statusId': return statuses.find((x) => x.id === v)?.name ?? null
      case 'assignee': case 'assigneeId': return members.find((x) => x.id === v)?.name ?? null
      case 'epicId': return epics.find((x) => x.id === v)?.title ?? null
      case 'sprintId': return sprints.find((x) => x.id === v)?.name ?? null
      // 우선순위·타입은 저장 값(`normal`·`task`)이다 — 화면 다른 곳과 같은 이름표로 적는다
      case 'priority': return PRIORITY_LABEL[v] ?? null
      case 'type': return TYPE_LABEL[v] ?? null
      default: return null
    }
  }
  const show = (field: string, v: unknown): string => nameOf(field, v) ?? fmt(v)

  const [actor, setActor] = useState('')
  const [field, setField] = useState('')

  const shown = activities.filter((a) =>
    (!actor || a.actorKind === actor) && (!field || a.field === field))

  const fields = [...new Set(activities.map((a) => a.field))]

  return (
    <section>
      <div className="flex flex-wrap items-center gap-2">
        <select value={actor} onChange={(e) => setActor(e.target.value)} aria-label="주체" className="rounded-md border border-line bg-canvas px-2 py-0.5 text-label text-foreground">
          <option value="">주체 전체</option>
          {Object.entries(ACTOR_STYLE).map(([v, s]) => <option key={v} value={v}>{s.label}</option>)}
        </select>
        <select value={field} onChange={(e) => setField(e.target.value)} aria-label="필드" className="rounded-md border border-line bg-canvas px-2 py-0.5 text-label text-foreground">
          <option value="">필드 전체</option>
          {fields.map((f) => <option key={f} value={f}>{FIELD_LABEL[f] ?? f}</option>)}
        </select>
      </div>

      {shown.length === 0
        ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">해당하는 활동이 없습니다.</p>
        : (
          <table className="mt-2 w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line text-left">
                {['시각', '주체', '변경'].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((a) => {
                const s = ACTOR_STYLE[a.actorKind] ?? { label: a.actorKind, cls: 'bg-inset text-ink-secondary' }
                const who = members.find((m) => m.id === a.actorId)?.name
                return (
                  <tr key={a.id} className="border-b border-line align-top">
                    <td className="whitespace-nowrap px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">
                      {new Date(a.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="px-2 py-1.5">
                      <span className={cn('whitespace-nowrap rounded-sm px-1.5 py-0.5 text-label font-medium', s.cls)}>
                        {a.actorLabel ?? s.label}
                      </span>
                      {who && <span className="ml-1.5 text-ink-secondary">{who}</span>}
                    </td>
                    <td className="px-2 py-1.5 text-foreground">
                      {FIELD_LABEL[a.field] ?? a.field}
                      {a.field === 'transition_override'
                        ? <span className="text-ink-secondary">, 사유: {(a.after as { reason?: string })?.reason ?? '없음'}</span>
                        : !EVENT_ONLY.has(a.field) && (a.before !== undefined || a.after !== undefined) && (
                          <span className="text-ink-secondary">
                            : {show(a.field, a.before)} → {show(a.field, a.after)}
                          </span>
                        )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
    </section>
  )
}

function fmt(v: unknown): string {
  if (v === null || v === undefined || v === '') return '비어 있음'
  if (typeof v === 'object') return Array.isArray(v) ? `${v.length}건` : '변경'
  return String(v)
}

// ───────────────────────── 코멘트 절 ─────────────────────────

function CommentsSection({
  issue, comments, members, onChanged,
}: { issue: Issue; comments: Comment[]; members: Member[]; onChanged: () => Promise<void> }) {
  const [body, setBody] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [editBody, setEditBody] = useState('')
  const boxRef = useRef<HTMLTextAreaElement>(null)

  const mentionsIn = (text: string): string[] =>
    members.filter((m) => text.includes(`@${m.name}`)).map((m) => m.id)

  const submit = async () => {
    if (!body.trim()) return
    try {
      await api.post(`/api/issues/${issue.id}/comments`, { body: body.trim(), mentions: mentionsIn(body) })
      setBody(''); setErr(null); await onChanged()
    } catch (e) {
      setErr((e as ApiError).text)
    }
  }

  return (
    <section>
      {comments.length === 0
        ? <p className="m-0 text-body-sm text-ink-secondary">아직 코멘트가 없습니다.</p>
        : (
          <ul className="m-0 list-none">
            {comments.map((c) => {
              const who = members.find((m) => m.id === c.authorId)?.name ?? '알 수 없음'
              return (
                <li key={c.id} className="border-b border-line py-2">
                  <div className="flex items-center gap-2 text-label">
                    <span className="font-semibold text-foreground">{who}</span>
                    <span className="text-ink-secondary">{relative(c.createdAt)}</span>
                    {c.editedAt && <span className="text-ink-secondary">수정됨</span>}
                    <div className="flex-1" />
                    <button
                      onClick={() => { setEditing(c.id); setEditBody(c.body) }}
                      className="rounded px-1.5 py-0.5 text-ink-secondary hover:bg-inset hover:text-foreground"
                    >
                      고치기
                    </button>
                  </div>
                  {editing === c.id
                    ? (
                      <div className="mt-1 flex gap-2">
                        <textarea
                          value={editBody}
                          onChange={(e) => setEditBody(e.target.value)}
                          rows={2}
                          aria-label="코멘트 고치기"
                          className="flex-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-body-sm text-foreground"
                        />
                        <button
                          onClick={async () => {
                            try {
                              await api.patch(`/api/comments/${c.id}`, { body: editBody, mentions: mentionsIn(editBody) })
                              setEditing(null); await onChanged()
                            } catch (e) { setErr((e as ApiError).text) }
                          }}
                          className="self-start rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset"
                        >
                          저장
                        </button>
                        <button onClick={() => setEditing(null)} className="self-start rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset">
                          취소
                        </button>
                      </div>
                    )
                    : <p className="m-0 mt-1 whitespace-pre-wrap text-body-sm text-foreground">{highlightMentions(c.body, members)}</p>}
                </li>
              )
            })}
          </ul>
        )}

      {err && <p className="m-0 mt-2 text-body-sm text-danger">{err}</p>}
      <div className="mt-3">
        <textarea
          ref={boxRef}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            // 엔터로 남긴다. 줄바꿈은 Shift+Enter.
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit() }
          }}
          rows={3}
          placeholder="코멘트, @로 멘션"
          aria-label="코멘트 작성"
          className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-foreground"
        />
        <div className="mt-1 flex items-center gap-2">
          <button
            onClick={() => void submit()}
            disabled={!body.trim()}
            className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            남기기
          </button>
          <span className="text-body-sm text-ink-secondary">엔터로 남깁니다. 줄바꿈은 Shift+Enter</span>
        </div>
      </div>
    </section>
  )
}

function highlightMentions(text: string, members: Member[]) {
  const names = members.map((m) => m.name).filter(Boolean)
  if (names.length === 0) return text
  const re = new RegExp(`(@(?:${names.map(escapeRe).join('|')}))`, 'g')
  return text.split(re).map((part, i) =>
    part.startsWith('@') && names.includes(part.slice(1))
      ? <mark key={i} className="rounded-sm bg-inset px-0.5 text-foreground">{part}</mark>
      : <span key={i}>{part}</span>)
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function relative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime()
  const min = Math.floor(diff / 60000)
  if (min < 1) return '방금'
  if (min < 60) return `${min}분 전`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}시간 전`
  return new Date(iso).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })
}

// ────────────────────────── 첨부 절 ──────────────────────────

/** 큰 파일에서 `fromCharCode(...전체)` 는 스택을 넘긴다 — 잘라서 잇는다. */
async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

function AttachmentsSection({ issue, attachments, onChanged }: { issue: Issue; attachments: AttachmentRow[]; onChanged: () => void }) {
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // 요약은 올리기를 붙잡지 않으려고 뒤에서 만들어진다 — 다 될 때까지 한 번씩 더 묻는다.
  usePendingDigests(attachments, onChanged)

  const upload = async (file: File) => {
    setBusy(true); setErr(null)
    try {
      await api.post(`/api/issues/${issue.id}/attachments`, {
        filename: file.name,
        mimeType: file.type || undefined,
        contentBase64: await toBase64(file),
      })
      onChanged()
    } catch (e) {
      setErr((e as ApiError).text)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      onPaste={(e) => {
        const f = [...e.clipboardData.files][0]
        if (f) void upload(f)
      }}
      onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void upload(f) }}
      onDragOver={(e) => e.preventDefault()}
    >
      {attachments.length === 0
        ? <p className="m-0 text-body-sm text-ink-secondary">첨부가 없습니다.</p>
        : (
          <ul className="m-0 list-none">
            {attachments.map((a) => (
              <li key={a.id} className="border-b border-line py-1.5 text-body-sm">
                <div className="flex items-center gap-3">
                  <AttachmentLink id={a.id} filename={a.filename} className="flex-1 text-foreground no-underline hover:underline">{a.filename}</AttachmentLink>
                  <span className="font-mono text-mono-sm text-ink-secondary">{Math.ceil(a.bytes / 1024)}KB</span>
                  <DigestState row={a} />
                  <button
                    onClick={async () => { try { await api.delete(`/api/attachments/${a.id}`); onChanged() } catch (e) { setErr((e as ApiError).text) } }}
                    className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
                  >
                    삭제
                  </button>
                </div>
                {/* AI 가 이 파일을 무엇으로 알고 있나. 그림은 붙인 그대로 실리지만,
                    로그·표 같은 파일은 이 요약이 AI 가 보는 전부다. */}
                <AttachmentDigestBody row={a} onChanged={onChanged} />
              </li>
            ))}
          </ul>
        )}

      {err && <p className="m-0 mt-2 text-body-sm text-danger">{err}</p>}
      {/* `relative` — 안의 `sr-only` 파일 입력이 페이지를 기준으로 삼지 않게 한다. */}
      <label className="relative mt-3 flex cursor-pointer items-center justify-center rounded-lg border border-dashed border-drop-line bg-drop-surface px-4 py-6 text-body-sm text-ink-secondary">
        <input type="file" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f) }} />
        {busy ? '올리는 중입니다.' : '끌어 놓거나 붙여넣거나, 눌러서 고르세요.'}
      </label>
    </section>
  )
}

// ────────────────────── 전이 거부 패널 ──────────────────────

/**
 * 시안 Issue7 — 막힌 이유를 **전부** 보여 준다. 통과한 규칙도 함께 보여야
 * 「3건 중 2건」의 3이 무엇인지 알 수 있다. 예외는 사유 없이 통과하지 않는다(R-15).
 */
function DenyPanel({
  deny, onClose, statuses, onMoveTo, onGoToField,
}: {
  deny: DenyDetail
  onClose: () => void
  statuses: StatusRow[]
  onMoveTo: (to: string, reason: string) => void
  onGoToField: (ref: string) => void
}) {
  const [reason, setReason] = useState('')
  const [asking, setAsking] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const toId = statuses.find((s) => s.name === deny.to)?.id ?? ''

  return (
    <div className="flex-none border-b border-border bg-danger-surface px-4 py-3" role="alert">
      <div className="flex items-start gap-2">
        <Icon paths={icons.warning} size={16} className="mt-0.5 flex-none text-danger" />
        <div className="min-w-0 flex-1">
          <p className="m-0 text-body font-semibold text-danger">'{deny.to}'{josa(deny.to, '으로/로')} 옮길 수 없습니다</p>
          <p className="m-0 mt-0.5 text-body-sm text-foreground">
            전이 '{deny.from} → {deny.to}'의 검증 {deny.total}건 중 {deny.failedCount}건이 충족되지 않았습니다
          </p>

          <ul className="m-0 mt-2 list-none">
            {deny.checks.map((c, i) => (
              <li key={i} className="flex items-center gap-2 py-1 text-body-sm">
                <span
                  className={cn('flex size-4 flex-none items-center justify-center rounded-full', c.ok ? 'bg-success-surface text-success' : 'bg-panel text-danger')}
                  aria-hidden="true"
                >
                  <Icon paths={c.ok ? icons.check : icons.close} size={10} />
                </span>
                <span className="text-foreground">{c.label}</span>
                <span className="text-ink-secondary">{c.ok ? '충족' : c.message}</span>
                {!c.ok && c.goTo && (c.goTo.kind === 'issue'
                  ? (
                    <a
                      href={`#/issue?key=${c.goTo.ref}`}
                      className="ml-auto rounded-md border border-line px-2 py-0.5 text-label text-foreground no-underline hover:bg-panel"
                    >
                      이동
                    </a>
                  )
                  : (
                    <button
                      type="button"
                      onClick={() => onGoToField(c.goTo!.ref)}
                      className="ml-auto rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-panel"
                    >
                      이동
                    </button>
                  ))}
              </li>
            ))}
          </ul>

          {!asking
            ? (
              <div className="mt-2 flex items-center gap-2">
                <button onClick={() => setAsking(true)} className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-panel">
                  이번은 예외로
                </button>
                <span className="text-body-sm text-ink-secondary">사유는 기록에 남습니다.</span>
              </div>
            )
            : (
              <div className="mt-2">
                <div className="flex gap-2">
                  <input
                    value={reason}
                    onChange={(e) => { setReason(e.target.value); setErr(null) }}
                    autoFocus
                    placeholder="예외로 넘기는 이유"
                    aria-label="예외 사유"
                    className="flex-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-body-sm text-foreground"
                  />
                  <button
                    onClick={() => {
                      if (!reason.trim()) { setErr('예외 사유를 입력하세요.'); return }
                      onMoveTo(toId, reason.trim())
                    }}
                    className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-panel"
                  >
                    예외로 옮기기
                  </button>
                </div>
                {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}
              </div>
            )}
        </div>
        <button onClick={onClose} aria-label="닫기" className="rounded p-1 text-ink-secondary hover:text-foreground">
          <Icon paths={icons.close} size={14} />
        </button>
      </div>
    </div>
  )
}

// ─────────────────────────── 사이드 ───────────────────────────

function StatusDot({ name, category }: { name: string; category: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-body-sm text-foreground">
      <span
        className={cn(
          'size-2 flex-none',
          category === 'done' ? 'rounded-full bg-bar-done'
          : category === 'doing' ? 'rounded-sm bg-bar-doing'
          : 'rounded-sm border border-bar-todo',
        )}
        aria-hidden="true"
      />
      {name}
    </span>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 py-1.5">
      <span className="w-20 flex-none pt-1 text-label text-ink-secondary">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

const selectCls = 'w-full rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground'

function SidePanel({
  issue, statuses, onMove, members, epics, sprints, meId, onPatch,
}: {
  issue: Issue
  statuses: StatusRow[]
  onMove: (to: string) => void
  members: Member[]
  epics: EpicRow[]
  sprints: SprintRow[]
  meId: string | null
  onPatch: (b: Record<string, unknown>) => Promise<void>
}) {
  const [label, setLabel] = useState('')
  const [estimating, setEstimating] = useState(false)
  const [estimateNote, setEstimateNote] = useState<string | null>(null)
  const [ai, setAi] = useState<AiSummary | null>(null)

  useEffect(() => {
    void api.get<AiSummary>(`/api/issues/${issue.id}/ai-summary`).then(setAi).catch(() => setAi(null))
  }, [issue.id])

  const epicTitle = epics.find((e) => e.id === issue.epicId)?.title
  /**
   * 에픽은 상태·상위 에픽·크기·스프린트·예정일을 갖지 않는다 — 상태는 하위에서
   * 굴러 올라오고, 기간·진척은 에픽 화면이 정본이다. 여기 그리면 «—»나
   * 자기 자신이 든 에픽 선택 같은 말이 안 되는 칸이 생긴다.
   */
  const isEpic = issue.level === 'epic'

  return (
    <aside className="w-72 flex-none overflow-y-auto border-l border-border bg-panel px-4 py-4">
      {/*
        상태도 **여기서 바꾼다.** 담당·에픽·우선순위·크기는 고칠 수 있는데 상태만 읽기 전용이라,
        머리의 전이 버튼이 워크플로 조건에 걸려 하나도 안 뜨는 이슈는 상태를 바꿀 길 자체가 없었다.
        고르면 판에서 카드를 끄는 것과 **같은 길**(`POST /transition`)을 탄다 — 규칙에 막히면
        같은 거절 패널이 이유를 대고 «이번은 예외로»를 연다. 화면마다 할 수 있는 일이 다르면 안 된다.
      */}
      {!isEpic && (
        <Field label="상태">
          <select
            value={issue.statusId ?? ''}
            onChange={(e) => onMove(e.target.value)}
            aria-label="상태"
            className={selectCls}
          >
            {!issue.statusId && <option value="">-</option>}
            {statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
      )}

      <Field label="담당">
        <div className="flex items-center gap-1.5">
          <select
            value={issue.assigneeId ?? ''}
            onChange={(e) => void onPatch({ assigneeId: e.target.value || null })}
            aria-label="담당"
            className={selectCls}
          >
            <option value="">담당 없음</option>
            {members.filter((m) => m.active).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          {meId && issue.assigneeId !== meId && (
            <button
              onClick={() => void onPatch({ assigneeId: meId })}
              className="flex-none rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset"
            >
              나에게
            </button>
          )}
        </div>
      </Field>

      {!isEpic && (
        <Field label="상위 에픽">
          <select
            value={issue.epicId ?? ''}
            onChange={(e) => void onPatch({ epicId: e.target.value || null })}
            aria-label="상위 에픽"
            className={selectCls}
          >
            <option value="">에픽 없음</option>
            {epics.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
          </select>
          {!epicTitle && (
            <p className="m-0 mt-1 text-label text-ink-secondary">에픽이 있어야 AI 가 무엇을 읽을지 정할 수 있습니다.</p>
          )}
        </Field>
      )}

      <Field label="우선순위">
        <select value={issue.priority} onChange={(e) => void onPatch({ priority: e.target.value })} aria-label="우선순위" className={selectCls}>
          {Object.entries(PRIORITY_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Field>

      {!isEpic && (
      <Field label="크기">
        <div className="flex items-center gap-1.5">
          <select
            value={issue.size ?? ''}
            onChange={(e) => void onPatch({ size: e.target.value ? Number(e.target.value) : null })}
            aria-label="크기"
            className={selectCls}
          >
            <option value="">미입력</option>
            {SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <button
            onClick={async () => {
              setEstimating(true); setEstimateNote(null)
              try {
                const r = await api.post<{ size: number | null; reason?: string; grounds?: number }>(`/api/issues/${issue.id}/estimate`, {})
                if (r.reason === 'no_grounds') setEstimateNote('추정할 수 없습니다. 비교할 과거 이슈가 없습니다.')
                else if (r.reason) setEstimateNote('AI가 연결되지 않았습니다. 관리자에게 문의하세요.')
                else if (r.size != null) await onPatch({ size: r.size })
              } catch (e) {
                setEstimateNote((e as ApiError).message)
              } finally {
                setEstimating(false)
              }
            }}
            disabled={estimating}
            className="flex-none rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            {estimating ? '추정 중' : '추정'}
          </button>
        </div>
        {estimateNote && <p className="m-0 mt-1 text-label text-warning">{estimateNote}</p>}
      </Field>
      )}

      {!isEpic && (
        <Field label="스프린트">
          <select
            value={issue.sprintId ?? ''}
            onChange={(e) => void onPatch({ sprintId: e.target.value || null })}
            aria-label="스프린트"
            className={selectCls}
          >
            <option value="">스프린트 없음</option>
            {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
      )}

      <Field label="라벨">
        <div className="flex flex-wrap gap-1">
          {issue.labels.map((l) => (
            <span key={l} className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas py-0.5 pl-2 pr-1 text-label text-foreground">
              {l}
              <button
                onClick={() => void onPatch({ labels: issue.labels.filter((x) => x !== l) })}
                aria-label={`${l} 라벨 빼기`}
                className="rounded p-0.5 text-ink-secondary hover:text-foreground"
              >
                <Icon paths={icons.close} size={10} />
              </button>
            </span>
          ))}
        </div>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && label.trim()) {
              void onPatch({ labels: [...new Set([...issue.labels, label.trim()])] })
              setLabel('')
            }
          }}
          placeholder="라벨 추가"
          aria-label="라벨 추가"
          className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground"
        />
      </Field>

      {/* 에픽 기간은 에픽 화면의 시작·종료가 정본 — 이 칸은 이슈의 예정일이다 */}
      {!isEpic && (
        <>
          <Field label="시작 예정">
            <input
              type="date" value={issue.startsOn ?? ''}
              onChange={(e) => void onPatch({ startsOn: e.target.value || null })}
              aria-label="시작 예정" className={selectCls}
            />
          </Field>

          <Field label="종료 예정">
            <input
              type="date" value={issue.dueOn ?? ''}
              onChange={(e) => void onPatch({ dueOn: e.target.value || null })}
              aria-label="종료 예정" className={selectCls}
            />
          </Field>
        </>
      )}

      {ai && (ai.runCount > 0 || ai.drafts.length > 0) && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="m-0 text-label text-ink-secondary">AI 관여</p>
          <p className="m-0 mt-1 text-body-sm text-foreground">
            실행 {ai.runCount}회, 초안 {ai.drafts.length}건 반영
          </p>
          {ai.runs.length > 0 && (
            <ul className="m-0 mt-1 list-none text-label text-ink-secondary">
              {ai.runs.map((r) => <li key={r.id}>{RUN_KIND_LABEL[r.kind] ?? r.kind}</li>)}
            </ul>
          )}
          <a href="#/trace" className="mt-1 inline-block text-label text-ink-secondary hover:text-foreground">실행 이력</a>
        </div>
      )}

      <IssueActions issue={issue} />
    </aside>
  )
}

function IssueActions({ issue }: { issue: Issue }) {
  const [watching, setWatching] = useState<boolean | null>(null)
  const [votes, setVotes] = useState<number | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [confirmKey, setConfirmKey] = useState<string | null>(null)
  const canDelete = may('issue_delete')

  useEffect(() => {
    void api.get<Array<{ id: string; name: string }>>(`/api/issues/${issue.id}/watchers`)
      .then((w) => setWatching(w.some((x) => x.id === getMe()?.user.id))).catch(() => setWatching(null))
  }, [issue.id])

  return (
    <div className="mt-3 border-t border-line pt-3">
      {err && <p className="m-0 mb-1 text-label text-danger">{err}</p>}
      <div className="flex flex-wrap gap-1">
        <button
          onClick={async () => {
            try {
              if (watching) { await api.delete(`/api/issues/${issue.id}/watch`); setWatching(false) }
              else { await api.post(`/api/issues/${issue.id}/watch`); setWatching(true) }
            } catch (e) { setErr((e as ApiError).text) }
          }}
          aria-pressed={watching ?? false}
          className={cn('rounded-md border border-line px-2 py-1 text-label hover:bg-inset', watching ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary')}
        >
          {watching ? '알림 받는 중' : '알림 받기'}
        </button>
        <button
          onClick={async () => {
            try { const r = await api.post<{ count: number }>(`/api/issues/${issue.id}/vote`); setVotes(r.count) }
            catch (e) { setErr((e as ApiError).text) }
          }}
          className="rounded-md border border-line px-2 py-1 text-label text-ink-secondary hover:bg-inset"
        >
          투표{votes !== null ? ` ${votes}` : ''}
        </button>
        <button
          onClick={async () => {
            try {
              const c = await api.post<{ key: string }>(`/api/issues/${issue.id}/clone`, {})
              window.location.hash = `/issue?key=${c.key}`
            } catch (e) { setErr((e as ApiError).text) }
          }}
          className="rounded-md border border-line px-2 py-1 text-label text-ink-secondary hover:bg-inset"
        >
          복제
        </button>
        {/* 보관·삭제는 권한 스킴의 «이슈 삭제»다(둘 다 목록에서 빼는 일) — 못 하는 사람에게는 그리지 않는다 */}
        {canDelete && <button
          onClick={async () => {
            try { await api.post(`/api/issues/${issue.id}/archive`, {}); window.location.hash = '/issues' }
            catch (e) { setErr((e as ApiError).text) }
          }}
          className="rounded-md border border-line px-2 py-1 text-label text-ink-secondary hover:bg-inset"
        >
          보관
        </button>}
        {canDelete && <button
          onClick={() => setConfirmKey('')}
          className="rounded-md border border-line px-2 py-1 text-label text-danger hover:bg-inset"
        >
          삭제
        </button>}
      </div>

      {confirmKey !== null && (
        <div className="mt-2 rounded-md border border-danger bg-danger-surface p-2">
          <p className="m-0 text-body-sm text-foreground">
            {issue.key}{josa(issue.key, '을/를')} 삭제합니다. 확인을 위해 <code className="font-mono">DELETE</code>를 입력하세요.
          </p>
          <div className="mt-1 flex gap-2">
            <input
              value={confirmKey}
              onChange={(e) => setConfirmKey(e.target.value)}
              autoFocus
              aria-label="삭제 확인"
              className="flex-1 rounded border border-line bg-canvas px-2 py-1 font-mono text-mono-sm text-foreground"
            />
            <button
              onClick={async () => {
                try {
                  await api.delete(`/api/issues/${issue.id}`, { subtaskAction: 'detach', confirmKey })
                  window.location.hash = '/issues'
                } catch (e) { setErr((e as ApiError).text) }
              }}
              disabled={confirmKey !== 'DELETE'}
              className="rounded-md bg-danger px-2.5 py-1 text-label font-medium text-danger-fg disabled:opacity-60"
            >
              삭제
            </button>
            <button onClick={() => setConfirmKey(null)} className="rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-panel">
              취소
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
