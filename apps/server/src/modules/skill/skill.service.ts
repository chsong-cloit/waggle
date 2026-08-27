import { Injectable, NotFoundException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'

/**
 * 스킬 서비스 — T-73~T-74(R-59~R-62).
 *
 * CRUD · 검사(줄 지목) · 시험(저장 안 함) · 배포(관리자만).
 * 스킬은 AI 실행 렀을 경유한다 (AD-4).
 */
@Injectable()
export class SkillService {
  constructor(private readonly prisma: PrismaService) {}

  /** `GET /api/skills` — 목록 */
  async list(userId: string) {
    const skills = await this.prisma.skill.findMany({
      where: { OR: [{ ownerId: userId }, { published: true }] },
      select: {
        id: true, name: true, descript: true, published: true,
        ownerId: true, currentVersionId: true, createdAt: true,
      },
    })
    return skills
  }

  /** `POST /api/skills` — 생성 */
  async create(userId: string, body: { name: string; descript?: string }) {
    const skill = await this.prisma.skill.create({
      data: {
        id: ulid(),
        ownerId: userId,
        name: body.name,
        descript: body.descript ?? '',
      },
    })
    return { id: skill.id, name: skill.name, descript: skill.descript }
  }

  /** `GET /api/skills/:id` — 상세 (현재 버전 포함) */
  async get(id: string) {
    const skill = await this.prisma.skill.findUnique({
      where: { id },
      include: {
        versions: { orderBy: { seq: 'desc' }, take: 1 },
      },
    })
    if (!skill) throw new NotFoundException({ code: 'target_gone', message: '스킬을 찾을 수 없습니다.' })
    return {
      ...skill,
      currentSteps: skill.versions[0]?.steps ?? [],
      currentVersionId: skill.versions[0]?.id ?? null,
    }
  }

  /** `PATCH /api/skills/:id` — 수정 */
  async update(id: string, userId: string, body: { name?: string; descript?: string }) {
    const skill = await this.prisma.skill.findUnique({ where: { id } })
    if (!skill) throw new NotFoundException({ code: 'target_gone', message: '스킬을 찾을 수 없습니다.' })
    if (skill.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 수정할 수 있습니다.' })

    const data: any = {}
    if (body.name !== undefined) data.name = body.name
    if (body.descript !== undefined) data.descript = body.descript
    return this.prisma.skill.update({ where: { id }, data, select: { id: true, name: true, descript: true } })
  }

  /** `POST /api/skills/:id/versions` — 새 버전 등록 */
  async addVersion(id: string, userId: string, steps: Array<{ title: string; inputs: unknown; grounds: unknown; ask: string; check: string }>) {
    const skill = await this.prisma.skill.findUnique({ where: { id } })
    if (!skill) throw new NotFoundException({ code: 'target_gone', message: '스킬을 찾을 수 없습니다.' })
    if (skill.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 버전을 등록할 수 있습니다.' })

    const seq = (await this.prisma.skillVersion.count({ where: { skillId: id } })) + 1
    const version = await this.prisma.skillVersion.create({
      data: { id: ulid(), skillId: id, seq, steps: steps as any },
    })

    await this.prisma.skill.update({ where: { id }, data: { currentVersionId: version.id } })
    return { id: version.id, seq: version.seq }
  }

  /** `POST /api/skills/:id/test` — 시험 (저장 안 함, dry-run) */
  async test(id: string, _userId: string, _inputs: Record<string, unknown>) {
    const skill = await this.prisma.skill.findUnique({
      where: { id },
      include: { versions: { orderBy: { seq: 'desc' }, take: 1 } },
    })
    if (!skill) throw new NotFoundException({ code: 'target_gone', message: '스킬을 찾을 수 없습니다.' })

    // 시험은 저장 안 함 — 단순 검증만
    const steps = (skill.versions[0]?.steps as any[]) ?? []
    return {
      dryRun: true,
      stepCount: steps.length,
      steps: steps.map((s, i) => ({ seq: i + 1, title: s.title, ask: s.ask, check: s.check })),
    }
  }

  /** `POST /api/skills/:id/publish` — 배포 (관리자만) */
  async publish(id: string, userId: string, userRole: string) {
    if (userRole !== 'admin') throw new ForbiddenException({ code: 'forbidden', message: '관리자만 배포할 수 있습니다.' })

    const skill = await this.prisma.skill.findUnique({ where: { id } })
    if (!skill) throw new NotFoundException({ code: 'target_gone', message: '스킬을 찾을 수 없습니다.' })
    if (!skill.currentVersionId) throw new UnprocessableEntityException({ code: 'no_version', message: '배포할 버전이 없습니다.' })

    return this.prisma.skill.update({
      where: { id },
      data: { published: true, publishedBy: userId },
      select: { id: true, name: true, published: true },
    })
  }

  /**
   * `DELETE /api/skills/:id/publish` — 배포 내리기.
   *
   * 내려도 **이미 돈 실행은 그대로 남는다** — 실행 이력이 가리키는 스킬 버전은
   * 사라지지 않는다. 내리는 것은 «앞으로 못 쓴다»이지 «없던 일»이 아니다.
   */
  async unpublish(id: string, userRole: string) {
    if (userRole !== 'admin') throw new ForbiddenException({ code: 'forbidden', message: '관리자만 내릴 수 있습니다.' })
    const skill = await this.prisma.skill.findUnique({ where: { id } })
    if (!skill) throw new NotFoundException({ code: 'target_gone', message: '스킬을 찾을 수 없습니다.' })
    return this.prisma.skill.update({
      where: { id },
      data: { published: false },
      select: { id: true, name: true, published: true },
    })
  }

  /** 사용자 역할 조회 */
  async getUserRole(userId: string) {
    return this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true } })
  }

  /** `DELETE /api/skills/:id` — 삭제 (소유자만, 배포 중 불가) */
  async remove(id: string, userId: string) {
    const skill = await this.prisma.skill.findUnique({ where: { id } })
    if (!skill) throw new NotFoundException({ code: 'target_gone', message: '스킬을 찾을 수 없습니다.' })
    if (skill.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 삭제할 수 있습니다.' })
    if (skill.published) throw new UnprocessableEntityException({ code: 'published', message: '배포된 스킬은 삭제할 수 없습니다.' })

    await this.prisma.skill.delete({ where: { id } })
    return { id }
  }

  // ===== P6: 스킬 추가 라우트 =====

  /** `POST /api/skills/:id/run` — 스킬 실행 (세션 내) */
  async run(id: string, userId: string, sessionId: string, inputs: Record<string, unknown>) {
    const skill = await this.prisma.skill.findUnique({ where: { id }, include: { versions: { orderBy: { seq: 'desc' }, take: 1 } } })
    if (!skill) throw new NotFoundException({ code: 'target_gone', message: '스킬을 찾을 수 없습니다.' })
    if (!skill.versions || skill.versions.length === 0) throw new UnprocessableEntityException({ code: 'no_version', message: '배포된 버전이 없습니다.' })

    const version = skill.versions[0]
    const runs = new RunService(this.prisma)
    const runId = await runs.createRun({
      kind: 'skill_run',
      originKind: 'skill',
      originId: id,
      actorId: userId,
      input: { skillId: id, sessionId, versionSeq: version.seq, inputs, steps: version.steps } as any,
    })

    // 스킬 스텝 실행 — 각 단계를 RunStep으로 기록
    const steps = version.steps as any[]
    for (let i = 0; i < steps.length; i++) {
      await this.prisma.runStep.create({
        data: { id: ulid(), runId, seq: i, kind: steps[i].ask ? 'ask' : 'step', label: steps[i].title ?? `단계 ${i+1}`, state: 'queued' },
      })
    }

    return { skillId: id, sessionId, version: version.seq, runId, status: 'started' }
  }

  /** `POST /api/skills/:id/validate` — 검사 (줄 지목) */
  async validate(id: string) {
    const skill = await this.prisma.skill.findUnique({ where: { id }, include: { versions: { orderBy: { seq: 'desc' }, take: 1 } } })
    if (!skill) throw new NotFoundException({ code: 'target_gone', message: '스킬을 찾을 수 없습니다.' })
    if (!skill.versions || skill.versions.length === 0) throw new UnprocessableEntityException({ code: 'no_version', message: '배포된 버전이 없습니다.' })

    // 단계 형식 검사.
    // **«형식이 올바르지 않습니다»로 끝내지 않는다** — 어느 줄이 왜 틀렸는지,
    // 그대로 두면 무엇이 벌어지는지까지 말한다(시안 Skill3). 그래야 고칠 수 있다.
    const errors: Array<{ line: number; message: string; why: string }> = []
    const steps = skill.versions[0].steps as any[]
    steps.forEach((step, i) => {
      const line = i + 1
      if (!step.title) {
        errors.push({
          line,
          message: `${line}단계 — 제목이 없습니다.`,
          why: '실행 이력에서 어느 단계가 돌았는지 가리킬 이름이 없습니다.',
        })
      }
      if (isEmpty(step.grounds)) {
        errors.push({
          line,
          message: `${line}단계 — 근거 선언이 비어 있습니다.`,
          why: '근거 없는 단계는 «근거 없음»만 반환하게 됩니다.',
        })
      }
      if (!step.check) {
        errors.push({
          line,
          message: `${line}단계 — 검사 규칙이 없습니다.`,
          why: '산출물이 형식을 지켰는지 판정할 방법이 없습니다.',
        })
      }
    })

    return { errors, valid: errors.length === 0, stepCount: steps.length }
  }

  /** `GET /api/skills/:id/versions/:v` — 그때의 스킬 버전 */
  async getVersion(id: string, v: number) {
    const version = await this.prisma.skillVersion.findFirst({
      where: { skillId: id, seq: v },
    })
    if (!version) throw new NotFoundException({ code: 'target_gone', message: '버전을 찾을 수 없습니다.' })
    return version
  }

  /** `POST /api/skills/draft-from-artifacts` — 산출물 → 공통 구조 추출 → 단계 초안 */
  async draftFromArtifacts(artifactIds: string[], userId: string) {
    const artifacts = await this.prisma.artifact.findMany({
      where: { id: { in: artifactIds } },
      select: { id: true, kind: true, payload: true, grounds: true },
    })

    if (artifacts.length === 0) return { draft: { steps: [] }, artifactCount: 0 }

    const runs = new RunService(this.prisma)
    const runId = await runs.createRun({ kind: 'skill_draft', originKind: 'skill', originId: artifactIds.join(','), actorId: userId, input: { artifactIds } as any })

    // 산출물 요약을 LLM에 제공 → 단계 구조 추출
    const artifactSummary = artifacts.map((a, i) => `산출물 ${i+1} (${a.kind}): ${JSON.stringify(a.payload).slice(0, 200)}`).join('\\n')
    const grounds = artifacts.map((a) => ({ kind: 'artifact', refId: a.id, quote: a.kind }))

    try {
      const text = await runs.callLlm(
        userId,
        `다음 산출물들에서 공통 작업 구조를 추출해 단계별 스킬 초안을 작성하세요. 출력: {"steps":[{"title":"","inputs":{},"grounds":[],"ask":"","check":""}]}\n\n${artifactSummary}`,
        '당신은 스킬 설계자입니다. 산출물에서 반복 가능한 작업 단계를 추출하세요.'
      )
      const draft = JSON.parse(text)
      await runs.createArtifact(runId, 'skill_draft', draft as any, grounds)
      await runs.completeRun(runId)
      return { runId, draft, artifactCount: artifacts.length }
    } catch {
      await runs.failRun(runId, 'llm_error')
      // 폴백 — 단순 매핑
      const steps = artifacts.map((a, i) => ({
        title: `단계 ${i + 1}`,
        inputs: {},
        grounds: (a.grounds as any[])?.map((g) => ({ kind: g.kind, refId: g.refId })) ?? [],
        ask: '',
        check: '',
      }))
      return { runId, draft: { steps }, artifactCount: artifacts.length }
    }
  }

}

/**
 * «선언하지 않았다»의 판정.
 * `{}` 와 `[]` 는 값이 아니라 **빈 자리**다 — 이것을 통과시키면 근거 없는 단계가
 * 검사를 통과하고, 결과는 «근거 없음»만 반환한다.
 */
function isEmpty(v: unknown): boolean {
  if (v === null || v === undefined || v === '') return true
  if (Array.isArray(v)) return v.length === 0
  if (typeof v === 'object') return Object.keys(v as Record<string, unknown>).length === 0
  return false
}
