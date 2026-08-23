import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useAuth, getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import { SectionHeading } from '@/components/primitives'

/**
 * `today` — 오늘(R-10 · R-11 · R-77~R-81 · R-85).
 *
 * 4섹션 고정 순서: 대기 · 내 이슈 · 일정 · 스프린트.
 * 섹션별 부분 실패 허용 — 한 섹션이 죽어도 나머지가 온다.
 * AI 미연결 배너 — 전 기능은 정상 동작한다(R-84).
 */

interface WaitingItem {
  id: string
  kind: string
  title: string
  deepLink: string
  notice?: string
  inlineApprovable: boolean
  createdAt: string
}

interface MyIssueRow {
  id: string
  key: string
  title: string
  statusName: string
  epicTitle: string | null
  startsOn: string | null
  dueOn: string | null
  overdue: boolean
}

interface ScheduleRow {
  id: string
  at: string
  title: string
  source: 'team'
  deepLink?: string
}

interface SprintSummary {
  id: string
  name: string
  endsOn: string
  daysLeft: number
  sizeCommitted: number
  sizeDone: number
}

interface HomeResponse {
  waiting: WaitingItem[] | null
  myIssues: MyIssueRow[] | null
  schedule: ScheduleRow[] | null
  sprint: SprintSummary | null
  errors: Array<{ section: string; code: string; message: string }>
}

export function Today() {
  const auth = useAuth()
  const me = getMe()
  const [home, setHome] = useState<HomeResponse | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!auth.token) return
    setLoading(true)
    api.get<HomeResponse>('/api/home')
      .then(setHome)
      .catch(() => setHome(null))
      .finally(() => setLoading(false))
  }, [auth.token])

  if (!auth.user) return null

  const aiBanner = me && !me.aiConnected

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      {aiBanner && (
        <div className="flex items-center gap-2 border-b border-border bg-warning-surface px-4 py-2 text-body-sm text-warning">
          <Icon paths={icons.blocked} size={14} />
          AI가 연결되지 않았습니다. 관리자에게 문의하세요.
        </div>
      )}

      <div className="mx-auto w-full max-w-4xl space-y-6 p-6">
        {loading && <p className="text-body-sm text-ink-muted">불러오는 중…</p>}

        {home && (
          <>
            {/* 대기 — 항상 상단 */}
            <Section title="나를 기다리는 것" items={home.waiting} error={sectionError(home, 'waiting')}>
              {(items) => items.map((w) => (
                <div
                  key={w.id}
                  className={cn(
                    'flex items-start gap-3 rounded-lg border border-border bg-card px-3 py-2.5',
                    // 바로 처리할 수 있는 항목만 좌변 앰버 바로 끌어올린다
                    w.inlineApprovable && 'border-l-2 border-l-accent',
                  )}
                >
                  <WaitingKindBadge kind={w.kind} />
                  <div className="min-w-0 flex-1">
                    <p className="m-0 text-body text-foreground">{w.title}</p>
                    {w.notice && <p className="m-0 mt-0.5 text-caption text-ink-muted">{w.notice}</p>}
                  </div>
                  {w.inlineApprovable && (
                    <div className="flex flex-none gap-1">
                      <button className="rounded-md border border-line-mid px-2.5 py-1 text-label font-medium text-success hover:bg-success-surface">승인</button>
                      <button className="rounded-md border border-line-mid px-2.5 py-1 text-label font-medium text-danger hover:bg-danger-surface">반려</button>
                    </div>
                  )}
                </div>
              ))}
            </Section>

            {/* 내 이슈 */}
            <Section title="내 이슈" items={home.myIssues} error={sectionError(home, 'myIssues')}>
              {(items) => items.map((i) => (
                <div key={i.id} className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2">
                  <span className="w-16 flex-none font-mono text-mono-sm text-ink-muted">{i.key}</span>
                  <span className="min-w-0 flex-1 truncate text-body text-foreground">{i.title}</span>
                  {i.epicTitle && (
                    <span className="flex-none rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">{i.epicTitle}</span>
                  )}
                  {i.overdue && (
                    <span className="flex-none rounded-sm bg-danger-surface px-1.5 py-0.5 text-label font-medium text-danger">기한 지남</span>
                  )}
                  <span className="w-14 flex-none text-right text-label text-ink-secondary">{i.statusName}</span>
                </div>
              ))}
            </Section>

            {/* 일정 */}
            <Section title="오늘 일정" items={home.schedule} error={sectionError(home, 'schedule')}>
              {(items) => items.map((s) => (
                <div key={s.id} className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2">
                  <span className="w-16 flex-none font-mono text-mono-sm text-ink-secondary">
                    {new Date(s.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-body text-foreground">{s.title}</span>
                </div>
              ))}
            </Section>

            {/* 스프린트 */}
            {home.sprint ? (
              <div className="rounded-lg border border-border bg-card p-4">
                <div className="flex items-baseline gap-2">
                  <h2 className="m-0 text-heading-sm text-foreground">{home.sprint.name}</h2>
                  <span className="text-label text-ink-muted">{home.sprint.endsOn} 마감</span>
                  <span className="ml-auto text-label font-medium text-ink-secondary">{home.sprint.daysLeft}일 남음</span>
                </div>
                {/* 서버가 주는 두 수(예정·완료)의 비율만 그린다 — 추이 그래프가 아니다 */}
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-inset">
                  <div
                    className="h-full rounded-full bg-success"
                    style={{ width: `${Math.min(100, Math.round((home.sprint.sizeDone / Math.max(1, home.sprint.sizeCommitted)) * 100))}%` }}
                  />
                </div>
                <p className="m-0 mt-2 text-label text-ink-secondary">
                  완료 <span className="font-mono text-foreground">{home.sprint.sizeDone}</span>
                  {' / 예정 '}
                  <span className="font-mono text-foreground">{home.sprint.sizeCommitted}</span>
                </p>
              </div>
            ) : (
              <div className="rounded-lg border border-border bg-card p-4">
                <p className="m-0 text-body-sm text-ink-muted">활성 스프린트가 없습니다.</p>
              </div>
            )}
          </>
        )}

        {!loading && home && home.waiting?.length === 0 && home.myIssues?.length === 0 && (
          <p className="text-center text-sm text-muted-foreground">오늘 처리할 것이 없습니다.</p>
        )}
      </div>
    </div>
  )
}

function Section<T>({ title, items, error, children }: {
  title: string
  items: T[] | null
  error?: { message: string }
  children: (items: T[]) => React.ReactNode
}) {
  return (
    <section className="space-y-2">
      {/* 섹션은 서로 독립이다 — 하나가 죽어도 나머지는 온다(서버가 section별 오류를 따로 준다) */}
      <SectionHeading count={items ? String(items.length) : undefined}>{title}</SectionHeading>
      {error ? (
        <p className="rounded-md bg-danger-surface px-3 py-2 text-body-sm text-danger">{error.message}</p>
      ) : !items || items.length === 0 ? (
        <p className="px-1 text-body-sm text-ink-muted">없음</p>
      ) : (
        <div className="space-y-1.5">{children(items)}</div>
      )}
    </section>
  )
}

/**
 * 대기 항목 종류 배지 — 서버 `waiting[].kind` 5종을 그대로 받는다.
 * (`schema.prisma`: promotion · change · question · run_done · mention)
 *
 * 다섯 줄이 전부 같은 모양이면 무엇이 나를 기다리는지 제목을 다 읽어야 안다.
 * 색만으로는 구분하지 않는다 — 라벨이 항상 함께 간다.
 */
const KIND_STYLE: Record<string, { label: string; cls: string }> = {
  promotion: { label: '승격', cls: 'bg-doc-team-surface text-doc-team' },
  change: { label: '변경', cls: 'bg-warning-surface text-warning' },
  question: { label: '질문', cls: 'bg-ai-surface text-ai' },
  run_done: { label: '완료', cls: 'bg-success-surface text-success' },
  mention: { label: '언급', cls: 'bg-inset text-ink-secondary' },
}

function WaitingKindBadge({ kind }: { kind: string }) {
  const s = KIND_STYLE[kind] ?? { label: kind, cls: 'bg-inset text-ink-muted' }
  return (
    <span className={cn('mt-0.5 w-10 flex-none rounded-sm px-1.5 py-0.5 text-center text-label font-medium', s.cls)}>
      {s.label}
    </span>
  )
}

function sectionError(home: HomeResponse, section: string): { message: string } | undefined {
  return home.errors.find((e) => e.section === section)
}
