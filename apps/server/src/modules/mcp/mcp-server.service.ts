import { ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import type { McpProbeResult, McpServerInput, McpServerPatch, McpServerView, McpScope } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'
import { openSecret, sealSecret } from '../../secret-box.js'
import { currentProjectId } from '../../current-project.js'
import { McpClient, type McpServer } from './mcp.client.js'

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
 * 바깥 도구 등록 — **프로젝트 공용과 개인, 두 자리.**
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
  constructor(private readonly prisma: PrismaService, private readonly client: McpClient) {}

  /* ── 보기 ─────────────────────────────────────────── */

  /** `GET /api/projects/:id/mcp-servers` · `GET /api/me/mcp-servers` */
  async list(scope: McpScope, userId: string, projectId?: string): Promise<McpServerView[]> {
    const rows = await this.prisma.mcpServer.findMany({
      where: scope === 'project' ? { scope, projectId: projectId ?? (await currentProjectId(this.prisma)) } : { scope, ownerId: userId },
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
        message: '팀 공용으로는 stdio 서버를 둘 수 없습니다 — 그건 팀원 컴퓨터에서 남이 적은 명령을 돌리는 일입니다. 내 설정에 등록하세요.',
      })
    }
    const pid = scope === 'project' ? (projectId ?? (await currentProjectId(this.prisma))) : null
    if (envServers().some((s) => s.name === input.name)) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: `«${input.name}» 은 서버 설정에 이미 있는 이름입니다.` })
    }
    await this.assertNameFree(scope, input.name, pid, userId, null)

    const row = await this.prisma.mcpServer.create({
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
    return view(row as Row)
  }

  async update(id: string, userId: string, role: string, patch: McpServerPatch): Promise<McpServerView> {
    const row = await this.own(id, userId, role)
    if (patch.name && patch.name !== row.name) {
      await this.assertNameFree(row.scope as McpScope, patch.name, row.projectId, userId, id)
    }
    // 비밀은 **준 것만** 갈아 끼운다. 안 보내면 그대로 둔다 — 화면은 값을 모르므로
    // 매번 다시 적게 하면 이름 하나 고칠 때마다 토큰을 다시 찾아 오게 된다.
    const prev = openSecrets(row)
    const headers = patch.headers ? { ...prev.headers, ...patch.headers } : prev.headers
    const env = patch.env ? { ...prev.env, ...patch.env } : prev.env

    const next = await this.prisma.mcpServer.update({
      where: { id },
      data: {
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.url !== undefined ? { url: patch.url } : {}),
        ...(patch.command !== undefined ? { command: patch.command } : {}),
        ...(patch.args !== undefined ? { args: patch.args } : {}),
        ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        ...(patch.autoApprove !== undefined ? { autoApprove: patch.autoApprove } : {}),
        ...secretColumns(headers, env),
      },
    })
    return view(next as Row)
  }

  async remove(id: string, userId: string, role: string): Promise<{ id: string }> {
    await this.own(id, userId, role)
    await this.prisma.mcpServer.delete({ where: { id } })
    return { id }
  }

  /**
   * `POST …/mcp-servers/:id/probe` — **붙나 눌러 본다.**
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

  private guard(scope: McpScope, role: string): void {
    if (scope === 'project' && role !== 'admin' && role !== 'lead') {
      throw new ForbiddenException({ code: 'forbidden', message: '팀 공용 도구는 팀장·관리자가 등록합니다.' })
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
    if (there) throw new UnprocessableEntityException({ code: 'validation_failed', message: `«${name}» 은 이미 있는 이름입니다.` })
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

function secretColumns(headers?: Record<string, string>, env?: Record<string, string>) {
  const has = (headers && Object.keys(headers).length > 0) || (env && Object.keys(env).length > 0)
  return {
    secrets: has ? sealSecret(PURPOSE, JSON.stringify({ headers: headers ?? {}, env: env ?? {} })) : null,
    secretKeys: { headers: Object.keys(headers ?? {}), env: Object.keys(env ?? {}) },
  }
}

function openSecrets(r: Row): { headers: Record<string, string>; env: Record<string, string> } {
  if (!r.secrets) return { headers: {}, env: {} }
  const plain = openSecret(PURPOSE, r.secrets)
  if (!plain) return { headers: {}, env: {} }
  try {
    const parsed = JSON.parse(plain) as { headers?: Record<string, string>; env?: Record<string, string> }
    return { headers: parsed.headers ?? {}, env: parsed.env ?? {} }
  } catch {
    return { headers: {}, env: {} }
  }
}

function toConfig(r: Row): McpServer {
  const { headers, env } = openSecrets(r)
  return {
    id: r.id,
    name: r.name,
    transport: r.transport as 'http' | 'stdio',
    ...(r.url ? { url: r.url } : {}),
    ...(r.command ? { command: r.command } : {}),
    args: Array.isArray(r.args) ? (r.args as string[]) : [],
    headers,
    env,
    autoApprove: r.autoApprove,
    ...(r.ownerId ? { ownerId: r.ownerId } : {}),
  }
}

/**
 * 배포 설정에 적힌 서버 — 서버를 세울 때 정해진다(A-18).
 *
 * 깨진 JSON 때문에 세션이 안 열리지는 않게 한다. 예전부터 이 자리는 이랬고,
 * 등록 화면이 생긴 뒤에도 **지우지 않는다** — 이미 이걸로 돌고 있는 설치가 있다.
 */
export function envServers(): McpServer[] {
  try {
    const raw = JSON.parse(loadConfig().MCP_SERVERS) as unknown
    if (!Array.isArray(raw)) return []
    return (raw as Array<{ name?: string; url?: string; headers?: Record<string, string>; autoApprove?: boolean }>)
      .filter((s) => s?.name && s?.url)
      .map((s) => ({
        id: `env:${s.name}`,
        name: String(s.name),
        transport: 'http' as const,
        url: String(s.url),
        headers: s.headers ?? {},
        // 배포가 적은 서버는 팀이 세우면서 무엇인지 아는 것이다 — 예전 동작을 그대로 둔다.
        autoApprove: s.autoApprove !== false,
      }))
  } catch {
    return []
  }
}
