/**
 * **이 턴에서 실제로 쓸 수 있는 도구만 싣는다.**
 *
 * 도구 정의는 왕복마다 통째로 다시 나간다 — 26개가 5,321토큰이고, 서른 홉짜리 턴이면
 * 그것만 19만 토큰이다. 그중 상당수는 **이 턴에서 부를 수 없는 도구**다: 브라우저가
 * 안 떠 있는데 브라우저 도구 넷(전체의 28%), 계획 모드가 아닌데 `exit_plan_mode`,
 * 가리키는 이슈가 없는데 이슈에 코멘트를 달자는 도구.
 *
 * 계획 모드가 이미 하던 일을 나머지로 넓힌 것뿐이다 — 거절이 아니라 **유효 집합에서
 * 빼기**. 부를 수 없는 도구를 목록에 두면 값은 못 내면서 왕복마다 값을 치른다.
 *
 * ## 무엇을 빼지 «않는가»
 *
 * 애매하면 **남긴다.** 빠진 도구는 모델에게 「없는 기능」이고, 그게 틀렸을 때
 * 사람은 「왜 저건 못 하지」를 알 방법이 없다. 여기 조건은 전부 **확실한 것**만이다 —
 * 브라우저가 안 열렸다, 계획 모드가 아니다, 띄워 둔 프로세스가 없다.
 */

/** 이 턴의 형편. 확실히 아는 것만 담는다 — 모르면 `true` 쪽으로 기운다. */
export interface ToolContext {
  planMode: boolean
  /** 브라우저 창이 떠 있고 이 세션에 넘어와 있는가. */
  browser: boolean
  /** 세션이 지금 가리키는 이슈가 있는가. */
  issue: boolean
  /** 맥락에 스킬 문서가 실려 있는가. */
  skill: boolean
  /** 이미 격리 트리 안에서 도는가. */
  worktree: boolean
  /** 그림을 읽을 수 있는 모델인가. */
  vision: boolean
  /** 띄워 둔 장기 프로세스가 있는가. */
  process: boolean
  /** 이 세션의 범위(에픽 + 전체 공통)에 승인된 팀 문서가 있는가. 없으면 찾고 읽을 것이 없다. */
  docs: boolean
}

/** 계획 모드에서 부를 수 있는 것 — 읽는 도구와 «계획 끝» 신호뿐. */
export const PLAN_ALLOWED = new Set([
  'list_files', 'read_file', 'read_image', 'read_issue', 'read_skill_file', 'search_code', 'repo_map',
  'read_doc', 'search_docs',
  'git_status', 'git_diff', 'git_log',
  // 조사와 할 일 정리는 계획을 세우는 일 자체다 — 막으면 계획을 세울 수 없다
  'probe', 'write_todos',
  'exit_plan_mode',
])

/**
 * 이름 → 「이 형편에서 쓸 수 있나」. 여기 없는 도구는 **늘 실린다.**
 *
 * 화이트리스트가 아니라 블랙리스트인 이유: 도구를 새로 넣을 때 여기 안 적으면
 * 그냥 실린다. 빠뜨렸을 때 **기능이 사라지는 쪽이 아니라 토큰을 더 쓰는 쪽**으로
 * 틀리게 해 둔다.
 */
const NEEDS: Record<string, (c: ToolContext) => boolean> = {
  /**
   * **`browser_act` 는 브라우저가 닫혀 있어도 남긴다.**
   *
   * `navigate` 는 그 자체가 «열기»다 — 자기 컴퓨터 주소면 AI 가 스스로 연다.
   * 「방금 만든 화면 좀 봐 줘」 한 마디가 그 길로 간다. 닫혀 있다고 빼 버리면
   * **브라우저를 여는 방법 자체가 없어진다.** 나머지 셋은 열린 페이지가 있어야
   * 뜻이 있으므로, 열리고 넘어온 뒤에 다음 홉에서 함께 나타난다.
   */
  browser_snapshot: (c) => c.browser,
  browser_inspect: (c) => c.browser,
  browser_eval: (c) => c.browser,
  exit_plan_mode: (c) => c.planMode,
  read_skill_file: (c) => c.skill,
  read_process_output: (c) => c.process,
  read_image: (c) => c.vision,
  enter_worktree: (c) => !c.worktree,
  propose_comment: (c) => c.issue,
  propose_transition: (c) => c.issue,
  read_doc: (c) => c.docs,
  search_docs: (c) => c.docs,
}

/** 이 형편에서 실을 도구 이름인가. */
export function toolAllowed(name: string, c: ToolContext): boolean {
  if (c.planMode && !PLAN_ALLOWED.has(name)) return false
  return NEEDS[name]?.(c) ?? true
}

/** 형편을 한 줄로 — 왜 그 도구가 빠졌는지 로그에서 되짚을 수 있게. */
export function describeContext(c: ToolContext): string {
  const on = Object.entries(c).filter(([, v]) => v).map(([k]) => k)
  return on.length > 0 ? on.join('·') : '기본'
}
