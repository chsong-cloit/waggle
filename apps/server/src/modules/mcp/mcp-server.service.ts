import { ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import type { McpProbeResult, McpServerInput, McpServerPatch, McpServerView, McpScope } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'
import { openSecret, sealSecret } from '../../secret-box.js'
import { currentProjectId } from '../../current-project.js'
import { McpClient, type McpServer } from './mcp.client.js'
import { egressProblem } from './egress.js'
import { patchSecrets, type McpSecrets } from './secrets-patch.js'
import { AuditService } from '../safety/audit.service.js'

/** 상자의 용도 — 다른 비밀과 열쇠를 나눈다. */
const PURPOSE = 'waggle/mcp-server'

type Row = {
  id: string
  scope: string
  projectId: string | null
  ownerId: string | null
  name: string
  transport: string
  url: string | null
  command: string | null
  args: unknown
  secrets: string | null
  secretKeys: unknown
  enabled: boolean
  autoApprove: boolean
  createdBy: string
  updatedAt: Date
}

/**
 * MCP 서버 등록 — 프로젝트 공용과 개인, 두 자리.
 *
 * ## 누가 등록하나
 *
 * | 자리 | 등록 | 누구에게 보이나 |
 * |------|------|-----------------|
 * | 프로젝트 | 팀장·관리자 | 그 프로젝트에서 도는 모든 세션 |
 * | 개인 | 본인 | 본인의 세션 |
 *
 * `stdio` 는 **개인만**이다. 팀장이 적은 명령을 팀원 컴퓨터에서 돌리는 것이 되기 때문이다.
 *
 * ## 비밀
 *
 * 헤더·환경값은 봉투에 넣어 저장하고 **절대 돌려주지 않는다.** 화면에는 이름만 간다 —
 * 「비어 있음」과 「설정돼 있지만 안 보여 줌」은 다른 상태이고, 사람은 그 둘을 구별해야 한다.
 */
@Injectable()
export class McpServerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly client: McpClient,
    /** 등록·수정·삭제는 그 쓰기와 같은 트랜잭션에 기록한다(A-7). **비밀 값은 적지 않는다** — 이름만. */
    private readonly audit: AuditService,
  ) {}

  /* ── 보기 ─────────────────────────────────────────── */

  /** `GET /api/projects/:id/mcp-servers` · `GET /api/me/mcp-servers` */
  async list(scope: McpScope, userId: string, projectId?: string): Promise<McpServerView[]> {
    const pid = scope === 'project' ? await this.projectOf(projectId) : null
    const rows = await this.prisma.mcpServer.findMany({
      where: scope === 'project' ? { scope, projectId: pid } : { scope, ownerId: userId },
      orderBy: { name: 'asc' },
    })
    const views = rows.map((r) => view(r as Row))
    // 배포 설정(`MCP_SERVERS`)에서 온 것도 **같은 목록에 보인다.** 안 보이면 「왜 이 도구가
    // 있지」·「왜 지워지지 않지」를 설명할 자리가 없다. 고치지는 못한다(A-18).
    return scope === 'project' ? [...envServers().map(envView), ...views] : views
  }

  /* ── 등록·수정·삭제 ───────────────────────────────── */

  async create(scope: McpScope, userId: string, role: string, input: McpServerInput, projectId?: string): Promise<McpServerView> {
    this.guard(scope, role)
    if (scope === 'project' && input.transport === 'stdio') {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: 'stdio 서버는 내 설정에만 등록할 수 있습니다.',
      })
    }
    const pid = scope === 'project' ? await this.projectOf(projectId) : null
    this.assertNotManagedName(input.name)
    await this.assertNameFree(scope, input.name, pid, userId, null)
    if (input.url) await assertEgress(input.url)

    const row = await this.prisma.$transaction(async (tx) => {
      const made = await tx.mcpServer.create({
        data: {
          id: ulid(),
          scope,
          projectId: pid,
          ownerId: scope === 'user' ? userId : null,
          name: input.name,
          transport: input.transport,
          url: input.url ?? null,
          command: input.command ?? null,
          args: input.args,
          enabled: input.enabled,
          autoApprove: input.autoApprove,
          createdBy: userId,
          ...secretColumns(input.headers, input.env),
        },
      })
      await this.audit.record({
        action: 'mcp_server.created', actorKind: 'human', actorId: userId,
        targetKind: 'mcp_server', targetId: made.id, detail: auditDetail(made as Row),
      }, tx)
      return made
    })
    return view(row as Row)
  }

  async update(id: string, userId: string, role: string, patch: McpServerPatch): Promise<McpServerView> {
    const row = await this.own(id, userId, role)
    if (patch.name && patch.name !== row.name) {
      // 배포 설정의 이름으로 **바꾸는 것**도 막는다. 등록만 막고 고치기를 열어 두면,
      // 아무 이름으로 만든 뒤 이름만 바꿔 배포가 세운 서버를 가로챌 수 있다 —
      // 이름이 겹치면 좁은 쪽(개인)이 이긴다(`forSession`).
      this.assertNotManagedName(patch.name)
      await this.assertNameFree(row.scope as McpScope, patch.name, row.projectId, userId, id)
    }
    if (patch.url !== undefined && patch.url !== row.url) await assertEgress(patch.url)

    const next = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.mcpServer.update({
        where: { id },
        data: {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.url !== undefined ? { url: patch.url } : {}),
          ...(patch.command !== undefined ? { command: patch.command } : {}),
          ...(patch.args !== undefined ? { args: patch.args } : {}),
          ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
          ...(patch.autoApprove !== undefined ? { autoApprove: patch.autoApprove } : {}),
          ...nextSecrets(row, patch),
        },
      })
      // 무엇을 고쳤는지는 칸 이름으로 — 헤더·환경값은 «바꿨다» 만 남고 값은 남지 않는다.
      await this.audit.record({
        action: 'mcp_server.updated', actorKind: 'human', actorId: userId,
        targetKind: 'mcp_server', targetId: id,
        detail: { changed: Object.keys(patch).filter((k) => patch[k as keyof McpServerPatch] !== undefined), ...auditDetail(updated as Row) },
      }, tx)
      return updated
    })
    // 들고 있던 도구 목록·http 세션을 버린다 — 고친 것이 다음 턴부터 보여야 한다.
    this.client.forgetServer(id)
    return view(next as Row)
  }

  async remove(id: string, userId: string, role: string): Promise<{ id: string }> {
    const row = await this.own(id, userId, role)
    await this.prisma.$transaction(async (tx) => {
      await tx.mcpServer.delete({ where: { id } })
      await this.audit.record({
        action: 'mcp_server.deleted', actorKind: 'human', actorId: userId,
        targetKind: 'mcp_server', targetId: id, detail: auditDetail(row),
      }, tx)
    })
    this.client.forgetServer(id)
    return { id }
  }

  /**
   * `POST …/mcp-servers/:id/probe` — 연결 확인.
   *
   * 등록만 해 두고 세션에서야 「도구가 없네」로 알게 되는 것이 제일 나쁘다. 여기서
   * 실패하면 실패한 이유를 그대로 보여 준다 — 주소가 틀렸는지, 토큰이 없는지, 앱이 꺼졌는지.
   */
  async probe(id: string, userId: string, role: string): Promise<McpProbeResult> {
    const row = await this.own(id, userId, role, { read: true })
    try {
      const tools = await this.client.tools(toConfig(row))
      return { ok: true, tools: tools.map((t) => ({ name: t.originalName, description: t.description, gated: t.gated })) }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), tools: [] }
    }
  }

  /* ── 세션이 쓸 목록 ───────────────────────────────── */

  /**
   * 이 세션에 붙는 서버 전부 — 배포 설정 + 프로젝트 + 개인.
   *
   * 이름이 겹치면 **좁은 쪽이 이긴다**(개인 > 프로젝트 > 배포). 도구 이름이 서버 이름에서
   * 나오므로 겹친 채로 두면 모델이 어느 쪽을 부르는지 말할 수 없다.
   */
  async forSession(userId: string, projectId: string | null): Promise<McpServer[]> {
    const rows = await this.prisma.mcpServer.findMany({
      where: {
        enabled: true,
        OR: [
          { scope: 'user', ownerId: userId },
          ...(projectId ? [{ scope: 'project', projectId }] : []),
        ],
      },
    })
    const byName = new Map<string, McpServer>()
    for (const s of envServers()) byName.set(s.name, s)
    for (const r of rows.filter((r) => r.scope === 'project')) byName.set(r.name, toConfig(r as Row))
    for (const r of rows.filter((r) => r.scope === 'user')) byName.set(r.name, toConfig(r as Row))
    return [...byName.values()]
  }

  /* ── 권한 ─────────────────────────────────────────── */

  /**
   * 프로젝트 자리의 프로젝트 — **있는 프로젝트여야 한다.**
   *
   * 예전에는 경로의 id 를 그대로 썼다. 없는 id 로 등록하면 어느 세션에도 안 붙는 행이
   * 생기고, 목록은 빈 채로 200 을 돌려줬다 — 「등록했는데 안 보인다」의 원인이 안 남는다.
   */
  private async projectOf(projectId?: string): Promise<string> {
    const pid = projectId ?? (await currentProjectId(this.prisma))
    const found = pid ? await this.prisma.project.findUnique({ where: { id: pid }, select: { id: true } }) : null
    if (!found) throw new NotFoundException({ code: 'target_gone', message: '프로젝트를 찾을 수 없습니다.' })
    return found.id
  }

  private assertNotManagedName(name: string): void {
    if (envServers().some((s) => s.name === name)) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: `'${name}'은 서버 설정에 이미 있는 이름입니다.` })
    }
  }

  private guard(scope: McpScope, role: string): void {
    if (scope === 'project' && role !== 'admin' && role !== 'lead') {
      throw new ForbiddenException({ code: 'forbidden', message: '팀 공용 도구는 팀장, 관리자가 등록합니다.' })
    }
  }

  /** 내 것이거나(개인), 팀장·관리자가 만지는 프로젝트 것이거나. */
  private async own(id: string, userId: string, role: string, opts: { read?: boolean } = {}): Promise<Row> {
    const row = (await this.prisma.mcpServer.findUnique({ where: { id } })) as Row | null
    if (!row) throw new NotFoundException({ code: 'target_gone', message: '등록된 도구를 찾을 수 없습니다.' })
    if (row.scope === 'user') {
      if (row.ownerId !== userId) throw new NotFoundException({ code: 'target_gone', message: '등록된 도구를 찾을 수 없습니다.' })
      return row
    }
    if (!opts.read) this.guard('project', role)
    return row
  }

  private async assertNameFree(scope: McpScope, name: string, projectId: string | null, userId: string, exceptId: string | null): Promise<void> {
    const there = await this.prisma.mcpServer.findFirst({
      where: {
        name,
        ...(scope === 'project' ? { scope, projectId } : { scope, ownerId: userId }),
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
      select: { id: true },
    })
    if (there) throw new UnprocessableEntityException({ code: 'validation_failed', message: `'${name}'은 이미 있는 이름입니다.` })
  }
}

/* ── 모양 바꾸기 ───────────────────────────────────── */

function keysOf(v: unknown, which: 'headers' | 'env'): string[] {
  const k = (v ?? {}) as Record<string, unknown>
  const list = k[which]
  return Array.isArray(list) ? list.map(String) : []
}

function view(r: Row): McpServerView {
  return {
    id: r.id,
    scope: r.scope as McpScope,
    name: r.name,
    transport: r.transport as 'http' | 'stdio',
    url: r.url,
    command: r.command,
    args: Array.isArray(r.args) ? (r.args as string[]) : [],
    headerKeys: keysOf(r.secretKeys, 'headers'),
    envKeys: keysOf(r.secretKeys, 'env'),
    enabled: r.enabled,
    autoApprove: r.autoApprove,
    managed: false,
    createdBy: r.createdBy,
    updatedAt: r.updatedAt.toISOString(),
  }
}

function envView(s: McpServer): McpServerView {
  return {
    id: s.id,
    scope: 'project',
    name: s.name,
    transport: 'http',
    url: s.url ?? null,
    command: null,
    args: [],
    headerKeys: Object.keys(s.headers ?? {}),
    envKeys: [],
    enabled: true,
    autoApprove: s.autoApprove,
    managed: true,
    createdBy: null,
    updatedAt: new Date(0).toISOString(),
  }
}

/**
 * 감사 기록에 남길 모양 — **비밀은 이름만**, 주소는 질의 문자열을 뗀다(토큰을 `?key=` 로 붙이는 서버가 있다).
 * 명령 인자는 개수만 — 인자에 토큰을 넣어 띄우는 도구가 있고, 개인 등록은 팀장도 못 보는 것이다.
 */
function auditDetail(r: Row): Record<string, unknown> {
  let url: string | null = null
  if (r.url) {
    try {
      const u = new URL(r.url)
      url = `${u.origin}${u.pathname}`
    } catch {
      url = null
    }
  }
  return {
    name: r.name,
    scope: r.scope,
    ...(r.projectId ? { projectId: r.projectId } : {}),
    transport: r.transport,
    ...(url ? { url } : {}),
    ...(r.command ? { command: r.command } : {}),
    argCount: Array.isArray(r.args) ? r.args.length : 0,
    headerKeys: keysOf(r.secretKeys, 'headers'),
    envKeys: keysOf(r.secretKeys, 'env'),
    enabled: r.enabled,
    autoApprove: r.autoApprove,
  }
}

function secretColumns(headers?: Record<string, string>, env?: Record<string, string>) {
  const has = (headers && Object.keys(headers).length > 0) || (env && Object.keys(env).length > 0)
  return {
    secrets: has ? sealSecret(PURPOSE, JSON.stringify({ headers: headers ?? {}, env: env ?? {} })) : null,
    secretKeys: { headers: Object.keys(headers ?? {}), env: Object.keys(env ?? {}) },
  }
}

/** 봉투를 연다. **못 열면 못 열었다고 말한다** — 빈 값과 «열 수 없음» 은 다른 상태다. */
function openSecrets(r: Row): ({ ok: true } & McpSecrets) | { ok: false } {
  if (!r.secrets) return { ok: true, headers: {}, env: {} }
  const plain = openSecret(PURPOSE, r.secrets)
  if (!plain) return { ok: false }
  try {
    const parsed = JSON.parse(plain) as { headers?: Record<string, string>; env?: Record<string, string> }
    return { ok: true, headers: parsed.headers ?? {}, env: parsed.env ?? {} }
  } catch {
    return { ok: false }
  }
}

/** 고친 뒤의 비밀 칸 — 바꿀 이유가 있을 때만 다시 봉한다(규칙은 `patchSecrets`). */
function nextSecrets(row: Row, patch: McpServerPatch): ReturnType<typeof secretColumns> | Record<string, never> {
  const next = patchSecrets(row.url, patch, () => {
    const opened = openSecrets(row)
    return opened.ok ? { headers: opened.headers, env: opened.env } : null
  })
  return next ? secretColumns(next.headers, next.env) : {}
}

/** 등록 화면이 준 주소가 어디로 풀리는지 — 링크 로컬·메타데이터·루프백이면 받지 않는다(`egress.ts`). */
async function assertEgress(url: string): Promise<void> {
  const problem = await egressProblem(url)
  if (problem) throw new UnprocessableEntityException({ code: 'validation_failed', message: problem })
}

function toConfig(r: Row): McpServer {
  const opened = openSecrets(r)
  return {
    id: r.id,
    name: r.name,
    transport: r.transport as 'http' | 'stdio',
    ...(r.url ? { url: r.url } : {}),
    ...(r.command ? { command: r.command } : {}),
    args: Array.isArray(r.args) ? (r.args as string[]) : [],
    headers: opened.ok ? opened.headers : {},
    env: opened.ok ? opened.env : {},
    autoApprove: r.autoApprove,
    version: r.updatedAt.toISOString(),
    ...(r.ownerId ? { ownerId: r.ownerId } : {}),
    // 못 연 비밀로 **인증 없이 부르지 않는다** — 부르는 자리가 이 이유로 실패한다.
    ...(opened.ok ? {} : { unusable: '저장된 헤더, 환경값을 열 수 없습니다(서버 열쇠가 바뀌었을 수 있습니다). 헤더, 환경값을 다시 넣거나 등록을 다시 해 주세요.' }),
  }
}

/**
 * 배포 설정에 적힌 서버 — 서버를 세울 때 정해진다(A-18).
 *
 * 깨진 JSON 때문에 세션이 안 열리지는 않게 한다. 예전부터 이 자리는 이랬고,
 * 등록 화면이 생긴 뒤에도 **지우지 않는다** — 이미 이걸로 돌고 있는 설치가 있다.
 * 다만 **조용히 빈 목록이 되지는 않는다** — 배포한 사람이 「도구가 왜 없지」를
 * 물을 자리가 로그뿐이다. 같은 값에 대해 한 번만 남긴다(세션마다 불린다).
 */
export function envServers(): McpServer[] {
  const text = loadConfig().MCP_SERVERS
  let raw: unknown
  try {
    raw = JSON.parse(text) as unknown
  } catch (e) {
    warnEnvOnce(text, `MCP_SERVERS 를 JSON 으로 읽지 못해 배포 설정의 MCP 서버를 하나도 붙이지 않습니다: ${e instanceof Error ? e.message : String(e)}`)
    return []
  }
  if (!Array.isArray(raw)) {
    warnEnvOnce(text, 'MCP_SERVERS 는 배열이어야 합니다 — 배포 설정의 MCP 서버를 하나도 붙이지 않습니다.')
    return []
  }
  const list = raw as Array<{ name?: string; url?: string; headers?: Record<string, string>; autoApprove?: boolean }>
  const usable = list.filter((s) => s?.name && s?.url)
  if (usable.length < list.length) {
    warnEnvOnce(text, `MCP_SERVERS 의 ${list.length - usable.length}개 항목에 name·url 이 없어 뺐습니다.`)
  }
  return usable.map((s) => ({
    id: `env:${s.name}`,
    name: String(s.name),
    transport: 'http' as const,
    url: String(s.url),
    headers: s.headers ?? {},
    // 배포가 적은 서버는 팀이 세우면서 무엇인지 아는 것이다 — 예전 동작을 그대로 둔다.
    autoApprove: s.autoApprove !== false,
    managed: true,
    version: 'env',
  }))
}

const envLog = new Logger('mcp')
let envWarned: string | null = null

function warnEnvOnce(text: string, message: string): void {
  if (envWarned === text) return
  envWarned = text
  envLog.error(message)
}
