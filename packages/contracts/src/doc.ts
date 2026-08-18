import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'

/**
 * 문서 모델 (AD-8).
 *
 * - 콘텐츠는 **Markdown + YAML frontmatter** 다(독점 리치텍스트 포맷 금지).
 * - 상태는 `draft → in_review → team` 이고 **팀 문서 도달은 컨텍스트 계약(승인) 경유만** 가능하다.
 * - 승인된 팀 문서 버전은 **불변 content-addressed 스냅샷**이다 — 수정은 새 초안 → 재승인 → 새 스냅샷.
 * - 초안·검토 중 단계의 변경도 리비전으로 append 되어 이력·되돌리기를 지원한다(FR-1).
 * - **스킬도 이 모델의 문서다**(AD-17) — 별도 저장·배포·권한 체계를 만들지 않는다.
 */
export const DocKind = z.enum(['doc', 'skill'])
export type DocKind = z.infer<typeof DocKind>

/** `personal` 은 소유자 스코프다 — 승격 승인 전 타인 노출 금지. */
export const DocVisibility = z.enum(['team', 'personal'])
export type DocVisibility = z.infer<typeof DocVisibility>

/** UX 의 doc-status-badge 4종과 1:1. `team` 만 배포 계층이 소비한다. */
export const DocStatus = z.enum(['draft', 'in_review', 'team'])
export type DocStatus = z.infer<typeof DocStatus>

export const Doc = z.object({
  id: Ulid,
  projectId: Ulid,
  /**
   * 소속 에픽 — 에픽 단위 컨텍스트의 묶음 축이다(null 이면 프로젝트 전체 문서).
   *
   * 팀 문서라도 관련 에픽이 있으면 그 에픽의 코딩·작업실에서 먼저 근거로 잡힌다.
   * 가시성(`visibility`)과 직교한다 — 에픽 스코프는 **묶음**이지 권한이 아니다.
   */
  epicId: Ulid.nullable(),
  kind: DocKind,
  visibility: DocVisibility,
  status: DocStatus,
  title: z.string().min(1).max(200),
  ownerId: z.string().min(1),
  ownerName: z.string().min(1),
  /** 최신 리비전(초안 포함). */
  headRevision: z.number().int().positive(),
  /** 마지막으로 **승인된** 리비전. 배포 계층이 소비하는 것은 오직 이것이다. */
  approvedRevision: z.number().int().positive().nullable(),
  /** 스킬 실행 산출물인 경우 런 ID — provenance-chip이 실행 출처를 표시한다(AD-17). */
  originRunId: Ulid.nullable(),
  /** 스킬 실행 산출물인 경우 스킬 스냅샷 해시. */
  originSkillHash: z.string().nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
})
export type Doc = z.infer<typeof Doc>

export const DocVersion = z.object({
  id: Ulid,
  docId: Ulid,
  revision: z.number().int().positive(),
  /** Markdown 본문. frontmatter 는 별도 필드로 파싱해 둔다. */
  content: z.string(),
  frontmatter: z.record(z.string(), z.unknown()).default({}),
  /** content-addressed 식별자 — 정체성은 서수가 아니라 이 해시다(AD-17). */
  contentHash: z.string().regex(/^[0-9a-f]{64}$/, 'sha256 hex 여야 합니다'),
  authorId: z.string().min(1),
  authorName: z.string().min(1),
  createdAt: IsoDateTime,
  /** 승인 시각. 이 값이 있으면 불변 스냅샷이다. */
  approvedAt: IsoDateTime.nullable(),
  approvedBy: z.string().nullable(),
  /** 되돌리기로 만들어진 리비전이면 원본 리비전을 가리킨다. */
  restoredFrom: z.number().int().positive().nullable(),
})
export type DocVersion = z.infer<typeof DocVersion>

export const DocWithHead = Doc.extend({ head: DocVersion })
export type DocWithHead = z.infer<typeof DocWithHead>

/* ── 입력 ──────────────────────────────────────────────── */

export const CreateDoc = z.object({
  projectId: Ulid,
  /** 에픽에 묶어 만들 때 지정한다. 에픽이 아닌 워크 아이템 ID 는 거부된다. */
  epicId: Ulid.optional(),
  title: z.string().min(1).max(200),
  content: z.string().default(''),
  kind: DocKind.default('doc'),
  /** 개인 문서로 시작할지. 팀 문서 등급은 승인 게이트로만 도달한다. */
  visibility: DocVisibility.default('personal'),
  /** 스킬 실행 산출물인 경우 런 ID — provenance-chip이 실행 출처를 표시한다(AD-17). */
  originRunId: Ulid.optional(),
  /** 스킬 실행 산출물인 경우 스킬 스냅샷 해시 — 실행 중 재승인이 지시를 바꾸지 않는다. */
  originSkillHash: z.string().optional(),
})
export type CreateDoc = z.infer<typeof CreateDoc>

export const UpdateDoc = z.object({
  title: z.string().min(1).max(200).optional(),
  content: z.string().optional(),
  /** null 을 보내면 에픽 묶음에서 뺀다. */
  epicId: Ulid.nullable().optional(),
  /** 낙관적 잠금 — 충돌 시 409 problem+json(NFR-3). */
  baseRevision: z.number().int().positive(),
})
export type UpdateDoc = z.infer<typeof UpdateDoc>

export const RequestPromotion = z.object({
  /** 승격 대상 리비전. 생략하면 head. */
  revision: z.number().int().positive().optional(),
  reviewerId: z.string().min(1).optional(),
  note: z.string().max(1000).optional(),
}).default({})
export type RequestPromotion = z.infer<typeof RequestPromotion>

export const RestoreRevision = z.object({
  /** 되돌릴 과거 리비전. 새 리비전으로 append 된다 — 이력을 지우지 않는다. */
  revision: z.number().int().positive(),
})
export type RestoreRevision = z.infer<typeof RestoreRevision>

/* ── 팀 문서 자연어 질의 (FR-24) ────────────────────────── */

export const DocQuery = z.object({
  projectId: Ulid,
  /** 질의 범위를 한 에픽으로 좁힌다. 생략하면 프로젝트 전체 승인본이 대상이다. */
  epicId: Ulid.optional(),
  question: z.string().min(2).max(500),
})
export type DocQuery = z.infer<typeof DocQuery>

/** 인용 근거. 화면은 이 배열을 **항상** 렌더한다 — 모델이 인용을 빠뜨려도 근거는 남는다. */
export const DocQuerySource = z.object({
  docId: Ulid,
  title: z.string(),
  /** 인용된 **승인 리비전** — 문서가 그 뒤 수정돼도 근거는 그 판을 가리킨다(AD-8). */
  revision: z.number().int(),
  anchor: z.string(),
  heading: z.string(),
  excerpt: z.string(),
  /** 어떤 신호로 걸렸는가. 결정적 신호만 쓴다(AD-14) — 임베딩 유사도는 없다. */
  matchedBy: z.enum(['fts', 'substring']),
})
export type DocQuerySource = z.infer<typeof DocQuerySource>

/**
 * 질의 결과 4상태.
 *
 * `answered` 외 3상태가 모두 **정상 응답**이라는 점이 핵심이다 — AI 가 없거나 근거가
 * 없을 때 화면이 오류로 무너지면, 이 기능은 AI 가용성에 묶인 기능이 된다(NFR-4).
 */
export const DocQueryState = z.enum([
  /** 근거 + AI 요약. */
  'answered',
  /** 근거는 찾았으나 AI 요약 실패 — 원문 절을 그대로 보여준다. */
  'degraded',
  /** 승인된 팀 문서에 관련 절이 없다. LLM 을 호출하지 않았다. */
  'no_evidence',
])
export type DocQueryState = z.infer<typeof DocQueryState>

export const DocQueryAnswer = z.object({
  question: z.string(),
  answer: z.string().nullable(),
  state: DocQueryState,
  notice: z.string().nullable(),
  sources: z.array(DocQuerySource),
})
export type DocQueryAnswer = z.infer<typeof DocQueryAnswer>
