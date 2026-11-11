import { z } from 'zod'

/**
 * MCP 서버 등록.
 *
 * 팀이 이미 가진 도구(사내 위키·티켓·배포 시스템·브라우저 자동화)를 코딩 세션의 AI 가
 * 쓰게 하는 길이다. 예전에는 서버 환경변수(`MCP_SERVERS`)에만 적을 수 있었다 — 즉
 * **서버를 다시 배포해야** 도구가 하나 늘었고, 개인이 자기 도구를 붙일 길은 없었다.
 *
 * ## 어디서 도는가
 *
 * | 방식 | 누가 부르나 | 범위 |
 * |------|-------------|------|
 * | `http` | 서버가 부른다 | 프로젝트(팀 공용) · 개인 |
 * | `stdio` | **그 사람 컴퓨터의 앱**이 띄운다(브로커) | 개인만 |
 *
 * `stdio` 를 팀 공용으로 두지 않는 이유: 그건 팀장이 적은 명령이 팀원 컴퓨터에서
 * 도는 것이다. 자기 컴퓨터에서 돌릴 명령은 자기가 적는다.
 */

/** 도구 이름에 그대로 들어간다(`mcp_{서버}_{도구}`) — 그래서 좁다. */
export const McpServerName = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[a-z0-9][a-z0-9_-]*$/, '영소문자, 숫자로 시작하고 `-`, `_` 만 씁니다.')

export const McpTransport = z.enum(['http', 'stdio'])
export type McpTransport = z.infer<typeof McpTransport>

export const McpScope = z.enum(['project', 'user'])
export type McpScope = z.infer<typeof McpScope>

/** 헤더·환경값은 **자격증명**이다 — 넣을 수만 있고 다시 읽어 갈 수 없다. */
const Secrets = z.record(z.string().min(1).max(64), z.string().max(4_000))

/**
 * 고칠 때의 비밀 — **값 대신 `null` 을 주면 그 이름을 지운다.**
 *
 * 값을 다시 읽어 갈 수 없으니 «지우기» 도 이름으로 해야 한다. 이 길이 없던 때는
 * 한 번 넣은 헤더를 빼려면 등록을 통째로 지우고 다시 만들어야 했다.
 */
const SecretsPatch = z.record(z.string().min(1).max(64), z.string().max(4_000).nullable())

/* ── 나가는 주소 ─────────────────────────────────────────
 *
 * 사내망 주소는 받는다 — MCP 서버는 대개 사내에 있고, 나가는 길은 배포가 정한다(A-18).
 * 받지 않는 것은 **링크 로컬과 클라우드 메타데이터**, 그리고 **루프백**이다. 앞의 둘은 MCP
 * 서버가 있을 자리가 아니라 서버가 도는 기계의 자격증명이 있는 자리다 — 개인 등록은 역할 검사
 * 없이 누구나 하므로, 이 주소를 받으면 팀원 누구든 서버에게 그 문을 두드리게 할 수 있다.
 * 루프백(localhost · 127/8 · 0.0.0.0 · ::1)은 서버가 부르므로 사람 컴퓨터가 아니라 **서버 자신**이다 —
 * 자기 컴퓨터의 MCP 는 개인 등록의 stdio(데스크톱 앱이 띄움)로 붙는다.
 *
 * 여기서는 **글자로 적힌 링크 로컬·메타데이터**만 본다. 루프백과, 이름이 막을 주소로 풀리는
 * 경우는 서버가 등록할 때와 부르기 직전에 본다(`modules/mcp/egress.ts`).
 */

/** 클라우드 메타데이터를 가리키는 이름들 — 주소가 아니라 이름으로 오는 경우. */
const METADATA_NAMES = new Set([
  'metadata', 'metadata.google.internal', 'metadata.goog', 'instance-data', 'instance-data.ec2.internal',
])
/** 링크 로컬 밖에 있는 메타데이터 주소 — 알리바바(IPv4)·AWS(IPv6). */
const METADATA_ADDRESSES = new Set(['100.100.100.200', 'fd00:ec2:0:0:0:0:0:254'])

function ipv4(h: string): number[] | null {
  const parts = h.split('.')
  if (parts.length !== 4) return null
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN))
  return nums.every((n) => n >= 0 && n <= 255) ? nums : null
}

/** IPv6 를 여덟 칸으로 편다. `::` 줄임과 끝에 붙은 IPv4(`::ffff:1.2.3.4`)를 푼다. */
function ipv6(h: string): number[] | null {
  if (!h.includes(':')) return null
  let s = h.split('%')[0]!
  const last = s.lastIndexOf(':')
  const tail4 = s.slice(last + 1)
  if (tail4.includes('.')) {
    const v4 = ipv4(tail4)
    if (!v4) return null
    s = `${s.slice(0, last + 1)}${((v4[0]! << 8) | v4[1]!).toString(16)}:${((v4[2]! << 8) | v4[3]!).toString(16)}`
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const read = (part: string | undefined) => (part ? part.split(':') : [])
  const head = read(halves[0])
  const rest = read(halves[1])
  if (![...head, ...rest].every((x) => /^[0-9a-f]{1,4}$/.test(x))) return null
  const fill = 8 - head.length - rest.length
  if (halves.length === 1 ? fill !== 0 : fill < 1) return null
  return [...head, ...Array(Math.max(fill, 0)).fill('0'), ...rest].map((x) => parseInt(x, 16))
}

/**
 * 이 호스트(이름 또는 주소)가 **링크 로컬이거나 클라우드 메타데이터**인가.
 *
 * 169.254.0.0/16 · fe80::/10 · 메타데이터 이름과 주소. IPv6 안에 IPv4 를 싸 넣은
 * 꼴(`::ffff:169.254.169.254`, NAT64 `64:ff9b::…`)도 속을 본다 — 겉만 보면 그 한 겹으로
 * 검사를 지나간다. 주소는 `new URL().hostname` 이 이미 표준 꼴로 펴 준 것을 받는다
 * (`http://2852039166/` 도 거기서 `169.254.169.254` 가 된다).
 */
export function isLinkLocalOrMetadata(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (METADATA_NAMES.has(h) || METADATA_ADDRESSES.has(h)) return true
  const v4 = ipv4(h)
  if (v4) return (v4[0] === 169 && v4[1] === 254) || METADATA_ADDRESSES.has(v4.join('.'))
  const v6 = ipv6(h)
  if (!v6) return false
  if ((v6[0]! & 0xffc0) === 0xfe80) return true
  if (METADATA_ADDRESSES.has(v6.map((x) => x.toString(16)).join(':'))) return true
  // 속에 든 IPv4 — 사상(::ffff:0:0/96)·옛 호환(::/96)·NAT64(64:ff9b::/96)
  const zero = (from: number, to: number) => v6.slice(from, to).every((x) => x === 0)
  const wraps = (zero(0, 5) && (v6[5] === 0xffff || v6[5] === 0)) || (v6[0] === 0x64 && v6[1] === 0xff9b && zero(2, 6))
  if (!wraps) return false
  const inner = [v6[6]! >> 8, v6[6]! & 0xff, v6[7]! >> 8, v6[7]! & 0xff].join('.')
  return isLinkLocalOrMetadata(inner)
}

/** 등록 화면이 받는 주소 — http·https 이고, 링크 로컬·메타데이터가 아닌 것. */
function urlProblem(url: string): string | null {
  if (!/^https?:\/\//i.test(url)) return 'http, https 주소만 받습니다.'
  let host: string
  try {
    host = new URL(url).hostname
  } catch {
    return '주소를 읽지 못했습니다.'
  }
  return isLinkLocalOrMetadata(host) ? '링크 로컬, 클라우드 메타데이터 주소는 MCP 서버로 등록할 수 없습니다.' : null
}

const McpUrl = z.string().url().max(2_000)

export const McpServerInput = z
  .object({
    name: McpServerName,
    transport: McpTransport,
    /** `http` 일 때. 사내망 주소도 받는다 — 나가는 길은 배포가 정한다(A-18). 링크 로컬·메타데이터는 여기서, 루프백은 서버(`mcp/egress.ts`)가 안 받는다. */
    url: McpUrl.optional(),
    /** `stdio` 일 때 — 그 사람 컴퓨터에서 도는 명령. */
    command: z.string().trim().min(1).max(200).optional(),
    args: z.array(z.string().max(500)).max(32).default([]),
    headers: Secrets.optional(),
    env: Secrets.optional(),
    enabled: z.boolean().default(true),
    /**
     * 이 서버의 도구를 **승인 없이** 부를지.
     *
     * 기본은 「묻는다」다. MCP 규약에서 도구가 읽기 전용이라고 **스스로 밝히지 않으면**
     * 부작용이 있다고 봐야 한다 — 밝히지 않은 쓰기 도구를 조용히 부르는 것이 제일 나쁘다.
     * 조회만 하는 서버라는 걸 사람이 알고 있으면 여기서 켠다.
     */
    autoApprove: z.boolean().default(false),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.transport === 'http') {
      if (!v.url) ctx.addIssue({ code: 'custom', path: ['url'], message: '주소가 필요합니다.' })
      if (v.command) ctx.addIssue({ code: 'custom', path: ['command'], message: 'http 서버에는 명령을 적지 않습니다.' })
      const problem = v.url ? urlProblem(v.url) : null
      if (problem) ctx.addIssue({ code: 'custom', path: ['url'], message: problem })
    } else {
      if (!v.command) ctx.addIssue({ code: 'custom', path: ['command'], message: '실행할 명령이 필요합니다.' })
      if (v.url) ctx.addIssue({ code: 'custom', path: ['url'], message: 'stdio 서버에는 주소를 적지 않습니다.' })
      if (v.headers) ctx.addIssue({ code: 'custom', path: ['headers'], message: 'stdio 서버에는 헤더가 없습니다. 환경값을 쓰세요.' })
    }
  })
export type McpServerInput = z.infer<typeof McpServerInput>

/**
 * 고치기 — 안 준 칸은 그대로 둔다. 비밀은 **준 것만** 갈아 끼우고, `null` 을 준 이름은 지운다.
 *
 * 주소는 등록할 때와 **같은 검사**를 지난다. 예전에는 여기만 스킴을 안 봐서, 등록은
 * `https://` 로 하고 고치기로 `file:` 이나 메타데이터 주소를 넣을 수 있었다.
 * 주소의 오리진이 바뀌면 저장된 헤더는 따라가지 않는다(`McpServerService.update`).
 */
export const McpServerPatch = z
  .object({
    name: McpServerName.optional(),
    url: McpUrl.optional(),
    command: z.string().trim().min(1).max(200).optional(),
    args: z.array(z.string().max(500)).max(32).optional(),
    headers: SecretsPatch.optional(),
    env: SecretsPatch.optional(),
    enabled: z.boolean().optional(),
    autoApprove: z.boolean().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const problem = v.url ? urlProblem(v.url) : null
    if (problem) ctx.addIssue({ code: 'custom', path: ['url'], message: problem })
  })
export type McpServerPatch = z.infer<typeof McpServerPatch>

/**
 * 화면에 내려가는 모양. **비밀 값은 없다** — 무엇이 설정돼 있는지 이름만 말한다.
 * 「비어 있음」과 「설정돼 있지만 안 보여 줌」은 다른 상태이고, 사람은 그 둘을 구별해야 한다.
 */
export const McpServerView = z
  .object({
    id: z.string(),
    scope: McpScope,
    name: z.string(),
    transport: McpTransport,
    url: z.string().nullable(),
    command: z.string().nullable(),
    args: z.array(z.string()),
    /** 설정된 헤더·환경값의 **이름만**. */
    headerKeys: z.array(z.string()),
    envKeys: z.array(z.string()),
    enabled: z.boolean(),
    autoApprove: z.boolean(),
    /** 배포 설정(`MCP_SERVERS`)에서 온 것은 화면에서 고치지 못한다. */
    managed: z.boolean(),
    createdBy: z.string().nullable(),
    updatedAt: z.string(),
  })
  .strict()
export type McpServerView = z.infer<typeof McpServerView>

/** 연결 확인 — 등록하기 전에 눌러 본다. 도구 목록이 나오면 붙은 것이다. */
export const McpProbeResult = z
  .object({
    ok: z.boolean(),
    /** 실패 이유 — 사람이 고칠 수 있게 그대로 보여 준다. */
    error: z.string().optional(),
    tools: z.array(
      z.object({
        name: z.string(),
        description: z.string(),
        /** 이 도구를 부르려면 사람이 눌러야 하는가. */
        gated: z.boolean(),
      }).strict(),
    ),
  })
  .strict()
export type McpProbeResult = z.infer<typeof McpProbeResult>
