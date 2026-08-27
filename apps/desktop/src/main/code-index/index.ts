/**
 * 코드 색인 — **파일이 있는 곳에서 만든다.**
 *
 * 서버가 아니라 여기에 있는 이유:
 *
 *  ① **약속을 지킨다.** 서버는 사용자의 파일 본문을 갖지 않는다(A-14). 그런데 색인은
 *    그 파일들의 지도다 — 서버 DB 에 두면 본문만 안 보낸 것이지 내용은 건너간 셈이다.
 *  ② **폴더 단위가 된다.** 예전에는 세션마다 한 벌씩 만들어 DB 에 쌓았다. 같은 저장소로
 *    세션 열 개를 열면 같은 지도가 열 벌이었고, 세션을 닫아도 지워지지 않았다.
 *    여기서는 **작업 폴더 하나에 지도 하나**다.
 *  ③ **늘 최신이다.** 파일 옆에 있으니 다시 만들 때 왕복이 없다.
 *
 * 지도는 메모리에 두고, 앱을 껐다 켜도 살아남게 디스크에도 적는다 — 큰 저장소를
 * 매번 처음부터 훑으면 첫 질문이 몇 분씩 걸린다.
 */
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, readdir, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { extractSymbols, extractUsages, isTestPath, rankFiles, skipPath } from './symbols.js'

/** 한 번에 색인할 파일 수 상한 — 넘으면 잘렸다고 밝힌다. */
const FILE_CAP = 4_000
/** 이보다 큰 파일은 건너뛴다 — 미니파이·생성 파일이다. */
const BYTE_CAP = 400_000
/** 순위표에 담아 둘 파일 수. */
const RANK_KEEP = 200
/** 이 개수마다 이벤트 루프에 자리를 내준다 — 색인 도중 앱이 굳지 않게. */
const YIELD_EVERY = 200

const breathe = () => new Promise<void>((r) => setImmediate(r))

export interface IndexSymbol { name: string; kind: string; path: string; line: number }
export interface IndexRef { name: string; defPath: string; path: string; line: number; isTest: boolean }

interface CodeIndex {
  workdir: string
  state: 'ready' | 'degraded'
  builtAt: string
  fileCount: number
  symbolCount: number
  refCount: number
  truncated: boolean
  error?: string
  symbols: IndexSymbol[]
  refs: IndexRef[]
  ranked: Array<{ path: string; score: number }>
}

/** 작업 폴더 하나에 지도 하나. 세션 수와 무관하다. */
const memory = new Map<string, CodeIndex>()
let diskDir: string | null = null

/** 디스크 자리를 알려 준다(앱의 userData). 안 주면 메모리에만 산다. */
export function setIndexDir(dir: string): void {
  diskDir = dir
}

const slot = (workdir: string) =>
  diskDir ? join(diskDir, `${createHash('sha256').update(workdir).digest('hex').slice(0, 16)}.json`) : null

/* ── 파일 훑기 ─────────────────────────────────────────── */

async function listFiles(root: string, dir = root, depth = 0, acc: Array<{ path: string; bytes: number }> = []) {
  if (depth > 8 || acc.length > FILE_CAP * 2) return acc
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return acc
  }
  for (const e of entries) {
    const abs = join(dir, e.name)
    const rel = relative(root, abs)
    if (skipPath(rel)) continue
    if (e.isDirectory()) await listFiles(root, abs, depth + 1, acc)
    else {
      try {
        const info = await stat(abs)
        acc.push({ path: rel, bytes: info.size })
      } catch { /* 못 읽는 파일은 지도에 없다 */ }
    }
  }
  return acc
}

/* ── 만들기 ────────────────────────────────────────────── */

export async function buildIndex(workdir: string): Promise<Omit<CodeIndex, 'symbols' | 'refs' | 'ranked'>> {
  const root = resolve(workdir)
  try {
    const all = await listFiles(root)
    const eligible = all.filter((f) => f.bytes <= BYTE_CAP)
    const files = eligible.slice(0, FILE_CAP)

    // ① 정의 모으기
    const contents = new Map<string, string>()
    const defs = new Map<string, Array<{ path: string; kind: string; line: number }>>()
    let seen = 0
    for (const f of files) {
      let content: string
      try {
        content = await readFile(join(root, f.path), 'utf8')
      } catch {
        continue // 바이너리거나 권한 밖 — 지도에 없다
      }
      if (content.length > BYTE_CAP) continue
      contents.set(f.path, content)
      for (const sym of extractSymbols(f.path, content)) {
        const list = defs.get(sym.name) ?? []
        list.push({ path: f.path, kind: sym.kind, line: sym.line })
        defs.set(sym.name, list)
      }
      if (++seen % YIELD_EVERY === 0) await breathe()
    }

    // ② 참조 잇기 — 정의된 이름만 본다
    const refs: IndexRef[] = []
    const edges = new Map<string, Set<string>>()
    seen = 0
    for (const [path, content] of contents) {
      for (const [name, line] of extractUsages(content)) {
        const targets = defs.get(name)
        if (!targets) continue
        for (const t of targets) {
          if (t.path === path) continue // 자기 파일 안은 참조가 아니다
          refs.push({ name, defPath: t.path, path, line, isTest: isTestPath(path) })
          const to = edges.get(path) ?? new Set<string>()
          to.add(t.path)
          edges.set(path, to)
        }
      }
      if (++seen % YIELD_EVERY === 0) await breathe()
    }

    const symbols: IndexSymbol[] = []
    for (const [name, list] of defs) for (const d of list) symbols.push({ name, ...d })

    // **한 개도 못 읽었으면 «완료»가 아니다.** 파일이 있는데 전부 실패했다면
    // 무언가 잘못된 것이고, 그걸 ready 라고 부르면 사람이 빈 지도를 믿게 된다.
    if (contents.size === 0 && files.length > 0) {
      const bad: CodeIndex = {
        workdir: root, state: 'degraded', builtAt: new Date().toISOString(),
        fileCount: 0, symbolCount: 0, refCount: 0, truncated: false,
        error: `${files.length}개 후보 파일을 한 개도 읽지 못했습니다.`,
        symbols: [], refs: [], ranked: [],
      }
      await remember(bad)
      return summary(bad)
    }

    const built: CodeIndex = {
      workdir: root,
      state: 'ready',
      builtAt: new Date().toISOString(),
      fileCount: contents.size,
      symbolCount: symbols.length,
      refCount: refs.length,
      truncated: eligible.length > FILE_CAP,
      symbols,
      refs,
      ranked: rankFiles(edges).slice(0, RANK_KEEP),
    }
    await remember(built)
    return summary(built)
  } catch (e) {
    const bad: CodeIndex = {
      workdir: root, state: 'degraded', builtAt: new Date().toISOString(),
      fileCount: 0, symbolCount: 0, refCount: 0, truncated: false,
      error: e instanceof Error ? e.message : String(e),
      symbols: [], refs: [], ranked: [],
    }
    await remember(bad)
    return summary(bad)
  }
}

const summary = (i: CodeIndex) => ({
  workdir: i.workdir, state: i.state, builtAt: i.builtAt,
  fileCount: i.fileCount, symbolCount: i.symbolCount, refCount: i.refCount,
  truncated: i.truncated, ...(i.error ? { error: i.error } : {}),
})

async function remember(index: CodeIndex): Promise<void> {
  memory.set(index.workdir, index)
  const file = slot(index.workdir)
  if (!file) return
  try {
    await mkdir(diskDir!, { recursive: true })
    await writeFile(file, JSON.stringify(index), 'utf8')
  } catch { /* 못 적어도 메모리에는 있다 — 다음 실행에서 다시 만들 뿐이다 */ }
}

async function recall(workdir: string): Promise<CodeIndex | null> {
  const root = resolve(workdir)
  const hit = memory.get(root)
  if (hit) return hit
  const file = slot(root)
  if (!file || !existsSync(file)) return null
  try {
    const saved = JSON.parse(await readFile(file, 'utf8')) as CodeIndex
    memory.set(root, saved)
    return saved
  } catch {
    return null
  }
}

/* ── 묻기 ──────────────────────────────────────────────── */

export async function indexStatus(workdir: string) {
  const i = await recall(workdir)
  return i ? summary(i) : { workdir: resolve(workdir), state: 'none' as const }
}

/**
 * 저장소의 **뼈대** — 중심부터 몇 개.
 *
 * 알파벳순 목록은 어디부터 볼지 말해 주지 않는다. 많이 불리는 파일과 그 안의
 * 심볼을 먼저 주면 모델이 스스로 길을 찾는다.
 */
export async function repoMap(workdir: string, mentioned: string[] = [], limit = 30) {
  const i = await recall(workdir)
  if (!i || i.state !== 'ready') return { state: i?.state ?? 'none', files: [] }

  // 언급된 것이 있으면 그쪽으로 순위를 기울인다.
  const ranked = mentioned.length > 0
    ? rankFiles(edgesOf(i), boostOf(i, mentioned)).slice(0, RANK_KEEP)
    : i.ranked

  const byPath = new Map<string, IndexSymbol[]>()
  for (const s of i.symbols) {
    const list = byPath.get(s.path) ?? []
    if (list.length < 12) list.push(s)
    byPath.set(s.path, list)
  }

  return {
    state: 'ready' as const,
    files: ranked.slice(0, limit).map((r) => ({
      path: r.path,
      score: r.score,
      symbols: (byPath.get(r.path) ?? []).map((s) => ({ name: s.name, kind: s.kind, line: s.line })),
    })),
  }
}

function edgesOf(i: CodeIndex): Map<string, Set<string>> {
  const edges = new Map<string, Set<string>>()
  for (const r of i.refs) {
    const to = edges.get(r.path) ?? new Set<string>()
    to.add(r.defPath)
    edges.set(r.path, to)
  }
  return edges
}

function boostOf(i: CodeIndex, mentioned: string[]): Map<string, number> {
  const boost = new Map<string, number>()
  const paths = new Set(i.symbols.map((s) => s.path))
  for (const m of mentioned) {
    for (const p of paths) if (p.includes(m)) boost.set(p, (boost.get(p) ?? 1) + 5)
    for (const s of i.symbols) if (s.name === m) boost.set(s.path, (boost.get(s.path) ?? 1) + 5)
  }
  return boost
}

export async function findSymbols(workdir: string, name?: string) {
  const i = await recall(workdir)
  if (!i) return { symbols: [] }
  const hits = name ? i.symbols.filter((s) => s.name === name) : i.symbols.slice(0, 200)
  return { symbols: hits.slice(0, 200) }
}

/** 「이걸 고치면 어디가 흔들리나」 — 참조와 테스트를 함께 준다. */
export async function impact(workdir: string, name: string) {
  const i = await recall(workdir)
  if (!i) return { symbol: name, definitions: [], usedBy: [], tests: [] }
  const definitions = i.symbols.filter((s) => s.name === name)
  const hits = i.refs.filter((r) => r.name === name)
  return {
    symbol: name,
    definitions: definitions.map((d) => ({ path: d.path, line: d.line, kind: d.kind })),
    usedBy: [...new Set(hits.filter((r) => !r.isTest).map((r) => r.path))],
    tests: [...new Set(hits.filter((r) => r.isTest).map((r) => r.path))],
  }
}
