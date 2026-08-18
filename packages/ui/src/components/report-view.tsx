import { useMemo } from 'react'
import type {
  BurndownPoint,
  CumulativeFlowPoint,
  ReportType,
  VelocityEntry,
  WorkflowState,
} from '@waggle/contracts'
import { cn } from '@/lib/cn'
import { color } from '@/lib/tokens'
import { CATEGORY_TONE } from '@/lib/work-item-meta'

/**
 * FR-33: 리포트 차트 컴포넌트.
 *
 * 간단한 SVG 기반 막대/선형 차트 — 외부 차트 라이브러리 의존성 없이
 * 토큰 색상을 쓴다. 번다운은 선형, 벨로시티는 막대, 누적 흐름도는 영역 차트.
 */

const W = 600
const H = 240
const PAD = 36

/** 번다운 차트 — 남은 포인트의 시계열. */
export function BurndownChart({ data }: { data: BurndownPoint[] }) {
  const { path, maxPoints, ticks } = useMemo(() => {
    if (data.length === 0) return { path: '', maxPoints: 0, ticks: [] as number[] }
    const maxVal = Math.max(...data.map((d) => d.totalPoints), 1)
    const xStep = data.length > 1 ? (W - PAD * 2) / (data.length - 1) : 0
    const yScale = (v: number) => H - PAD - (v / maxVal) * (H - PAD * 2)
    const pts = data.map((d, i) => [PAD + i * xStep, yScale(d.remainingPoints)] as const)
    const p = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x},${y}`).join(' ')
    const t = [0, Math.round(maxVal / 2), maxVal]
    return { path: p, maxPoints: maxVal, ticks: t }
  }, [data])

  if (data.length === 0) {
    return <EmptyReport label="번다운 데이터가 없습니다. 스프린트를 시작하면 표시됩니다." />
  }

  return (
    <ChartFrame>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="번다운 차트">
        {/* Y축 눈금 */}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD} y1={H - PAD - (t / maxPoints) * (H - PAD * 2)} x2={W - PAD} y2={H - PAD - (t / maxPoints) * (H - PAD * 2)} stroke={color('--w-border-line')} strokeWidth={1} strokeDasharray="2 4" />
            <text x={4} y={H - PAD - (t / maxPoints) * (H - PAD * 2) + 4} fontSize={11} fill={color('--w-text-ink-muted')}>{t}</text>
          </g>
        ))}
        {/* 이상선 */}
        <path d={path} fill="none" stroke={color('--w-border-line')} strokeWidth={1} strokeDasharray="4 4" />
        {/* 실제 라인 */}
        <path d={path} fill="none" stroke={color('--w-accent')} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      </svg>
    </ChartFrame>
  )
}

/** 벨로시티 차트 — 스프린트별 완료 포인트 막대. */
export function VelocityChart({ data }: { data: VelocityEntry[] }) {
  if (data.length === 0) {
    return <EmptyReport label="벨로시티 데이터가 없습니다. 완료된 스프린트가 있으면 표시됩니다." />
  }

  const maxVal = Math.max(...data.map((d) => Math.max(d.committedPoints, d.completedPoints)), 1)
  const barWidth = Math.min(40, (W - PAD * 2) / data.length / 2.5)
  const gap = (W - PAD * 2 - barWidth * 2 * data.length) / Math.max(data.length - 1, 1)
  const yScale = (v: number) => H - PAD - (v / maxVal) * (H - PAD * 2)

  return (
    <ChartFrame>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="벨로시티 차트">
        {data.map((entry, i) => {
          const x = PAD + i * (barWidth * 2 + gap)
          const committedH = (entry.committedPoints / maxVal) * (H - PAD * 2)
          const completedH = (entry.completedPoints / maxVal) * (H - PAD * 2)
          return (
            <g key={entry.sprintId}>
              {/* 계획 막대 */}
              <rect
                x={x}
                y={yScale(entry.committedPoints)}
                width={barWidth}
                height={Math.max(committedH, 1)}
                fill={color('--w-border-line-strong')}
                rx={2}
              />
              {/* 완료 막대 */}
              <rect
                x={x + barWidth}
                y={yScale(entry.completedPoints)}
                width={barWidth}
                height={Math.max(completedH, 1)}
                fill={color('--w-accent')}
                rx={2}
              />
              <text x={x + barWidth} y={H - PAD + 14} fontSize={10} fill={color('--w-text-ink-muted')} textAnchor="middle">
                {entry.sprintName.length > 8 ? entry.sprintName.slice(0, 7) + '…' : entry.sprintName}
              </text>
            </g>
          )
        })}
        {/* 범례 */}
        <g transform={`translate(${W - PAD - 100}, ${PAD})`}>
          <rect x={0} y={0} width={10} height={10} fill={color('--w-border-line-strong')} rx={2} />
          <text x={14} y={9} fontSize={11} fill={color('--w-text-ink-muted')}>계획</text>
          <rect x={50} y={0} width={10} height={10} fill={color('--w-accent')} rx={2} />
          <text x={64} y={9} fontSize={11} fill={color('--w-text-ink-muted')}>완료</text>
        </g>
      </svg>
    </ChartFrame>
  )
}

/** 누적 흐름도 — 상태별 누적 항목 수의 시계열. */
export function CumulativeFlowChart({
  data,
  states,
}: {
  data: CumulativeFlowPoint[]
  /** 프로젝트 워크플로 상태 — 레이어와 순서가 여기서 온다(FR-30). */
  states: readonly WorkflowState[]
}) {
  const layerDefs = useMemo(() => {
    if (data.length === 0) return null
    const total = (d: CumulativeFlowPoint) =>
      states.reduce((sum, st) => sum + (d.counts[st.id] ?? 0), 0)
    const maxVal = Math.max(...data.map(total), 1)
    const yScale = (v: number) => H - PAD - (v / maxVal) * (H - PAD * 2)
    const xStep = data.length > 1 ? (W - PAD * 2) / (data.length - 1) : 0

    // 완료가 아래에 깔리도록 뒤집는다 — 번다운과 시선 방향을 맞춘다.
    const layers = [...states]
      .sort((a, b) => b.order - a.order)
      .map((st) => ({ key: st.id, color: CATEGORY_TONE[st.category], label: st.name }))

    // 각 레이어는 누적 — 위에서 아래로 쌓는다
    const stacked = data.map((d, i) => {
      const acc: Record<string, number> = {}
      let running = 0
      for (const layer of layers) {
        running += d.counts[layer.key] ?? 0
        acc[layer.key] = running
      }
      return { x: PAD + i * xStep, acc }
    })
    return { stacked, layers, yScale, xStep, maxVal }
  }, [data, states])

  if (data.length === 0) {
    return <EmptyReport label="누적 흐름 데이터가 없습니다." />
  }
  if (!layerDefs) return null
  const { stacked, layers, yScale } = layerDefs

  // 각 레이어의 위쪽/아래쪽 라인을 만들어 영역을 채운다
  const layerPaths = layers.map((layer) => {
    const topLine = stacked
      .map((s, i) => `${i === 0 ? 'M' : 'L'}${s.x},${yScale(s.acc[layer.key as keyof typeof s.acc])}`)
      .join(' ')
    const bottomLine = stacked
      .slice()
      .reverse()
      .map((s) => `L${s.x},${yScale(s.acc[layer.key as keyof typeof s.acc])}`)
      .join(' ')
    return { ...layer, path: `${topLine} ${bottomLine} Z` }
  })

  return (
    <ChartFrame>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="누적 흐름도">
        {layerPaths.map((lp) => (
          <path key={lp.key} d={lp.path} fill={color(lp.color)} opacity={0.7} stroke="none" />
        ))}
        {/* 범례 */}
        <g transform={`translate(${W - PAD - 70}, ${PAD})`}>
          {layers.map((l, i) => (
            <g key={l.key} transform={`translate(0, ${i * 14})`}>
              <rect x={0} y={0} width={10} height={10} fill={color(l.color)} rx={2} />
              <text x={14} y={9} fontSize={11} fill={color('--w-text-ink-muted')}>{l.label}</text>
            </g>
          ))}
        </g>
      </svg>
    </ChartFrame>
  )
}

/** 리포트 타입별 차트를 선택해 렌더링. */
export function ReportView({
  type,
  burndown,
  velocity,
  cumulativeFlow,
  states,
}: {
  type: ReportType
  burndown: BurndownPoint[]
  velocity: VelocityEntry[]
  cumulativeFlow: CumulativeFlowPoint[]
  /** 누적 흐름도의 레이어 = 프로젝트 워크플로 상태(FR-30). */
  states: readonly WorkflowState[]
}) {
  if (type === 'burndown') return <BurndownChart data={burndown} />
  if (type === 'velocity') return <VelocityChart data={velocity} />
  return <CumulativeFlowChart data={cumulativeFlow} states={states} />
}

function ChartFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-line bg-panel p-4">
      {children}
    </div>
  )
}

function EmptyReport({ label }: { label: string }) {
  return (
    <div className={cn('rounded-lg border border-line bg-panel p-8 text-center')}>
      <p className="m-0 text-body-sm text-ink-muted">{label}</p>
    </div>
  )
}
