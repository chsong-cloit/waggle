import { useEffect, useId, useState } from 'react'
import {
  DOC_GROUND_KINDS, GROUND_KIND_LABEL, RUN_KIND_LABEL, RUN_STATE_LABEL, STEP_STATE_LABEL, runReasonLabel,
  type AuditAction, type GroundCompare, type GroundVersion, type RunArtifactGrounds,
} from '@waggle/contracts'
import { api, ApiError, blobUrl } from '@/lib/api'
import { cn } from '@/lib/cn'
import { AttachmentLink } from '@/components/attachment-link'
import { getMe } from '@/lib/auth'
import { OfflineNotice } from '@/components/primitives'

/**
 * `trace` — 실행 이력(R-86~R-99). 시안 Trace1~3.
 *
 * **근거를 끝까지 따라간다.** AI가 무엇을 보고 그 답을 냈는지 되짚을 수 없으면
 * 그 답을 검증할 방법이 없다. 그래서 실행 한 건은 다섯 가지를 함께 보여 준다 —
 * 그때 실린 문서 스냅샷 · 그때의 스킬 버전 · 입력값 · 도구 호출 · 승인.
 *
 * **그때 것과 지금 것을 대조할 수 있다**(시안 Trace2). 문서는 계속 바뀌므로
 * 「지금 문서」를 보여 주면 그 실행이 실제로 읽은 것과 다른 것을 보게 된다.
 */

/** `originTitle` — 무엇에 대한 실행인가(에픽 제목 · 이슈 키 · 스프린트 이름 · 세션 제목). 모르면 `null`. */
interface RunRow { id: string; kind: string; state: string; actorId: string; startedAt: string; endedAt: string | null; originTitle: string | null }
interface Ground { id: string; kind: string; refId: string; quote: string }
interface Artifact { id: string; kind: string; payload: Record<string, unknown>; accepted: boolean; grounds: Ground[] }
interface Step { id: string; seq: number; kind: string; label: string; state: string; detail: unknown }
interface RunDetail {
  id: string; kind: string; state: string; terminalReason: string | null
  actorId: string; input: unknown; startedAt: string; endedAt: string | null
  steps: Step[]
  artifacts: Artifact[]
  skillVersion: { id: string; seq: number; steps: unknown; skill: { name: string } } | null
}
interface AuditRow {
  id: string; actorKind: string; actorId: string | null; action: string
  targetKind: string; targetId: string; detail: unknown; createdAt: string
}
interface Member { id: string; name: string }

/**
 * 「행위」 거르개의 선택지는 **실행 종류 표 그대로**다([[RUN_KIND_LABEL]]).
 *
 * 표에 없는 값이 서버에 있으면 날 enum 이 찍히고, 표에만 있는 값은 골라도 늘 빈
 * 목록인 선택지가 된다 — 그건 「기록이 없다」는 거짓말이다. 그래서 표는 계약 한 곳에
 * 두고 서버가 만드는 값과 같게 유지한다.
 */
/**
 * 산출물 종류. **모르는 것은 원문을 남긴다** — 지어내지 않는다.
 * 여기에 없는 값이 뜨면 서버에 새 종류가 생긴 것이고, 그건 표를 늘릴 신호다.
 */
const ARTIFACT_KIND_LABEL: Record<string, string> = {
  candidate: '이슈 후보', draft_field: '초안 칸', estimate: '크기 추정', query: '조건',
  skill_draft: '스킬 초안', sandbox_result: '격리 실행 결과', sprint_plan: '스프린트 계획',
  note: '답', plan: '계획', code: '코드 변경', command: '명령', verify: '검사',
  dod_check: '완료 조건 점검', mcp_call: '외부 도구 호출', todos: '할 일',
  issue_comment: '이슈 코멘트', issue_transition: '상태 전이 제안', personal_doc: '개인 문서',
  description: '설명', dod: '완료 조건',
}

/**
 * 감사 기록의 행위 이름표 — 기획서 `trace.md` §7 전수.
 *
 * **행위 집합은 contracts `AUDIT_ACTION_TARGET` 하나다.** 표를 `Record<AuditAction, string>` 으로 묶어
 * 두었으므로 contracts 에 행위가 하나 늘면 여기에 이름표를 먼저 적어야 화면이 빌드된다 — 이름표가
 * 빠진 행위가 기록 이름(영문) 그대로 표에 뜨는 일이 생기지 않는다.
 *
 * 이름표에 주체를 넣지 않는다. 같은 «파일 편집 반영» 을 사람이 눌렀는지 AI 가 했는지는 주체 칸이 가른다.
 */
const AUDIT_ACTION_LABEL: Record<AuditAction, string> = {
  'doc.created': '문서 만듦',
  'doc.updated': '문서 고침',
  'doc.published': '팀 문서로 올림',
  'doc.unpublished': '개인 문서로 돌림',
  'doc.stale_flagged': '문서가 가리키는 코드가 바뀜',
  'doc.stale_confirmed': '낡음 표시 확인',
  'doc.review_requested': '검토 요청',
  'doc.review_withdrawn': '검토 요청 취소',
  'doc.approved': '문서 승인',
  'doc.rejected': '문서 반려: 사유 있음',
  'doc.deleted': '문서 지움',
  'doc.revision_discarded': '수정본 버림',
  'skill.published': '스킬 배포',
  'skill.unpublished': '스킬 배포 내림',
  'skill.imported': '스킬 가져옴',
  'skill.version_added': '스킬 새 판',
  'skill.deleted': '스킬 지움',
  'mcp_server.created': 'MCP 서버 등록',
  'mcp_server.updated': 'MCP 서버 고침',
  'mcp_server.deleted': 'MCP 서버 지움',
  'account.created': '팀원 추가',
  'account.updated': '팀원 정보 바꿈',
  'account.invited': '초대 다시 만듦',
  'account.invite_accepted': '초대 수락',
  'account.password_changed': '비밀번호 바꿈',
  'access_token.created': '접근 토큰 만듦',
  'access_token.revoked': '접근 토큰 끊음',
  'permission_scheme.saved': '권한 스킴 저장',
  'notification_scheme.saved': '알림 스킴 저장',
  'rule.created': '자동화 규칙 만듦',
  'rule.updated': '자동화 규칙 고침',
  'rule.deleted': '자동화 규칙 지움',
  'rule.applied': '자동화 규칙 적용',
  'project.created': '프로젝트 만듦',
  'project.updated': '프로젝트 설정 바꿈',
  'statuses.saved': '상태 저장',
  'workflow.saved': '워크플로 저장',
  'sandbox.requested': '격리 실행',
  'coding.safety_override': '안전 차단 통과',
  'coding.edit_applied': '파일 편집 반영',
  'coding.edit_declined': '파일 편집 건너뜀',
  'coding.command_approved': '명령 실행',
  'coding.command_declined': '명령 건너뜀',
  'coding.mcp_call_approved': 'MCP 도구 호출',
  'coding.mcp_call_declined': 'MCP 도구 호출 건너뜀',
  'coding.mcp_call_auto_approved': 'MCP 도구 자동 호출',
  'coding.bypass_changed': '권한 무시 모드 바꿈',
  'coding.handoff_posted': '세션 인계 남김',
  'error_source.connected': '오류 추적 도구 연결',
  'error_source.updated': '오류 추적 연결 변경',
  'error_source.disconnected': '오류 추적 연결 해제',
  'error_source.issue_created': '오류로 이슈 만듦',
  'messenger.connected': '채팅방 연결',
  'messenger.updated': '채팅방 연결 변경',
  'messenger.disconnected': '채팅방 연결 해제',
  'messenger.standup_posted': '스탠드업을 채팅방에 보냄',
  'convention.added': '팀 컨벤션 더함',
  'convention.updated': '팀 컨벤션 고침',
  'convention.removed': '팀 컨벤션 삭제',
  'convention.proposed': '팀 컨벤션 제안',
  'convention.accepted': '제안된 컨벤션 받아들임',
  'convention.declined': '제안된 컨벤션 받지 않음',
  'coding.plan_approved': '계획 승인',
  'coding.plan_rejected': '계획 다시',
  'coding.process_started': '프로세스 시작',
  'coding.process_declined': '프로세스 건너뜀',
  'coding.issue_comment_applied': '이슈에 남김',
  'coding.issue_transition_applied': '상태 이동',
  'coding.dod_applied': '완료 조건 반영',
  'coding.checkpoint_reverted': '복원 지점 되돌림',
  'coding.worktree_created': '작업 사본 만듦',
  'coding.worktree_applied': '작업 사본 가져옴',
  'coding.worktree_discarded': '작업 사본 버림',
  'work.started': '작업 시작',
  'work.dod_checked': '완료 조건 켬',
  'work.commented': '이슈에 코멘트 남김',
  'work.moved': '상태 옮김',
  'repo.connected': '코드 저장소 연결',
  'repo.updated': '코드 저장소 설정 바꿈',
  'repo.disconnected': '코드 저장소 연결 해제',
  'repo.issue_moved': '코드 저장소가 상태 옮김',
  'repo.ref_unlinked': '브랜치, 커밋, PR 연결 끊음',
  'delegation.started': 'AI에게 맡김',
  'delegation.pushed': '맡긴 일의 브랜치에 올림',
  'delegation.opened': '맡긴 일의 PR 엶',
  'delegation.stopped': '맡기기 그만둠',
  'grant.created': '로컬 폴더 승인',
  'grant.updated': '로컬 폴더 권한 바꿈',
  'grant.revoked': '로컬 폴더 승인 철회',
}

/**
 * «기간» 거르개 — 시안의 «기간 ▾». 오늘부터 거슬러 센다(끝은 늘 지금이라 `to` 는 보내지 않는다).
 * AI 실행 목록과 전체 기록에 함께 걸린다 — 서버는 둘 다 `from`·`to` 를 받는다.
 */
const PERIODS = [['', '기간 전체'], ['1', '오늘'], ['7', '최근 7일'], ['30', '최근 30일']] as const
type Period = (typeof PERIODS)[number][0]

/** 고른 기간의 시작 — 그날 0시(이 컴퓨터 시각) 기준. 부를 때마다 센다(«오늘» 이 자정을 넘겨도 맞게). */
function periodFrom(period: Period): string | null {
  if (!period) return null
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - (Number(period) - 1))
  return d.toISOString()
}

/** 화면의 시각 표기는 하나다 — 목록 · 상세 · 전체 기록 · 승인본. */
function when(iso: string): string {
  return new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** 실행 한 건의 이름 — «종류 · 대상». 대상을 모르면 종류만(지어내지 않는다). */
function runName(kind: string, originTitle: string | null | undefined): string {
  const label = RUN_KIND_LABEL[kind] ?? kind
  return originTitle ? `${label}, ${originTitle}` : label
}

/** 모르는 이름(목록에서 빠진 옛 기록)은 **원문 그대로** 둔다 — 이름표를 지어내지 않는다. */
function auditActionLabel(action: string): string {
  if (Object.hasOwn(AUDIT_ACTION_LABEL, action)) return AUDIT_ACTION_LABEL[action as AuditAction]
  return action
}

export function Trace() {
  const [view, setView] = useState<'runs' | 'audit'>('runs')
  const [runs, setRuns] = useState<RunRow[]>([])
  const [audit, setAudit] = useState<AuditRow[]>([])
  const [members, setMembers] = useState<Member[]>([])
  // `#/trace?run=<id>` — 근거 패널의 «이 값을 만든 실행» 이 그 실행을 연 채로 보낸다.
  const [selected, setSelected] = useState<string | null>(() => new URLSearchParams(window.location.hash.split('?')[1] || '').get('run'))
  const [actor, setActor] = useState('')
  /** «행위» 는 보기마다 다른 표다 — AI 실행은 실행 종류, 전체 기록은 감사 행위. 고른 값도 따로 둔다. */
  const [kind, setKind] = useState('')
  const [action, setAction] = useState('')
  const [period, setPeriod] = useState<Period>('')
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [auditDenied, setAuditDenied] = useState(false)

  const me = getMe()
  const canSeeAll = me?.user.role === 'lead' || me?.user.role === 'admin'

  /*
    거르개를 빨리 바꾸면 앞 요청의 답이 뒤 요청의 답보다 늦게 올 수 있다 — 그러면 고른 것과
    다른 목록이 남는다. 그래서 바뀐 뒤에 온 앞 답은 버린다(`alive`).
  */
  useEffect(() => {
    let alive = true
    const q = new URLSearchParams()
    if (actor) q.set('actorId', actor)
    if (kind) q.set('kind', kind)
    const from = periodFrom(period)
    if (from) q.set('from', from)
    api.get<RunRow[]>(`/api/runs${q.toString() ? `?${q}` : ''}`)
      .then((list) => {
        if (!alive) return
        setRuns(list)
        setSelected((cur) => cur ?? list[0]?.id ?? null)
        setOffline(false); setFailed(null)
      })
      .catch((e) => {
        if (!alive) return
        const err = e as ApiError
        setOffline(err.isOffline); setFailed(err.message)
      })
    return () => { alive = false }
  }, [actor, kind, period])

  useEffect(() => { void api.get<Member[]>('/api/members').then(setMembers).catch(() => undefined) }, [])

  /* 전체 기록에도 머리의 거르개가 그대로 걸린다 — 사람(`actor`) · 행위(`action`) · 기간(`from`). */
  useEffect(() => {
    if (view !== 'audit') return
    let alive = true
    const q = new URLSearchParams()
    if (actor) q.set('actor', actor)
    if (action) q.set('action', action)
    const from = periodFrom(period)
    if (from) q.set('from', from)
    api.get<AuditRow[]>(`/api/audit${q.toString() ? `?${q}` : ''}`)
      .then((r) => { if (alive) { setAudit(r); setAuditDenied(false) } })
      .catch((e) => { if (alive) { setAuditDenied((e as ApiError).code === 'forbidden'); setFailed((e as ApiError).message) } })
    return () => { alive = false }
  }, [view, actor, action, period])

  const nameOf = (id: string | null) => members.find((m) => m.id === id)?.name ?? '-'

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 flex-none text-heading text-foreground">실행 이력</h1>
        <div className="flex-1" />
        {/* 순서는 시안 그대로 — 기간 · 사람 · 행위. */}
        <select value={period} onChange={(e) => setPeriod(e.target.value as Period)} aria-label="기간" className="rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground">
          {PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {/* 사람으로 거르는 것은 **전체 조회**다 — 팀장·관리자만. 팀원의 목록은 서버가 제 실행만 준다. */}
        {canSeeAll && (
          <select value={actor} onChange={(e) => setActor(e.target.value)} aria-label="사람" className="rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground">
            <option value="">사람 전체</option>
            {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        )}
        {view === 'audit'
          ? (
            <select value={action} onChange={(e) => setAction(e.target.value)} aria-label="행위" className="rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground">
              <option value="">행위 전체</option>
              {Object.entries(AUDIT_ACTION_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          )
          : (
            <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="행위" className="rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground">
              <option value="">행위 전체</option>
              {Object.entries(RUN_KIND_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          )}
        {canSeeAll && (
          <div className="flex gap-1" role="group" aria-label="보기">
            {([['runs', 'AI 실행'], ['audit', '전체 기록']] as const).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setView(id)}
                aria-pressed={view === id}
                className={cn('rounded-md px-2.5 py-1 text-label', view === id ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset')}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </header>

      {offline && <OfflineNotice />}
      {failed && !offline && !auditDenied && (
        <p className="m-0 flex-none border-b border-line bg-danger-surface px-4 py-2 text-body-sm text-danger">{failed}</p>
      )}

      {view === 'audit'
        ? (
          <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
            {auditDenied
              ? <p className="m-0 text-body-sm text-ink-secondary">전체 기록은 팀장 이상만 볼 수 있습니다.</p>
              : audit.length === 0
                ? <p className="m-0 text-body-sm text-ink-secondary">기록된 행위가 없습니다.</p>
                : (
                  <table className="w-full border-collapse text-body-sm">
                    <thead>
                      <tr className="border-b border-line text-left">
                        {['시각', '주체', '행위', '대상'].map((h) => (
                          <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {audit.map((a) => (
                        <tr key={a.id} className="border-b border-line">
                          <td className="whitespace-nowrap px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{when(a.createdAt)}</td>
                          <td className="px-2 py-1.5">
                            <span className="text-foreground">{nameOf(a.actorId)}</span>
                            {a.actorKind === 'ai' && <span className="ml-1.5 rounded-sm bg-ai-surface px-1.5 py-0.5 text-label text-ai">AI</span>}
                            {a.actorKind === 'automation' && <span className="ml-1.5 rounded-sm bg-warning-surface px-1.5 py-0.5 text-label text-warning">자동화</span>}
                          </td>
                          <td className="px-2 py-1.5 text-foreground">{auditActionLabel(a.action)}</td>
                          <td className="px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{a.targetKind}, {a.targetId.slice(-6)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
          </div>
        )
        : (
          <div className="flex min-h-0 min-w-0 flex-1">
            <div className="min-h-0 w-80 flex-none overflow-y-auto border-r border-border">
              {runs.length === 0
                ? <p className="m-0 px-4 py-6 text-body-sm text-ink-secondary">실행 기록이 없습니다.</p>
                : (
                  <ul className="m-0 list-none">
                    {runs.map((r) => (
                      <li key={r.id}>
                        {/* 이름은 두 줄을 이어서 — «종류 · 대상 시각 · 상태». 줄끼리 붙어 읽히지 않게 `aria-labelledby` 로 잇는다. */}
                        <button
                          onClick={() => setSelected(r.id)}
                          aria-current={selected === r.id ? 'page' : undefined}
                          aria-labelledby={`run-${r.id}-name run-${r.id}-meta`}
                          className={cn(
                            'flex w-full flex-col items-start gap-0.5 border-b border-line px-4 py-2 text-left',
                            selected === r.id ? 'bg-inset' : 'hover:bg-inset',
                          )}
                        >
                          <span id={`run-${r.id}-name`} className={cn('w-full truncate text-body-sm', selected === r.id ? 'font-semibold text-foreground' : 'text-foreground')}>
                            {runName(r.kind, r.originTitle)}
                          </span>
                          <span id={`run-${r.id}-meta`} className="font-mono text-mono-sm text-ink-secondary">
                            {when(r.startedAt)}{', '}{RUN_STATE_LABEL[r.state] ?? r.state}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
            </div>

            <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
              {selected
                ? <RunView runId={selected} originTitle={runs.find((r) => r.id === selected)?.originTitle ?? null} nameOf={nameOf} />
                : <p className="m-0 text-body-sm text-ink-secondary">실행을 고르세요.</p>}
            </div>
          </div>
        )}
    </div>
  )
}

function RunView({ runId, originTitle, nameOf }: { runId: string; originTitle: string | null; nameOf: (id: string | null) => string }) {
  const [run, setRun] = useState<RunDetail | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [openStep, setOpenStep] = useState<string | null>(null)
  const [compare, setCompare] = useState<GroundCompare | null>(null)
  const [compareErr, setCompareErr] = useState<string | null>(null)
  const [image, setImage] = useState<{ groundId: string; label: string } | null>(null)

  useEffect(() => {
    setRun(null); setErr(null); setCompare(null); setCompareErr(null); setImage(null)
    void api.get<RunDetail>(`/api/runs/${runId}`).then(setRun).catch((e) => setErr((e as ApiError).message))
  }, [runId])

  /** 그 근거의 그때 판과 지금 판 — 서버가 산출물 단위로 주므로 그 가운데 이 근거를 고른다. */
  const openCompare = async (g: Ground) => {
    const artifactId = run?.artifacts.find((a) => a.grounds.some((x) => x.id === g.id))?.id
    if (!artifactId) return
    try {
      const r = await api.get<RunArtifactGrounds>(`/api/runs/${runId}/grounds/${artifactId}`)
      setCompare(r.grounds.find((x) => x.id === g.id) ?? null)
      setCompareErr(null)
    } catch (e) {
      setCompare(null)
      setCompareErr((e as ApiError).message)
    }
  }

  if (err) return <p className="m-0 text-body-sm text-danger">{err}</p>
  if (!run) return <p className="m-0 text-body-sm text-ink-secondary">불러오는 중입니다.</p>

  const seconds = run.endedAt
    ? ((new Date(run.endedAt).getTime() - new Date(run.startedAt).getTime()) / 1000).toFixed(1)
    : null
  const grounds = run.artifacts.flatMap((a) => a.grounds)

  return (
    <>
      <div className="flex items-baseline gap-2">
        <h2 className="m-0 text-body font-semibold text-foreground">{runName(run.kind, originTitle)}</h2>
        <span className="font-mono text-mono-sm text-ink-secondary">
          {when(run.startedAt)}
          {', '}{nameOf(run.actorId)}
          {seconds ? `, ${seconds}초` : ''}
        </span>
      </div>
      {/* 끝난 까닭 — 기록 이름(`llm_format` 등)은 사람 말로, 이미 사람 말인 것은 그대로(contracts `RUN_REASON_LABEL`). */}
      {run.terminalReason && <p className="m-0 mt-1 text-body-sm text-warning">{runReasonLabel(run.terminalReason)}</p>}

      {/* 그때 실린 문서 스냅샷 — 지금 문서가 아니라 그때 읽은 판 */}
      <Section title="그때 실린 근거">
        {grounds.length === 0
          ? <p className="m-0 text-body-sm text-ink-secondary">이 실행은 근거를 읽지 않았습니다.</p>
          : (
            <ul className="m-0 list-none">
              {grounds.map((g) => (
                <li key={g.id} className="flex items-center gap-2 border-b border-line py-1.5 text-body-sm last:border-b-0">
                  <span className="flex-1 truncate text-foreground">{g.quote || g.refId}</span>
                  <span className="flex-none text-label text-ink-secondary">{GROUND_KIND_LABEL[g.kind] ?? g.kind}</span>
                  {g.kind === 'image' ? (
                    <button
                      onClick={() => setImage({ groundId: g.id, label: g.quote || g.refId })}
                      className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset"
                    >
                      그때 본 그림
                    </button>
                  ) : g.kind === 'attachment' ? (
                    /* 요약 근거는 «그때 본 그림» 이 아니다 — 모델이 읽은 것은 요약이고,
                       사람이 확인할 것은 그 요약이 나온 **파일**이다. 표기가 `첨부id#해시` 라
                       앞자리가 첨부 id 다. 첨부를 지웠으면 열리지 않는다 — 그 사실도 정보다. */
                    <AttachmentLink
                      id={g.refId.split('#')[0]!}
                      className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-foreground no-underline hover:bg-inset"
                    >
                      첨부 열기
                    </AttachmentLink>
                  ) : g.kind === 'repo_code' && /^https?:\/\//i.test(g.refId) ? (
                    /* 저장소 코드 — 그때 읽은 글은 인용문이고, 여기서 여는 것은 호스트의 **지금** 그 파일이다(코드는 바뀐다). */
                    <a
                      href={g.refId}
                      target="_blank" rel="noreferrer"
                      className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-foreground no-underline hover:bg-inset"
                    >
                      지금 코드 열기
                    </a>
                  ) : DOC_GROUND_KINDS.includes(g.kind) ? (
                    /* «승인 당시» 가 있는 것은 승인본을 읽은 근거뿐이다 — 직접 입력·이슈에는 대조할 판이 없다. */
                    <button
                      onClick={() => void openCompare(g)}
                      aria-expanded={compare?.id === g.id}
                      className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset"
                    >
                      승인 당시 원문
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
      </Section>

      {image && <GroundImage groundId={image.groundId} label={image.label} onClose={() => setImage(null)} />}

      {compareErr && <p className="m-0 mt-2 text-body-sm text-danger">{compareErr}</p>}
      {compare && <GroundCompareView ground={compare} onClose={() => setCompare(null)} />}

      {/* 그때의 스킬 — 스킬은 계속 바뀌므로 «그때 v3» 을 가리켜야 한다 */}
      <Section title="그때의 스킬">
        {run.skillVersion
          ? (
            <p className="m-0 text-body-sm text-foreground">
              {run.skillVersion.skill.name}, v{run.skillVersion.seq}
            </p>
          )
          : <p className="m-0 text-body-sm text-ink-secondary">스킬을 거치지 않은 실행입니다.</p>}
      </Section>

      <Section title="입력값">
        <pre className="m-0 overflow-x-auto rounded-md border border-line bg-code-surface p-2 font-mono text-mono-sm text-foreground">
          {run.input ? JSON.stringify(run.input, null, 2) : '입력값이 없습니다.'}
        </pre>
      </Section>

      <Section title={`도구 호출 ${run.steps.length}건`}>
        {run.steps.length === 0
          ? <p className="m-0 text-body-sm text-ink-secondary">기록된 호출이 없습니다.</p>
          : (
            <ul className="m-0 list-none">
              {run.steps.map((s) => (
                <li key={s.id} className="border-b border-line py-1.5 last:border-b-0">
                  <div className="flex items-center gap-2 text-body-sm">
                    <span className="w-4 flex-none font-mono text-mono-sm text-ink-secondary">{s.seq}</span>
                    <span className="min-w-0 flex-1 truncate text-foreground">{s.label}</span>
                    <span className="flex-none text-label text-ink-secondary">{STEP_STATE_LABEL[s.state] ?? s.state}</span>
                    {s.detail != null && (
                      <button
                        onClick={() => setOpenStep((c) => (c === s.id ? null : s.id))}
                        aria-expanded={openStep === s.id}
                        className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset"
                      >
                        입출력 펼치기
                      </button>
                    )}
                  </div>
                  {openStep === s.id && s.detail != null && (
                    <pre className="m-0 mt-1 overflow-x-auto rounded-md border border-line bg-code-surface p-2 font-mono text-mono-sm text-foreground">
                      {JSON.stringify(s.detail, null, 2)}
                    </pre>
                  )}
                </li>
              ))}
            </ul>
          )}
      </Section>

      <Section title="산출물">
        {run.artifacts.length === 0
          ? <p className="m-0 text-body-sm text-ink-secondary">산출물이 없습니다.</p>
          : (
            <ul className="m-0 list-none">
              {run.artifacts.map((a) => (
                <li key={a.id} className="border-b border-line py-1.5 last:border-b-0">
                  <div className="flex items-center gap-2 text-body-sm">
                    <span className="text-label uppercase tracking-[0.06em] text-ink-secondary">
                      {ARTIFACT_KIND_LABEL[a.kind] ?? a.kind}
                    </span>
                    <div className="flex-1" />
                    <span className="text-label text-ink-secondary">{a.accepted ? '반영됨' : '반영 안 됨'}</span>
                  </div>
                  <pre className="m-0 mt-1 overflow-x-auto font-mono text-mono-sm text-foreground">
                    {JSON.stringify(a.payload, null, 2).slice(0, 600)}
                  </pre>
                </li>
              ))}
            </ul>
          )}
      </Section>
    </>
  )
}

/**
 * «이 실행이 읽은 내용» — 승인 당시 판과 지금 판을 나란히(시안 Trace2).
 *
 * 지금 판이 없을 때 **왜 없는지**를 적는다. 「가져오지 못했다」 고 하면 다시 눌러 볼 일로 읽히는데,
 * 실제로는 문서가 삭제됐거나 그 절이 지금 판에 없는 것이다 — 그것 자체가 대조의 답이다.
 */
function GroundCompareView({ ground, onClose }: { ground: GroundCompare; onClose: () => void }) {
  const titleId = useId()
  const heading = ground.then?.heading ?? ground.now?.heading ?? null
  const title = ground.docTitle ? (heading ? `${ground.docTitle}, ${heading}` : ground.docTitle) : (ground.quote || ground.refId)
  const nowEmpty = ground.nowMissing === 'section' ? '지금 승인본에는 이 절이 없습니다.' : '지금은 승인본이 없습니다.'
  return (
    <section aria-labelledby={titleId} className="mt-2 rounded-lg border border-line bg-panel p-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 truncate text-body-sm font-semibold text-foreground">{title}</span>
        <span id={titleId} className="flex-none text-label text-ink-secondary">이 실행이 읽은 내용</span>
        <div className="flex-1" />
        <button onClick={onClose} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:text-foreground">닫기</button>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-3">
        <VersionBox label="승인 당시" version={ground.then} empty="내용이 없습니다." />
        <VersionBox label="지금" version={ground.now} empty={nowEmpty} />
      </div>
    </section>
  )
}

/** 판 하나 — 칸의 이름은 머리 글자(«승인 당시» · «지금»), 곁에 그 판이 승인된 시각. */
function VersionBox({ label, version, empty }: { label: string; version: GroundVersion | null; empty: string }) {
  const labelId = useId()
  return (
    <figure aria-labelledby={labelId} className="m-0 min-w-0">
      <figcaption className="flex items-baseline gap-2">
        <span id={labelId} className="text-label uppercase tracking-[0.06em] text-ink-secondary">{label}</span>
        {version && <span className="font-mono text-mono-sm text-ink-secondary">{when(version.approvedAt)} 승인본</span>}
      </figcaption>
      <pre className="m-0 mt-1 overflow-x-auto whitespace-pre-wrap rounded-md border border-line bg-code-surface p-2 font-mono text-mono-sm text-foreground">
        {version?.body || (version ? '내용이 없습니다.' : empty)}
      </pre>
    </figure>
  )
}

/** 실행 상세의 절 — 머리(`h3`)가 곧 그 절의 이름이다(`region`). */
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="mt-4">
      <div className="flex items-center gap-2">
        <h3 id={id} className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{title}</h3>
        <span className="h-px flex-1 bg-line" />
      </div>
      <div className="mt-1.5">{children}</div>
    </section>
  )
}

/**
 * 근거로 쓰인 그림 한 장.
 *
 * **첨부가 지워진 뒤에도 뜬다.** 근거는 「그때 이 그림을 보고 만들었다」는 기록이라
 * 원본을 지웠다고 사라지면 되짚기가 성립하지 않는다(A-12). 서버는 근거로 쓰인 파일을
 * 첨부 삭제에서 건너뛰고, 여기서는 그 파일을 `grounds/:id/image` 로 가져온다.
 *
 * 원본이 없어졌으면 **그 사실을 적는다** — 「원본 첨부 열기」를 내밀어 놓고 눌렀을 때
 * 아무 일도 안 일어나는 것이 제일 나쁘다.
 */
function GroundImage({ groundId, label, onClose }: { groundId: string; label: string; onClose: () => void }) {
  const [src, setSrc] = useState<string | null>(null)
  const [meta, setMeta] = useState<{ attachmentGone?: boolean; issueKey?: string; attachmentId?: string } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  useEffect(() => {
    let url: string | null = null
    let alive = true

    void api.get<{ attachmentGone?: boolean; issueKey?: string; attachmentId?: string }>(`/api/grounds/${groundId}`)
      .then((r) => { if (alive) setMeta(r) })
      .catch(() => undefined)

    void blobUrl(`/api/grounds/${groundId}/image`)
      .then((u) => {
        url = u
        // 이미 닫혔으면 바로 놓는다 — 안 그러면 탭을 닫을 때까지 남는다.
        if (alive) setSrc(u)
        else URL.revokeObjectURL(u)
      })
      .catch((e) => { if (alive) setFailed((e as ApiError).text) })

    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [groundId])

  return (
    <div className="mt-2 rounded-lg border border-line bg-panel p-3">
      <div className="flex items-center gap-2">
        <span className="text-body-sm font-semibold text-foreground">{label}</span>
        <span className="text-label text-ink-secondary">실행이 본 그림</span>
        <div className="flex-1" />
        <button onClick={onClose} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:text-foreground">닫기</button>
      </div>

      {meta?.attachmentGone && (
        <p className="m-0 mt-2 rounded-md bg-warning-surface px-2 py-1 text-label text-warning">
          원본 첨부는 삭제되었습니다. 근거로 보관된 그림입니다.
        </p>
      )}

      {failed
        ? <p className="m-0 mt-2 text-body-sm text-danger">{failed}</p>
        : src
          ? <img src={src} alt={label} className="mt-2 max-h-[28rem] max-w-full rounded-md border border-line object-contain" />
          : <p className="m-0 mt-2 text-body-sm text-ink-secondary">불러오는 중입니다.</p>}

      {/*
        이슈는 **키로만** 열린다(`#/issue?key=…`). 여기는 `#issue?id=…` 를 만들고
        있었다 — 앞의 «/» 도 빠졌고 질의 이름도 달라서, 눌리기는 하는데 늘 빈
        이슈 화면이 떴다. 키가 없으면 링크를 아예 그리지 않는다.
      */}
      {meta?.issueKey && !meta.attachmentGone && (
        <p className="m-0 mt-2 text-label text-ink-secondary">
          <a href={`#/issue?key=${meta.issueKey}`} className="text-accent-strong hover:underline">원본이 붙은 이슈 열기</a>
        </p>
      )}
    </div>
  )
}
