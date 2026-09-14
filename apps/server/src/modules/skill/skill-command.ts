import type { PrismaService } from '../../prisma.service.js'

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
}

/** `inputs`·`grounds` 는 배열로도 객체로도 저장돼 있다(스킬 편집기가 둘 다 낳는다). */
function asList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String).filter(Boolean)
  if (v && typeof v === 'object') return Object.keys(v as Record<string, unknown>)
  return []
}

export async function expandSkillCommand(
  prisma: PrismaService,
  userId: string,
  input: string,
): Promise<Expanded> {
  const plain: Expanded = { prompt: input, skillId: null, skillName: null }
  if (!input.startsWith('/')) return plain

  const head = input.slice(1)
  const skills = await prisma.skill.findMany({
    where: { OR: [{ ownerId: userId }, { published: true }] },
    select: {
      id: true, name: true, descript: true,
      versions: { orderBy: { seq: 'desc' }, take: 1, select: { steps: true, seq: true } },
    },
  })

  /**
   * 이름에 공백이 있다(«주간 보고»). 그래서 첫 토큰만 잘라 맞추면 틀린다.
   * **가장 긴 이름부터** 견준다 — 「주간」과 「주간 보고」가 둘 다 있을 때
   * 짧은 쪽이 긴 쪽을 가로채지 않게.
   */
  const hit = skills
    .filter((s) => head === s.name || head.startsWith(`${s.name} `) || head.startsWith(`${s.name}\n`))
    .sort((a, b) => b.name.length - a.name.length)[0]

  // 스킬이 아니면 건드리지 않는다 — `/usr/local` 로 시작하는 말도 그냥 말이다
  if (!hit) return plain

  const rest = head.slice(hit.name.length).trim()
  const steps = (hit.versions[0]?.steps ?? []) as Array<Record<string, unknown>>

  const lines: string[] = [`# 스킬 — ${hit.name}`]
  if (hit.descript) lines.push('', hit.descript)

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

  lines.push('', '## 요청', rest || '(덧붙인 말 없음 — 스킬을 그대로 수행한다)')

  return { prompt: lines.join('\n'), skillId: hit.id, skillName: hit.name }
}
