import { createHash } from 'node:crypto'
import { parse as parseYaml } from 'yaml'
import { SKILL_NAME_PATTERN, isSkillEntry, skillRootOf, skillRoots, type SkillImportFile } from '@waggle/contracts'

/**
 * 스킬 묶음 읽기 — **시드와 가져오기가 같은 것을 쓴다.**
 *
 * 전에는 시드 로더만 머리말을 읽었고, 그마저 `steps` 가 없으면 **본문을 통째로 버렸다.**
 * `story-estimate` 는 지시문이 세 줄인데 DB 에는 단계 0개로 들어갔다. 밖에서 온 스킬은
 * 거의 다 단계 선언 없이 본문만 있으므로, 같은 해석기로 가져왔으면 전부 빈 껍데기였다.
 */

/** 화면이 그리는 단계의 모양 — `SkillVersion.steps` 의 원소. */
export interface SkillStep {
  title: string
  /** «필요한 값» — `expandSkillCommand` 가 목록으로 읽는다. **문자열 배열이어야 한다.** */
  inputs?: string[]
  grounds?: string[]
  ask?: string
  check?: string
  /** 이 단계의 지시문. 화면은 안 그리고 프롬프트가 읽는다. */
  note?: string
}

export interface ParsedSkill {
  name: string
  descript: string
  /** 단계 절(`## step:<id>`)을 뺀 본문. 단계가 없으면 본문 전체. */
  body: string
  steps: SkillStep[]
  /** 뿌리 폴더 기준 경로 → 내용. `SKILL.md` 자신은 들어가지 않는다. */
  files: Record<string, string>
  /** 묶음을 찾은 폴더 (`''` = 맨 위). */
  root: string
  /** 머리말이 밝힌 출처. 없으면 부르는 쪽이 정한다. */
  origin?: string
}

export interface ParseProblem {
  path: string
  message: string
}

/** 이름 규칙 — `/이름` 으로 부르므로 줄바꿈·빗금이 있으면 부를 수 없다. 화면에서 만드는 이름과 한 벌이다. */
const NAME = SKILL_NAME_PATTERN

/**
 * `---` 로 감싼 머리말과 본문을 가른다. 머리말이 없으면 `null`.
 */
export function splitFrontmatter(raw: string): { head: Record<string, unknown>; body: string } | null {
  const text = raw.replace(/^﻿/, '')
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/.exec(text)
  if (!m) return null
  let head: unknown
  try {
    head = parseYaml(m[1])
  } catch {
    return null
  }
  if (!head || typeof head !== 'object' || Array.isArray(head)) return null
  return { head: head as Record<string, unknown>, body: (m[2] ?? '').replace(/\r\n/g, '\n') }
}

/**
 * 파일 목록을 스킬들로 묶는다.
 *
 * - `SKILL.md` 가 있는 폴더 하나 = 스킬 하나. 그 아래 파일은 그 스킬의 것이다.
 * - 어느 스킬에도 속하지 않은 `.md` 가 머리말에 `name` 을 가지면 **한 장짜리 스킬**이다
 *   (`seed-skills/*.md`, Claude 명령 파일).
 * - 나머지는 속할 곳이 없다고 알린다 — 조용히 버리지 않는다.
 */
export function readSkillPackages(files: SkillImportFile[]): { skills: ParsedSkill[]; problems: ParseProblem[] } {
  const roots = skillRoots(files.map((f) => f.path))
  const byRoot = new Map<string, { entry?: SkillImportFile; rest: SkillImportFile[] }>()
  const loose: SkillImportFile[] = []

  for (const f of files) {
    const root = skillRootOf(f.path, roots)
    if (root === null) {
      loose.push(f)
      continue
    }
    const slot = byRoot.get(root) ?? { rest: [] }
    const rel = root === '' ? f.path : f.path.slice(root.length + 1)
    if (isSkillEntry(f.path) && !rel.includes('/')) slot.entry = f
    else slot.rest.push({ path: rel, content: f.content })
    byRoot.set(root, slot)
  }

  const skills: ParsedSkill[] = []
  const problems: ParseProblem[] = []

  for (const [root, slot] of byRoot) {
    if (!slot.entry) continue
    const parsed = parseSkillMarkdown(slot.entry.content, root)
    if ('message' in parsed) {
      problems.push({ path: slot.entry.path, message: parsed.message })
      continue
    }
    const own: Record<string, string> = {}
    for (const f of slot.rest) own[f.path] = stripNul(f.content)
    skills.push({ ...parsed, files: own })
  }

  for (const f of loose) {
    if (isSkillEntry(f.path)) {
      // 스킬 폴더가 여럿인 묶음의 맨 위 `SKILL.md` — 묶음 안내문이다(`skillRoots`).
      problems.push({ path: f.path, message: '스킬 폴더가 여럿인 묶음의 맨 위 SKILL.md 는 안내문으로 보고 건너뜁니다.' })
      continue
    }
    if (!/\.md$/i.test(f.path)) {
      problems.push({ path: f.path, message: '어느 스킬에도 속하지 않는 파일입니다 — SKILL.md 가 있는 폴더 안에 두세요.' })
      continue
    }
    const parsed = parseSkillMarkdown(f.content, f.path)
    if ('message' in parsed) {
      problems.push({ path: f.path, message: parsed.message })
      continue
    }
    skills.push({ ...parsed, files: {} })
  }

  return { skills, problems }
}

/**
 * 함께 실려 오는 스킬의 출처 — `waggle`(·`waggle/…`)과 시드 팩(`bmad/…`, 각 `PACK.yaml` 의 `origin`).
 *
 * 화면은 출처로 묶는다(«Waggle» · «BMAD · Method» …). 이 이름은 **제품이 실어 온 것**이라는 뜻이다.
 */
const RESERVED_ORIGIN = /^(waggle|bmad)(\/|@|$)/i

/**
 * 가져온 스킬의 출처를 정한다.
 *
 * 머리말의 `origin` 은 **올린 사람이 적은 말**이다. 예전에는 그것이 가져온 자리보다 앞서서,
 * `origin: waggle` 한 줄이면 남이 만든 스킬이 목록의 «Waggle» 묶음에 함께 실려 온 것처럼
 * 섞였다. 제품의 출처를 주장하면 받지 않고 **가져온 자리**(`가져오기: …`)로 적는다.
 * 그 밖의 출처(`anthropic/skills` 같은 것)는 그대로 둔다 — 어디서 왔는지 알려 주는 말이다.
 */
export function importOrigin(claimed: string | undefined, source: string | undefined): string {
  const fallback = source ? `가져오기: ${source}` : '가져오기'
  const said = claimed?.trim()
  if (!said || RESERVED_ORIGIN.test(said)) return fallback
  return said
}

/**
 * 시드 폴더에서 **스킬로 읽을 파일**만 고른다.
 *
 * 스킬 폴더 안의 파일과 맨 위의 한 장짜리(`seed-skills/*.md`)뿐이다. 팩 폴더에 놓인
 * `PACK.yaml`·`WAGGLE.md`·`LICENSE`·`NOTICE.md` 는 스킬이 아니라 팩의 설명이다 —
 * 걸러 두지 않으면 부팅마다 「어느 스킬에도 속하지 않는 파일」 경고가 줄줄이 찍힌다.
 */
export function seedCandidates(files: SkillImportFile[]): SkillImportFile[] {
  const roots = skillRoots(files.map((f) => f.path))
  return files.filter((f) => skillRootOf(f.path, roots) !== null || (!f.path.includes('/') && f.path.endsWith('.md')))
}

/**
 * `SKILL.md` 한 장.
 *
 * 머리말은 Claude 스킬(`name`·`description`)과 Waggle 확장(`steps`·`params`·`origin`)을
 * 함께 읽는다. 모르는 키는 무시한다 — 밖에서 온 스킬은 `license`·`allowed-tools`·
 * `metadata` 같은 것을 달고 오고, 그것 때문에 거부하면 가져올 수 있는 게 없다.
 */
export function parseSkillMarkdown(raw: string, root: string): Omit<ParsedSkill, 'files'> | ParseProblem {
  const split = splitFrontmatter(raw)
  if (!split) return { path: root, message: '머리말(--- name: … ---)을 읽지 못했습니다.' }
  const { head, body } = split

  const name = typeof head.name === 'string' ? head.name.trim() : ''
  if (!name) return { path: root, message: '머리말에 name 이 없습니다.' }
  if (!NAME.test(name)) {
    return { path: root, message: `이름 「${name}」은 쓸 수 없습니다 — 64자 이하, 줄바꿈·빗금 없이.` }
  }

  const steps = toSteps(head.steps, body, head.params)
  return {
    name,
    descript: typeof head.description === 'string' ? head.description.trim().slice(0, 1024) : '',
    body: stripNul(steps.length > 0 ? withoutStepSections(body) : body).trim(),
    steps,
    root,
    ...(typeof head.origin === 'string' && head.origin.trim() ? { origin: head.origin.trim().slice(0, 120) } : {}),
  }
}

/**
 * 선언을 **화면이 아는 모양**으로 옮긴다.
 *
 * `SkillVersion.steps` 는 `[{ title, inputs, grounds, ask, check }]` 배열이다.
 * 처음에는 `.md` 의 선언을 그대로 넣었는데, 그건 객체라서 스킬 상세 화면이
 * `steps.map is not a function` 으로 **통째로 하얗게** 죽었다. 저장은 되는데
 * 화면이 안 열리는 것은 안 실은 것보다 나쁘다.
 */
function toSteps(raw: unknown, body: string, params: unknown): SkillStep[] {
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
  const needs = paramLines(params)
  return raw.map((r, i) => {
    const d = (r ?? {}) as Record<string, unknown>
    const id = typeof d.id === 'string' ? d.id : `${i + 1}단계`
    const rules = Array.isArray(d.rules) ? d.rules.map(String) : []
    const tools = Array.isArray(d.allowed_tools) ? d.allowed_tools.map(String) : []
    const note = section(body, id)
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
function paramLines(raw: unknown): string[] {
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
 * 본문을 `## ` 제목 줄로 자른다.
 *
 * 정규식으로 «다음 제목까지»를 잡지 않는다 — JS 에는 `\\Z` 가 없어서 끝을 표현하려면
 * 눈에 안 띄는 수를 써야 하고, id 에 정규식 문자가 섞이면 조용히 어긋난다.
 * 제목 줄로 잘라 놓고 고르는 편이 읽기 쉽고 틀릴 자리가 없다.
 */
function parts(body: string): Array<{ head: string; text: string }> {
  const out: Array<{ head: string; text: string }> = []
  const chunks = body.split(/^(?=##[ \t]+)/m)
  for (const chunk of chunks) {
    const m = /^##[ \t]+([^\n]*)\n?([\s\S]*)$/.exec(chunk)
    out.push(m ? { head: m[1].trim(), text: m[2] } : { head: '', text: chunk })
  }
  return out
}

/** 본문에서 `## step:<id>` 절만 떼어 온다. 없으면 빈 문자열. */
function section(body: string, id: string): string {
  return parts(body).find((p) => p.head === `step:${id}`)?.text.trim() ?? ''
}

/** 단계로 옮겨 간 절을 뺀 본문 — 같은 지시문이 프롬프트에 두 번 실리지 않게. */
function withoutStepSections(body: string): string {
  return parts(body)
    .filter((p) => !p.head.startsWith('step:'))
    .map((p) => (p.head ? `## ${p.head}\n${p.text}` : p.text))
    .join('')
}

/** Postgres 문자열 칸은 NUL 을 받지 않는다 — 그대로 넣으면 저장이 통째로 실패한다. */
function stripNul(s: string): string {
  return s.includes(' ') ? s.replace(/ /g, '') : s
}

/**
 * 판의 내용 지문. **같은 내용이면 새 판을 만들지 않는다** — 부팅할 때마다 시드가
 * 판을 하나씩 쌓으면 「지난 버전」이 의미 없는 목록이 된다.
 *
 * 키를 **정렬해서** 찍는다. `steps` 는 jsonb 칸이라 Postgres 가 키 순서를 제 방식대로
 * 다시 매긴다 — 그냥 `JSON.stringify` 하면 방금 넣은 것과 읽어 온 것의 지문이 달라져서,
 * api 와 worker 가 뜰 때마다 같은 스킬에 새 판이 하나씩 붙었다(실제로 3판까지 갔다).
 */
export function contentDigest(v: { descript: string; body: string; steps: unknown; files: Record<string, string> }): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical([v.descript, v.body, v.steps, v.files])))
    .digest('hex')
}

/** 객체의 키를 정렬한 사본. 배열의 순서는 뜻이 있으므로 건드리지 않는다. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical)
  if (v && typeof v === 'object') {
    const src = v as Record<string, unknown>
    return Object.fromEntries(Object.keys(src).sort().map((k) => [k, canonical(src[k])]))
  }
  return v
}

/** 딸린 파일의 목록 — 내용 없이 경로와 크기만. */
export function fileIndex(files: unknown): Array<{ path: string; bytes: number }> {
  if (!files || typeof files !== 'object' || Array.isArray(files)) return []
  return Object.entries(files as Record<string, unknown>)
    .filter(([, v]) => typeof v === 'string')
    .map(([path, v]) => ({ path, bytes: Buffer.byteLength(v as string, 'utf8') }))
    .sort((a, b) => a.path.localeCompare(b.path))
}
