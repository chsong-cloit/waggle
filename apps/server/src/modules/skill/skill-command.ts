import type { PrismaService } from '../../prisma.service.js'
import { fileIndex } from './skill-package.js'
import { stepList } from './skill-steps.js'

/**
 * `/스킬이름 뒤에 하고 싶은 말` — **사람이 치는 것과 모델이 받는 것을 가른다.**
 *
 * 스킬을 «폼을 채우고 실행 버튼을 누르는 것»으로 두지 않는다. 사람은 그렇게 쓰지
 * 않는다 — 「/주간 보고 이번 스프린트로 정리해 줘」처럼 **그냥 말로 시킨다.**
 * 입력마다 칸을 만들어 놓으면, 시키려던 말은 어느 칸에도 안 맞는다.
 *
 * 그래서 턴에 저장되는 `input` 은 **사람이 친 그대로** 둔다. 대화에는 명령 한 줄만
 * 남고, 스킬 본문이 말풍선을 뒤덮지 않는다. 부풀리는 것은 모델에게 가는 `prompt`
 * 뿐이다. 이 갈래는 이미 있었다 — `SessionTurn.input` 과 `Run.input.prompt` 는
 * 원래 다른 자리다. 여기서 그 틈을 쓴다.
 */

export interface Expanded {
  /** 모델에게 갈 말. 스킬이 아니면 사람이 친 것 그대로. */
  prompt: string
  /** 무엇으로 풀렸는지 — 감사·디버깅용. 스킬이 아니면 `null`. */
  skillId: string | null
  skillName: string | null
  /**
   * **펼친 판.** 스킬은 계속 바뀌므로 실행 이력은 «그때 v3» 을 가리켜야 한다
   * (`Run.skillVersionId`). 판이 하나도 없는 스킬이면 `null`.
   */
  skillVersionId: string | null
}

/**
 * 스킬 파일을 모델에게 어떻게 건네나.
 *
 * - `tool` — 목록만 싣고 `read_skill_file` 로 **필요할 때 읽게** 한다(코딩 세션).
 *   BMAD 스킬은 단계 파일을 한 장씩 읽어 가며 진행하도록 쓰여 있다 — 한꺼번에 실으면
 *   그 설계를 깨고 맥락만 채운다.
 * - `inline` — 도구가 없는 세션(문서 세션)은 읽으러 갈 수 없으므로 **분량 안에서 싣는다.**
 */
export type SkillFileMode = 'tool' | 'inline'

/** 싣는 분량 상한(글자). 넘는 파일은 이름만 밝힌다. */
const INLINE_BUDGET = 40_000

/** 도구 한 번에 돌려주는 분량 상한(글자). */
const READ_CAP = 60_000

/** `inputs`·`grounds` 는 배열로도 객체로도 저장돼 있다(스킬 편집기가 둘 다 낳는다). */
function asList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String).filter(Boolean)
  if (v && typeof v === 'object') return Object.keys(v as Record<string, unknown>)
  return []
}

/** 이 사람이 부를 수 있는 스킬 — 내 것과 공통. */
const visible = (userId: string) => ({ OR: [{ ownerId: userId }, { published: true }] })

export async function expandSkillCommand(
  prisma: PrismaService,
  userId: string,
  input: string,
  mode: SkillFileMode = 'inline',
): Promise<Expanded> {
  const plain: Expanded = { prompt: input, skillId: null, skillName: null, skillVersionId: null }
  if (!input.startsWith('/')) return plain

  const head = input.slice(1)
  // **이름만 먼저 본다.** 판에는 딸린 파일이 통째로 들어 있다 — BMAD 한 벌이면 수 MB 다.
  // 명령 한 줄을 풀자고 전부 끌어오면 `/` 를 칠 때마다 DB 가 그만큼 일한다.
  const skills = await prisma.skill.findMany({
    where: visible(userId),
    select: { id: true, name: true, descript: true, ownerId: true },
  })

  /**
   * 이름에 공백이 있다(«주간 보고»). 그래서 첫 토큰만 잘라 맞추면 틀린다.
   * **가장 긴 이름부터** 견준다 — 「주간」과 「주간 보고」가 둘 다 있을 때
   * 짧은 쪽이 긴 쪽을 가로채지 않게. 길이가 같으면 **내 것이 먼저다** — 공통 스킬을
   * 가져와 고쳐 쓴 사람은 고친 쪽이 불리기를 기대한다.
   */
  const hit = skills
    .filter((s) => head === s.name || head.startsWith(`${s.name} `) || head.startsWith(`${s.name}\n`))
    .sort((a, b) => b.name.length - a.name.length || Number(b.ownerId === userId) - Number(a.ownerId === userId))[0]

  // 스킬이 아니면 건드리지 않는다 — `/usr/local` 로 시작하는 말도 그냥 말이다
  if (!hit) return plain

  const version = await prisma.skillVersion.findFirst({
    where: { skillId: hit.id },
    orderBy: { seq: 'desc' },
    select: { id: true, steps: true, body: true, files: true },
  })

  const rest = head.slice(hit.name.length).trim()
  // 옛 편집기는 `steps` 에 아무 모양이나 받았다 — 목록이 아니면 단계가 없는 것으로 읽는다(`skill-steps.ts`).
  const steps = stepList(version?.steps)
  const body = version?.body?.trim() ?? ''
  const files = (version?.files ?? {}) as Record<string, string>

  const lines: string[] = [`# 스킬 — ${hit.name}`]
  if (hit.descript) lines.push('', hit.descript)

  // 본문이 곧 절차다 — 밖에서 온 스킬은 단계 칸 없이 여기에 전부 적혀 있다.
  if (body) lines.push('', body)

  if (steps.length > 0) {
    lines.push('', '## 이 순서로 한다')
    steps.forEach((st, i) => {
      const note: string[] = []
      const grounds = asList(st.grounds)
      if (grounds.length > 0) note.push(`근거 — ${grounds.join(' · ')}`)
      if (st.check) note.push(`검사 — ${String(st.check)}`)
      if (st.ask) note.push(`되물을 것 — ${String(st.ask)}`)
      lines.push(`${i + 1}. ${String(st.title ?? `단계 ${i + 1}`)}${note.length > 0 ? ` (${note.join(' / ')})` : ''}`)
      // 단계에 적힌 지시문 — 함께 실려 오는 스킬은 여기에 실제 절차가 있다.
      // 제목만 주면 「gather」 한 단어라 모델이 무엇을 모으라는 건지 모른다.
      if (typeof st.note === 'string' && st.note.trim()) {
        lines.push(...st.note.trim().split('\n').map((l) => `   ${l}`))
      }
    })
  }

  const needs = [...new Set(steps.flatMap((st) => asList(st.inputs)))]
  if (needs.length > 0) {
    // **지어내지 말고 되물으라고 못 박는다.** 폼을 없앤 대신 빈 값을 채워 넣는
    // 자유를 준 것이 아니다 — 모르는 값은 모른다고 해야 한다.
    lines.push(
      '',
      '## 필요한 값',
      needs.map((n) => `- ${n}`).join('\n'),
      '아래 «요청»에서 읽어 낸다. 읽어 낼 수 없는 값은 **지어내지 말고 되묻는다.**',
    )
  }

  const listed = fileIndex(files)
  if (listed.length > 0) {
    lines.push('', ...(mode === 'tool' ? fileList(hit.name, listed) : fileInline(body, files, listed)))
  }

  lines.push('', '## 요청', rest || '(덧붙인 말 없음 — 스킬을 그대로 수행한다)')

  return { prompt: lines.join('\n'), skillId: hit.id, skillName: hit.name, skillVersionId: version?.id ?? null }
}

function fileList(name: string, listed: Array<{ path: string; bytes: number }>): string[] {
  return [
    '## 이 스킬의 파일',
    '본문이 가리키는 파일(`steps/step-01.md` 같은 상대 경로, `{skill-root}/…`)은 **작업 폴더에 없다.** ' +
      `\`read_skill_file\` 도구로 읽는다 — \`skill: "${name}"\`, \`path\` 는 아래 경로. 본문이 시키는 때에 필요한 것만 읽는다.`,
    ...listed.map((f) => `- ${f.path} (${kb(f.bytes)})`),
  ]
}

/**
 * 도구가 없는 세션 — 분량 안에서 싣는다.
 *
 * **본문이 이름을 부르는 파일부터** 싣는다. 체크리스트·템플릿처럼 본문이 직접 가리키는
 * 것이 실제로 쓰이고, 목록 끝의 참고 자료는 빠져도 절차가 돈다.
 */
function fileInline(body: string, files: Record<string, string>, listed: Array<{ path: string; bytes: number }>): string[] {
  const mentioned = (p: string) => body.includes(p) || body.includes(p.slice(p.lastIndexOf('/') + 1))
  const order = [...listed].sort((a, b) => Number(mentioned(b.path)) - Number(mentioned(a.path)) || a.bytes - b.bytes)

  const out = ['## 이 스킬의 파일', '이 세션은 파일을 읽을 수 없어 내용을 여기 싣는다.']
  const left: string[] = []
  let used = 0
  for (const f of order) {
    const text = files[f.path]
    if (used + text.length > INLINE_BUDGET) {
      left.push(f.path)
      continue
    }
    used += text.length
    out.push('', `### ${f.path}`, '~~~~', text.trimEnd(), '~~~~')
  }
  if (left.length > 0) {
    out.push(
      '',
      `싣지 못한 파일(분량 초과): ${left.join(', ')}. 이 파일이 꼭 필요한 대목에 이르면 **내용을 지어내지 말고** 그 사실을 말한다.`,
    )
  }
  return out
}

const kb = (bytes: number) => (bytes < 1024 ? `${bytes}B` : `${Math.round(bytes / 1024)}KB`)

/**
 * `read_skill_file` — 스킬에 딸린 파일 한 장.
 *
 * 모델은 본문에 적힌 모양 그대로 경로를 준다 — `{skill-root}/steps/x.md`, `./x.md`,
 * `bmad-prd/assets/x.md`. 전부 같은 파일이다. 여기서 눕혀 맞추지 않으면 「없는 파일」이
 * 되고, 모델은 그 단계를 지어낸다.
 */
export async function readSkillFile(
  prisma: PrismaService,
  userId: string,
  name: string,
  path: string,
): Promise<{ skill: string; path: string; content: string; truncated?: boolean } | { error: string; available?: string[] }> {
  // 같은 이름이면 **내 것이 먼저다** — `/이름` 이 푸는 규칙과 같아야 본문과 파일이 어긋나지 않는다.
  const matches = await prisma.skill.findMany({
    where: { name: name.replace(/^\//, '').trim(), ...visible(userId) },
    select: { id: true, name: true, ownerId: true },
  })
  const skill = matches.find((s) => s.ownerId === userId) ?? matches[0]
  if (!skill) return { error: `스킬 「${name}」을 찾을 수 없습니다.` }

  const version = await prisma.skillVersion.findFirst({
    where: { skillId: skill.id },
    orderBy: { seq: 'desc' },
    select: { files: true, body: true },
  })
  const files = (version?.files ?? {}) as Record<string, string>

  const want = path
    .trim()
    .replace(/^\{skill-root\}\/?/, '')
    .replace(/^\.\//, '')
    .replace(new RegExp(`^${skill.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`), '')

  if (want === 'SKILL.md' || want === '') {
    return { skill: skill.name, path: 'SKILL.md', content: version?.body ?? '' }
  }

  const content = files[want]
  if (typeof content !== 'string') {
    return {
      error: `「${skill.name}」에 ${want} 가 없습니다. 아래 경로 중에서 고르세요.`,
      available: Object.keys(files).sort().slice(0, 80),
    }
  }
  return content.length > READ_CAP
    ? { skill: skill.name, path: want, content: content.slice(0, READ_CAP), truncated: true }
    : { skill: skill.name, path: want, content }
}
