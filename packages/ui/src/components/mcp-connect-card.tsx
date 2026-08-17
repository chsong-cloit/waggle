import { useEffect, useState } from 'react'
import { Button } from '@/components/button'
import { Icon, icons } from '@/components/icon'
import { api } from '@/lib/api'
import { oidcConfig } from '@/lib/oidc'
import { cn } from '@/lib/cn'

interface McpStatus {
  endpoint: string
  subscribedDocs: number
}

/**
 * 문서 허브 최상단의 "내 AI 연결" 카드 — FR-3의 UX 표면.
 *
 * **첫 실행 경험은 보드가 아니라 이 카드로 시작한다**(UX-DR7). AI 네이티브 보드를 전면에
 * 세운 단독 승부(Height, 2025-09 폐업)의 반례를 UX로 번역한 것이다 — 보드는 유통망의
 * 소비자이지 제품의 자기소개가 아니다.
 *
 * 3상태: 연결 전(스니펫 복사 주 버튼) → 연결됨("팀 문서 N건 구독 중") → 상시 축약.
 */
export function McpConnectCard() {
  const [status, setStatus] = useState<McpStatus | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let cancelled = false
    void api
      .get<McpStatus>('/api/mcp/status')
      .then((s) => !cancelled && setStatus(s))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const endpoint = `${oidcConfig.apiUrl}${status?.endpoint ?? '/mcp'}`
  const snippet = `claude mcp add --transport http waggle ${endpoint}`
  const connected = (status?.subscribedDocs ?? 0) > 0

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(snippet)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3.5 rounded-lg border border-line bg-panel px-4 py-3.5">
      <span
        className={cn(
          'flex size-[34px] flex-none items-center justify-center rounded-md',
          connected ? 'bg-doc-team-surface text-doc-team' : 'bg-inset text-ink-muted',
        )}
      >
        <Icon paths={icons.mcp} size={17} />
      </span>

      <div className="flex min-w-[240px] flex-col gap-0.5">
        <span className="text-body-sm font-semibold">
          {connected
            ? `내 AI에 연결하기 · 팀 문서 ${status?.subscribedDocs}건 구독 대상`
            : '내 AI — 아직 구독할 팀 문서가 없습니다'}
        </span>
        <span className="text-label text-ink-secondary">
          {/* Atlassian MCP 의 무게이트 노출이 반테제다 — 이 문장을 반복해서 보여준다. */}
          노출되는 것은 언제나 승인된 팀 문서뿐입니다.
        </span>
      </div>

      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-md bg-sunken px-2.5 py-1.5 font-mono text-mono-sm text-ink-secondary">
        {snippet}
      </code>

      <Button variant="secondary" size="sm" onClick={() => void copy()}>
        {copied ? '복사됨' : '연결 스니펫 복사'}
      </Button>
    </div>
  )
}
