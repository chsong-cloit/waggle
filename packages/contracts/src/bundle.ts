import { z } from 'zod'
import { IsoDateTime, Provenance, Ulid } from './common.js'

/**
 * 컨텍스트 번들 (FR-4).
 *
 * v1 의 구성은 **결정적 신호만** 쓴다(AD-14) — 임베딩·ML 랭킹은 도입하지 않는다.
 * 그래서 모든 항목은 "어떤 신호로 뽑혔는지"를 들고 다니며 설명 가능하다.
 */
export const BundleSignal = z.enum([
  'explicit_link', // 워크 아이템이 명시적으로 링크한 문서
  'same_epic', // 같은 에픽의 완료 스토리
  'label_overlap', // 라벨·컴포넌트 중첩
  'text_search', // Postgres FTS
  'code_path', // 본문에 등장한 코드 경로 참조
  'acceptance', // 스토리 본문에서 뽑은 수용 기준
])
export type BundleSignal = z.infer<typeof BundleSignal>

export const BundleSection = z.enum(['team_doc', 'code_path', 'similar_story', 'acceptance'])
export type BundleSection = z.infer<typeof BundleSection>

/** 부적합 사유 2종 — 무관/불충분(FR-4). */
export const UnfitReason = z.enum(['irrelevant', 'insufficient'])
export type UnfitReason = z.infer<typeof UnfitReason>

export const BundleItem = z.object({
  id: Ulid,
  bundleId: Ulid,
  section: BundleSection,
  title: z.string(),
  /** 출처는 스키마 레벨 필수다 — 근거 없는 항목은 만들 수 없다. */
  provenance: Provenance,
  signal: BundleSignal,
  content: z.string(),
  unfitReason: UnfitReason.nullable(),
  unfitBy: z.string().nullable(),
  unfitAt: IsoDateTime.nullable(),
})
export type BundleItem = z.infer<typeof BundleItem>

export const Bundle = z.object({
  id: Ulid,
  projectId: Ulid,
  workItemId: Ulid,
  /** `team` 표면에는 개인 문서가 들어가지 않는다(AD-14). */
  scope: z.enum(['team', 'personal']),
  builtAt: IsoDateTime,
  items: z.array(BundleItem),
})
export type Bundle = z.infer<typeof Bundle>

export const MarkUnfit = z.object({
  reason: UnfitReason.nullable(),
})
export type MarkUnfit = z.infer<typeof MarkUnfit>

/** SM-1 의 품질 견제 지표. */
export const UnfitRate = z.object({
  total: z.number().int().min(0),
  unfit: z.number().int().min(0),
  rate: z.number().min(0).max(1),
})
export type UnfitRate = z.infer<typeof UnfitRate>

/** 내보내기 2형태 (EXPERIENCE.md context-bundle-panel). */
export const BundleExport = z.object({
  /** (a) MCP 리소스 — 연결된 클라이언트가 조회한다. */
  mcpUri: z.string(),
  /** (b) 세션 시작 스니펫 — 클립보드로 복사해 로컬 세션을 연다. */
  snippet: z.string(),
  /** 컨텍스트 서버 중단 시 쓰는 로컬 사본(AD-9 저하 경로). */
  markdown: z.string(),
})
export type BundleExport = z.infer<typeof BundleExport>
