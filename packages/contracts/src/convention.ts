import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'

/**
 * 팀 컨벤션 — 화면 `project-settings` «팀 컨벤션» 탭 · `my-settings` «컨벤션 후보» · `code-session` 정보 판 (R-144).
 *
 * **컨벤션**은 이 프로젝트의 코딩 세션이 늘 따르는 한 줄 규칙이다. 팀장·관리자가 직접 적거나,
 * 팀원이 여러 세션에서 되풀이한 정정이 **후보**가 되어 올라온 것을 받아들여 생긴다.
 *
 * 후보는 두 단계를 지난다 — 세션은 개인 소유라(A-10) 세션에서 한 말이 주인 모르게 팀장에게 가지 않는다:
 *
 *   suggested  주인에게만 보인다 («같은 말을 세션 N개에서 했습니다»)
 *   proposed   주인이 문장을 다듬어 팀에 제안했다 — 팀장·관리자가 본다
 *   accepted   팀 컨벤션이 됐다 / declined 팀장이 받지 않았다 / dismissed 주인이 넘겼다
 */

/** 컨벤션 한 줄 — 매 턴 맥락에 실리므로 짧아야 한다. */
export const ConventionRule = z.string().trim().min(1).max(300)

/** 프로젝트 하나가 가질 수 있는 컨벤션 수 — 넘으면 AI 가 다 지키지 못하고, 맥락만 먹는다. */
export const MAX_CONVENTIONS = 50

/**
 * 어디서 왔나.
 *
 * `manual` 팀장·관리자가 직접 적었다 · `correction` 되풀이한 정정에서 올라왔다.
 * `doc` · `codebase` 는 처음 설계의 자리다(팀 문서 · 코드 관찰에서 뽑기) — 지금은 만들지 않는다.
 */
export const ConventionSource = z.enum(['manual', 'correction', 'doc', 'codebase'])
export type ConventionSource = z.infer<typeof ConventionSource>

const Person = z.object({ id: Ulid, name: z.string() }).strict()

export const ConventionView = z
  .object({
    id: Ulid,
    rule: z.string(),
    source: ConventionSource,
    /** 적은(받아들인) 사람 — 계정이 지워졌으면 `null` */
    createdBy: Person.nullable(),
    createdAt: IsoDateTime,
  })
  .strict()
export type ConventionView = z.infer<typeof ConventionView>

export const ConventionCandidateState = z.enum(['suggested', 'proposed', 'accepted', 'declined', 'dismissed'])
export type ConventionCandidateState = z.infer<typeof ConventionCandidateState>

/** 후보의 근거 — 그 말을 한 세션과 그 말. **주인에게만 내려간다.** */
export const CandidateEvidence = z
  .object({
    sessionId: Ulid,
    sessionTitle: z.string(),
    text: z.string(),
    at: IsoDateTime,
  })
  .strict()
export type CandidateEvidence = z.infer<typeof CandidateEvidence>

/** 내 후보 — `GET /api/me/convention-candidates` */
export const MyConventionCandidate = z
  .object({
    id: Ulid,
    /** 제안할 문장 — 처음에는 가장 최근에 한 말 그대로다. 주인이 다듬는다 */
    rule: z.string(),
    state: ConventionCandidateState,
    /** 이 말을 한 서로 다른 세션 수 */
    sessions: z.number().int().min(1),
    evidence: z.array(CandidateEvidence),
    createdAt: IsoDateTime,
    proposedAt: IsoDateTime.nullable(),
  })
  .strict()
export type MyConventionCandidate = z.infer<typeof MyConventionCandidate>

/** 팀에 제안된 후보 — 팀장·관리자가 본다. **세션도 그 말도 싣지 않는다** — 주인이 다듬은 문장과 횟수뿐이다. */
export const ProposedConvention = z
  .object({
    id: Ulid,
    rule: z.string(),
    sessions: z.number().int().min(1),
    proposedBy: Person.nullable(),
    proposedAt: IsoDateTime,
  })
  .strict()
export type ProposedConvention = z.infer<typeof ProposedConvention>

/** `GET /api/projects/:projectId/conventions` — 컨벤션은 누구나, 후보는 팀장·관리자만(팀원에게는 빈 목록). */
export const ProjectConventions = z
  .object({
    rules: z.array(ConventionView),
    candidates: z.array(ProposedConvention),
    canEdit: z.boolean(),
  })
  .strict()
export type ProjectConventions = z.infer<typeof ProjectConventions>

/** 컨벤션 적기 · 고치기 · 후보 제안 */
export const ConventionInput = z.object({ rule: ConventionRule }).strict()
export type ConventionInput = z.infer<typeof ConventionInput>

/** 후보 받아들이기 — 문장을 고쳐서 받을 수 있다(안 주면 제안된 그대로). */
export const ConventionAccept = z.object({ rule: ConventionRule.optional() }).strict()
export type ConventionAccept = z.infer<typeof ConventionAccept>
