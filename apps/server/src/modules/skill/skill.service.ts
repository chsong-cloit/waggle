import { Injectable, NotFoundException, ForbiddenException, UnprocessableEntityException, ConflictException } from '@nestjs/common'
import { ulid } from 'ulid'
import type { SkillDistributionRow, SkillImportOutcome, SkillImportRequest, SkillImportResult, SkillStepInput } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'
import { AuditService } from '../safety/audit.service.js'
import { canSee } from './skill-access.js'
import { contentDigest, fileIndex, importOrigin, readSkillPackages, type ParsedSkill } from './skill-package.js'
import { stepList } from './skill-steps.js'

type ImportRequest = Required<Pick<SkillImportRequest, 'files' | 'scope' | 'onConflict' | 'dryRun'>> & { source?: string }

/** 스킬 행을 읽고 쓰는 자리 — 바깥 트랜잭션 안에서도 같은 함수를 쓴다. 감사 기록도 같은 자리에 적는다. */
type SkillDb = Pick<PrismaService, 'skill' | 'skillVersion' | '$executeRaw' | 'auditEvent'>

/** 이름을 정하는 쓰기를 한 줄로 세우는 자문 잠금의 이름 칸. 다른 곳에서 같은 수를 쓰지 않는다. */
const NAME_LOCK = 72_840_118

/** 공통 스킬로 가져오는 쓰기의 열쇠 — 주인이 아니라 «공통» 자리 하나다. */
const COMMON_SCOPE = 'common'

/**
 * 가져오기 한 요청의 시간 상한. 묶음 하나는 700KB 안이지만(`SKILL_IMPORT_CHUNK_BYTES`)
 * 스킬이 수십 장이면 쓰기가 수백 번이다 — Prisma 기본 5초로는 BMAD 한 모듈이 넘친다.
 */
const IMPORT_TX = { maxWait: 15_000, timeout: 60_000 }

/**
 * 이름을 정하는 쓰기는 **자리마다 한 줄로 선다** — 「있나 보고 없으면 만든다」 사이에
 * 같은 이름이 끼어들지 못하게. 자문 잠금은 트랜잭션이 끝나면 저절로 풀린다.
 * 열쇠를 여럿 잡을 때는 늘 같은 순서로 넘긴다(교착을 막는다).
 */
async function lockNames(db: SkillDb, ...scopes: string[]): Promise<void> {
  for (const scope of scopes) await db.$executeRaw`SELECT pg_advisory_xact_lock(${NAME_LOCK}::int4, hashtext(${scope}))`
}

/**
 * **같은 주인의 스킬 이름은 하나뿐이다.**
 *
 * 둘이면 `/이름` 이 어느 쪽을 부를지 정할 수 없다(`expandSkillCommand` 는 이름 길이와
 * 주인만 본다) — 같은 이름의 내 스킬 둘 중 아무거나 불렸다. 공통 스킬과 같은 이름의 개인
 * 스킬은 된다 — 그때는 내 것이 불린다고 가져오기가 미리 말한다.
 */
async function assertNameFree(db: SkillDb, ownerId: string, name: string, exceptId?: string): Promise<void> {
  const there = await db.skill.findFirst({
    where: { ownerId, name, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  })
  if (there) throw new ConflictException({ code: 'conflict', message: `같은 이름의 스킬이 이미 있습니다 — ${name}` })
}

/**
 * 스킬 서비스 — T-73~T-74(R-59~R-62).
 *
 * CRUD · 검사(줄 지목) · 시험(저장 안 함) · 배포(관리자만).
 * 스킬은 AI 실행 렀을 경유한다 (AD-4).
 */
@Injectable()
export class SkillService {
  constructor(
    private readonly prisma: PrismaService,
    /** 배포·내리기·가져오기·새 판·삭제는 그 쓰기와 **같은 트랜잭션**에 기록한다(A-7). */
    private readonly audit: AuditService,
  ) {}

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

  /** `POST /api/skills` — 생성. 같은 이름의 내 스킬이 있으면 409. */
  async create(userId: string, body: { name: string; descript?: string }) {
    return this.prisma.$transaction(async (tx) => {
      await lockNames(tx, userId)
      await assertNameFree(tx, userId, body.name)
      const skill = await tx.skill.create({
        data: {
          id: ulid(),
          ownerId: userId,
          name: body.name,
          descript: body.descript ?? '',
        },
      })
      return { id: skill.id, name: skill.name, descript: skill.descript }
    })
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
      // 목록이 아닌 옛 판을 그대로 내주면 화면의 `steps.map` 이 터져 창이 통째로 빈다(`stepList`).
      currentSteps: stepList(latest?.steps),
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
    // 이름을 바꾸면 같은 규칙을 지난다 — 만들 때만 막으면 고쳐서 겹친다.
    if (body.name === undefined || body.name === skill.name) {
      return this.prisma.skill.update({ where: { id }, data, select: { id: true, name: true, descript: true } })
    }
    return this.prisma.$transaction(async (tx) => {
      await lockNames(tx, userId)
      await assertNameFree(tx, userId, body.name as string, id)
      return tx.skill.update({ where: { id }, data, select: { id: true, name: true, descript: true } })
    })
  }

  /**
   * `POST /api/skills/:id/versions` — 새 버전 등록
   *
   * **본문과 딸린 파일은 이어받는다.** 화면의 단계 편집기는 단계만 보낸다 — 그대로
   * 새 판을 만들면, 가져온 스킬의 단계 제목 하나만 고쳐도 본문과 파일이 통째로 사라진다.
   */
  async addVersion(id: string, userId: string, steps: SkillStepInput[], body?: string) {
    const skill = await this.prisma.skill.findUnique({ where: { id } })
    if (!skill) throw new NotFoundException({ code: 'target_gone', message: '스킬을 찾을 수 없습니다.' })
    if (skill.ownerId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '소유자만 버전을 등록할 수 있습니다.' })

    /*
      판 번호를 정하고, 판을 쓰고, «지금 판»을 옮기는 것은 **한 덩어리**다. 따로 하면
      두 번 누른 저장이 같은 번호를 집어 `(skillId, seq)` 에 걸려 500 이 나거나, 판만 쓰이고
      «지금 판»은 옛 것을 가리킨다. 열쇠는 이름과 같은 주인 열쇠다 — 가져오기의 «새 판으로
      얹기»도 같은 판 번호를 다툰다.
    */
    const version = await this.prisma.$transaction(async (tx) => {
      await lockNames(tx, userId)
      const prev = await tx.skillVersion.findFirst({
        where: { skillId: id }, orderBy: { seq: 'desc' }, select: { seq: true, body: true, files: true },
      })
      const created = await tx.skillVersion.create({
        data: {
          id: ulid(), skillId: id, seq: (prev?.seq ?? 0) + 1, steps: steps as any,
          body: typeof body === 'string' ? body : (prev?.body ?? ''),
          files: (prev?.files ?? {}) as any,
        },
      })
      await tx.skill.update({ where: { id }, data: { currentVersionId: created.id } })
      await this.audit.record({
        action: 'skill.version_added', actorKind: 'human', actorId: userId,
        targetKind: 'skill', targetId: id, skillVersionId: created.id,
        detail: { name: skill.name, seq: created.seq, steps: steps.length, bodyChanged: typeof body === 'string' },
      }, tx)
      return created
    })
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

    // 시험은 저장 안 함 — 단순 검증만. 목록이 아닌 옛 판도 읽는다(`stepList`).
    const steps = stepList(skill.versions[0]?.steps) as any[]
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

    // 전원의 `/이름` 이 되는 순간이다 — 어느 판을 누가 내놓았는지 같은 트랜잭션에 남긴다.
    return this.prisma.$transaction(async (tx) => {
      const out = await tx.skill.update({
        where: { id },
        data: { published: true, publishedBy: userId },
        select: { id: true, name: true, published: true },
      })
      await this.audit.record({
        action: 'skill.published', actorKind: 'human', actorId: userId,
        targetKind: 'skill', targetId: id, skillVersionId: skill.currentVersionId!,
        detail: { name: skill.name, ownerId: skill.ownerId },
      }, tx)
      return out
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
    // 누른 사람은 컨트롤러가 역할만 넘긴다 — 행위자는 기록부가 요청의 로그인 사용자로 채운다.
    return this.prisma.$transaction(async (tx) => {
      const out = await tx.skill.update({
        where: { id },
        data: { published: false },
        select: { id: true, name: true, published: true },
      })
      await this.audit.record({
        action: 'skill.unpublished', actorKind: 'human',
        targetKind: 'skill', targetId: id,
        detail: { name: skill.name, ownerId: skill.ownerId, publishedBy: skill.publishedBy },
      }, tx)
      return out
    })
  }

  /**
   * `GET /api/skills/distribution` — 조직 설정의 배포 화면(관리자만).
   *
   * 목록(`list`)은 «배포된 것 + 내 것» 이라 관리자에게 **팀원이 만든 절차**가 후보로 올라오지 않았다
   * (기획서 admin §6 «배포 후보 = 개인 소유 중 공유 가능한 것»). 여기는 전부를 준다 — 내려서 주인 없이
   * 남은 함께 실려 온 스킬도 다시 배포할 수 있게 후보에 선다.
   *
   * 남의 개인 스킬의 **본문·프롬프트는 주지 않는다** — 배포를 정하는 데 필요한 이름·설명·단계 제목만.
   * 상세(`get`)의 «남의 개인 스킬은 없는 것이다» 규칙(`canSee`)은 그대로다.
   */
  async distribution(userRole: string): Promise<SkillDistributionRow[]> {
    if (userRole !== 'admin') throw new ForbiddenException({ code: 'forbidden', message: '관리자만 볼 수 있습니다.' })
    const skills = await this.prisma.skill.findMany({
      select: { id: true, name: true, descript: true, published: true, ownerId: true, origin: true, createdAt: true },
      orderBy: { name: 'asc' },
    })
    if (skills.length === 0) return []
    const ids = skills.map((s) => s.id)

    // 판 — 실행 수는 모든 판을 세고, 단계 제목은 최신 판(`get` 과 같은 기준: seq 가 가장 큰 것)에서 꺼낸다.
    const versions = await this.prisma.skillVersion.findMany({
      where: { skillId: { in: ids } },
      select: { id: true, skillId: true, seq: true },
    })
    const skillOfVersion = new Map(versions.map((v) => [v.id, v.skillId]))
    const latestOf = new Map<string, { id: string; seq: number }>()
    for (const v of versions) {
      const cur = latestOf.get(v.skillId)
      if (!cur || v.seq > cur.seq) latestOf.set(v.skillId, { id: v.id, seq: v.seq })
    }
    const latest = latestOf.size === 0 ? [] : await this.prisma.skillVersion.findMany({
      where: { id: { in: [...latestOf.values()].map((v) => v.id) } },
      select: { skillId: true, steps: true },
    })
    const stepsOf = new Map(latest.map((v) => [v.skillId, stepList(v.steps).map((st) => ({ title: typeof st.title === 'string' ? st.title : '' }))]))

    // 실행 수 — 실행 이력이 가리키는 판(`Run.skillVersionId`)을 스킬로 모은다.
    const runs = versions.length === 0 ? [] : await this.prisma.run.groupBy({
      by: ['skillVersionId'],
      where: { skillVersionId: { in: versions.map((v) => v.id) } },
      _count: { _all: true },
    })
    const runCount = new Map<string, number>()
    for (const r of runs) {
      const skillId = r.skillVersionId ? skillOfVersion.get(r.skillVersionId) : undefined
      if (skillId) runCount.set(skillId, (runCount.get(skillId) ?? 0) + r._count._all)
    }

    // 배포일 — 마지막 «스킬 배포» 기록. 기록이 없고 주인도 없으면(함께 실려 와 처음부터 공통) 만든 시각.
    const publishedIds = skills.filter((s) => s.published).map((s) => s.id)
    const publishedLog = publishedIds.length === 0 ? [] : await this.prisma.auditEvent.groupBy({
      by: ['targetId'],
      where: { action: 'skill.published', targetKind: 'skill', targetId: { in: publishedIds } },
      _max: { createdAt: true },
    })
    const publishedAtOf = new Map(publishedLog.map((p) => [p.targetId, p._max.createdAt]))

    return skills.map((s) => {
      const at = s.published ? (publishedAtOf.get(s.id) ?? (s.ownerId === null ? s.createdAt : null)) : null
      return {
        id: s.id,
        name: s.name,
        descript: s.descript,
        published: s.published,
        ownerId: s.ownerId,
        origin: s.origin,
        publishedAt: at ? at.toISOString() : null,
        runCount: runCount.get(s.id) ?? 0,
        steps: stepsOf.get(s.id) ?? [],
      }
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

    // 행은 사라져도 기록은 남는다 — 「무엇을 지웠나」는 이름으로 답한다.
    await this.prisma.$transaction(async (tx) => {
      await tx.skill.delete({ where: { id } })
      await this.audit.record({
        action: 'skill.deleted', actorKind: 'human', actorId: userId,
        targetKind: 'skill', targetId: id,
        detail: { name: skill.name, origin: skill.origin },
      }, tx)
    })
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
    const name = `${src.name} (내 것)`
    return this.prisma.$transaction(async (tx) => {
      // 두 번 복제하면 같은 이름의 내 스킬이 둘이 된다 — 만들기와 같은 규칙을 지난다.
      await lockNames(tx, userId)
      await assertNameFree(tx, userId, name)
      const skill = await tx.skill.create({
        data: { id: ulid(), ownerId: userId, name, descript: src.descript, origin: src.origin },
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
    if (req.dryRun) {
      return { dryRun: true, skills: await this.applyImport(this.prisma, userId, req, skills, false), problems }
    }

    /*
      **한 요청은 전부 들어가거나 하나도 안 들어간다.** 예전에는 스킬마다 따로 트랜잭션이라
      열 장 중 일곱째에서 실패하면 여섯 장만 남았다 — 화면은 「가져오는 도중 멈췄습니다」만
      말하고, 다시 누르면 앞 여섯 장은 «이미 있습니다» 로 건너뛰어 무엇이 들어갔는지 헷갈렸다.

      그리고 **자리마다 한 줄로 선다**(`lockNames`). 같은 묶음을 두 번 빨리 누르면 둘 다
      「없다」를 보고 같은 이름을 두 장 만들었다.
    */
    const out = await this.prisma.$transaction(async (tx) => {
      await lockNames(tx, ...(req.scope === 'common' ? [userId, COMMON_SCOPE] : [userId]))
      return this.applyImport(tx, userId, req, skills, true)
    }, IMPORT_TX)
    return { dryRun: false, skills: out, problems }
  }

  /**
   * 가져오기 한 벌 — 미리 보기(`write: false`)와 실제 가져오기가 **같은 판정**을 지난다.
   * 둘을 따로 적으면 미리 보기가 말한 것과 실제로 일어나는 것이 갈라진다.
   */
  private async applyImport(
    db: SkillDb,
    userId: string,
    req: ImportRequest,
    skills: ParsedSkill[],
    write: boolean,
  ): Promise<SkillImportOutcome[]> {
    const out: SkillImportOutcome[] = []
    const seen = new Set<string>()

    for (const s of skills) {
      const base = { name: s.name, root: s.root, fileCount: Object.keys(s.files).length + 1 }
      if (seen.has(s.name)) {
        out.push({ ...base, action: 'skip', note: '같은 이름이 이 묶음에 한 번 더 있습니다.' })
        continue
      }
      seen.add(s.name)

      const there = await db.skill.findFirst({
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
        const common = await db.skill.count({ where: { name: s.name, published: true } })
        if (common > 0) note = `공통 스킬에 같은 이름이 있습니다 — /${s.name} 으로 부르면 내 것이 불립니다.`
      }

      if (!write || action === 'skip') {
        out.push({ ...base, action, ...(note ? { note } : {}), ...(there ? { id: there.id } : {}) })
        continue
      }

      const skillId = there?.id ?? ulid()
      if (!there) {
        await db.skill.create({
          data: {
            // 출처는 **가져온 자리**다. 머리말이 `waggle`·`bmad/…` 를 주장해도 받지 않는다(`importOrigin`).
            id: skillId, ownerId: userId, name: s.name, descript: s.descript, origin: importOrigin(s.origin, req.source),
            ...(req.scope === 'common' ? { published: true, publishedBy: userId } : {}),
          },
        })
      }
      const version = await db.skillVersion.create({
        data: {
          id: ulid(), skillId, seq: (there?.versions[0]?.seq ?? 0) + 1,
          steps: s.steps as any, body: s.body, files: s.files,
        },
      })
      await db.skill.update({
        where: { id: skillId },
        data: { currentVersionId: version.id, descript: s.descript },
      })
      // 한 장에 한 줄 — 같은 트랜잭션이라 기록이 실패하면 묶음 전체가 들어가지 않는다.
      await this.audit.record({
        action: 'skill.imported', actorKind: 'human', actorId: userId,
        targetKind: 'skill', targetId: skillId, skillVersionId: version.id,
        detail: { name: s.name, outcome: action, scope: req.scope, seq: version.seq, root: s.root, ...(req.source ? { source: req.source } : {}) },
      }, db)
      out.push({ ...base, action, id: skillId, ...(note ? { note } : {}) })
    }

    return out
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
    // 목록이 아닌 옛 판은 «단계 없음»으로 읽는다 — 예전에는 여기서 `forEach` 가 터져 500 이었다.
    const steps = stepList(skill.versions[0].steps)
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
    return { ...version, steps: stepList(version.steps) }
  }

  /**
   * `POST /api/skills/draft-from-artifacts` — 산출물 → 공통 구조 추출 → 단계 초안
   *
   * **내가 만든 실행의 산출물만** 읽는다. 예전에는 id 만 알면 남의 산출물(세션 답·초안)이
   * 그대로 모델 입력으로 들어가고, 초안 산출물의 근거로 남았다 — 남의 대화를 읽는 길이었다(A-10).
   * 남의 것은 없는 것으로 친다(세지 않는다).
   */
  async draftFromArtifacts(artifactIds: string[], userId: string) {
    const artifacts = await this.prisma.artifact.findMany({
      where: { id: { in: artifactIds }, run: { actorId: userId } },
      select: { id: true, kind: true, payload: true, grounds: true },
    })

    if (artifacts.length === 0) return { draft: { steps: [] }, artifactCount: 0 }

    const used = artifacts.map((a) => a.id)
    const runs = new RunService(this.prisma)
    const runId = await runs.createRun({ kind: 'skill_draft', originKind: 'skill', originId: used.join(','), actorId: userId, input: { artifactIds: used } as any })

    // 산출물 요약을 LLM에 제공 → 단계 구조 추출. 줄바꿈은 **진짜 줄바꿈**이다 —
    // 예전에는 `'\\n'`(역슬래시+n 두 글자)으로 이어 붙여 산출물들이 한 줄로 뭉쳐 갔다.
    const artifactSummary = artifacts.map((a, i) => `산출물 ${i+1} (${a.kind}): ${JSON.stringify(a.payload).slice(0, 200)}`).join('\n')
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
