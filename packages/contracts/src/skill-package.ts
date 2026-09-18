import { z } from 'zod'

/**
 * 스킬 묶음 — **`SKILL.md` 한 장과 그 옆의 파일들.**
 *
 * 스킬은 단계 목록만이 아니다. 밖에서 쓰이는 스킬(Claude 스킬, BMAD)은 본문이
 * 절차이고, 그 본문이 `steps/step-01.md`·`template.md`·`checklist.md` 를 **필요할 때
 * 읽으라고** 가리킨다. 단계 칸만 옮기면 본문과 파일이 빠져서 이름만 남은 스킬이 된다.
 *
 * 그래서 가져오기는 **폴더를 그대로** 받는다. 무엇이 스킬 하나인지는 `SKILL.md` 가
 * 있는 폴더가 정한다 — 이 규칙은 화면(나눠 보내기)과 서버(묶기)가 같이 쓰므로 여기 둔다.
 */

/** 파일 한 장의 상한. 넘는 것은 거의 그림을 글자로 바꾼 것이거나 생성물이다. */
export const SKILL_FILE_BYTES = 256_000

/** 한 번에 보내는 양의 상한 — 서버 요청 본문 한도(1MB) 아래로 둔다. */
export const SKILL_IMPORT_CHUNK_BYTES = 700_000

/** 한 요청에 담는 파일 수 상한. */
export const SKILL_IMPORT_MAX_FILES = 2_000

/**
 * 묶음 안의 경로. **밖으로 나가는 경로를 받지 않는다** — `../`, 절대 경로, 역슬래시.
 * 이 경로는 나중에 `read_skill_file` 로 그대로 되물어지므로, 여기서 좁혀 두면
 * 읽는 쪽이 따로 막을 것이 없다.
 */
export const SkillFilePath = z
  .string()
  .min(1)
  .max(300)
  .refine(
    (p) => !p.startsWith('/') && !p.includes('\\') && !p.split('/').some((seg) => seg === '..' || seg === '.' || seg === ''),
    { message: '묶음 밖을 가리키는 경로입니다.' },
  )

export const SkillImportFile = z
  .object({
    path: SkillFilePath,
    content: z.string().max(SKILL_FILE_BYTES),
  })
  .strict()
export type SkillImportFile = z.infer<typeof SkillImportFile>

export const SkillImportRequest = z
  .object({
    files: z.array(SkillImportFile).min(1).max(SKILL_IMPORT_MAX_FILES),
    /** 어디서 왔는지 — 사람이 읽는 말. 목록에서 묶어 보여 줄 때 쓴다. */
    source: z.string().trim().min(1).max(120).optional(),
    /** `common` 은 관리자만 — 서버가 다시 본다. */
    scope: z.enum(['mine', 'common']).default('mine'),
    /** 같은 이름이 이미 있을 때. `replace` 는 **새 버전**으로 얹는다 — 지난 판은 남는다. */
    onConflict: z.enum(['skip', 'replace']).default('skip'),
    /** `true` 면 아무것도 저장하지 않고 무엇이 일어날지만 돌려준다. */
    dryRun: z.boolean().default(false),
  })
  .strict()
export type SkillImportRequest = z.input<typeof SkillImportRequest>

export const SkillImportOutcome = z
  .object({
    name: z.string(),
    root: z.string(),
    fileCount: z.number().int(),
    action: z.enum(['create', 'update', 'skip']),
    /** 건너뛰는 이유 · 고쳐 둔 것 — 사람에게 그대로 보인다. */
    note: z.string().optional(),
    id: z.string().optional(),
  })
  .strict()
export type SkillImportOutcome = z.infer<typeof SkillImportOutcome>

export const SkillImportResult = z
  .object({
    dryRun: z.boolean(),
    skills: z.array(SkillImportOutcome),
    /** 스킬로 읽지 못한 것 — 머리말이 깨졌거나 어느 스킬에도 속하지 않는 파일. */
    problems: z.array(z.object({ path: z.string(), message: z.string() }).strict()),
  })
  .strict()
export type SkillImportResult = z.infer<typeof SkillImportResult>

/** `SKILL.md` 인가 — 대소문자는 가리지 않는다(`skill.md` 로 올리는 사람이 있다). */
export function isSkillEntry(path: string): boolean {
  const base = path.slice(path.lastIndexOf('/') + 1)
  return base.toLowerCase() === 'skill.md'
}

/**
 * 파일이 속한 스킬의 뿌리 폴더. 속한 스킬이 없으면 `null`.
 *
 * **가장 바깥** `SKILL.md` 가 이긴다. 스킬 폴더 안의 `SKILL.md` 는 거의 늘 **스킬을 만드는
 * 템플릿**이다 — BMAD 의 `bmad-module-builder/assets/setup-skill-template/SKILL.md` 가
 * 그렇다. 안쪽을 따로 떼면 템플릿이 스킬 목록에 올라오고, 바깥 스킬은 자기 템플릿을 잃는다.
 *
 * @param roots `SKILL.md` 가 있는 폴더들 (`''` = 맨 위)
 */
export function skillRootOf(path: string, roots: ReadonlySet<string>): string | null {
  const dirs: string[] = []
  let dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  for (;;) {
    dirs.push(dir)
    if (dir === '') break
    dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : ''
  }
  // 바깥부터 — `dirs` 는 안쪽에서 바깥 순이다
  for (let i = dirs.length - 1; i >= 0; i--) if (roots.has(dirs[i])) return dirs[i]
  return null
}

/**
 * 파일 목록에서 스킬 뿌리 폴더들을 찾는다. 다른 스킬 안에 들어 있는 것은 뿌리가 아니다.
 *
 * 단, **맨 위의 `SKILL.md` 하나**는 예외로 보지 않는다 — 폴더 하나만 골라 올린 경우라
 * 그것이 곧 스킬이다. 그 아래에 스킬 폴더가 여럿이면 맨 위 것은 묶음 안내문일 뿐이므로
 * 이때는 맨 위를 뿌리에서 뺀다.
 */
export function skillRoots(paths: Iterable<string>): Set<string> {
  const all = new Set<string>()
  for (const p of paths) {
    if (isSkillEntry(p)) all.add(p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
  }
  const nested = (d: string) => [...all].some((o) => o !== d && (o === '' ? false : d.startsWith(`${o}/`)))
  const roots = new Set([...all].filter((d) => !nested(d)))
  if (roots.has('') && roots.size > 1) roots.delete('')
  return roots
}
