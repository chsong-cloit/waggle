/**
 * 업무 코어의 **순수 판정** — 판 조건 · 상태 저장 계획 · 전이 규칙 모양 · 첨부 내려받기 형식.
 *
 * DB 도 Nest 도 모른다 — 단위 시험(`work-rules.unit.ts`)이 그대로 부른다. 어긋난 입력은
 * `InvalidInput` 으로 던지고, 부르는 쪽(`guards.ts` 의 `rejectInvalid`)이 422 로 옮긴다.
 */

/** 입력이 규칙에 어긋났다 — 메시지는 사람에게 그대로 보인다. */
export class InvalidInput extends Error {}

/* ── 날짜 ─────────────────────────────────────────── */

/** `YYYY-MM-DD`(또는 ISO 시각) → Date. 못 읽으면 null — `Invalid Date` 를 DB 로 보내지 않는다. */
export function parseDay(raw: unknown): Date | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  const d = new Date(raw)
  return Number.isNaN(d.getTime()) ? null : d
}

/* ── 판 조건 ──────────────────────────────────────── */

/** 판 조건으로 받는 칸 — 이슈의 축 몇 개뿐이다. 프로젝트·스프린트·보관 여부는 판이 정한다. */
export const BOARD_FILTER_FIELDS: ReadonlySet<string> = new Set(['assigneeId', 'epicId', 'priority', 'typeKey', 'statusId', 'labels'])

/**
 * 판 조건 JSON → Prisma where 조각. 허용한 칸만, 허용한 모양(값 · 값 목록 · null)만 받는다.
 *
 * 받은 JSON 을 그대로 펼치면 `projectId`·`sprintId`·`archived` 를 조건이 덮어써 남의
 * 프로젝트 카드나 보관된 카드가 판에 선다. 모르는 칸은 조용히 버리지 않고 거절한다 —
 * 걸었다고 믿은 조건이 안 걸리면 판이 거짓말을 한다.
 */
export function boardFilterWhere(filters: unknown): Record<string, unknown> {
  if (filters === undefined || filters === null) return {}
  if (typeof filters !== 'object' || Array.isArray(filters)) {
    throw new InvalidInput('보드 조건의 모양이 올바르지 않습니다.')
  }
  const where: Record<string, unknown> = {}
  for (const [field, value] of Object.entries(filters as Record<string, unknown>)) {
    if (!BOARD_FILTER_FIELDS.has(field)) {
      throw new InvalidInput(`보드 조건으로 쓸 수 없는 칸입니다 — ${field}`)
    }
    const list = Array.isArray(value) ? value : [value]
    if (list.some((v) => v !== null && typeof v !== 'string')) {
      throw new InvalidInput(`보드 조건 «${field}»의 값이 올바르지 않습니다.`)
    }
    const strings = list.filter((v): v is string => typeof v === 'string')
    if (field === 'labels') where.labels = { hasSome: strings }
    else if (Array.isArray(value)) where[field] = { in: strings }
    else where[field] = value
  }
  return where
}

/* ── 상태 저장 ────────────────────────────────────── */

/** 완료 판정의 축 — contracts `StatusCategory` 와 같은 값이다(여기서는 런타임 import 를 두지 않는다). */
const STATUS_CATEGORIES: ReadonlySet<string> = new Set(['todo', 'doing', 'done'])

export interface StatusRowPlan { id?: string; name: string; category: 'todo' | 'doing' | 'done'; order: number }

export interface StatusSavePlan {
  rows: StatusRowPlan[]
  /** 이번 저장으로 사라지는 상태 */
  removed: Array<{ id: string; name: string }>
  /** 지우는 상태 → 옮겨 갈 남는 상태 */
  moveTo: Record<string, string>
  /** 이름이 바뀌는 남는 상태의 id — 맞바꾸는 저장이 유일 제약에 걸리지 않게 잠깐 비켜 둔다 */
  renamed: string[]
}

/**
 * 상태 일괄 저장의 **계획** — 무엇이 남고, 사라지고, 새로 생기고, 이슈가 어디로 가나.
 *
 * 남는 상태(id 가 있는 줄)는 고치고, 빠진 상태만 지우고, 새 줄은 만든다. 전부 지우고 다시
 * 만들면 상태를 가리키는 전이가 FK 로 함께 사라진다 — 이름 하나 고친 저장에 워크플로가 전멸했다.
 * 이슈가 남은 상태를 지울지는 이슈 수를 알아야 해서 부르는 쪽이 본다.
 */
export function planStatusSave(
  existing: ReadonlyArray<{ id: string; name: string }>,
  statuses: unknown,
  moveToRaw: unknown,
): StatusSavePlan {
  if (!Array.isArray(statuses) || statuses.length === 0) {
    throw new InvalidInput('상태가 하나도 없으면 저장할 수 없습니다.')
  }

  // 줄마다 모양을 먼저 본다 — 이름 없는 상태·모르는 범주는 보드에 그릴 수 없는 열이 된다.
  const rows: StatusRowPlan[] = statuses.map((raw, i) => {
    const s = (raw ?? {}) as { id?: unknown; name?: unknown; category?: unknown; order?: unknown }
    const name = typeof s.name === 'string' ? s.name.trim() : ''
    if (!name || name.length > 40) throw new InvalidInput('상태 이름은 1~40자여야 합니다.')
    if (typeof s.category !== 'string' || !STATUS_CATEGORIES.has(s.category)) {
      throw new InvalidInput(`«${name}»의 범주를 알 수 없습니다.`)
    }
    return {
      id: typeof s.id === 'string' && s.id ? s.id : undefined,
      name,
      category: s.category as StatusRowPlan['category'],
      order: Number.isInteger(s.order) ? (s.order as number) : i,
    }
  })

  // 이름은 프로젝트 안에서 하나뿐이다(DB 유일 제약). 저장 도중 500 으로 떨어지기 전에 말한다.
  const names = new Set<string>()
  for (const r of rows) {
    if (names.has(r.name)) throw new InvalidInput(`같은 이름의 상태가 둘 있습니다 — «${r.name}»`)
    names.add(r.name)
  }
  if (!rows.some((r) => r.category === 'done')) {
    throw new InvalidInput('완료 범주인 상태가 최소 하나 있어야 합니다.')
  }

  // id 가 붙은 줄은 **이 프로젝트의 상태**여야 한다. 남의 프로젝트 상태 id 를 실어 보내면
  // 그 행을 고치거나(남의 보드가 바뀐다) 같은 id 로 만들다 실패한다.
  const byId = new Map(existing.map((s) => [s.id, s]))
  const kept = new Set<string>()
  for (const r of rows) {
    if (!r.id) continue
    if (!byId.has(r.id) || kept.has(r.id)) throw new InvalidInput('이 프로젝트의 상태가 아닌 줄이 있습니다.')
    kept.add(r.id)
  }
  const removed = existing.filter((s) => !kept.has(s.id)).map((s) => ({ id: s.id, name: s.name }))
  const removedIds = new Set(removed.map((s) => s.id))

  // 이동 대상 — 지우는 상태에서 **남는 상태로만** 간다. 함께 지워지는 상태나 남의 상태로
  // 옮기면 이슈는 여전히 갈 곳이 없다.
  const moveTo: Record<string, string> = {}
  if (moveToRaw !== undefined && moveToRaw !== null) {
    if (typeof moveToRaw !== 'object' || Array.isArray(moveToRaw)) {
      throw new InvalidInput('옮겨 갈 상태가 올바르지 않습니다. 남는 상태로만 옮길 수 있습니다.')
    }
    for (const [from, to] of Object.entries(moveToRaw as Record<string, unknown>)) {
      if (!removedIds.has(from) || typeof to !== 'string' || !kept.has(to)) {
        throw new InvalidInput('옮겨 갈 상태가 올바르지 않습니다. 남는 상태로만 옮길 수 있습니다.')
      }
      moveTo[from] = to
    }
  }

  const renamed = rows.filter((r) => r.id && byId.get(r.id)!.name !== r.name).map((r) => r.id!)
  return { rows, removed, moveTo, renamed }
}

/* ── 전이 규칙 ────────────────────────────────────── */

/**
 * 전이 실행기(`transition.service`)가 **실제로 아는** 규칙 종류 — 조건 · 검사 · 후처리.
 *
 * 워크플로 저장이 이 목록 밖의 것을 거절한다. 예전에는 모르는 조건이 「통과」로, 모르는
 * 후처리가 「아무 일 없음」으로 조용히 돌았다 — 화면에서 «담당을 비운다»를 고르고 저장하면
 * 저장은 됐는데 옮겨도 담당이 그대로였다. 새 종류는 실행 코드와 **함께** 여기에 더한다.
 */
export const CONDITION_TYPES: readonly string[] = ['role', 'assignee_self', 'reporter_self', 'has_assignee', 'has_size']
export const VALIDATOR_TYPES: readonly string[] = ['dod_checked', 'assignee_required', 'size_required', 'field_required', 'subtasks_done']
export const POST_FUNCTION_TYPES: readonly string[] = ['set_done_at', 'clear_assignee']

const ROLES: readonly string[] = ['admin', 'lead', 'member']

/**
 * 전이 한 줄의 규칙 세 칸을 본다 — 배열이고, 줄마다 실행기가 아는 종류이고, 값이 빠지지
 * 않았는가(역할 없는 «역할» 조건, 칸 없는 «필수 칸» 검사는 실행기가 읽지 못한다).
 */
export function checkTransitionRules(name: string, t: { conditions?: unknown; validators?: unknown; postFunctions?: unknown }): {
  conditions: unknown[]; validators: unknown[]; postFunctions: unknown[]
} {
  const conditions = ruleList(t.conditions, CONDITION_TYPES, `«${name}»의 옮길 수 있는 사람`)
  const validators = ruleList(t.validators, VALIDATOR_TYPES, `«${name}»의 채워져야 하는 것`)
  const postFunctions = ruleList(t.postFunctions, POST_FUNCTION_TYPES, `«${name}»의 옮긴 뒤 할 일`)
  if ((conditions as Array<{ type: string; role?: unknown }>).some((c) => c.type === 'role' && !ROLES.includes(String(c.role)))) {
    throw new InvalidInput(`«${name}»의 역할 조건에 역할이 없습니다.`)
  }
  if ((validators as Array<{ type: string; field?: unknown }>).some((v) => v.type === 'field_required' && (typeof v.field !== 'string' || !v.field))) {
    throw new InvalidInput(`«${name}»의 필수 칸 검사에 칸이 없습니다.`)
  }
  return { conditions, validators, postFunctions }
}

function ruleList(list: unknown, known: readonly string[], where: string): unknown[] {
  if (list === undefined || list === null) return []
  if (!Array.isArray(list)) throw new InvalidInput(`${where} 칸의 모양이 올바르지 않습니다.`)
  for (const item of list) {
    const type = (item as { type?: unknown } | null)?.type
    if (typeof type !== 'string' || !known.includes(type)) {
      throw new InvalidInput(`${where}에 실행할 수 없는 종류가 있습니다 — ${String(type ?? '(종류 없음)')}`)
    }
  }
  return list
}

/* ── 첨부 내려받기 ────────────────────────────────── */

/**
 * 브라우저 안에서 **바로 열어도 되는** 종류 — 그림·pdf·일반 글.
 *
 * 형식은 올린 사람이 적어 보낸 값이다. 그대로 inline 으로 내주면 `text/html`·`image/svg+xml`
 * 로 올린 파일이 Waggle 주소 아래에서 열려 **스크립트가 돈다** — 보는 사람의 세션으로.
 */
const INLINE_SAFE: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain'])

/**
 * 첨부를 내려줄 때의 형식과 여는 방식. 안전한 종류만 inline, 나머지는 내려받기(attachment).
 * 헤더에 실을 수 없는 값(줄바꿈 등)이 섞인 형식은 «알 수 없는 파일»로 낸다.
 * (`nosniff` 는 부르는 쪽이 늘 붙인다 — 브라우저가 내용을 보고 형식을 짐작하지 못하게.)
 */
export function downloadDisposition(mimeType: string): { contentType: string; inline: boolean } {
  const base = String(mimeType ?? '').split(';')[0].trim().toLowerCase()
  if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(base)) {
    return { contentType: 'application/octet-stream', inline: false }
  }
  // 글은 문자 집합을 붙여 낸다 — 적어 보낸 것이 있으면 그것, 없으면 utf-8.
  const charset = /;\s*charset=([a-z0-9_-]+)\s*$/i.exec(String(mimeType))?.[1]?.toLowerCase() ?? 'utf-8'
  return {
    contentType: base === 'text/plain' ? `text/plain; charset=${charset}` : base,
    inline: INLINE_SAFE.has(base),
  }
}
