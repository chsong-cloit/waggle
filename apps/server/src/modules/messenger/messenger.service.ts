import { Injectable, Logger, NotFoundException, UnprocessableEntityException, type OnModuleInit } from '@nestjs/common'
import { ulid } from 'ulid'
import {
  MAX_MESSENGER_CHANNELS,
  type MessengerChannelInput, type MessengerChannelPatch, type MessengerChannelView, type MessengerEvent,
  type MessengerProvider, type MessengerTestResult,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'
import { openSecret, sealSecret } from '../../secret-box.js'
import { AuditService } from '../safety/audit.service.js'
import { JobsService } from '../jobs/jobs.service.js'
import { RuleRunnerService, type RuleEvent } from '../automation/rule-runner.service.js'
import { egressBlockReason, guardedPost } from '../mcp/egress.js'
import { bodyFor, issueUrl, lineOf, noteBody, pickNews, urlHint, type NewsKind } from './message.js'

/** 웹훅 주소를 넣는 봉투. 주소는 그 자체가 비밀이다 — 아는 사람은 누구나 그 방에 글을 올린다. */
export const MESSENGER_URL_BOX = 'messenger-url/v1'

/** 줄에 싣는 것 — 사건 하나(→ 채팅방마다 나눈다), 또는 채팅방 하나에 보낼 것. */
export interface MessengerJob {
  event: RuleEvent
  channelId?: string
  kind?: NewsKind
}

type ChannelRow = {
  id: string; projectId: string; provider: string; name: string; url: string; events: string[]
  enabled: boolean; lastOkAt: Date | null; lastError: string | null; createdAt: Date
}

/**
 * **메신저 연동** (R-145) — 고른 일이 생기면 팀의 채팅방(Slack · Teams)에 한 줄을 올린다.
 *
 * 한 방향이다. Waggle 은 채팅방을 읽지 않고, 채팅방에서 Waggle 을 조작하는 길도 없다(받는 웹훅을 열지 않는다).
 * 나가는 것은 이슈의 키 · 제목 · 상태 · 담당자 이름뿐이다(`message.ts`) — 설명·코멘트·세션·개인 문서는 나가지 않는다.
 *
 * **도는 자리는 worker 다**(A-2). 이슈가 생기거나 옮겨지면 자동화 규칙과 같은 자리(`RuleRunnerService.fire`)에서
 * 사건을 듣고 줄(`messenger.post`)에 넣는다. worker 가 사건을 채팅방마다 나눠 다시 줄에 세우고, 채팅방 하나에
 * 보내는 일은 실패하면 두 번 더 해 본다. 채팅방이 죽어 있어도 이슈 만들기·옮기기는 막히지 않는다.
 *
 * 주소는 사람이 적는다 — MCP 서버·저장소 호스트와 같은 검사를 지난다(`mcp/egress.ts`): 링크 로컬·클라우드
 * 메타데이터·루프백으로는 나가지 않고, 판정은 소켓이 붙는 순간의 주소로 한다. 넘겨주는 주소(3xx)는 따라가지 않는다.
 */
@Injectable()
export class MessengerService implements OnModuleInit {
  private readonly logger = new Logger('messenger')

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly rules: RuleRunnerService,
  ) {}

  onModuleInit(): void {
    // 이슈가 생기고 옮겨지는 순간을 듣는다 — 자동화 규칙이 듣는 그 사건이다(A-1 핸들러 역전)
    this.rules.subscribe((event) => this.jobs.post('messenger.post', { event }))
    this.jobs.handle('messenger.post', (job) => this.deliver(job))
  }

  // ───────────────────────── 연결 ─────────────────────────

  async list(projectId: string): Promise<MessengerChannelView[]> {
    const rows = await this.prisma.messengerChannel.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } })
    return rows.map(view)
  }

  async create(projectId: string, userId: string, input: MessengerChannelInput): Promise<MessengerChannelView> {
    const project = await this.prisma.project.findUnique({ where: { id: projectId }, select: { id: true } })
    if (!project) throw new NotFoundException({ code: 'target_gone', message: '프로젝트를 찾을 수 없습니다.' })
    assertUrl(input.url)
    if (await this.prisma.messengerChannel.count({ where: { projectId } }) >= MAX_MESSENGER_CHANNELS) {
      throw invalid(`채팅방은 ${MAX_MESSENGER_CHANNELS}개까지 연결합니다.`)
    }
    const made = await this.prisma.$transaction(async (tx) => {
      const row = await tx.messengerChannel.create({
        data: {
          id: ulid(), projectId, provider: input.provider, name: input.name,
          url: sealSecret(MESSENGER_URL_BOX, input.url), events: dedupe(input.events), createdBy: userId,
        },
      })
      await this.audit.record({
        action: 'messenger.connected', actorKind: 'human', actorId: userId,
        targetKind: 'messenger', targetId: row.id, detail: auditDetail(row, input.url),
      }, tx)
      return row
    })
    return view(made)
  }

  async update(id: string, userId: string, patch: MessengerChannelPatch): Promise<MessengerChannelView> {
    const prev = await this.find(id)
    if (patch.url !== undefined) assertUrl(patch.url)
    const changed = (Object.keys(patch) as Array<keyof MessengerChannelPatch>).filter((k) => patch[k] !== undefined)
    const next = await this.prisma.$transaction(async (tx) => {
      const row = await tx.messengerChannel.update({
        where: { id },
        data: {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          // 주소를 바꾸면 앞 주소의 실패 사유는 뜻이 없다
          ...(patch.url !== undefined ? { url: sealSecret(MESSENGER_URL_BOX, patch.url), lastError: null } : {}),
          ...(patch.events !== undefined ? { events: dedupe(patch.events) } : {}),
          ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        },
      })
      await this.audit.record({
        action: 'messenger.updated', actorKind: 'human', actorId: userId,
        targetKind: 'messenger', targetId: id,
        detail: { ...auditDetail(row, patch.url ?? openSecret(MESSENGER_URL_BOX, prev.url)), changed },
      }, tx)
      return row
    })
    return view(next)
  }

  async remove(id: string, userId: string): Promise<{ id: string }> {
    const prev = await this.find(id)
    await this.prisma.$transaction(async (tx) => {
      await tx.messengerChannel.delete({ where: { id } })
      await this.audit.record({
        action: 'messenger.disconnected', actorKind: 'human', actorId: userId,
        targetKind: 'messenger', targetId: id, detail: auditDetail(prev, openSecret(MESSENGER_URL_BOX, prev.url)),
      }, tx)
    })
    return { id }
  }

  /** 시험 메시지 — 사람이 누르고 그 답을 기다린다(api 에 남는 동기 호출). 꺼 둔 채팅방에도 보내 본다. */
  async test(id: string): Promise<MessengerTestResult> {
    const ch = await this.find(id)
    const failure = await this.send(ch, noteBody(ch.provider, 'Waggle 연결 시험', '이 채팅방에 Waggle 의 소식이 올라옵니다.'))
    return { ok: failure === null, message: failure }
  }

  // ───────────────────────── 스탠드업 (R-147) ─────────────────────────

  /** 팀원이 스탠드업을 보낼 수 있는 채팅방 — 팀장이 «스탠드업» 을 켠 것만. 주소의 흔적도 내려가지 않는다. */
  async standupChannels(projectId: string): Promise<Array<{ id: string; name: string; provider: MessengerProvider }>> {
    const rows = await this.prisma.messengerChannel.findMany({
      where: { projectId, enabled: true, events: { has: 'standup' } }, orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, provider: true },
    })
    return rows.map((r) => ({ id: r.id, name: r.name, provider: r.provider as MessengerProvider }))
  }

  /** 사람이 쓴 글을 그 채팅방에 올린다 — 스탠드업을 받기로 한 방에만. 못 보내면 사유와 함께 422. */
  async postNote(channelId: string, projectId: string, head: string, text: string): Promise<{ channel: string }> {
    const ch = await this.prisma.messengerChannel.findUnique({ where: { id: channelId } })
    if (!ch || ch.projectId !== projectId || !ch.enabled || !ch.events.includes('standup')) {
      throw invalid('이 채팅방으로는 스탠드업을 보낼 수 없습니다.')
    }
    const failure = await this.send(ch, noteBody(ch.provider, head, text))
    if (failure) throw invalid(failure)
    return { channel: ch.name }
  }

  // ───────────────────────── 보내기 — worker ─────────────────────────

  /** `messenger.post` 의 처리기. */
  private async deliver(job: MessengerJob): Promise<void> {
    if (!job.channelId) return this.fanOut(job.event)

    const ch = await this.prisma.messengerChannel.findUnique({ where: { id: job.channelId } })
    // 줄에 서 있는 동안 끊었거나 껐다 — 보내지 않는다
    if (!ch || !ch.enabled || !job.kind) return
    const issue = await this.prisma.issue.findUnique({
      where: { id: job.event.issueId },
      select: { key: true, title: true, level: true, archived: true, assigneeId: true },
    })
    if (!issue || issue.archived) return
    const [assignee, statuses] = await Promise.all([
      issue.assigneeId ? this.prisma.user.findUnique({ where: { id: issue.assigneeId }, select: { name: true } }) : null,
      job.event.kind === 'issue.transitioned'
        ? this.prisma.status.findMany({
            where: { id: { in: [job.event.from, job.event.to].filter((x): x is string => !!x) } },
            select: { id: true, name: true },
          })
        : [],
    ])
    const name = (id: string | null | undefined) => statuses.find((s) => s.id === id)?.name ?? null
    const line = lineOf({
      kind: job.kind, key: issue.key, title: issue.title, level: issue.level,
      ...(job.event.kind === 'issue.transitioned' ? { from: name(job.event.from), to: name(job.event.to) } : {}),
      assignee: assignee?.name ?? null,
      url: issueUrl(loadConfig().APP_URL, issue.key),
    })
    const failure = await this.send(ch, bodyFor(ch.provider, line))
    // 던지면 줄이 조금 뒤에 다시 해 본다 — 사유는 이미 채팅방 줄에 적혔다
    if (failure) throw new Error(failure)
  }

  /** 사건 하나를 그 일을 고른 채팅방마다 나눈다. 채팅방이 없으면 여기서 끝난다. */
  private async fanOut(event: RuleEvent): Promise<void> {
    const channels = await this.prisma.messengerChannel.findMany({
      where: { projectId: event.projectId, enabled: true }, select: { id: true, events: true },
    })
    if (channels.length === 0) return
    const issue = await this.prisma.issue.findUnique({ where: { id: event.issueId }, select: { level: true } })
    if (!issue) return
    // 완료인지는 상태 이름이 아니라 범주로 본다(A-13)
    const toDone = event.kind === 'issue.transitioned'
      ? (await this.prisma.status.findUnique({ where: { id: event.to }, select: { category: true } }))?.category === 'done'
      : false
    for (const ch of channels) {
      const kind = pickNews(ch.events, { kind: event.kind, toDone }, issue.level)
      if (kind) this.jobs.post('messenger.post', { event, channelId: ch.id, kind })
    }
  }

  /**
   * 채팅방에 한 번 올린다. 됐으면 `null`, 못 했으면 사람이 읽을 사유 — 어느 쪽이든 채팅방 줄에 적는다.
   * 사유에 주소를 싣지 않는다(그 자체가 비밀이다).
   */
  private async send(ch: ChannelRow, body: Record<string, unknown>): Promise<string | null> {
    const failure = await this.attempt(ch, body)
    await this.prisma.messengerChannel.update({
      where: { id: ch.id },
      data: failure === null ? { lastOkAt: new Date(), lastError: null } : { lastError: failure },
    }).catch(() => undefined)
    if (failure) this.logger.warn(`채팅방 «${ch.name}» 에 보내지 못했습니다: ${failure}`)
    return failure
  }

  private async attempt(ch: ChannelRow, body: Record<string, unknown>): Promise<string | null> {
    const url = openSecret(MESSENGER_URL_BOX, ch.url)
    if (url === null) return '저장된 웹훅 주소를 읽지 못했습니다 — «주소 바꾸기» 로 다시 넣어야 합니다.'
    try {
      const res = await guardedPost(url, {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        timeoutMs: loadConfig().MESSENGER_TIMEOUT_MS,
      })
      if (res.ok) {
        res.release()
        return null
      }
      // 채팅방이 답한 사유를 조금 — Slack 은 `invalid_payload` · `channel_is_archived` 같은 한 낱말을 준다
      const said = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 120)
      if (res.status === 404 || res.status === 410) return `채팅방의 웹훅을 찾지 못했습니다 (HTTP ${res.status}) — 주소가 바뀌었거나 지워졌습니다.`
      return `채팅방이 받지 않았습니다 (HTTP ${res.status})${said ? ` — ${said}` : ''}`
    } catch (e) {
      const code = (e as { code?: string })?.code
      if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return '웹훅 호스트의 이름을 찾지 못했습니다 — 주소를 확인하세요.'
      if (code === 'ECONNREFUSED') return '웹훅 호스트가 연결을 받지 않았습니다.'
      return `채팅방에 닿지 못했습니다 — ${e instanceof Error ? e.message : String(e)}`
    }
  }

  private async find(id: string): Promise<ChannelRow> {
    const row = await this.prisma.messengerChannel.findUnique({ where: { id } })
    if (!row) throw new NotFoundException({ code: 'target_gone', message: '채팅방 연결을 찾을 수 없습니다.' })
    return row
  }
}

function view(r: ChannelRow): MessengerChannelView {
  return {
    id: r.id, provider: r.provider as MessengerProvider, name: r.name,
    urlHint: urlHint(openSecret(MESSENGER_URL_BOX, r.url) ?? ''),
    events: r.events as MessengerEvent[],
    enabled: r.enabled,
    lastOkAt: r.lastOkAt?.toISOString() ?? null,
    lastError: r.lastError,
    createdAt: r.createdAt.toISOString(),
  }
}

/** 기록에 남기는 것 — 주소는 싣지 않는다. 어느 호스트인지만. */
function auditDetail(r: { provider: string; name: string; events: string[]; enabled: boolean }, url: string | null) {
  let host = ''
  try { host = url ? new URL(url).host : '' } catch { /* 읽지 못한 주소 */ }
  return { provider: r.provider, name: r.name, host, events: r.events, enabled: r.enabled }
}

const dedupe = (events: readonly string[]): string[] => [...new Set(events)]

/** 등록할 때 바로 말해 주는 앞선 검사 — 글자로 적힌 주소만 본다. 이름이 막을 주소로 풀리는 경우는 보낼 때 막는다. */
function assertUrl(url: string): void {
  let u: URL
  try { u = new URL(url) } catch { throw invalid('웹훅 주소를 확인하세요.') }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw invalid('http · https 주소만 적습니다.')
  if (egressBlockReason(u.hostname)) {
    throw invalid('이 주소로는 보내지 않습니다 — 서버 자신(localhost)이나 링크 로컬·클라우드 메타데이터 주소입니다. 채팅방의 수신 웹훅 주소를 적으세요.')
  }
}

const invalid = (message: string) => new UnprocessableEntityException({ code: 'validation_failed', message })
