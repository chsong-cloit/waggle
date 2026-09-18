/**
 * 스킬 출처(`Skill.origin`)를 사람이 읽는 말로.
 *
 * 서버가 적는 모양은 셋이다 — `waggle`, `bmad/<모듈>@<판>`, `가져오기: <어디서>`.
 * 없으면(`null`) 화면에서 직접 만든 것이다.
 */

const BMAD_MODULE: Record<string, string> = {
  core: 'Core',
  bmm: 'Method',
  bmb: 'Builder',
  cis: 'Creative Intelligence',
}

export interface OriginGroup {
  /** 묶는 열쇠 — 판이 달라도 같은 모듈이면 한 묶음이다. */
  key: string
  label: string
  /** 판 — 있으면 목록 옆에 작게 적는다. */
  version: string | null
  order: number
}

export function originGroup(origin: string | null | undefined): OriginGroup {
  if (!origin) return { key: 'made', label: '직접 만든 것', version: null, order: 0 }
  // 함께 실려 오는 것은 `waggle` 또는 `waggle/builtin` 로 온다 — 둘 다 같은 자리다.
  if (origin === 'waggle' || origin.startsWith('waggle/')) return { key: 'waggle', label: 'Waggle', version: null, order: 1 }

  const bmad = /^bmad\/([^@]+)(?:@(.+))?$/.exec(origin)
  if (bmad) {
    return {
      key: `bmad/${bmad[1]}`,
      label: `BMAD · ${BMAD_MODULE[bmad[1]] ?? bmad[1]}`,
      version: bmad[2] ?? null,
      order: 2,
    }
  }

  if (origin.startsWith('가져오기')) {
    return { key: origin, label: origin, version: null, order: 3 }
  }
  return { key: origin, label: origin, version: null, order: 4 }
}

/** 목록을 출처별로 묶는다. 묶음 순서는 직접 만든 것 → Waggle → BMAD → 가져온 것. */
export function groupByOrigin<T extends { origin?: string | null; name: string }>(items: T[]): Array<{ group: OriginGroup; items: T[] }> {
  const map = new Map<string, { group: OriginGroup; items: T[] }>()
  for (const it of items) {
    const g = originGroup(it.origin)
    const slot = map.get(g.key) ?? { group: g, items: [] }
    slot.items.push(it)
    map.set(g.key, slot)
  }
  return [...map.values()]
    .sort((a, b) => a.group.order - b.group.order || a.group.label.localeCompare(b.group.label))
    .map((g) => ({ ...g, items: [...g.items].sort((a, b) => a.name.localeCompare(b.name)) }))
}
