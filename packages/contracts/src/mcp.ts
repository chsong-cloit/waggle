import { z } from 'zod'

/**
 * 바깥 도구 — **MCP 서버 등록.**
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
  .regex(/^[a-z0-9][a-z0-9_-]*$/, '영소문자·숫자로 시작하고 `-`·`_` 만 씁니다.')

export const McpTransport = z.enum(['http', 'stdio'])
export type McpTransport = z.infer<typeof McpTransport>

export const McpScope = z.enum(['project', 'user'])
export type McpScope = z.infer<typeof McpScope>

/** 헤더·환경값은 **자격증명**이다 — 넣을 수만 있고 다시 읽어 갈 수 없다. */
const Secrets = z.record(z.string().min(1).max(64), z.string().max(4_000))

export const McpServerInput = z
  .object({
    name: McpServerName,
    transport: McpTransport,
    /** `http` 일 때. 사내망 주소도 받는다 — 나가는 길은 배포가 정한다(A-18). */
    url: z.string().url().max(2_000).optional(),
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
      if (!/^https?:\/\//i.test(v.url ?? '')) ctx.addIssue({ code: 'custom', path: ['url'], message: 'http · https 주소만 받습니다.' })
    } else {
      if (!v.command) ctx.addIssue({ code: 'custom', path: ['command'], message: '실행할 명령이 필요합니다.' })
      if (v.url) ctx.addIssue({ code: 'custom', path: ['url'], message: 'stdio 서버에는 주소를 적지 않습니다.' })
      if (v.headers) ctx.addIssue({ code: 'custom', path: ['headers'], message: 'stdio 서버에는 헤더가 없습니다 — 환경값을 쓰세요.' })
    }
  })
export type McpServerInput = z.infer<typeof McpServerInput>

/** 고치기 — 안 준 칸은 그대로 둔다. 비밀은 **준 것만** 갈아 끼운다. */
export const McpServerPatch = z
  .object({
    name: McpServerName.optional(),
    url: z.string().url().max(2_000).optional(),
    command: z.string().trim().min(1).max(200).optional(),
    args: z.array(z.string().max(500)).max(32).optional(),
    headers: Secrets.optional(),
    env: Secrets.optional(),
    enabled: z.boolean().optional(),
    autoApprove: z.boolean().optional(),
  })
  .strict()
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

/** 「붙나」 — 등록하기 전에 눌러 본다. 도구 목록이 나오면 붙은 것이다. */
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
