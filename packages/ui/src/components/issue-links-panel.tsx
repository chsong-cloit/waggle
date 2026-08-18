import { useState } from 'react'
import type { IssueLink, LinkType } from '@waggle/contracts'
import { Button } from '@/components/button'
import { Icon, icons } from '@/components/icon'
import { cn } from '@/lib/cn'
import { LINK_TYPE_LABEL } from '@/lib/use-issue-extension'

/**
 * FR-31: 이슈 링크 패널.
 *
 * 이 이슈가 다른 이슈와 맺는 관계(blocks·relates·duplicates·clones)를
 * 보여주고 새 링크를 추가한다. 링크의 source 가 현재 이슈인지 target 인지에
 * 따라 표시 방향이 달라진다.
 */
const LINK_TYPES: LinkType[] = ['blocks', 'relates', 'duplicates', 'clones']

export function IssueLinksPanel({
  links,
  currentItemId,
  onCreateLink,
  onRemoveLink,
}: {
  links: IssueLink[]
  currentItemId: string
  onCreateLink: (input: { targetId: string; type: LinkType }) => Promise<void>
  onRemoveLink: (linkId: string) => Promise<void>
}) {
  const [adding, setAdding] = useState(false)
  const [targetId, setTargetId] = useState('')
  const [linkType, setLinkType] = useState<LinkType>('relates')
  const [submitting, setSubmitting] = useState(false)

  const handleCreate = async () => {
    if (!targetId.trim()) return
    setSubmitting(true)
    try {
      await onCreateLink({ targetId: targetId.trim(), type: linkType })
      setTargetId('')
      setLinkType('relates')
      setAdding(false)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <Icon paths={icons.link} size={14} className="text-ink-muted" />
        <span className="text-label font-semibold text-ink-muted">이슈 링크</span>
        <span className="font-mono text-mono-sm text-ink-muted">{links.length}</span>
        <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setAdding(!adding)}>
          {adding ? '취소' : '+ 링크 추가'}
        </Button>
      </div>

      {adding && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-panel px-3 py-2.5">
          <select
            aria-label="링크 종류"
            value={linkType}
            onChange={(e) => setLinkType(e.target.value as LinkType)}
            className="cursor-pointer rounded-md border border-line bg-card px-2 py-1 text-body-sm text-ink hover:border-line-strong focus:border-accent focus:outline-none"
          >
            {LINK_TYPES.map((t) => (
              <option key={t} value={t}>
                {LINK_TYPE_LABEL[t]}
              </option>
            ))}
          </select>
          <input
            aria-label="대상 이슈 ID"
            type="text"
            value={targetId}
            placeholder="대상 이슈 번호 (예: WGL-142)"
            onChange={(e) => setTargetId(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreate()
            }}
            className="min-w-0 flex-1 rounded-md border border-line bg-card px-2 py-1 text-body-sm text-ink hover:border-line-strong focus:border-accent focus:outline-none"
          />
          <Button variant="primary" size="sm" aria-disabled={submitting || !targetId.trim()} onClick={handleCreate}>
            {submitting ? '추가 중…' : '추가'}
          </Button>
        </div>
      )}

      {links.length === 0 && !adding && (
        <p className="m-0 rounded-md border border-line bg-panel px-3.5 py-3 text-body-sm text-ink-muted">
          연결된 이슈가 없습니다. 이 이슈가 막고 있거나 관련된 이슈를 링크하세요.
        </p>
      )}

      {links.length > 0 && (
        <ul className="m-0 flex flex-col gap-px overflow-hidden rounded-md border border-line p-0">
          {links.map((link) => {
            // 링크 방향 — source 가 현재 이슈면 "→ 대상", target 가 현재 이슈면 "← 대상"
            const isSource = link.sourceId === currentItemId
            const direction = isSource ? '→' : '←'
            return (
              <li
                key={link.id}
                className="flex items-center gap-2.5 bg-panel px-3 py-2 text-body-sm hover:bg-card"
              >
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-[3px] px-1.5 py-px text-[0.625rem] font-semibold',
                    link.type === 'blocks'
                      ? 'bg-danger-surface text-danger'
                      : 'bg-inset text-ink-secondary',
                  )}
                >
                  {LINK_TYPE_LABEL[link.type]}
                </span>
                <span className="text-ink-muted" aria-hidden="true">
                  {direction}
                </span>
                <span className="font-mono text-ink-secondary">
                  {isSource ? link.targetId : link.sourceId}
                </span>
                <span className="ml-auto text-mono-sm text-ink-muted">
                  {new Date(link.createdAt).toLocaleDateString('ko-KR')}
                </span>
                <button
                  type="button"
                  aria-label="링크 삭제"
                  onClick={() => void onRemoveLink(link.id)}
                  className="cursor-pointer rounded-sm px-1.5 py-0.5 text-label text-ink-muted hover:bg-inset hover:text-danger"
                >
                  삭제
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
