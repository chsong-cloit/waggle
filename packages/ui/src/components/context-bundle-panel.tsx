import { useState } from 'react'
import type { Bundle, BundleItem, BundleSection, UnfitReason } from '@waggle/contracts'
import { Button } from '@/components/button'
import { ProvenanceChip } from '@/components/provenance-chip'
import { cn } from '@/lib/cn'
import { oidcConfig } from '@/lib/oidc'

const SECTION_LABEL: Record<BundleSection, string> = {
  team_doc: '팀 문서',
  code_path: '코드 경로',
  similar_story: '비슷한 작업',
  acceptance: '완료 조건',
}

const SIGNAL_LABEL: Record<string, string> = {
  explicit_link: '직접 연결됨',
  same_epic: '같은 에픽',
  label_overlap: '같은 라벨',
  text_search: '내용이 비슷함',
  code_path: '본문에 언급됨',
  acceptance: '설명에서 추출',
}

const UNFIT_LABEL: Record<UnfitReason, string> = {
  irrelevant: '관련 없음',
  insufficient: '정보 부족',
}

const TABS = ['터미널에 붙이기', 'MCP 주소'] as const

/**
 * 작업 상세의 우측 패널 — FR-4 참고 자료.
 *
 * - 열람은 **1회 조작**으로 끝난다.
 * - 상단 내보내기 주 버튼 1개 — 이 패널에서 앰버는 이 버튼 하나뿐이다.
 * - 내보내기 2형태: (a) AI 연결용 (b) 세션 시작 스니펫 복사.
 * - 각 항목에 provenance-chip 과 도움 안 됨 표시 토글. 부적합률은 SM-1의 품질 견제로 집계된다.
 */
export function ContextBundlePanel({
  bundle,
  onRebuild,
  onMarkUnfit,
}: {
  bundle: Bundle | null
  onRebuild: () => void
  onMarkUnfit: (itemId: string, reason: UnfitReason | null) => void
}) {
  const [tab, setTab] = useState(0)
  const [copied, setCopied] = useState(false)

  const snippet = bundle
    ? `curl -H "Authorization: Bearer $WAGGLE_TOKEN" ${oidcConfig.apiUrl}/api/work-items/${bundle.workItemId}/bundle/export.md`
    : ''
  const resource = bundle ? `waggle://bundle/${bundle.id}` : ''

  const copy = async () => {
    await navigator.clipboard.writeText(tab === 0 ? snippet : resource)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  const grouped = new Map<BundleSection, BundleItem[]>()
  for (const item of bundle?.items ?? []) {
    grouped.set(item.section, [...(grouped.get(item.section) ?? []), item])
  }

  return (
    <aside className="flex w-[376px] flex-none flex-col overflow-auto border-l border-line bg-panel">
      <div className="flex flex-col gap-3 border-b border-line px-[18px] pb-3.5 pt-[18px]">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2.5">
            <h2 className="m-0 text-heading-sm">AI에게 줄 참고 자료</h2>
            <span className="font-mono text-mono-sm text-ink-muted">
              {bundle?.items.length ?? 0}건
            </span>
          </div>
          {/*
            이 패널이 무엇인지 화면 안에서 설명한다. 이름만 바꿔서는 "이게 뭐지"가 남는다 —
            기능의 값어치가 "AI에게 회사 맥락을 매번 설명하지 않아도 된다"는 것이므로
            그 문장을 그대로 적는다.
          */}
          <p className="m-0 text-label leading-[1.5] text-ink-secondary">
            이 작업과 관련된 팀 문서·코드·비슷한 작업을 모아 뒀습니다. 복사해서 AI 대화 첫
            메시지에 붙이면 회사 상황을 처음부터 설명하지 않아도 됩니다.
          </p>
        </div>

        <Button
          variant="primary"
          size="sm"
          aria-disabled={!bundle}
          onClick={() => void copy()}
        >
          {copied ? '복사했습니다' : '복사하기'}
        </Button>

        <div
          role="tablist"
          aria-label="내보내기 형태"
          className="flex rounded-md border border-line bg-card p-[3px] text-label font-medium"
        >
          {TABS.map((label, i) => (
            <button
              key={label}
              role="tab"
              type="button"
              aria-selected={tab === i}
              onClick={() => setTab(i)}
              className={cn(
                'flex-1 cursor-pointer rounded-sm py-[5px] text-center transition-colors',
                tab === i ? 'bg-inset text-ink' : 'text-ink-muted hover:text-ink-secondary',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="overflow-auto whitespace-nowrap rounded-md bg-card px-[11px] py-2.5 font-mono text-mono-sm leading-relaxed text-ink-secondary">
          {bundle ? (tab === 0 ? snippet : resource) : '아직 자료가 없습니다'}
        </div>
      </div>

      <div className="flex flex-col gap-4 px-[18px] py-4">
        {!bundle && (
          <p className="m-0 text-body-sm text-ink-secondary">
            아직 모인 자료가 없습니다. 이 작업에 팀 문서를 연결하거나 설명에 코드 경로를 적으면
            여기에 모입니다.
          </p>
        )}

        {[...grouped.entries()].map(([section, items]) => (
          <div key={section} className="flex flex-col gap-[7px]">
            <div className="flex items-center gap-[7px]">
              <span className="text-mono-sm font-semibold uppercase tracking-[0.05em] text-ink-muted">
                {SECTION_LABEL[section]}
              </span>
              <span className="h-px flex-1 bg-line" />
            </div>

            {items.map((item) => (
              <div
                key={item.id}
                className={cn(
                  'flex flex-col gap-1.5 rounded-md border border-line bg-card px-[11px] py-2.5',
                  // 도움 안 됨 표시된 항목은 지우지 않고 흐린다 — 왜 뺐는지가 남아야 한다.
                  item.unfitReason && 'opacity-50',
                )}
              >
                <div className="text-body-sm text-ink">{item.title}</div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <ProvenanceChip label={item.provenance.ref} />
                  <span className="rounded-sm bg-inset px-1.5 py-px text-[0.625rem] text-ink-muted">
                    {SIGNAL_LABEL[item.signal] ?? item.signal}
                  </span>
                </div>
                {/* 도움 안 됨 표시는 항목 단위 토글이다 — 개인별로 집계되지 않는다(SM-1 견제). */}
                <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-1.5">
                  {item.unfitReason ? (
                    <>
                      <span className="text-mono-sm text-warning">
                        {UNFIT_LABEL[item.unfitReason]} 표시됨
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ml-auto"
                        onClick={() => onMarkUnfit(item.id, null)}
                      >
                        해제
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onMarkUnfit(item.id, 'irrelevant')}
                      >
                        관련 없음
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onMarkUnfit(item.id, 'insufficient')}
                      >
                        정보 부족
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        ))}

        <div className="flex flex-col gap-2.5 border-t border-line pt-3.5">
          <Button variant="secondary" size="sm" onClick={onRebuild}>
            자료 다시 모으기
          </Button>
          <p className="m-0 text-label leading-relaxed text-ink-muted">
            항목마다 어디서 왔는지가 붙어 있습니다. 쓸모없는 항목에 “관련 없음”을 눌러 두면
            다음에 자료를 모을 때 참고합니다.
          </p>
        </div>
      </div>
    </aside>
  )
}
