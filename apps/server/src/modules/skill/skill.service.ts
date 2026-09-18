import { Injectable, NotFoundException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import type { SkillImportOutcome, SkillImportRequest, SkillImportResult } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'
import { canSee } from './skill-access.js'
import { contentDigest, fileIndex, readSkillPackages } from './skill-package.js'

type ImportRequest = Required<Pick<SkillImportRequest, 'files' | 'scope' | 'onConflict' | 'dryRun'>> & { source?: string }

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
        ownerId: true, currentVersionId: true, origin: true, createdAt: true,
      },
      orderBy: { name: 'asc' },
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

  /**
   * `GET /api/skills/:id` — 상세 (현재 버전 포함)
   *
   * - **남의 개인 스킬은 없는 것이다.** 목록은 거르는데 상세는 id 만 알면 열렸다.
   * - 판 목록은 **전부** 준다. 전에는 `take: 1` 이라 화면의 「지난 버전」이 판이 둘 이상일
   *   때만 그리는데 늘 하나만 받아서, 그 자리가 한 번도 열리지 않았다.
   * - 딸린 파일은 **목록만** 준다 — 내용은 `GET :id/file` 로 한 장씩.
   */
  async get(id: string, userId: string) {
    const skill = await this.prisma.skill.findUnique({
      where: { id },
      select: {
        id: true, name: true, descript: true, published: true, publishedBy: true,
        ownerId: true, origin: true, createdAt: true,
      },
    })
    if (!canSee(skill, userId)) {
      throw new NotFoundException({ code: 'target_gone', message: '스킬을 찾을 수 없습니다.' })
    }
    const versions = await this.prisma.skillVersion.findMany({
      where: { skillId: id },
      orderBy: { seq: 'desc' },
      select: { id: true, seq: true, createdAt: true },
    })
    const latest = versions[0]
      ? await this.prisma.skillVersion.findUnique({ where: { id: versions[0].id }, select: { steps: true, body: true, files: true } })
      : null
    return {
      ...skill,
      versions,
      currentSteps: latest?.steps ?? [],
      currentBody: latest?.body ?? '',
      files: fileIndex(latest?.files),
      currentVersionId: versions[0]?.id ?? null,
    }
  }

  /**
   * «볼 수 있는가»의 단일 판정 — `get` 과 같은 규칙.
   *
   * **남의 개인 스킬은 없는 것이다.** 목록·상세는 이 규칙을 지켰는데 검사·시험·지난
   * 판은 id 만 알면 열렸다 — 지난 판은 본문과 딸린 파일까지 통째로 내줬다.
   */
  private async assertVisible(id: string, userId: string) {
    const skill = await this.prisma.skill.findUnique({
      where: { id },
      select: { id: true, ownerId: true, published: true },
    })
    if (!canSee(skill, userId)) {
      throw new NotFoundException({ code: 'target_gone', message: '스킬을 찾을 수 없습니다.' })
    }
    return skill
  }

  /** `GET /api/skills/:id/file?path=` — 딸린 파일 한 장. */
  async file(id: string, userId: string, path: string) {
    await this.assertVisible(id, userId) // 볼 수 없는 스킬이면 여기서 404
    const latest = await this.prisma.skillVersion.findFirst({
      where: { skillId: id }, orderBy: { seq: 'desc' }, select: { files: true },
    })
    const content = ((latest?.files ?? {}) as Record<string, unknown>)[path]
    if (typeof content !== 'string') throw new NotFoundException({ code: 'target_gone', message: `${path} 파일이 없습니다.` })
    return { path, content }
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

  /**
   * `POST /api/skills/:id/versions` — 새 버전 등록
   *
   * **본문과 딸린 파일은 이어받는다.** 화면의 단계 편집기는 단계만 보낸다 — 그대로
   * 새 판을 만들면, 가져온 스킬의 단계 제목 하나만 고쳐도 본문과 파일이 통째로 사라진다.
   */
  async addVersion(
    id: string,
    userId: string,
    steps: Array<{ title: string; inputs: unknown; grounds: unknown; ask: string; check: string }>,
    body?: string,
  ) {
    const skill = await this.prisma.skill.findUnique({ where: { id } })
    if (!skill) throw new NotFoundException({ code: 'target_gone', message: '스킬을 찾을 수 없습니다.' })
    if (skill.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 버전을 등록할 수 있습니다.' })

    const prev = await this.prisma.skillVersion.findFirst({
      where: { skillId: id }, orderBy: { seq: 'desc' }, select: { seq: true, body: true, files: true },
    })
    const seq = (prev?.seq ?? 0) + 1
    const version = await this.prisma.skillVersion.create({
      data: {
        id: ulid(), skillId: id, seq, steps: steps as any,
        body: typeof body === 'string' ? body : (prev?.body ?? ''),
        files: (prev?.files ?? {}) as any,
      },
    })

    await this.prisma.skill.update({ where: { id }, data: { currentVersionId: version.id } })
    return { id: version.id, seq: version.seq }
  }

  /** `POST /api/skills/:id/test` — 시험 (저장 안 함, dry-run) */
  async test(id: string, userId: string, _inputs: Record<string, unknown>) {
    await this.assertVisible(id, userId)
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

  /**
   * `POST /api/skills/:id/clone` — 복제해서 내 것으로.
   *
   * 화면이 「만들기 + 단계 저장」 두 번으로 복제하고 있었다. 단계만 옮겨서 **본문과
   * 딸린 파일이 빠진 복제본**이 생겼다 — BMAD 스킬을 복제하면 이름과 빈 단계만 남았다.
   */
  async clone(id: string, userId: string) {
    const src = await this.get(id, userId)
    const latest = await this.prisma.skillVersion.findFirst({
      where: { skillId: id }, orderBy: { seq: 'desc' }, select: { steps: true, body: true, files: true },
    })
    return this.prisma.$transaction(async (tx) => {
      const skill = await tx.skill.create({
        data: { id: ulid(), ownerId: userId, name: `${src.name} (내 것)`, descript: src.descript, origin: src.origin },
      })
      const version = await tx.skillVersion.create({
        data: {
          id: ulid(), skillId: skill.id, seq: 1,
          steps: (latest?.steps ?? []) as any, body: latest?.body ?? '', files: (latest?.files ?? {}) as any,
        },
      })
      await tx.skill.update({ where: { id: skill.id }, data: { currentVersionId: version.id } })
      return { id: skill.id, name: skill.name }
    })
  }

  /**
   * `POST /api/skills/import` — 스킬 묶음 가져오기.
   *
   * **폴더를 그대로 받는다.** `SKILL.md` 가 있는 폴더 하나가 스킬 하나이고, 그 옆의
   * 파일은 본문이 필요할 때 읽는 자료로 함께 들어온다(`skill-package.ts`).
   *
   * - `mine` — 내 것으로. 누구나.
   * - `common` — 곧바로 공통으로. **관리자만** — 배포 버튼을 누른 것과 같은 일이다.
   * - 같은 이름이 있으면 `skip` 이 기본이다. `replace` 는 새 판으로 얹고 지난 판은 남긴다.
   * - **함께 실려 온 공통 스킬은 덮지 않는다** — 부팅 때 다시 맞춰지므로 덮어도 사라진다.
   *
   * `dryRun` 이면 아무것도 쓰지 않고 무엇이 일어날지만 돌려준다 — 화면은 이걸로
   * 「가져오기」 전에 목록을 보여 준다.
   */
  async import(userId: string, role: string, req: ImportRequest): Promise<SkillImportResult> {
    if (req.scope === 'common' && role !== 'admin') {
      throw new ForbiddenException({ code: 'forbidden', message: '공통 스킬로 바로 가져오는 것은 관리자만 할 수 있습니다.' })
    }

    const { skills, problems } = readSkillPackages(req.files)
    const origin = req.source ? `가져오기: ${req.source}` : '가져오기'
    const out: SkillImportOutcome[] = []
    const seen = new Set<string>()

    for (const s of skills) {
      const base = { name: s.name, root: s.root, fileCount: Object.keys(s.files).length + 1 }
      if (seen.has(s.name)) {
        out.push({ ...base, action: 'skip', note: '같은 이름이 이 묶음에 한 번 더 있습니다.' })
        continue
      }
      seen.add(s.name)

      const there = await this.prisma.skill.findFirst({
        where: req.scope === 'common' ? { name: s.name, published: true } : { name: s.name, ownerId: userId },
        include: { versions: { orderBy: { seq: 'desc' }, take: 1 } },
      })

      let action: SkillImportOutcome['action'] = 'create'
      let note: string | undefined
      if (there) {
        const cur = there.versions[0]
        if (there.ownerId === null) {
          action = 'skip'; note = '함께 실려 온 공통 스킬과 이름이 같습니다 — 덮을 수 없습니다.'
        } else if (there.ownerId !== userId) {
          action = 'skip'; note = '다른 사람이 배포한 공통 스킬과 이름이 같습니다.'
        } else if (req.onConflict === 'skip') {
          action = 'skip'; note = '이미 있습니다.'
        } else if (
          cur
          && there.descript === s.descript
          && contentDigest({ descript: s.descript, body: cur.body, steps: cur.steps, files: (cur.files ?? {}) as Record<string, string> })
            === contentDigest({ descript: s.descript, body: s.body, steps: s.steps, files: s.files })
        ) {
          action = 'skip'; note = '내용이 같습니다.'
        } else {
          action = 'update'; note = `v${(cur?.seq ?? 0) + 1} 로 얹습니다 — 지난 판은 남습니다.`
        }
      } else if (req.scope === 'mine') {
        const common = await this.prisma.skill.count({ where: { name: s.name, published: true } })
        if (common > 0) note = `공통 스킬에 같은 이름이 있습니다 — /${s.name} 으로 부르면 내 것이 불립니다.`
      }

      if (req.dryRun || action === 'skip') {
        out.push({ ...base, action, ...(note ? { note } : {}), ...(there ? { id: there.id } : {}) })
        continue
      }

      const id = await this.prisma.$transaction(async (tx) => {
        const skillId = there?.id ?? ulid()
        if (!there) {
          await tx.skill.create({
            data: {
              id: skillId, ownerId: userId, name: s.name, descript: s.descript, origin: s.origin ?? origin,
              ...(req.scope === 'common' ? { published: true, publishedBy: userId } : {}),
            },
          })
        }
        const version = await tx.skillVersion.create({
          data: {
            id: ulid(), skillId, seq: (there?.versions[0]?.seq ?? 0) + 1,
            steps: s.steps as any, body: s.body, files: s.files,
          },
        })
        await tx.skill.update({
          where: { id: skillId },
          data: { currentVersionId: version.id, descript: s.descript },
        })
        return skillId
      })
      out.push({ ...base, action, id, ...(note ? { note } : {}) })
    }

    return { dryRun: req.dryRun, skills: out, problems }
  }

  // ===== P6: 스킬 추가 라우트 =====


  /** `POST /api/skills/:id/validate` — 검사 (줄 지목) */
  async validate(id: string, userId: string) {
    await this.assertVisible(id, userId)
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
  async getVersion(id: string, userId: string, v: number) {
    await this.assertVisible(id, userId)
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
