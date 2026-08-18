import { useState } from 'react'
import type { WorkItemPriority } from '@waggle/contracts'
import { Icon, icons } from '@/components/icon'
import { cn } from '@/lib/cn'
import { color, type ColorRef } from '@/lib/tokens'
import type { BoardItem } from '@/lib/use-board'
import type { Member } from '@/lib/use-members'
import {
  KIND_CLASS,
  KIND_GLYPH,
  KIND_LABEL,
  PRIORITIES,
  PRIORITY_CLASS,
  PRIORITY_GLYPH,
  PRIORITY_LABEL,
  initialOf,
} from '@/lib/work-item-meta'

/**
 * 보드 카드.
 *
 * 한 장에서 끝나는 것: 무엇인지(종류·제목·번호), 얼마나 급한지, 누가 하는지, 몇 점인지,
 * 막혀 있는지. 그 이상은 카드를 열어서 본다 — 카드가 상세를 다 담으면 열이 스크롤 지옥이 된다.
 *
 * 담당자·우선순위는 **카드에서 바로** 바꾼다. 이 둘이 보드에서 가장 자주 바뀌는 값이라
 * 매번 상세를 여닫게 하면 보드를 쓰지 않게 된다.
 */
export function BoardCard({
  item,
  statusTone,
  members,
  onOpen,
  onPatch,
  onDragStart,
  onDragEnd,
  dragging,
}: {
  item: BoardItem
  /**
   * 좌변 색띠 색 — 상태 색은 프로젝트 워크플로에서 오므로(FR-30) 카드가 스스로 알 수 없다.
   * 보드가 자기 열 정의에서 뽑아 내려준다.
   */
  statusTone: ColorRef
  members: Member[]
  onOpen: () => void
  onPatch: (input: { assigneeId?: string | null; assignee?: string | null; priority?: WorkItemPriority }) => void
  onDragStart: () => void
  onDragEnd: () => void
  dragging: boolean
}) {
  const [menu, setMenu] = useState<'none' | 'assignee' | 'priority'>('none')

  return (
    <article
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', item.id)
        onDragStart()
      }}
      onDragEnd={onDragEnd}
      className={cn(
        'group relative flex cursor-grab flex-col gap-2 overflow-hidden rounded-md border border-line bg-card px-[11px] py-2.5',
        'transition-shadow hover:border-line-strong hover:shadow-sm active:cursor-grabbing',
        dragging && 'opacity-40',
      )}
    >
      {/* 좌변 색띠 = 상태. 카드가 열 밖으로 옮겨져도 어디 있던 것인지 남는다. */}
      <span
        className="absolute inset-y-0 left-0 w-0.5"
        style={{ background: color(statusTone) }}
        aria-hidden="true"
      />

      <div className="flex items-center gap-1.5">
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-[3px] px-1.5 py-px text-[0.625rem] font-semibold',
            KIND_CLASS[item.kind],
          )}
          title={KIND_LABEL[item.kind]}
        >
          <span aria-hidden="true">{KIND_GLYPH[item.kind]}</span>
          {KIND_LABEL[item.kind]}
        </span>

        {item.blockedByIds.length > 0 && (
          <span className="inline-flex items-center gap-1 rounded-[3px] bg-danger-surface px-1.5 py-px text-[0.625rem] font-semibold text-danger">
            <Icon paths={icons.blocked} size={9} strokeWidth={3} />
            막힘
          </span>
        )}

        <span className="ml-auto font-mono text-mono-sm text-ink-muted">{item.displayId}</span>
      </div>

      <button
        type="button"
        onClick={onOpen}
        className="cursor-pointer text-left text-body-sm font-medium leading-snug text-ink hover:text-accent"
      >
        {item.title}
      </button>

      <div className="flex items-center gap-1.5">
        {/* 우선순위 — 클릭하면 그 자리에서 바뀐다. */}
        <button
          type="button"
          aria-label={`우선순위 ${PRIORITY_LABEL[item.priority]} — 바꾸기`}
          onClick={() => setMenu(menu === 'priority' ? 'none' : 'priority')}
          className={cn(
            'flex size-5 cursor-pointer items-center justify-center rounded-sm hover:bg-inset',
            PRIORITY_CLASS[item.priority],
          )}
          title={`우선순위: ${PRIORITY_LABEL[item.priority]}`}
        >
          <span aria-hidden="true" className="text-[0.8125rem] font-bold leading-none">
            {PRIORITY_GLYPH[item.priority]}
          </span>
        </button>

        {/* 담당자 — 아바타를 누르면 목록이 열린다. */}
        <button
          type="button"
          aria-label={item.assignee ? `담당 ${item.assignee} — 바꾸기` : '담당자 지정'}
          onClick={() => setMenu(menu === 'assignee' ? 'none' : 'assignee')}
          className="flex cursor-pointer items-center gap-1.5 rounded-sm px-1 py-0.5 hover:bg-inset"
        >
          <span
            className={cn(
              'flex size-5 flex-none items-center justify-center rounded-full text-[0.625rem] font-semibold',
              item.assignee ? 'bg-accent-surface text-accent-strong' : 'border border-dashed border-line-strong text-ink-muted',
            )}
            aria-hidden="true"
          >
            {initialOf(item.assignee)}
          </span>
          <span className="text-mono-sm text-ink-muted">{item.assignee ?? '미배정'}</span>
        </button>

        {item.points !== null && (
          <span className="ml-auto rounded-sm bg-inset px-[7px] py-px font-mono text-mono-sm font-medium text-ink-secondary">
            {item.points}
          </span>
        )}
        {item.proposedPoints !== null && item.points === null && (
          <span className="ml-auto rounded-sm border border-dashed border-ai-border px-[7px] py-px font-mono text-mono-sm text-ai">
            AI {item.proposedPoints}
          </span>
        )}
      </div>

      {menu === 'priority' && (
        <div className="flex flex-col gap-px rounded-md border border-line bg-panel p-1">
          {PRIORITIES.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                setMenu('none')
                if (p !== item.priority) onPatch({ priority: p })
              }}
              className={cn(
                'flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-left text-label hover:bg-card',
                p === item.priority && 'bg-card font-semibold',
              )}
            >
              <span className={cn('w-3 font-bold', PRIORITY_CLASS[p])} aria-hidden="true">
                {PRIORITY_GLYPH[p]}
              </span>
              {PRIORITY_LABEL[p]}
            </button>
          ))}
        </div>
      )}

      {menu === 'assignee' && (
        <div className="flex max-h-44 flex-col gap-px overflow-auto rounded-md border border-line bg-panel p-1">
          <button
            type="button"
            onClick={() => {
              setMenu('none')
              onPatch({ assigneeId: null, assignee: null })
            }}
            className="cursor-pointer rounded-sm px-2 py-1 text-left text-label text-ink-muted hover:bg-card"
          >
            미배정
          </button>
          {members.map((m) => (
            <button
              key={m.userId}
              type="button"
              onClick={() => {
                setMenu('none')
                onPatch({ assigneeId: m.userId, assignee: m.name })
              }}
              className={cn(
                'flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-left text-label hover:bg-card',
                m.userId === item.assigneeId && 'bg-card font-semibold',
              )}
            >
              <span
                className="flex size-4 flex-none items-center justify-center rounded-full bg-accent-surface text-[0.5625rem] font-semibold text-accent-strong"
                aria-hidden="true"
              >
                {initialOf(m.name)}
              </span>
              {m.name}
            </button>
          ))}
        </div>
      )}
    </article>
  )
}
