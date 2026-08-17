import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'

/**
 * 프로젝트 — 워크 그래프의 최상위 단위이자 **접근 권한·노티 구독의 스코프**(FR-25).
 *
 * 소유 모듈은 `work-graph` 다(결정 D-1). `context-hub`·`calendar`·`notify` 는 `projectId` 를
 * ULID soft reference 로 들고 존재 검증은 work-graph 의 query port 로 한다 —
 * 모듈 경계를 넘는 FK 제약은 금지다(컨벤션).
 */
export const Project = z.object({
  id: Ulid,
  /** 표시용 짧은 키. 워크 아이템 표시 ID `WGL-<n>` 의 접두다. */
  key: z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/, '대문자 2~10자 키여야 합니다'),
  name: z.string().min(1).max(120),
  description: z.string().max(2000).default(''),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
})
export type Project = z.infer<typeof Project>

export const ProjectMember = z.object({
  projectId: Ulid,
  userId: z.string().min(1),
  username: z.string().min(1),
  name: z.string().min(1),
  joinedAt: IsoDateTime,
})
export type ProjectMember = z.infer<typeof ProjectMember>

export const CreateProject = Project.pick({ key: true, name: true }).extend({
  description: z.string().max(2000).optional(),
})
export type CreateProject = z.infer<typeof CreateProject>

export const ProjectWithMembers = Project.extend({
  members: z.array(ProjectMember),
})
export type ProjectWithMembers = z.infer<typeof ProjectWithMembers>

/** 구성원 추가 입력. 실제 사용자 정보는 인가 서버가 소유하므로 여기서는 참조값만 받는다. */
export const AddProjectMember = z.object({
  userId: z.string().min(1),
  username: z.string().min(1),
  name: z.string().min(1),
})
export type AddProjectMember = z.infer<typeof AddProjectMember>
