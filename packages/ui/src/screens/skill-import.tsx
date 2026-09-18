import { useRef, useState } from 'react'
import {
  SKILL_FILE_BYTES,
  SKILL_IMPORT_CHUNK_BYTES,
  SKILL_IMPORT_MAX_FILES,
  skillRootOf,
  skillRoots,
  type SkillImportFile,
  type SkillImportOutcome,
  type SkillImportResult,
} from '@waggle/contracts'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'

/**
 * 스킬 가져오기 — **폴더를 고르면 끝이다.**
 *
 * 팀이 이미 쓰는 스킬은 대개 폴더로 있다 — `.claude/skills/`, BMAD 설치, 누가 보내 준 묶음.
 * 그걸 한 장씩 「새 스킬」로 옮겨 적게 하면 아무도 안 옮긴다.
 *
 * 순서는 늘 **미리 보기 → 가져오기**다. 무엇이 새로 생기고 무엇이 이름이 겹쳐 건너뛰는지
 * 먼저 보여 준다(`dryRun`). 서버가 한 번에 받는 양에 한도가 있어서, 보낼 때는 **스킬 단위로
 * 끊어** 여러 번 보낸다 — 스킬 하나가 두 요청에 쪼개지면 서버는 반쪽짜리 스킬을 본다.
 */

/** 폴더를 통째로 고르면 따라 들어오는 것들 — 스킬 자료가 아니다. */
const SKIP_DIR = /(^|\/)(node_modules|\.git|__pycache__|\.venv|dist|build)(\/|$)/

interface Picked {
  files: SkillImportFile[]
  source: string
  /** 읽지 않고 뺀 것 — 크기·글자가 아닌 파일. */
  skipped: string[]
}

type Phase =
  | { kind: 'pick' }
  | { kind: 'reading' }
  | { kind: 'preview'; picked: Picked; result: SkillImportResult }
  | { kind: 'importing'; done: number; total: number }
  | { kind: 'done'; result: SkillImportResult }

const utf8 = new TextEncoder()

export function SkillImport({
  isAdmin, onClose, onImported,
}: { isAdmin: boolean; onClose: () => void; onImported: (firstId: string | null) => void }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'pick' })
  const [scope, setScope] = useState<'mine' | 'common'>('mine')
  const [replace, setReplace] = useState(false)
  const [paste, setPaste] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const filesInput = useRef<HTMLInputElement>(null)

  const run = async (picked: Picked, dryRun: boolean) => {
    const chunks = chunk(picked.files)
    const merged: SkillImportResult = { dryRun, skills: [], problems: [] }
    for (let i = 0; i < chunks.length; i++) {
      if (!dryRun) setPhase({ kind: 'importing', done: i, total: chunks.length })
      const r = await api.post<SkillImportResult>('/api/skills/import', {
        files: chunks[i], source: picked.source, scope, onConflict: replace ? 'replace' : 'skip', dryRun,
      })
      merged.skills.push(...r.skills)
      merged.problems.push(...r.problems)
    }
    // 요청을 나눠 보냈으므로 **요청 사이의 이름 겹침**은 서버가 못 본다. 미리 보기에서 잡아 둔다.
    const seen = new Set<string>()
    for (const s of merged.skills) {
      if (seen.has(s.name) && s.action !== 'skip') Object.assign(s, { action: 'skip', note: '같은 이름이 이 묶음에 한 번 더 있습니다.' })
      seen.add(s.name)
    }
    return merged
  }

  const preview = async (picked: Picked) => {
    setErr(null)
    if (picked.files.length === 0) {
      setPhase({ kind: 'pick' })
      setErr('스킬로 읽을 파일이 없습니다. SKILL.md 가 있는 폴더를 고르거나, 머리말(--- name: … ---)이 있는 .md 를 고르세요.')
      return
    }
    try {
      setPhase({ kind: 'reading' })
      setPhase({ kind: 'preview', picked, result: await run(picked, true) })
    } catch (e) {
      setPhase({ kind: 'pick' })
      setErr((e as ApiError).text)
    }
  }

  const commit = async (picked: Picked) => {
    setErr(null)
    try {
      const result = await run(picked, false)
      setPhase({ kind: 'done', result })
      onImported(result.skills.find((s) => s.action !== 'skip' && s.id)?.id ?? null)
    } catch (e) {
      // 앞 묶음은 이미 들어갔을 수 있다 — 목록을 다시 읽게 하고, 무엇이 실패했는지 말한다
      onImported(null)
      setPhase({ kind: 'pick' })
      setErr(`가져오는 도중 멈췄습니다 — ${(e as ApiError).text}. 앞서 보낸 스킬은 들어갔을 수 있으니 목록을 확인하세요.`)
    }
  }

  const choose = async (list: FileList | null, folder: boolean) => {
    if (!list || list.length === 0) return
    setPhase({ kind: 'reading' })
    await preview(await readPicked(Array.from(list), folder))
  }

  const counts = (skills: SkillImportOutcome[]) => ({
    create: skills.filter((s) => s.action === 'create').length,
    update: skills.filter((s) => s.action === 'update').length,
    skip: skills.filter((s) => s.action === 'skip').length,
  })

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="스킬 가져오기">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl border border-line bg-panel">
        <div className="flex flex-none items-center gap-2 border-b border-line px-4 py-3">
          <h2 className="m-0 text-body font-semibold text-foreground">스킬 가져오기</h2>
          <div className="flex-1" />
          <button onClick={onClose} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:text-foreground">닫기</button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {err && <p className="m-0 mb-3 rounded-md border border-danger bg-danger-surface px-3 py-2 text-body-sm text-danger">{err}</p>}

          {(phase.kind === 'pick' || phase.kind === 'reading') && (
            <>
              <p className="m-0 text-body-sm text-ink-secondary">
                <code className="font-mono text-mono-sm">SKILL.md</code> 가 있는 폴더 하나가 스킬 하나입니다. 옆의 파일(단계·템플릿·체크리스트)도
                함께 들어와 스킬이 필요할 때 읽습니다. <code className="font-mono text-mono-sm">.claude/skills</code> 처럼 스킬 폴더가 여럿 든 폴더를 골라도 됩니다.
              </p>

              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  onClick={() => folderInput.current?.click()}
                  disabled={phase.kind === 'reading'}
                  className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
                >
                  폴더 고르기
                </button>
                <button
                  onClick={() => filesInput.current?.click()}
                  disabled={phase.kind === 'reading'}
                  className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
                >
                  .md 파일 고르기
                </button>
                {/* 폴더 선택은 표준 속성이 아니라 JSX 타입에 없다 — 브라우저와 Electron 모두 지원한다 */}
                <input
                  ref={folderInput} type="file" multiple hidden
                  {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                  onChange={(e) => { void choose(e.target.files, true); e.target.value = '' }}
                />
                <input
                  ref={filesInput} type="file" multiple hidden accept=".md,.markdown"
                  onChange={(e) => { void choose(e.target.files, false); e.target.value = '' }}
                />
              </div>

              <label className="mt-4 block text-label text-ink-secondary">또는 SKILL.md 내용 붙여넣기</label>
              <textarea
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
                rows={6}
                placeholder={'---\nname: 주간 보고\ndescription: 이번 주 한 일을 이슈에서 모아 정리한다\n---\n\n# 절차\n1. …'}
                className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-mono-sm text-foreground"
              />
              <div className="mt-2 flex justify-end">
                <button
                  onClick={() => void preview({ files: [{ path: 'SKILL.md', content: paste }], source: '붙여넣기', skipped: [] })}
                  disabled={!paste.trim() || phase.kind === 'reading'}
                  className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
                >
                  미리 보기
                </button>
              </div>

              <Options isAdmin={isAdmin} scope={scope} setScope={setScope} replace={replace} setReplace={setReplace} />
              {phase.kind === 'reading' && <p className="m-0 mt-3 text-body-sm text-ink-secondary">파일을 읽고 있습니다.</p>}
            </>
          )}

          {phase.kind === 'preview' && (() => {
            const c = counts(phase.result.skills)
            return (
              <>
                <p className="m-0 text-body-sm text-foreground">
                  <span className="font-semibold">{phase.picked.source}</span> — 새로 {c.create}개 · 새 버전 {c.update}개 · 건너뜀 {c.skip}개
                </p>
                <Options isAdmin={isAdmin} scope={scope} setScope={setScope} replace={replace} setReplace={setReplace} onChange={() => void preview(phase.picked)} />
                <OutcomeTable skills={phase.result.skills} />
                <Problems problems={phase.result.problems} skipped={phase.picked.skipped} />
              </>
            )
          })()}

          {phase.kind === 'importing' && (
            <p className="m-0 text-body-sm text-foreground">가져오는 중입니다 — {phase.done} / {phase.total} 묶음</p>
          )}

          {phase.kind === 'done' && (() => {
            const c = counts(phase.result.skills)
            return (
              <>
                <p className="m-0 text-body-sm text-foreground">
                  새로 {c.create}개 · 새 버전 {c.update}개를 가져왔습니다. 건너뛴 것 {c.skip}개.
                </p>
                <p className="m-0 mt-1 text-body-sm text-ink-secondary">
                  세션에서 <code className="font-mono text-mono-sm">/이름</code> 으로 부릅니다.
                  {scope === 'mine' ? ' 팀 전원이 쓰게 하려면 관리자가 공통으로 배포합니다.' : ''}
                </p>
                <OutcomeTable skills={phase.result.skills} />
              </>
            )
          })()}
        </div>

        <div className="flex flex-none justify-end gap-2 border-t border-line px-4 py-3">
          {phase.kind === 'preview' && (
            <>
              <button onClick={() => setPhase({ kind: 'pick' })} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">다시 고르기</button>
              <button
                onClick={() => void commit(phase.picked)}
                disabled={counts(phase.result.skills).create + counts(phase.result.skills).update === 0}
                className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
              >
                가져오기
              </button>
            </>
          )}
          {phase.kind === 'done' && (
            <button onClick={onClose} className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover">닫기</button>
          )}
        </div>
      </div>
    </div>
  )
}

function Options({
  isAdmin, scope, setScope, replace, setReplace, onChange,
}: {
  isAdmin: boolean
  scope: 'mine' | 'common'
  setScope: (s: 'mine' | 'common') => void
  replace: boolean
  setReplace: (v: boolean) => void
  /** 미리 보기 중이면 바꾼 옵션으로 다시 물어본다 — 겹침 판정이 옵션에 달려 있다. */
  onChange?: () => void
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-body-sm text-foreground">
      {/* 공통으로 바로 넣는 것은 배포와 같은 일이라 관리자만 — 아니면 고를 자리를 그리지 않는다 */}
      {isAdmin && (
        <fieldset className="m-0 flex items-center gap-3 border-0 p-0">
          <legend className="sr-only">어디로</legend>
          {(['mine', 'common'] as const).map((s) => (
            <label key={s} className="flex items-center gap-1.5">
              <input type="radio" name="skill-import-scope" checked={scope === s} onChange={() => { setScope(s); queueMicrotask(() => onChange?.()) }} />
              {s === 'mine' ? '내 것으로' : '공통으로 (전원에게 배포)'}
            </label>
          ))}
        </fieldset>
      )}
      <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={replace} onChange={(e) => { setReplace(e.target.checked); queueMicrotask(() => onChange?.()) }} />
        같은 이름이 있으면 새 버전으로 얹기
      </label>
    </div>
  )
}

const ACTION_LABEL: Record<SkillImportOutcome['action'], string> = { create: '새로', update: '새 버전', skip: '건너뜀' }

function OutcomeTable({ skills }: { skills: SkillImportOutcome[] }) {
  if (skills.length === 0) return null
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full border-collapse text-body-sm">
        <thead>
          <tr className="border-b border-line text-left">
            {['스킬', '파일', '', '메모'].map((h, i) => (
              <th key={i} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {skills.map((s, i) => (
            <tr key={`${s.root}-${i}`} className="border-b border-line align-top">
              <td className="px-2 py-1.5">
                <p className="m-0 text-foreground">{s.name}</p>
                <p className="m-0 font-mono text-mono-sm text-ink-secondary">{s.root}</p>
              </td>
              <td className="px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{s.fileCount}</td>
              <td className="px-2 py-1.5">
                <span className={cn('rounded-sm px-1.5 py-0.5 text-label', s.action === 'skip' ? 'bg-inset text-ink-secondary' : 'bg-accent-surface text-foreground')}>
                  {ACTION_LABEL[s.action]}
                </span>
              </td>
              <td className="px-2 py-1.5 text-label text-ink-secondary">{s.note ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Problems({ problems, skipped }: { problems: SkillImportResult['problems']; skipped: string[] }) {
  if (problems.length === 0 && skipped.length === 0) return null
  return (
    <details className="mt-3 rounded-md border border-line px-3 py-2">
      <summary className="cursor-pointer text-body-sm text-foreground">읽지 못한 것 {problems.length + skipped.length}건</summary>
      <ul className="m-0 mt-2 list-none">
        {problems.map((p, i) => (
          <li key={`p${i}`} className="py-0.5 text-label">
            <span className="font-mono text-ink-secondary">{p.path}</span> <span className="text-foreground">— {p.message}</span>
          </li>
        ))}
        {skipped.map((p) => (
          <li key={p} className="py-0.5 text-label">
            <span className="font-mono text-ink-secondary">{p}</span> <span className="text-foreground">— 글 파일이 아니거나 너무 큽니다</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

/* ── 고른 파일 읽기 ─────────────────────────────────── */

async function readPicked(list: File[], folder: boolean): Promise<Picked> {
  const entries = list
    .map((f) => ({ f, path: (folder && f.webkitRelativePath) || f.name }))
    .filter((e) => !SKIP_DIR.test(e.path) && !e.path.split('/').some((seg) => seg.startsWith('.') && seg !== '.claude'))

  const roots = skillRoots(entries.map((e) => e.path))
  // 스킬 폴더가 있으면 **그 안의 파일만** 보낸다. 저장소를 통째로 고르면 README·소스가 딸려 와
  // 「어느 스킬에도 속하지 않는 파일」이 수백 줄 뜬다. 스킬 폴더가 없으면 한 장짜리 .md 로 본다.
  const wanted = roots.size > 0
    ? entries.filter((e) => skillRootOf(e.path, roots) !== null)
    : entries.filter((e) => /\.md$/i.test(e.path))

  const files: SkillImportFile[] = []
  const skipped: string[] = []
  for (const e of wanted) {
    if (e.f.size > SKILL_FILE_BYTES) { skipped.push(e.path); continue }
    const content = await e.f.text()
    // 글자가 아닌 파일(그림·압축)은 NUL 이 섞여 있다 — 글자로 읽어 보내면 깨진 채 저장된다
    if (content.includes(' ')) { skipped.push(e.path); continue }
    files.push({ path: e.path, content })
  }

  const top = entries[0]?.path.split('/')[0]
  return { files, skipped, source: folder && top ? top : (list.length === 1 ? list[0].name : `.md ${list.length}개`) }
}

/**
 * 스킬 단위로 끊는다 — **한 스킬이 두 요청에 쪼개지지 않게.** 한 스킬이 한도보다 크면
 * 그 스킬만 따로 보낸다(서버가 거절하면 그 이유가 그대로 보인다).
 */
function chunk(files: SkillImportFile[]): SkillImportFile[][] {
  const roots = skillRoots(files.map((f) => f.path))
  const groups = new Map<string, SkillImportFile[]>()
  for (const f of files) {
    const key = skillRootOf(f.path, roots) ?? ` ${f.path}`
    groups.set(key, [...(groups.get(key) ?? []), f])
  }

  const out: SkillImportFile[][] = []
  let cur: SkillImportFile[] = []
  let bytes = 0
  for (const g of groups.values()) {
    const size = g.reduce((n, f) => n + utf8.encode(f.content).length + f.path.length + 32, 0)
    if (cur.length > 0 && (bytes + size > SKILL_IMPORT_CHUNK_BYTES || cur.length + g.length > SKILL_IMPORT_MAX_FILES)) {
      out.push(cur)
      cur = []
      bytes = 0
    }
    cur.push(...g)
    bytes += size
  }
  if (cur.length > 0) out.push(cur)
  return out
}
