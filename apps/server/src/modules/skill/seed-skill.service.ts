import { Injectable, Logger, type OnModuleInit } from '@nestjs/common'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { ulid } from 'ulid'
import { SKILL_FILE_BYTES, type SkillImportFile } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { contentDigest, readSkillPackages, seedCandidates, type ParsedSkill } from './skill-package.js'

/**
 * 함께 실려 오는 스킬을 DB 에 올린다 (AD-17).
 *
 * Dockerfile 은 `seed-skills/` 를 이미지에 동봉한다 — 「`.md` 선언이라 tsc 산출물에
 * 포함되지 않는다」는 이유로 일부러 복사한다. 그런데 **그걸 읽는 코드가 없었다.**
 * 파일 두 장이 이미지 안에서 아무 일도 안 한 채 실려 다녔고, 새로 설치한 사람의
 * 스킬 화면은 언제나 비어 있었다.
 *
 * ## 모양
 *
 * - `seed-skills/*.md` — 한 장짜리 스킬 (머리말 + 지시문).
 * - `seed-skills/<팩>/…/<스킬>/SKILL.md` + 딸린 파일 — 묶음 스킬 (BMAD 같은 것).
 * - `PACK.yaml` — 그 폴더 아래 스킬 전부의 출처·판·라이선스. `preamble` 을 주면
 *   그 파일을 **각 스킬 본문 앞에** 붙인다. 밖에서 온 스킬을 원문 그대로 두고,
 *   Waggle 에서 돌리기 위한 번역은 한 장에 모아 두기 위해서다.
 *
 * ## 왜 부팅 때인가
 *
 * 시드(`prisma db seed`)는 **처음 한 번만** 돈다. 거기 넣으면 이미 돌고 있는 서버는
 * 영원히 못 받는다 — 스킬이 한 장 늘 때마다 사람에게 「DB 를 다시 만드세요」라고
 * 할 수는 없다. 부팅 때 맞춰 두면 배포가 곧 반영이다.
 *
 * ## 왜 잠그나
 *
 * api 와 worker 는 **같은 이미지**로 동시에 뜬다(A-2). 둘 다 이걸 돌리므로, 그냥
 * 「있나 보고 없으면 만든다」로 두면 같은 스킬이 두 장 생기는 창이 열린다.
 * 자문 잠금은 테이블 권한이 필요 없고 트랜잭션이 끝나면 저절로 풀린다.
 */
@Injectable()
export class SeedSkillService implements OnModuleInit {
  private readonly logger = new Logger('seed-skills')

  /** 이 작업 전용 열쇠. 다른 곳에서 같은 수를 쓰지 않는다. */
  private static readonly LOCK = 728_401_17

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    // **실패해도 서버를 못 뜨게 하지 않는다.** 스킬이 없는 것은 불편이고,
    // 서버가 안 뜨는 것은 장애다.
    try {
      await this.load()
    } catch (e) {
      this.logger.warn(`시드 스킬을 싣지 못했습니다: ${String(e)}`)
    }
  }

  /**
   * 시드 폴더. 이미지에서는 `dist/seed-skills`, 개발 중에는 `src/seed-skills` 다.
   *
   * **개발 중에는 한 장도 안 실렸다.** `pnpm dev` 는 `tsc` 산출물을 돌리는데, 복사는
   * 이미지를 만들 때만 한다. 그래서 로컬에서 스킬 화면을 열면 언제나 비어 있었고,
   * 「시드가 안 실린다」는 결함이 배포 뒤에야 보였다.
   */
  private dir(): string | null {
    const here = dirname(fileURLToPath(import.meta.url))
    for (const candidate of [
      join(here, '..', '..', 'seed-skills'),
      join(here, '..', '..', '..', 'src', 'seed-skills'),
    ]) {
      if (existsSync(candidate)) return candidate
    }
    return null
  }

  private async load(): Promise<void> {
    const dir = this.dir()
    if (!dir) return

    const tooBig: string[] = []
    const files = await walk(dir, dir, [], tooBig)
    // 상한을 넘는 파일은 싣지 않는다 — **조용히 빼지 않는다.** 그 파일을 가리키는 스킬은
    // 「없는 파일」을 만나고, 이유를 아는 곳은 여기뿐이다.
    for (const path of tooBig) this.logger.warn(`${path} — ${SKILL_FILE_BYTES}자를 넘어 싣지 않았습니다.`)
    const packs = await this.packs(dir, files)
    const { skills, problems } = readSkillPackages(seedCandidates(files))
    for (const p of problems) this.logger.warn(`${p.path} — ${p.message}`)
    if (skills.length === 0) return

    let added = 0
    let updated = 0
    let failed = 0
    for (const s of skills) {
      const pack = packOf(packs, s.root)
      const seeded = pack
        ? { ...s, origin: s.origin ?? pack.origin, body: pack.preamble ? `${pack.preamble}\n\n${s.body}`.trim() : s.body }
        : { ...s, origin: s.origin ?? 'waggle' }
      // **한 장이 실패해도 나머지는 싣는다.** 예전에는 루프 전체가 한 try 안이라, 한 장이
      // (예: 이름 충돌·DB 제약) 터지면 그 뒤의 수십 장이 통째로 안 실렸다.
      try {
        const r = await this.put(seeded)
        if (r === 'created') added += 1
        if (r === 'updated') updated += 1
      } catch (e) {
        failed += 1
        this.logger.warn(`${s.root || s.name} — 싣지 못했습니다: ${String(e)}`)
      }
    }
    this.logger.log(`시드 스킬 ${skills.length}장 — 새로 ${added}장 · 갱신 ${updated}장${failed > 0 ? ` · 실패 ${failed}장` : ''}`)
  }

  /** 폴더마다의 `PACK.yaml`. 서문 파일은 여기서 읽어 둔다. */
  private async packs(root: string, files: SkillImportFile[]): Promise<Map<string, Pack>> {
    const out = new Map<string, Pack>()
    for (const f of files) {
      if (!/(^|\/)PACK\.yaml$/.test(f.path)) continue
      const at = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''
      let meta: Record<string, unknown>
      try {
        meta = (parseYaml(f.content) ?? {}) as Record<string, unknown>
      } catch (e) {
        this.logger.warn(`${f.path} — 읽지 못했습니다: ${String(e)}`)
        continue
      }
      const origin = typeof meta.origin === 'string' ? meta.origin : at
      const version = typeof meta.version === 'string' ? meta.version : ''
      let preamble = ''
      if (typeof meta.preamble === 'string') {
        try {
          preamble = (await readFile(join(root, meta.preamble), 'utf8')).trim()
        } catch {
          this.logger.warn(`${f.path} — 서문 ${meta.preamble} 을 찾지 못했습니다.`)
        }
      }
      out.set(at, { origin: version ? `${origin}@${version}` : origin, preamble })
    }
    return out
  }

  /**
   * 한 장을 올린다.
   *
   * - 없으면 만든다. 제품과 함께 오는 것이라 **처음부터 전원이 쓴다.**
   * - 있고 **내용이 같으면 그냥 둔다** — 부팅마다 판을 쌓지 않는다.
   * - 있고 내용이 다르면 **새 판을 얹는다.** 지난 판은 남는다.
   *
   * 예전에는 「이미 있으면 그냥 둔다 — 팀이 고쳐 쓴 것을 되돌리지 않게」였다. 그런데
   * 공통 스킬(`ownerId: null`)은 누구도 판을 올릴 수 없다(소유자만 올린다). 고쳐 쓰는
   * 길은 복제뿐이고, 복제본은 여기서 건드리지 않는다. 막고 있던 것은 **고친 시드가
   * 반영되는 것** 하나였다 — 본문을 버리던 해석기를 고쳐도 기존 DB 에는 안 들어갔다.
   */
  private async put(s: ParsedSkill): Promise<'created' | 'updated' | 'same'> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SeedSkillService.LOCK})`

      // `ownerId: null` = 공통. 사람이 만든 같은 이름의 개인 스킬과 섞이지 않는다.
      const there = await tx.skill.findFirst({
        where: { name: s.name, ownerId: null },
        include: { versions: { orderBy: { seq: 'desc' }, take: 1 } },
      })

      if (!there) {
        const skill = await tx.skill.create({
          data: { id: ulid(), ownerId: null, name: s.name, descript: s.descript, origin: s.origin ?? null, published: true },
        })
        const version = await tx.skillVersion.create({
          data: { id: ulid(), skillId: skill.id, seq: 1, steps: s.steps as never, body: s.body, files: s.files },
        })
        await tx.skill.update({ where: { id: skill.id }, data: { currentVersionId: version.id } })
        return 'created'
      }

      const cur = there.versions[0]
      const same = cur
        && there.descript === s.descript
        && there.origin === (s.origin ?? null)
        && contentDigest({ descript: s.descript, body: cur.body, steps: cur.steps, files: (cur.files ?? {}) as Record<string, string> })
          === contentDigest({ descript: s.descript, body: s.body, steps: s.steps, files: s.files })
      if (same) return 'same'

      const version = await tx.skillVersion.create({
        data: { id: ulid(), skillId: there.id, seq: (cur?.seq ?? 0) + 1, steps: s.steps as never, body: s.body, files: s.files },
      })
      // 배포 여부는 건드리지 않는다 — 관리자가 내린 시드를 부팅이 되살리면 안 된다.
      await tx.skill.update({
        where: { id: there.id },
        data: { descript: s.descript, origin: s.origin ?? null, currentVersionId: version.id },
      })
      return 'updated'
    })
  }
}

interface Pack {
  origin: string
  preamble: string
}

/** 가장 가까운 팩. 스킬 폴더의 조상을 거슬러 올라간다. */
function packOf(packs: Map<string, Pack>, root: string): Pack | null {
  let dir = root
  for (;;) {
    const hit = packs.get(dir)
    if (hit) return hit
    if (dir === '') return null
    dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : ''
  }
}

/** 시드 폴더를 훑는다. 상한을 넘는 파일은 싣지 않고 `tooBig` 에 경로를 적는다. */
async function walk(root: string, dir = root, acc: SkillImportFile[] = [], tooBig: string[] = []): Promise<SkillImportFile[]> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue
    const abs = join(dir, e.name)
    if (e.isDirectory()) {
      await walk(root, abs, acc, tooBig)
      continue
    }
    const content = await readFile(abs, 'utf8')
    const path = relative(root, abs).split(sep).join('/')
    if (content.length > SKILL_FILE_BYTES) {
      tooBig.push(path)
      continue
    }
    acc.push({ path, content })
  }
  return acc
}
