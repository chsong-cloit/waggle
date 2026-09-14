import { Injectable, Logger, type OnModuleInit } from '@nestjs/common'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/** 화면이 그리는 단계의 모양 — `SkillVersion.steps` 의 원소. */
interface SkillStep {
  title: string
  /** «필요한 값» — `expandSkillCommand` 가 목록으로 읽는다. **문자열 배열이어야 한다.** */
  inputs?: string[]
  grounds?: string[]
  ask?: string
  check?: string
  /** 이 단계의 지시문. 화면은 안 그리고 프롬프트가 읽는다. */
  note?: string
}

/**
 * 함께 실려 오는 스킬을 DB 에 올린다 (AD-17).
 *
 * Dockerfile 은 `seed-skills/*.md` 를 이미지에 동봉한다 — 「`.md` 선언이라 tsc 산출물에
 * 포함되지 않는다」는 이유로 일부러 복사한다. 그런데 **그걸 읽는 코드가 없었다.**
 * 파일 두 장이 이미지 안에서 아무 일도 안 한 채 실려 다녔고, 새로 설치한 사람의
 * 스킬 화면은 언제나 비어 있었다.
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

  private async load(): Promise<void> {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'seed-skills')
    let files: string[]
    try {
      files = (await readdir(dir)).filter((f) => f.endsWith('.md'))
    } catch {
      // 개발 중 `tsc` 산출물에는 없을 수 있다 — 이미지에서만 복사된다.
      return
    }
    if (files.length === 0) return

    let added = 0
    for (const file of files) {
      const parsed = this.parse(await readFile(join(dir, file), 'utf8'))
      if (!parsed) {
        this.logger.warn(`${file} — 머리말을 읽지 못해 건너뜁니다.`)
        continue
      }
      if (await this.put(parsed)) added += 1
    }
    this.logger.log(`시드 스킬 ${files.length}장 중 ${added}장을 새로 실었습니다.`)
  }

  /**
   * `---` 로 감싼 머리말과 본문을 가른다.
   *
   * 본문(지시문)은 버리지 않는다 — 「무엇을 하는 절차인가」가 거기 적혀 있고,
   * 실행할 때 모델이 읽는 것도 그것이다.
   */
  private parse(raw: string): { name: string; descript: string; steps: SkillStep[] } | null {
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw)
    if (!m) return null
    const head = parseYaml(m[1]) as Record<string, unknown> | null
    const name = typeof head?.name === 'string' ? head.name.trim() : ''
    if (!name) return null
    return {
      name,
      descript: typeof head?.description === 'string' ? head.description.trim() : '',
      steps: this.steps(head?.steps, m[2], head?.params),
    }
  }

  /**
   * 선언을 **화면이 아는 모양**으로 옮긴다.
   *
   * `SkillVersion.steps` 는 `[{ title, inputs, grounds, ask, check }]` 배열이다.
   * 처음에는 `.md` 의 선언을 그대로 넣었는데, 그건 객체라서 스킬 상세 화면이
   * `steps.map is not a function` 으로 **통째로 하얗게** 죽었다. 저장은 되는데
   * 화면이 안 열리는 것은 안 실은 것보다 나쁘다.
   *
   * 원문을 버리지는 않는다 — 선언과 그 단계의 지시문을 `inputs` 에 담아 둔다.
   * 화면은 이 칸을 그리지 않고, 실행하는 쪽은 여기서 원래 뜻을 되찾는다.
   */
  private steps(raw: unknown, body: string, params: unknown): SkillStep[] {
    if (!Array.isArray(raw)) return []
    /**
     * **`inputs` 는 문자열 배열이어야 한다.**
     *
     * 처음에는 여기에 `{ declaration, instructions }` 객체를 넣었다. 그런데 프롬프트를
     * 만드는 쪽(`expandSkillCommand`)은 객체를 받으면 **키를 «필요한 값» 으로 읽는다** —
     * 그래서 모델에게 「필요한 값: declaration, instructions」가 갔다. 있지도 않은 값을
     * 되묻게 만든 셈이다.
     *
     * 머리말의 `params` 가 이미 라벨과 도움말을 들고 있다. 그걸 그대로 흘린다.
     */
    const needs = this.params(params)
    return raw.map((r, i) => {
      const d = (r ?? {}) as Record<string, unknown>
      const id = typeof d.id === 'string' ? d.id : `${i + 1}단계`
      const rules = Array.isArray(d.rules) ? d.rules.map(String) : []
      const tools = Array.isArray(d.allowed_tools) ? d.allowed_tools.map(String) : []
      const note = this.section(body, id)
      return {
        title: typeof d.kind === 'string' && d.kind !== 'step' ? `${id} (${d.kind})` : id,
        // 이 단계가 손댈 수 있는 도구 = 근거로 삼을 수 있는 것. 없으면 화면이 «선언 없음»으로 경고한다.
        ...(tools.length > 0 ? { grounds: tools } : {}),
        ...(rules.length > 0 ? { check: rules.join(' · ') } : {}),
        // 필요한 값은 스킬 전체의 것이라 **첫 단계에만** 단다. 단계마다 달면 같은 말이 넷이 된다.
        ...(i === 0 && needs.length > 0 ? { inputs: needs } : {}),
        ...(note ? { note } : {}),
      }
    })
  }

  /** 머리말의 `params` 를 「이름 — 라벨: 도움말」 한 줄씩으로. 없으면 빈 목록. */
  private params(raw: unknown): string[] {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
    return Object.entries(raw as Record<string, unknown>).map(([key, v]) => {
      const d = (v ?? {}) as Record<string, unknown>
      const label = typeof d.label === 'string' ? d.label : key
      const help = typeof d.help === 'string' ? ` — ${d.help}` : ''
      const need = d.required === true ? ' (필수)' : ''
      return `${key}: ${label}${need}${help}`
    })
  }

  /**
   * 본문에서 `## step:<id>` 절만 떼어 온다. 없으면 빈 문자열.
   *
   * 정규식으로 «다음 제목까지»를 잡지 않는다 — JS 에는 `\\Z` 가 없어서 끝을 표현하려면
   * 눈에 안 띄는 수를 써야 하고, id 에 정규식 문자가 섞이면 조용히 어긋난다.
   * 제목 줄로 잘라 놓고 고르는 편이 읽기 쉽고 틀릴 자리가 없다.
   */
  private section(body: string, id: string): string {
    const parts = body.split(/^##[ \t]+/m)
    for (const part of parts) {
      const nl = part.indexOf('\n')
      const head = (nl === -1 ? part : part.slice(0, nl)).trim()
      if (head === `step:${id}`) return (nl === -1 ? '' : part.slice(nl + 1)).trim()
    }
    return ''
  }

  /**
   * 한 장을 올린다. **이미 있으면 그냥 둔다.**
   *
   * 팀이 고쳐 쓴 것을 배포할 때마다 되돌리면, 고칠 이유가 없어진다.
   * 새 것만 들어온다.
   */
  private async put(s: { name: string; descript: string; steps: SkillStep[] }): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SeedSkillService.LOCK})`

      // `ownerId: null` = 공통. 사람이 만든 같은 이름의 개인 스킬과 섞이지 않는다.
      const there = await tx.skill.findFirst({ where: { name: s.name, ownerId: null } })
      if (there) return false

      const skill = await tx.skill.create({
        data: {
          id: ulid(),
          ownerId: null,
          name: s.name,
          descript: s.descript,
          // 제품과 함께 오는 것이라 **처음부터 전원이 쓴다.** 관리자가 배포를 눌러야
          // 열리는 것은 팀이 «만든» 스킬이다.
          published: true,
        },
      })
      const version = await tx.skillVersion.create({
        data: { id: ulid(), skillId: skill.id, seq: 1, steps: s.steps as never },
      })
      await tx.skill.update({ where: { id: skill.id }, data: { currentVersionId: version.id } })
      return true
    })
  }
}
