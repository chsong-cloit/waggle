/**
 * 화면에 찍히는 이름 — **한 값에 한 이름.**
 *
 * 같은 enum 을 화면마다 따로 번역하고 있었다. `running` 이 실행 이력에서는 「도는 중」,
 * 코딩 세션에서는 「실행 중」, `promotion` 이 상단 벨에서는 「승인 요청」, 홈에서는
 * 「승격」이었다 — 같은 항목을 두 자리에서 보면 다른 일로 읽힌다.
 *
 * 더 나쁜 것은 **키가 갈라진 자리**다. 서버는 `split`·`issue_estimate` 를 만드는데
 * 이슈 화면의 표에는 `epic_split`·`estimate` 가 적혀 있어서, 실제로 일어난 실행은
 * 번역되지 않고 날 enum 이 그대로 찍혔다.
 *
 * 그래서 표를 여기 한 장으로 둔다. 서버가 만드는 값과 **같은 키**를 쓴다.
 */

/** 실행 종류 — `RunService.createRun({ kind })` 가 만드는 값 전부. */
export const RUN_KIND_LABEL: Readonly<Record<string, string>> = Object.freeze({
  epic_draft: '에픽 채우기',
  split: '이슈로 쪼개기',
  subtask_split: '하위 이슈로 쪼개기',
  issue_draft: '설명 채우기',
  issue_estimate: '크기 추정',
  sprint_plan: '스프린트 계획',
  session_turn: '세션 대화',
  query_draft: '조건 만들기',
  skill_draft: '스킬 초안',
  code_review: '팀 문서에 비춰 보기',
})

/** 실행 상태. */
export const RUN_STATE_LABEL: Readonly<Record<string, string>> = Object.freeze({
  queued: '대기 중',
  running: '실행 중',
  awaiting: '확인 대기',
  done: '완료',
  failed: '실패',
  cancelled: '취소됨',
})

/** 실행 안의 단계 상태. */
export const STEP_STATE_LABEL: Readonly<Record<string, string>> = Object.freeze({
  queued: '대기',
  running: '진행 중',
  done: '완료',
  failed: '실패',
  skipped: '건너뜀',
})

/** 근거 종류 — 표에 `doc_section` 이 그대로 뜨면 읽는 사람이 코드를 봐야 한다. */
export const GROUND_KIND_LABEL: Readonly<Record<string, string>> = Object.freeze({
  doc_section: '문서 절',
  issue: '이슈',
  image: '그림',
  // 그림을 **본** 것(`image`)과 요약을 **읽은** 것은 믿을 만한 정도가 다르다 — 칩에서도 갈라 둔다.
  attachment: '첨부 요약',
  // 문서 **본문**(`doc_section`)이 아니라 목록 한 줄(요약)을 읽고 쓴 것 — 첨부와 같은 이유로 갈라 둔다.
  doc_summary: '문서 요약',
  user_input: '직접 입력',
  run: '다른 실행',
  symbol: '코드',
  // 코드 저장소의 기본 브랜치에서 읽은 코드(«코드에 묻기») — 작업 폴더의 `symbol` 과 출처가 다르다.
  repo_code: '저장소 코드',
  calendar_event: '일정',
})

/** 나를 기다리는 것의 종류 — 상단 벨과 홈이 **같은 이름**을 쓴다. */
export const WAITING_KIND_LABEL: Readonly<Record<string, string>> = Object.freeze({
  promotion: '승인 요청',
  change: '변경 확인',
  question: '되묻기',
  run_done: '실행 완료',
  mention: '멘션',
  // 컨벤션 후보 — 내가 되풀이한 정정 · 팀원이 제안한 컨벤션 (R-144)
  suggestion: '제안',
})
