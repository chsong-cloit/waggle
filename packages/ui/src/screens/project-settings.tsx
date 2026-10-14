import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import type { StatusCategory } from '@waggle/contracts'
import { WorkflowEditor } from '@/screens/workflow-editor'
import {
  TypesTab, FieldsTab, ScreensTab, BoardTab,
  PermissionsTab, NotificationsTab, AutomationTab, ComponentsTab,
} from '@/screens/settings-tabs'
import { McpServers } from '@/screens/mcp-servers'

/**
 * `project-settings` — 프로젝트 설정 (T-1A · R-7 · R-83). 시안 Set1~Set12.
 *
 * **이 프로젝트가 어떻게 굴러가는지의 정의**다. 여기서 정한 것이 보드의 열이 되고,
 * 전이의 규칙이 되고, 누구에게 알림이 가는지가 된다 — 다른 화면들이 이 탭들의 결과다.
 *
 * 설정 화면은 **fail-closed** 다. 서버가 끊기면 편집을 잠근다.
 * 잘못 저장된 정책이 조용히 적용되는 것보다 못 바꾸는 편이 안전하다.
 *
 * 그리지 않는 것 (서버가 주지 않는다 — DESIGN-BACKEND-XREF):
 *   · 상태 삭제 시 «이동 대상» 드롭다운 — 저장 페이로드에 `moveTo` 가 없다. 경고까지만 한다
 *   · 키 접두사 편집 — `PATCH /projects/:id` 가 `key` 를 받지 않는다. 생성 시에만 정해진다
 */

type Tab =
  | 'general' | 'statuses' | 'workflow' | 'types' | 'fields'
  | 'screens' | 'board' | 'permissions' | 'notifications' | 'automation' | 'components' | 'mcp'

/**
 * 탭 설명은 **여기서 무엇을 하는지** 한 줄로만 말한다.
 *
 * 예전에는 「승인 파이프라인의 선행 평가자입니다」·「타입을 추가해도 계층은 3단
 * 그대로입니다」처럼 내부 구조를 적어 뒀다. 그건 이 탭을 만든 사람에게 하는 말이지
 * 여는 사람에게 하는 말이 아니다 — 읽어도 무엇을 눌러야 할지 모른다.
 */
const TAB: Array<{ id: Tab; label: string; desc: string }> = [
  { id: 'general', label: '일반', desc: '프로젝트 이름과 이슈 키 형식을 정합니다.' },
  { id: 'statuses', label: '상태', desc: '이슈가 놓일 자리를 정합니다. 여기서 정한 것이 보드의 열이 됩니다.' },
  { id: 'workflow', label: '워크플로', desc: '어느 상태에서 어느 상태로 옮길 수 있는지 정합니다.' },
  { id: 'types', label: '이슈 타입', desc: '스토리·태스크·버그 같은 이슈 종류를 정합니다.' },
  { id: 'fields', label: '필드', desc: '팀이 직접 만드는 입력 칸입니다.' },
  { id: 'screens', label: '화면 배치', desc: '이슈 타입마다 어떤 칸을 어느 순서로 보일지 정합니다.' },
  { id: 'board', label: '보드', desc: '보드의 묶음 기준·상한·카드에 보일 값을 정합니다.' },
  { id: 'permissions', label: '권한', desc: '역할마다 무엇을 할 수 있는지 정합니다.' },
  { id: 'notifications', label: '알림', desc: '어떤 일이 누구에게 가는지 정합니다.' },
  { id: 'automation', label: '자동화', desc: '어떤 일이 생겼을 때 자동으로 할 것을 정합니다.' },
  { id: 'components', label: '컴포넌트', desc: '프로젝트를 나누는 이름표입니다.' },
  { id: 'mcp', label: 'MCP', desc: '팀의 코딩 세션이 함께 쓰는 바깥 도구입니다.' },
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

export function ProjectSettings() {
  const me = getMe()
  const [tab, setTab] = useState<Tab>('general')
  if (!me) return null

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <nav aria-label="설정 탭" className="w-44 flex-none border-r border-border bg-panel p-2">
        {TAB.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            aria-current={tab === t.id ? 'page' : undefined}
            className={cn(
              'block w-full rounded-md px-2 py-1.5 text-left text-body-sm transition-colors',
              tab === t.id ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-6 py-4">
          <div>
            <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">프로젝트 설정</p>
            <h1 className="m-0 mt-1 text-heading text-foreground">{TAB.find((t) => t.id === tab)!.label}</h1>
            <p className="m-0 mt-1 text-body-sm text-ink-secondary">{TAB.find((t) => t.id === tab)!.desc}</p>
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
    case 'notifications': return <NotificationsTab projectId={projectId} locked={locked} />
    case 'automation': return <AutomationTab projectId={projectId} locked={locked} />
    case 'components': return <ComponentsTab projectId={projectId} locked={locked} />
    case 'mcp': return <McpServers scope="project" projectId={projectId} locked={locked} />
  }
}

/** 서버가 끊겼을 때 — 편집을 잠그고 왜인지 말한다. */
function OfflineBanner() {
  return (
    <p className="m-0 flex items-center gap-2 rounded-lg border border-border bg-warning-surface px-3 py-2 text-body-sm text-warning">
      <Icon paths={icons.warning} size={15} className="flex-none" />
      서버에 연결할 수 없어 설정을 바꿀 수 없습니다.
    </p>
  )
}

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

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {offline && <OfflineBanner />}
      {failed && <SaveError />}

      <div>
        <label htmlFor="ps-name" className="mb-1 block text-label text-ink-secondary">이름</label>
        <input
          id="ps-name" value={name} onChange={(e) => setName(e.target.value)} disabled={offline}
          className="w-full rounded-md border border-border bg-inset px-3 py-2 text-body text-foreground focus:border-accent focus:outline-none disabled:opacity-50"
        />
      </div>

      <div>
        <label htmlFor="ps-key" className="mb-1 block text-label text-ink-secondary">키 접두사</label>
        <input
          id="ps-key" value={project.key} readOnly aria-readonly
          className="w-full rounded-md border border-border bg-inset px-3 py-2 font-mono text-body text-ink-secondary"
        />
        <p className="m-0 mt-1 text-caption text-ink-secondary">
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
          type="submit" disabled={saving || offline || !name.trim()}
          className="rounded-md bg-accent px-4 py-2 text-body font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50"
        >
          {saving ? '저장 중' : '저장'}
        </button>
        {saved && (
          <span className="flex items-center gap-1 text-label text-success">
            <Icon paths={icons.check} size={14} />저장했습니다.
          </span>
        )}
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
      {err && <p className="m-0 text-body-sm text-danger">{err}</p>}
      {made && <p className="m-0 text-body-sm text-success">«{made}» 를 만들었습니다. 바로 쓸 수 있습니다.</p>}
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
  const [version, setVersion] = useState(0)
  const [impact, setImpact] = useState<Impact | null>(null)
  const [offline, setOffline] = useState(false)
  const [failed, setFailed] = useState(false)
  const [ok, setOk] = useState(false)
  const [saving, setSaving] = useState(false)
  const [drag, setDrag] = useState<number | null>(null)

  useEffect(() => {
    api.get<StatusRow[]>(`/api/projects/${projectId}/statuses`)
      .then((s) => { setRows(s); setSaved(s) })
      .catch((e) => setOffline((e as ApiError).isOffline))
  }, [projectId])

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
    if (noDone || saving) return
    setSaving(true); setFailed(false); setOk(false)
    try {
      const next = await api.put<StatusRow[]>(`/api/projects/${projectId}/statuses`, { statuses: rows, version })
      setRows(next); setSaved(next); setVersion((v) => v + 1); setImpact(null); setOk(true)
    } catch (e) {
      const err = e as ApiError
      if (saved) setRows(saved)
      if (err.isOffline) setOffline(true); else setFailed(true)
    } finally { setSaving(false) }
  }

  if (saved === null) {
    return offline ? <OfflineBanner /> : <div className="h-40 animate-w-pulse rounded-lg border border-border bg-card" aria-hidden="true" />
  }

  const strandedFor = (id?: string) =>
    id ? impact?.strandedIssues.filter((s) => s.statusId === id).length ?? 0 : 0

  return (
    <div className="flex flex-col gap-4">
      {offline && <OfflineBanner />}
      {failed && <SaveError />}

      <div className="overflow-hidden rounded-lg border border-border bg-card">
        {rows.map((r, i) => {
          const stranded = strandedFor(r.id)
          return (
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

              {stranded > 0 ? (
                /*
                  이동 대상 드롭다운은 그리지 않는다 — 저장 페이로드에 `moveTo` 가 없다.
                  그래서 문구도 «어디로 옮길지 먼저 고르세요» 라고 하면 안 된다.
                  여기에 고를 자리가 없으니, 그건 있지도 않은 컨트롤을 찾게 만드는 말이다.
                  좁은 줄에서 밀려나지 않게 `flex-none` 도 뗀다.
                */
                <span className="flex min-w-0 items-start gap-1 text-label text-warning">
                  <Icon paths={icons.warning} size={13} className="mt-0.5 flex-none" />
                  <span>이슈 {stranded}건이 여기 있어 지울 수 없습니다. 보드에서 먼저 옮기세요.</span>
                </span>
              ) : (
                <button
                  onClick={() => remove(i)} disabled={offline}
                  className="flex-none rounded-md px-1.5 py-1 text-label text-danger hover:bg-danger-surface disabled:opacity-30"
                >삭제</button>
              )}
            </div>
          )
        })}
      </div>

      <div>
        <button
          onClick={() => { setRows([...rows, { name: '새 상태', category: 'todo', order: rows.length }]); setOk(false) }}
          disabled={offline}
          className="rounded-md border border-border px-3 py-1.5 text-body-sm text-ink-secondary hover:bg-inset hover:text-foreground disabled:opacity-50"
        >
          상태 추가
        </button>
        <p className="m-0 mt-2 text-caption text-ink-secondary">«완료»로 분류한 상태에 들어가면 끝난 것으로 봅니다.</p>
      </div>

      {noDone && (
        <p className="m-0 flex items-center gap-2 rounded-lg border border-border bg-danger-surface px-3 py-2 text-body-sm text-danger">
          <Icon paths={icons.warning} size={15} className="flex-none" />
          «완료»로 분류한 상태가 최소 하나 있어야 합니다.
        </p>
      )}

      {/* 저장이 무엇을 바꾸는지 저장 «전»에 말한다 */}
      {impact && (
        <div aria-live="polite" className="rounded-lg border border-border bg-panel px-3 py-2">
          <p className="m-0 text-body-sm text-foreground">
            저장하면 보드의 열이 {impact.columnsBefore} → {impact.columnsAfter}개가 됩니다.
          </p>
          {impact.strandedIssues.length > 0 && (
            <p className="m-0 mt-1 flex items-center gap-1 text-body-sm text-danger">
              <Icon paths={icons.warning} size={14} className="flex-none" />
              이슈 {impact.strandedIssues.length}건이 갈 곳이 없어집니다.
            </p>
          )}
        </div>
      )}

      <div className="flex items-center gap-3">
        <button
          onClick={() => void save()}
          disabled={saving || offline || noDone || !dirty}
          className="rounded-md bg-accent px-4 py-2 text-body font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50"
        >
          {saving ? '저장 중' : '저장'}
        </button>
        {ok && (
          <span className="flex items-center gap-1 text-label text-success">
            <Icon paths={icons.check} size={14} />저장했습니다.
            <a href="#/board" className="ml-1 text-accent-strong underline">보드에서 확인</a>
          </span>
        )}
      </div>
    </div>
  )
}
