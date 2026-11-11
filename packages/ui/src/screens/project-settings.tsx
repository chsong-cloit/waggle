import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import type { StatusCategory } from '@waggle/contracts'
import { WorkflowEditor } from '@/screens/workflow-editor'
import {
  TypesTab, FieldsTab, ScreensTab, BoardTab,
  PermissionsTab, NotificationsTab, AutomationTab, ComponentsTab, LiveRegion,
} from '@/screens/settings-tabs'
import { McpServers } from '@/screens/mcp-servers'
import { CodeRepos } from '@/screens/code-repos'
import { TeamConventions } from '@/screens/team-conventions'
import { MessengerChannels } from '@/screens/messenger-channels'
import { ErrorSources } from '@/screens/error-sources'

/**
 * `project-settings` — 프로젝트 설정 (T-1A · R-7 · R-83). 시안 Set1~Set12.
 *
 * **이 프로젝트가 어떻게 굴러가는지의 정의**다. 여기서 정한 것이 보드의 열이 되고,
 * 전이의 규칙이 되고, 누구에게 알림이 가는지가 된다 — 다른 화면들이 이 탭들의 결과다.
 *
 * 설정 화면은 **fail-closed** 다. 서버가 끊기면 편집을 잠근다.
 * 잘못 저장된 정책이 조용히 적용되는 것보다 못 바꾸는 편이 안전하다.
 *
 * 상태 삭제 시 «이동 대상»은 저장 페이로드의 `moveTo`(지우는 상태 → 남는 상태)로 보낸다.
 * 이슈가 남은 상태를 옮길 곳 없이 지우는 저장은 서버도 거절한다.
 *
 * 그리지 않는 것:
 *   · 키 접두사 편집 — **읽기 전용이다**(기획서 §4 #2). 키를 바꾸면 이미 붙은 이슈 키(`WGL-142`)가
 *     전부 바뀌어 커밋 메시지·문서·대화에 적힌 키가 한꺼번에 끊긴다. `PATCH /projects/:id` 도 `key` 를
 *     받지 않는다 — 생성 때만 정한다(«새 프로젝트 만들기» 가 «키는 나중에 바꿀 수 없습니다.» 라고 말한다).
 *
 * 팀원은 레일에서 이 항목이 숨고, 주소로 열면 §5 «권한 없음» 한 줄만 본다 — 편집 컨트롤을 그려 놓고
 * 누를 때마다 서버의 403 을 받게 하지 않는다(«있는데 못 쓴다»). 서버도 같은 판정으로 막는다(A-13.1).
 */

type Tab =
  | 'general' | 'statuses' | 'workflow' | 'types' | 'fields'
  | 'screens' | 'board' | 'permissions' | 'notifications' | 'automation' | 'components' | 'mcp' | 'repos' | 'conventions' | 'errors'

/**
 * 탭 설명은 **여기서 무엇을 하는지** 한 줄로만 말한다.
 *
 * 예전에는 「승인 파이프라인의 선행 평가자입니다」·「타입을 추가해도 계층은 3단
 * 그대로입니다」처럼 내부 구조를 적어 뒀다. 그건 이 탭을 만든 사람에게 하는 말이지
 * 여는 사람에게 하는 말이 아니다 — 읽어도 무엇을 눌러야 할지 모른다.
 */
const TAB: Array<{ id: Tab; label: string; desc: string }> = [
  { id: 'general', label: '일반', desc: '프로젝트의 이름과 이슈 키 형식을 정합니다.' },
  { id: 'statuses', label: '상태', desc: '이슈가 놓일 자리를 정합니다. 여기서 정한 것이 보드의 열이 됩니다.' },
  { id: 'workflow', label: '워크플로', desc: '어느 상태에서 어느 상태로 옮길 수 있는지 정합니다.' },
  { id: 'types', label: '이슈 타입', desc: '스토리, 태스크, 버그 같은 이슈 종류를 정합니다.' },
  { id: 'fields', label: '필드', desc: '팀이 직접 만드는 입력 칸입니다.' },
  { id: 'screens', label: '화면 배치', desc: '이슈 타입마다 어떤 칸을 어느 순서로 보일지 정합니다.' },
  { id: 'board', label: '보드', desc: '보드의 묶음 기준, 상한, 카드에 보일 값을 정합니다.' },
  { id: 'permissions', label: '권한', desc: '역할마다 무엇을 할 수 있는지 정합니다.' },
  { id: 'notifications', label: '알림', desc: '어떤 일이 누구에게 가는지 정합니다.' },
  { id: 'automation', label: '자동화', desc: '어떤 일이 생겼을 때 자동으로 할 것을 정합니다.' },
  { id: 'components', label: '컴포넌트', desc: '프로젝트를 나누는 이름표입니다.' },
  { id: 'mcp', label: 'MCP', desc: '팀의 코딩 세션이 함께 쓰는 바깥 도구입니다.' },
  { id: 'repos', label: '코드 저장소', desc: '이 프로젝트의 코드가 있는 저장소입니다. 브랜치, 커밋, PR 이 이슈에 붙습니다.' },
  { id: 'conventions', label: '팀 컨벤션', desc: '이 프로젝트의 코딩 세션이 늘 따르는 규칙입니다. 한 줄씩 적습니다.' },
  { id: 'errors', label: '오류 추적', desc: '오류 추적 도구가 알린 오류가 버그 이슈가 됩니다. 같은 오류는 이슈 하나입니다.' },
]

const CATEGORY: Array<{ id: StatusCategory; label: string }> = [
  { id: 'todo', label: '할 일' },
  { id: 'doing', label: '진행 중' },
  { id: 'done', label: '완료' },
]

interface ProjectInfo { id: string; key: string; name: string; description: string; version: number }
interface StatusRow { id?: string; name: string; category: StatusCategory; order: number }
interface Impact {
  columnsBefore: number
  columnsAfter: number
  strandedIssues: Array<{ id: string; key: string; statusId: string }>
  isolatedStatuses: string[]
}

export function ProjectSettings({ initialTab }: { initialTab?: string } = {}) {
  const me = getMe()
  // 주소의 `?tab=` 으로 그 탭이 열린다 — «나를 기다리는 것» 의 줄이 그 탭으로 데려온다(제안된 컨벤션)
  const [tab, setTab] = useState<Tab>(() => TAB.find((t) => t.id === initialTab)?.id ?? 'general')
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  if (!me) return null

  // §5 권한 없음 — 팀원은 레일에서 이 항목이 숨는다. 주소로 들어왔을 때만 이 한 줄을 본다.
  if (me.user.role !== 'lead' && me.user.role !== 'admin') {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2">
        <p className="m-0 text-body text-foreground">이 화면은 팀장 이상만 볼 수 있습니다.</p>
      </div>
    )
  }

  /**
   * 탭 목록은 `tablist` 다(§8) — ↑/↓ 로 옮기고 Home/End 로 끝으로 간다. 옮기면 바로 그 탭이 열린다.
   * Tab 키는 목록에서 한 번만 멈추고(고른 탭) 본문으로 넘어간다 — 열두 탭을 Tab 으로 다 지나야 본문에
   * 닿으면 키보드로는 쓰기 어렵다.
   */
  const onTabKey = (e: React.KeyboardEvent<HTMLButtonElement>, i: number) => {
    const last = TAB.length - 1
    const next = e.key === 'ArrowDown' ? (i === last ? 0 : i + 1)
      : e.key === 'ArrowUp' ? (i === 0 ? last : i - 1)
        : e.key === 'Home' ? 0
          : e.key === 'End' ? last
            : null
    if (next === null) return
    e.preventDefault()
    setTab(TAB[next].id)
    tabRefs.current[next]?.focus()
  }
  const current = TAB.find((t) => t.id === tab)!

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <div role="tablist" aria-label="설정 탭" aria-orientation="vertical" className="w-44 flex-none border-r border-border bg-panel p-2">
        {TAB.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => { tabRefs.current[i] = el }}
            role="tab"
            id={`ps-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="ps-panel"
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => onTabKey(e, i)}
            className={cn(
              'block w-full rounded-md px-2 py-1.5 text-left text-body-sm transition-colors',
              tab === t.id ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="ps-panel" aria-labelledby={`ps-tab-${tab}`} className="min-h-0 min-w-0 flex-1 overflow-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-6 py-4">
          <div>
            <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">프로젝트 설정</p>
            <h1 className="m-0 mt-1 text-heading text-foreground">{current.label}</h1>
            <p className="m-0 mt-1 text-body-sm text-ink-secondary">{current.desc}</p>
          </div>
          <TabBody tab={tab} projectId={me.projectId} />
        </div>
      </div>
    </div>
  )
}

/**
 * 탭 본문.
 *
 * 탭마다 자기 데이터를 자기가 읽는다 — 한 탭이 실패해도 나머지 탭은 열린다.
 * 설정이 통째로 안 열리면 잘못 저장된 정책을 고칠 길이 없어진다.
 */
function TabBody({ tab, projectId }: { tab: Tab; projectId: string }) {
  const [locked, setLocked] = useState(false)

  // 오프라인이면 전 탭이 함께 잠긴다(fail-closed). 확인은 가벼운 호출 하나로 한다.
  useEffect(() => {
    void api.get(`/api/projects/${projectId}`)
      .then(() => setLocked(false))
      .catch((e) => setLocked((e as ApiError).isOffline))
  }, [projectId, tab])

  switch (tab) {
    case 'general': return <GeneralTab projectId={projectId} />
    case 'statuses': return <StatusesTab projectId={projectId} />
    case 'workflow': return <WorkflowEditor projectId={projectId} />
    case 'types': return <TypesTab projectId={projectId} locked={locked} />
    case 'fields': return <FieldsTab projectId={projectId} locked={locked} />
    case 'screens': return <ScreensTab projectId={projectId} locked={locked} />
    case 'board': return <BoardTab projectId={projectId} locked={locked} />
    case 'permissions': return <PermissionsTab projectId={projectId} locked={locked} />
    // 위의 표는 «누구의 홈에 가는가», 아래는 «어느 채팅방에 올라가는가» 다(R-145)
    case 'notifications': return (
      <>
        <NotificationsTab projectId={projectId} locked={locked} />
        <MessengerChannels projectId={projectId} locked={locked} />
      </>
    )
    case 'automation': return <AutomationTab projectId={projectId} locked={locked} />
    case 'components': return <ComponentsTab projectId={projectId} locked={locked} />
    case 'mcp': return <McpServers scope="project" projectId={projectId} locked={locked} />
    case 'repos': return <CodeRepos projectId={projectId} locked={locked} />
    case 'conventions': return <TeamConventions projectId={projectId} locked={locked} />
    case 'errors': return <ErrorSources projectId={projectId} locked={locked} />
  }
}

/** 서버가 끊겼을 때 — 편집을 잠그고 왜인지, 지금 보이는 값이 무엇인지 말한다(§5 · §7 저하 배너). */
function OfflineBanner() {
  return (
    <p role="status" className="m-0 flex items-center gap-2 rounded-lg border border-border bg-warning-surface px-3 py-2 text-body-sm text-warning">
      <Icon paths={icons.warning} size={15} className="flex-none" />
      서버에 연결할 수 없어 설정을 바꿀 수 없습니다. 지금 값은 마지막으로 저장된 내용입니다.
    </p>
  )
}

/** 저장 실패 한 줄 — `alert` 낭독 영역 안에 그린다(`LiveRegion`). */
function SaveError() {
  return (
    <p className="m-0 flex items-center gap-2 rounded-lg border border-border bg-danger-surface px-3 py-2 text-body-sm text-danger">
      <Icon paths={icons.warning} size={15} className="flex-none" />
      저장하지 못했습니다. 다시 시도하세요.
    </p>
  )
}

function GeneralTab({ projectId }: { projectId: string }) {
  const [project, setProject] = useState<ProjectInfo | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [offline, setOffline] = useState(false)
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    api.get<ProjectInfo>(`/api/projects/${projectId}`)
      .then((p) => { setProject(p); setName(p.name); setDescription(p.description) })
      .catch((e) => setOffline((e as ApiError).isOffline))
  }, [projectId])

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!project || saving) return
    setSaving(true); setFailed(false); setSaved(false)
    try {
      const next = await api.patch<ProjectInfo>(`/api/projects/${projectId}`, { name, description, version: project.version })
      setProject(next); setName(next.name); setDescription(next.description); setSaved(true)
    } catch (e) {
      const err = e as ApiError
      // 값을 되돌린다 — 저장되지 않은 값을 화면에 남기면 «저장됐다»고 오해한다
      setName(project.name); setDescription(project.description)
      if (err.isOffline) setOffline(true); else setFailed(true)
    } finally { setSaving(false) }
  }

  if (!project) {
    return offline ? <OfflineBanner /> : <div className="h-40 animate-w-pulse rounded-lg border border-border bg-card" aria-hidden="true" />
  }

  const dirty = name !== project.name || description !== project.description
  /** 저장하지 않은 고침을 저장된 값으로 되돌린다(§3 «되돌리기 · 저장»). */
  const revert = () => { setName(project.name); setDescription(project.description); setFailed(false); setSaved(false) }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {offline && <OfflineBanner />}
      <LiveRegion role="alert">{failed && <SaveError />}</LiveRegion>

      <div>
        <label htmlFor="ps-name" className="mb-1 block text-label text-ink-secondary">이름</label>
        <input
          id="ps-name" value={name} onChange={(e) => setName(e.target.value)} disabled={offline}
          className="w-full rounded-md border border-border bg-inset px-3 py-2 text-body text-foreground focus:border-accent focus:outline-none disabled:opacity-50"
        />
      </div>

      <div>
        <label htmlFor="ps-key" className="mb-1 block text-label text-ink-secondary">키 접두사</label>
        {/* 읽기 전용(§4 #2) — 바꾸면 이미 붙은 이슈 키가 전부 바뀐다. 생성 때만 정한다. */}
        <input
          id="ps-key" value={project.key} readOnly aria-readonly aria-describedby="ps-key-help"
          className="w-full rounded-md border border-border bg-inset px-3 py-2 font-mono text-body text-ink-secondary"
        />
        <p id="ps-key-help" className="m-0 mt-1 text-caption text-ink-secondary">
          이슈에 <span className="font-mono">{project.key}-142</span> 형식의 이름이 붙습니다.
        </p>
      </div>

      <div>
        <label htmlFor="ps-desc" className="mb-1 block text-label text-ink-secondary">설명</label>
        <textarea
          id="ps-desc" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} disabled={offline}
          className="w-full resize-none rounded-md border border-border bg-inset px-3 py-2 text-body text-foreground focus:border-accent focus:outline-none disabled:opacity-50"
        />
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button" onClick={revert} disabled={saving || offline || !dirty}
          className="rounded-md border border-border px-4 py-2 text-body text-foreground hover:bg-inset disabled:opacity-50"
        >
          되돌리기
        </button>
        <button
          type="submit" disabled={saving || offline || !name.trim()}
          className="rounded-md bg-accent px-4 py-2 text-body font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50"
        >
          {saving ? '저장 중' : '저장'}
        </button>
        <LiveRegion role="status">
          {saved && (
            <span className="flex items-center gap-1 text-label text-success">
              <Icon paths={icons.check} size={14} />저장했습니다.
            </span>
          )}
        </LiveRegion>
      </div>

      <NewProject />
    </form>
  )
}

/**
 * 프로젝트를 새로 만든다.
 *
 * 없었다. 지금 서 있는 프로젝트는 **시드가 만든 것**이고, 사람이 화면에서 판을 깔
 * 길은 어디에도 없었다 — 두 번째 프로젝트를 시작하려면 DB 를 건드려야 했다.
 * 흐름 F-01 의 마지막 단계가 「첫 프로젝트 생성」인데 그 단계가 통째로 비어 있었다.
 *
 * 만들면 **바로 쓸 수 있게** 선다 — 상태 셋, 그 사이 전이 여섯(완료로 가는 선에는
 * 완료 조건 검증), 이슈 타입 넷, 보드 설정, 권한·알림 스킴까지. 상태만 만들어 두면
 * 보드에서 카드를 한 칸도 못 옮긴다.
 */
function NewProject() {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [made, setMade] = useState<string | null>(null)

  if (!open) {
    return (
      <div className="border-t border-line pt-4">
        <button type="button" onClick={() => setOpen(true)} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">
          새 프로젝트 만들기
        </button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2 border-t border-line pt-4">
      <p className="m-0 text-label text-ink-secondary">새 프로젝트</p>
      <LiveRegion role="alert">{err && <p className="m-0 text-body-sm text-danger">{err}</p>}</LiveRegion>
      <LiveRegion role="status">{made && <p className="m-0 text-body-sm text-success">'{made}'를 만들었습니다. 바로 쓸 수 있습니다.</p>}</LiveRegion>
      <div className="flex gap-2">
        <input
          value={name} onChange={(e) => setName(e.target.value)} placeholder="프로젝트 이름"
          className="min-w-0 flex-1 rounded-md border border-border bg-inset px-3 py-2 text-body text-foreground"
        />
        <input
          value={key} onChange={(e) => setKey(e.target.value.toUpperCase())} placeholder="WGL" maxLength={8}
          aria-label="키 접두사"
          className="w-28 rounded-md border border-border bg-inset px-3 py-2 font-mono text-body text-foreground"
        />
      </div>
      <p className="m-0 text-caption text-ink-secondary">키는 나중에 바꿀 수 없습니다.</p>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy || !name.trim() || !key.trim()}
          onClick={async () => {
            setBusy(true); setErr(null); setMade(null)
            try {
              const p = await api.post<{ name: string }>('/api/projects', { name: name.trim(), key: key.trim() })
              setMade(p.name); setName(''); setKey('')
            } catch (e) { setErr((e as ApiError).message) } finally { setBusy(false) }
          }}
          className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50"
        >
          {busy ? '만드는 중' : '만들기'}
        </button>
        <button type="button" onClick={() => { setOpen(false); setErr(null); setMade(null) }} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">
          닫기
        </button>
      </div>
    </div>
  )
}

function StatusesTab({ projectId }: { projectId: string }) {
  const [saved, setSaved] = useState<StatusRow[] | null>(null)
  const [rows, setRows] = useState<StatusRow[]>([])
  /**
   * 저장의 낙관적 잠금 기준 — **서버가 준 프로젝트 판**이다.
   * 예전에는 0 에서 시작해 저장할 때마다 1씩 셌다. 일반 탭에서 이름을 한 번 고치면
   * 프로젝트 판이 앞서 나가 이 탭의 저장은 늘 «다른 사람이 먼저 수정했습니다»로 튕겼다.
   */
  const [version, setVersion] = useState<number | null>(null)
  /** 지우는 상태 → 그 상태의 이슈를 옮겨 갈 남는 상태 */
  const [moveTo, setMoveTo] = useState<Record<string, string>>({})
  const [impact, setImpact] = useState<Impact | null>(null)
  const [offline, setOffline] = useState(false)
  const [failed, setFailed] = useState(false)
  const [ok, setOk] = useState(false)
  const [saving, setSaving] = useState(false)
  const [drag, setDrag] = useState<number | null>(null)

  /** 상태 목록과 프로젝트 판을 **함께** 읽는다 — 둘이 다른 시점이면 저장이 엇갈린다. */
  const reload = useCallback(() =>
    Promise.all([
      api.get<StatusRow[]>(`/api/projects/${projectId}/statuses`),
      api.get<ProjectInfo>(`/api/projects/${projectId}`),
    ])
      .then(([s, p]) => { setRows(s); setSaved(s); setVersion(p.version); setMoveTo({}); setOffline(false) })
      .catch((e) => setOffline((e as ApiError).isOffline)),
  [projectId])

  useEffect(() => { void reload() }, [reload])

  const dirty = saved !== null && JSON.stringify(rows) !== JSON.stringify(saved)
  const noDone = rows.length > 0 && !rows.some((r) => r.category === 'done')

  // 바뀔 때마다 «저장하면 무엇이 어떻게 되는지»를 먼저 보여 준다
  useEffect(() => {
    if (!dirty || offline) { setImpact(null); return }
    let cancelled = false
    api.post<Impact>(`/api/projects/${projectId}/statuses/impact`, { statuses: rows })
      .then((i) => { if (!cancelled) setImpact(i) })
      .catch(() => { if (!cancelled) setImpact(null) })
    return () => { cancelled = true }
  }, [rows, dirty, offline, projectId])

  /*
    **지우는 상태**는 목록에서 빠진 저장본 줄이다. 이슈 수는 영향 요약이 그 상태들을 세어 준다.
    예전에는 남는 줄에 대해서만 세서 늘 0 이었다 — 경고가 한 번도 뜨지 않았고, 저장하면
    갈 곳 없는 이슈가 생겼다.
  */
  const keptIds = new Set(rows.map((r) => r.id).filter((x): x is string => !!x))
  const removedSaved = (saved ?? []).filter((s) => s.id && !keptIds.has(s.id))
  const strandedOf = (id: string) => impact?.strandedIssues.filter((s) => s.statusId === id).length ?? 0
  /** 옮겨 갈 곳이 아직 **남는 상태**일 때만 고른 것으로 친다 — 고른 뒤 그 상태도 지웠을 수 있다. */
  const targetOf = (id: string) => (moveTo[id] && keptIds.has(moveTo[id]) ? moveTo[id] : '')
  const unresolved = removedSaved.filter((s) => strandedOf(s.id!) > 0 && !targetOf(s.id!))
  const unresolvedIssues = unresolved.reduce((n, s) => n + strandedOf(s.id!), 0)
  // 이슈 수를 모르면 지우지 않는다(기획서 §6 «삭제 시 이동 대상 판단 불가 → 삭제 잠금»)
  const countsUnknown = removedSaved.length > 0 && impact === null

  const move = useCallback((from: number, to: number) => {
    if (to < 0 || to >= rows.length) return
    const next = [...rows]
    const [it] = next.splice(from, 1)
    next.splice(to, 0, it)
    setRows(next.map((r, i) => ({ ...r, order: i })))
    setOk(false)
  }, [rows])

  const patch = (i: number, p: Partial<StatusRow>) => {
    setRows(rows.map((r, n) => (n === i ? { ...r, ...p } : r)))
    setOk(false)
  }

  const remove = (i: number) => {
    setRows(rows.filter((_, n) => n !== i).map((r, n) => ({ ...r, order: n })))
    setOk(false)
  }

  const save = async () => {
    if (noDone || saving || version === null || unresolved.length > 0 || countsUnknown) return
    setSaving(true); setFailed(false); setOk(false)
    // 지우는 상태에 대해 고른 것만 보낸다
    const chosen = Object.fromEntries(
      removedSaved.map((s) => [s.id!, targetOf(s.id!)] as const).filter(([, to]) => !!to),
    )
    try {
      const next = await api.put<StatusRow[]>(`/api/projects/${projectId}/statuses`, { statuses: rows, version, moveTo: chosen })
      // 서버는 저장 한 번에 판을 하나 올린다 — 내가 올린 판을 그대로 따라간다
      setRows(next); setSaved(next); setVersion((v) => (v === null ? v : v + 1)); setMoveTo({}); setImpact(null); setOk(true)
    } catch (e) {
      const err = e as ApiError
      if (err.isOffline) { if (saved) setRows(saved); setOffline(true) }
      else {
        // 값을 되돌리고 **지금 서버의 것**을 다시 읽는다 — 남이 먼저 저장했으면 그 버전으로 맞춘다
        setFailed(true)
        void reload()
      }
    } finally { setSaving(false) }
  }

  if (saved === null) {
    return offline ? <OfflineBanner /> : <div className="h-40 animate-w-pulse rounded-lg border border-border bg-card" aria-hidden="true" />
  }

  /** 저장하지 않은 고침을 저장된 값으로 되돌린다(§4 #14). 고른 «옮길 곳»도 같이 버린다. */
  const revert = () => { setRows(saved); setMoveTo({}); setOk(false); setFailed(false) }

  return (
    <div className="flex flex-col gap-4">
      {offline && <OfflineBanner />}
      <LiveRegion role="alert">{failed && <SaveError />}</LiveRegion>

      <div className="overflow-hidden rounded-lg border border-border bg-card">
        {rows.map((r, i) => (
          <div
            key={r.id ?? `new-${i}`}
            draggable={!offline}
            onDragStart={() => setDrag(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => { if (drag !== null && drag !== i) move(drag, i); setDrag(null) }}
            className={cn(
              'flex items-center gap-2 border-b border-line px-3 py-2 last:border-b-0',
              drag === i && 'opacity-50',
            )}
          >
            <span className="cursor-grab select-none px-1 text-ink-secondary" aria-hidden="true">⠿</span>

            <input
              value={r.name}
              onChange={(e) => patch(i, { name: e.target.value })}
              disabled={offline}
              aria-label={`상태 ${i + 1} 이름`}
              className="min-w-0 flex-1 rounded-md border border-border bg-inset px-2 py-1 text-body-sm text-foreground focus:border-accent focus:outline-none disabled:opacity-50"
            />

            <select
              value={r.category}
              onChange={(e) => patch(i, { category: e.target.value as StatusCategory })}
              disabled={offline}
              aria-label={`상태 ${i + 1} 범주`}
              className="flex-none rounded-md border border-border bg-inset px-2 py-1 text-body-sm text-foreground focus:border-accent focus:outline-none disabled:opacity-50"
            >
              {CATEGORY.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>

            {/* 드래그에는 반드시 메뉴 대체 경로가 붙는다 (포스트모템 G-6) */}
            <button
              onClick={() => move(i, i - 1)} disabled={i === 0 || offline}
              aria-label={`${r.name} 위로`}
              className="flex-none rounded-md px-1.5 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground disabled:opacity-30"
            >위로</button>
            <button
              onClick={() => move(i, i + 1)} disabled={i === rows.length - 1 || offline}
              aria-label={`${r.name} 아래로`}
              className="flex-none rounded-md px-1.5 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground disabled:opacity-30"
            >아래로</button>

            <button
              onClick={() => remove(i)} disabled={offline}
              aria-label={`${r.name} 삭제`}
              className="flex-none rounded-md px-1.5 py-1 text-label text-danger hover:bg-danger-surface disabled:opacity-30"
            >삭제</button>
          </div>
        ))}
      </div>

      {/*
        **지운 상태에 이슈가 남아 있으면 옮길 곳부터 고른다**(R-7 · 기획서 §6 판정 · §7 «삭제 확인»).
        고르지 않으면 저장이 잠긴다 — 갈 곳 없는 이슈를 만들어 놓고 저장됐다고 하지 않는다.
        옮길 곳은 **남는 상태**만이다(새로 만드는 상태는 아직 id 가 없어 서버가 받지 않는다).
      */}
      {removedSaved.filter((s) => strandedOf(s.id!) > 0).map((s) => {
        const n = strandedOf(s.id!)
        const labelId = `move-to-${s.id}`
        return (
          <div key={s.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-warning-surface px-3 py-2">
            <Icon paths={icons.warning} size={14} className="flex-none text-warning" />
            <span className="font-medium text-body-sm text-foreground line-through">{s.name}</span>
            <span id={labelId} className="min-w-0 flex-1 text-body-sm text-warning">
              이 상태에 이슈 {n}건이 있습니다. 어디로 옮길지 먼저 고르세요.
            </span>
            <select
              value={targetOf(s.id!)}
              onChange={(e) => { setMoveTo((m) => ({ ...m, [s.id!]: e.target.value })); setOk(false) }}
              disabled={offline}
              aria-labelledby={labelId}
              className="flex-none rounded-md border border-border bg-inset px-2 py-1 text-body-sm text-foreground focus:border-accent focus:outline-none disabled:opacity-50"
            >
              <option value="" disabled>-</option>
              {rows.filter((r) => r.id).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
        )
      })}

      <div>
        <button
          onClick={() => { setRows([...rows, { name: '새 상태', category: 'todo', order: rows.length }]); setOk(false) }}
          disabled={offline}
          className="rounded-md border border-border px-3 py-1.5 text-body-sm text-ink-secondary hover:bg-inset hover:text-foreground disabled:opacity-50"
        >
          상태 추가
        </button>
        <p className="m-0 mt-2 text-caption text-ink-secondary">완료 판정은 상태 이름이 아니라 범주로 합니다.</p>
      </div>

      {noDone && (
        <p className="m-0 flex items-center gap-2 rounded-lg border border-border bg-danger-surface px-3 py-2 text-body-sm text-danger">
          <Icon paths={icons.warning} size={15} className="flex-none" />
          완료 범주인 상태가 최소 하나 있어야 합니다.
        </p>
      )}

      {/*
        저장이 무엇을 바꾸는지 저장 «전»에 말한다 — 편집할 때마다 다시 낭독한다(§8).
        낭독 영역은 비어 있어도 자리에 둔다(글과 함께 생기는 영역은 낭독기가 놓친다). 비면 흐름에서 빠진다.
      */}
      <div aria-live="polite" className={impact ? 'rounded-lg border border-border bg-panel px-3 py-2' : 'absolute'}>
        {impact && (
          <>
            <p className="m-0 text-body-sm text-foreground">
              저장하면 보드의 열이 {impact.columnsBefore} → {impact.columnsAfter}개가 됩니다.
            </p>
            {/* 옮길 곳을 고른 이슈는 갈 곳이 생긴 것이다 — 아직 못 고른 것만 센다 */}
            {unresolvedIssues > 0 && (
              <p className="m-0 mt-1 flex items-center gap-1 text-body-sm text-danger">
                <Icon paths={icons.warning} size={14} className="flex-none" />
                이슈 {unresolvedIssues}건이 갈 곳이 없어집니다.
              </p>
            )}
          </>
        )}
      </div>

      <div className="flex items-center gap-3">
        <button
          onClick={revert}
          disabled={saving || offline || !dirty}
          className="rounded-md border border-border px-4 py-2 text-body text-foreground hover:bg-inset disabled:opacity-50"
        >
          되돌리기
        </button>
        <button
          onClick={() => void save()}
          disabled={saving || offline || noDone || !dirty || version === null || unresolved.length > 0 || countsUnknown}
          className="rounded-md bg-accent px-4 py-2 text-body font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50"
        >
          {saving ? '저장 중' : '저장'}
        </button>
        <LiveRegion role="status">
          {ok && (
            <span className="flex items-center gap-1 text-label text-success">
              <Icon paths={icons.check} size={14} />저장했습니다.
              <a href="#/board" className="ml-1 text-accent-strong underline">보드에서 확인</a>
            </span>
          )}
        </LiveRegion>
      </div>
    </div>
  )
}
