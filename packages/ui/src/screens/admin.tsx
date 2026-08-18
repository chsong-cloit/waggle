import { useState } from 'react'
import {
  IMMUNE_ACTION_TYPES,
  POLICY_CATALOG,
  type ActorKind,
  type AuditEvent,
  type CustomFieldType,
} from '@waggle/contracts'
import { Button } from '@/components/button'
import { Icon, icons } from '@/components/icon'
import { OfflineBadge } from '@/components/offline-badge'
import { SchemePanel } from '@/components/scheme-panel'
import { WorkflowPanel } from '@/components/workflow-panel'
import { cn } from '@/lib/cn'
import type { Session } from '@/lib/auth'
import { useAdmin, type ProjectWithMembers } from '@/lib/use-admin'
import { CUSTOM_FIELD_TYPE_LABEL, useCustomFields } from '@/lib/use-custom-fields'

const ACTOR_LABEL: Record<ActorKind, string> = {
  agent: '에이전트',
  human: '사람',
  system: '시스템',
}

const ACTOR_TONE: Record<ActorKind, string> = {
  agent: 'bg-ai-surface text-ai',
  human: 'bg-inset text-ink-secondary',
  system: 'bg-card text-ink-muted',
}

const TABS = ['활동 기록', 'AI 권한', '워크플로', '권한 · 알림', '커스텀 필드', '팀원'] as const

const GRID = 'grid grid-cols-[78px_minmax(160px,1fr)_minmax(220px,2fr)_minmax(150px,1fr)] gap-3.5'

/**
 * 관리 · 감사 로그 (FR-22·23).
 *
 * 감사 로그 탭은 **전 팀원**이 열람한다(정책 편집·팀 계정만 권한 보유자 전용).
 * 권한 없는 탭은 **항목 자체를 숨긴다** — 비활성 표시나 차단 화면이 아니라 부재다
 * (EXPERIENCE.md State Patterns의 permission-denied 기본 규칙).
 *
 * 화면은 필터(주체·기간·정책·잡)만 제공하는 무장식 테이블이며 **개인별 성과 집계 뷰를
 * 제공하지 않는다** — 감사는 행위 기록이지 감시가 아니다(§8 프라이버시, UX-DR23).
 * 권한 게이트 정책 탭에는 우회 불가 4종의 "허용" 옵션이 **렌더되지 않는다**(부재, 비활성 아님).
 */
export function Admin({ session }: { session: Session }) {
  const isAdmin = session.role === 'admin'
  // 감사 로그(index 0)는 전 팀원, 나머지는 권한 보유자 전용.
  const tabs = isAdmin ? TABS : TABS.slice(0, 1)
  const [active, setActive] = useState(0)
  const admin = useAdmin()

  return (
    <main
      aria-label="기록 및 설정"
      className="flex flex-1 flex-col gap-[18px] overflow-auto bg-canvas px-6 pb-7 pt-[22px]"
    >
      <div className="flex flex-wrap items-end gap-3.5">
        <div>
          <h1 className="m-0 text-display">기록 · 설정</h1>
          <p className="mb-0 mt-1 text-body-sm text-ink-secondary">
            누가 무엇을 언제 했는지 팀 전체가 볼 수 있습니다. 개인별 성과 집계는 만들지 않습니다.
          </p>
        </div>
        {admin.offline && <OfflineBadge onRetry={() => void admin.reload()} />}
        {!isAdmin && (
          <span className="ml-auto text-mono-sm text-ink-muted">
            AI 권한과 팀원 관리는 관리자만 볼 수 있습니다
          </span>
        )}
      </div>

      <div role="tablist" aria-label="기록 및 설정 탭" className="flex items-center gap-0.5 border-b border-line">
        {tabs.map((label, i) => (
          <button
            key={label}
            role="tab"
            type="button"
            aria-selected={active === i}
            onClick={() => setActive(i)}
            className={cn(
              '-mb-px cursor-pointer border-b-2 px-3.5 py-2.5 text-body-sm transition-colors',
              active === i
                ? 'border-accent font-semibold text-ink'
                : 'border-transparent text-ink-secondary hover:text-ink',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {active === 0 && <AuditTab admin={admin} />}
      {active === 1 && isAdmin && <PolicyTab />}
      {active === 2 && isAdmin && <WorkflowTab />}
      {active === 3 && isAdmin && <SchemeTab />}
      {active === 4 && isAdmin && <CustomFieldsTab />}
      {active === 5 && isAdmin && <TeamTab project={admin.project} />}
    </main>
  )
}

function AuditTab({ admin }: { admin: ReturnType<typeof useAdmin> }) {
  const filters: Array<{ label: string; value: ActorKind | null }> = [
    { label: '전체', value: null },
    { label: 'AI가 한 일', value: 'agent' },
    { label: '사람이 한 일', value: 'human' },
    { label: '시스템', value: 'system' },
  ]

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {filters.map((f) => (
          <button
            key={f.label}
            type="button"
            onClick={() => admin.setActorKind(f.value)}
            className={cn(
              'cursor-pointer rounded-md border px-2.5 py-1 text-label font-medium transition-colors',
              admin.actorKind === f.value
                ? 'border-line-strong bg-inset text-ink'
                : 'border-line bg-panel text-ink-secondary hover:text-ink',
            )}
          >
            {f.label}
          </button>
        ))}
        <span className="ml-auto text-mono-sm text-ink-muted">기록은 고치거나 지울 수 없습니다</span>
      </div>

      <div className="overflow-x-auto">
        <div className="flex min-w-[760px] flex-col gap-px overflow-hidden rounded-lg border border-line bg-line">
          <div
            className={cn(
              GRID,
              'bg-panel px-3.5 py-2.5 text-mono-sm font-semibold uppercase tracking-[0.04em] text-ink-muted',
            )}
          >
            <span>시각</span>
            <span>누가</span>
            <span>무엇을</span>
            <span>근거</span>
          </div>
          {admin.events.length === 0 && (
            <p className="m-0 bg-panel px-3.5 py-6 text-center text-body-sm text-ink-secondary">
              {admin.loading ? '불러오는 중…' : '기록이 없습니다.'}
            </p>
          )}
          {admin.events.map((row) => (
            <AuditRow key={row.id} row={row} />
          ))}
        </div>
      </div>

      <div className="flex items-center gap-2.5 text-mono-sm text-ink-muted">
        <span>{admin.events.length}건 표시</span>
        {admin.nextCursor && (
          <Button variant="ghost" size="sm" onClick={() => void admin.loadMore()}>
            더 보기
          </Button>
        )}
        <span className="ml-auto">개인별 성과 집계는 제공하지 않습니다.</span>
      </div>
    </>
  )
}

function AuditRow({ row }: { row: AuditEvent }) {
  // 근거는 재구성의 재료다(NFR-5) — 요약해 보여주되 무엇이 담겼는지는 드러낸다.
  const evidenceKeys = Object.keys(row.evidence ?? {})
  return (
    <div className={cn(GRID, 'items-center bg-panel px-3.5 py-3 transition-colors hover:bg-card')}>
      <span className="font-mono text-mono-sm text-ink-muted">
        {new Date(row.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}
      </span>
      <span className="flex items-center gap-[7px] text-label text-ink-secondary">
        <span
          className={cn(
            'whitespace-nowrap rounded-[3px] px-1.5 py-px text-[0.625rem] font-semibold tracking-[0.02em]',
            ACTOR_TONE[row.actorKind],
          )}
        >
          {ACTOR_LABEL[row.actorKind]}
        </span>
        {row.actorLabel}
      </span>
      <span className="text-body-sm text-ink">{row.action}</span>
      <span className="truncate font-mono text-mono-sm text-ink-secondary" title={evidenceKeys.join(', ')}>
        {row.actionType ?? '조회'}
        {evidenceKeys.length > 0 && ` · ${evidenceKeys.length}개 근거`}
      </span>
    </div>
  )
}

/**
 * 권한 게이트 정책 (FR-22).
 *
 * 우회 불가 액션에는 **"허용" 옵션이 렌더되지 않는다** — 비활성 버튼이 아니라 부재다.
 * 비활성 버튼은 "언젠가 켤 수 있는 것"으로 읽히고, 이 액션들은 그렇지 않다.
 */
function PolicyTab() {
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 max-w-[74ch] text-body-sm text-ink-secondary">
AI가 할 수 있는 일과, 각각에 사람 승인이 필요한지를 정리한 표입니다.
        자물쇠가 붙은 항목은 설정으로도 자동 실행되게 바꿀 수 없습니다.
      </p>
      <div className="flex flex-col gap-px overflow-hidden rounded-lg border border-line bg-line">
        {POLICY_CATALOG.map((entry) => {
          const immune = (IMMUNE_ACTION_TYPES as readonly string[]).includes(entry.actionType)
          return (
            <div key={entry.actionType} className="flex flex-wrap items-center gap-3 bg-panel px-3.5 py-3">
              <span className="min-w-[200px] font-mono text-mono-sm text-ink">{entry.actionType}</span>
              <span className="min-w-[240px] flex-1 text-body-sm text-ink-secondary">
                {entry.description}
              </span>
              <span
                className={cn(
                  'rounded-sm px-1.5 py-px text-[0.625rem] font-semibold',
                  entry.sideEffect === 'final'
                    ? 'bg-warning-surface text-warning'
                    : 'bg-inset text-ink-secondary',
                )}
              >
                {entry.sideEffect === 'final' ? '실제 반영' : '초안까지'}
              </span>

              {immune ? (
                <span className="inline-flex items-center gap-1.5 rounded-md bg-card px-2.5 py-1 text-label text-ink-secondary">
                  <Icon paths={icons.lock} size={12} />
                  항상 사람이 승인
                </span>
              ) : (
                // 우회 불가가 아닌 액션에만 선택지가 렌더된다.
                <div className="flex gap-1">
                  {(['allow', 'ask', 'deny'] as const).map((option) => (
                    <span
                      key={option}
                      className={cn(
                        'rounded-sm border px-2 py-0.5 text-label',
                        entry.defaultDecision === option
                          ? 'border-line-strong bg-inset text-ink'
                          : 'border-line text-ink-muted',
                      )}
                    >
                      {option === 'allow' ? '자동' : option === 'ask' ? '승인 후' : '금지'}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/**
 * FR-36: 권한 · 알림 스킴 탭.
 *
 * SchemePanel 컴포넌트를 래핑 — 권한 스킴(역할×권한 매트릭스)과 알림 스킴(이벤트→수신자)을 관리한다.
 */
function SchemeTab() {
  return <SchemePanel />
}

/**
 * FR-30: 워크플로 구성 탭.
 *
 * WorkflowPanel 컴포넌트를 래핑 — 상태 전이 규칙과 조건을 관리한다.
 */
function WorkflowTab() {
  return <WorkflowPanel />
}

/**
 * FR-31: 커스텀 필드 정의 탭.
 *
 * 서버는 진작 있었으나 정의를 관리하는 화면이 없어 «저장된 스킴이 실제와 다른»의 반대 —
 * «기능은 있는데 표면이 없는» 간극이었다. 여기서 정의를 만들고, 값 입력은 각 이슈 상세에서 한다.
 */
function CustomFieldsTab() {
  const cf = useCustomFields()
  const [name, setName] = useState('')
  const [type, setType] = useState<CustomFieldType>('text')
  const [optionsText, setOptionsText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    if (!name.trim()) {
      setError('필드 이름을 입력하세요.')
      return
    }
    const options =
      type === 'select'
        ? optionsText.split(',').map((s) => s.trim()).filter(Boolean)
        : []
    if (type === 'select' && options.length === 0) {
      setError('선택 타입은 선택지를 1개 이상 입력하세요.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const created = await cf.create({ name: name.trim(), type, options })
      if (created) {
        setName('')
        setOptionsText('')
        setType('text')
      } else {
        setError('활성 프로젝트가 없습니다.')
      }
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const inputCls =
    'rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-ink outline-none focus:border-line-strong'

  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 max-w-[74ch] text-body-sm text-ink-secondary">
        이슈에 붙일 커스텀 필드를 정의합니다. 값 입력은 각 이슈 상세에서 합니다.
      </p>
      {cf.offline && <OfflineBadge onRetry={() => void cf.reload()} />}

      {/* 생성 폼 */}
      <div className="flex flex-wrap items-end gap-2.5 rounded-lg border border-line bg-panel p-3.5">
        <label className="flex flex-col gap-1 text-label text-ink-muted">
          이름
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="예: 심각도"
            className={cn(inputCls, 'w-40')}
          />
        </label>
        <label className="flex flex-col gap-1 text-label text-ink-muted">
          타입
          <select
            value={type}
            onChange={(e) => setType(e.target.value as CustomFieldType)}
            className={inputCls}
          >
            {(Object.keys(CUSTOM_FIELD_TYPE_LABEL) as CustomFieldType[]).map((t) => (
              <option key={t} value={t}>
                {CUSTOM_FIELD_TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        {type === 'select' && (
          <label className="flex flex-1 flex-col gap-1 text-label text-ink-muted">
            선택지 (쉼표로 구분)
            <input
              value={optionsText}
              onChange={(e) => setOptionsText(e.target.value)}
              placeholder="낮음, 보통, 높음"
              className={cn(inputCls, 'min-w-[12rem]')}
            />
          </label>
        )}
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void submit()}>
          추가
        </Button>
      </div>
      {error && (
        <p className="m-0 rounded-md border border-line bg-panel px-4 py-3 text-body-sm text-danger">
          {error}
        </p>
      )}

      {/* 목록 */}
      {cf.loading ? (
        <p className="m-0 text-body-sm text-ink-muted">불러오는 중…</p>
      ) : cf.fields.length === 0 ? (
        <p className="m-0 rounded-lg border border-line bg-panel px-4 py-6 text-center text-body-sm text-ink-secondary">
          정의된 커스텀 필드가 없습니다.
        </p>
      ) : (
        <div className="flex flex-col gap-px overflow-hidden rounded-lg border border-line bg-line">
          {cf.fields.map((f) => (
            <div key={f.id} className="flex flex-wrap items-center gap-3 bg-panel px-3.5 py-3">
              <span className="text-body-sm font-medium text-ink">{f.name}</span>
              <span className="rounded-full bg-inset px-2 py-0.5 text-label text-ink-secondary">
                {CUSTOM_FIELD_TYPE_LABEL[f.type]}
              </span>
              {f.type === 'select' && f.options.length > 0 && (
                <span className="font-mono text-mono-sm text-ink-muted">{f.options.join(' / ')}</span>
              )}
              <span className="ml-auto font-mono text-mono-sm text-ink-muted">
                {f.applicableKinds.length}개 타입
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * 팀 계정 (AD-12).
 *
 * 계정 생성·비밀번호 변경 UI 가 여기 없는 것은 미구현이 아니라 **설계다** — 인증 주체는
 * Keycloak 하나이고 플랫폼은 자체 크리덴셜 저장소를 만들지 않는다. 여기서 보이는 것은
 * "이 프로젝트에 누가 있는가"뿐이다.
 */
function TeamTab({ project }: { project: ProjectWithMembers | null }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 max-w-[74ch] text-body-sm text-ink-secondary">
계정 만들기와 비밀번호 변경은 사내 계정 시스템(Keycloak)에서 합니다.
        Waggle은 비밀번호를 저장하지 않습니다.
      </p>
      {!project ? (
        <p className="m-0 rounded-lg border border-line bg-panel px-4 py-6 text-center text-body-sm text-ink-secondary">
          프로젝트가 없습니다.
        </p>
      ) : (
        <div className="flex flex-col gap-px overflow-hidden rounded-lg border border-line bg-line">
          {project.members.map((m) => (
            <div key={m.userId} className="flex flex-wrap items-center gap-3 bg-panel px-3.5 py-3">
              <span className="text-body-sm font-medium text-ink">{m.name}</span>
              <span className="font-mono text-mono-sm text-ink-secondary">{m.username}</span>
              <span className="ml-auto font-mono text-mono-sm text-ink-muted">
                {new Date(m.addedAt).toLocaleDateString('ko-KR')} 합류
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
