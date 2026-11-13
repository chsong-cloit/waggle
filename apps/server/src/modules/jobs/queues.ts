import type { RuleEvent } from '../automation/rule-runner.service.js'
import type { MessengerJob } from '../messenger/messenger.service.js'

/**
 * 잡 큐 목록 — **worker 가 무엇을 돌리는지는 이 표가 전부다**(A-2).
 *
 * api 는 여기 있는 큐에 넣기만 하고, worker 가 받아 돌린다. 큐는 두 프로세스가 뜰 때
 * 저마다 만들어 두고(`createQueue` 는 이미 있으면 그대로 둔다) 아래 값으로 맞춘다.
 *
 * ⚠ **`policy` 는 만든 뒤에 못 바꾼다**(pg-boss 가 거절한다). 바꿔야 하면 큐 이름을 새로 짓는다 —
 *   옛 큐에 남은 잡은 옛 이름의 처리기가 없으면 아무도 안 집으므로, 옛 이름을 한 판 더 남겨 두고 비운다.
 *
 * ⚠ 이 파일은 런타임 import 가 없다(위의 것은 타입뿐) — 단위 시험이 노드 타입 지우기로 바로 읽는다.
 */

/** 큐 하나의 성질. pg-boss 의 큐 옵션 + 이 워커에서의 동시 처리 수. */
export interface QueueSpec {
  /**
   * `exclusive` — **같은 키의 잡은 줄에 서 있거나 도는 것이 하나뿐이다.** 같은 턴을 두 번 넣어도
   * 두 번째는 들어가지 않는다(`send` 가 `null`). `standard` — 키 없이 들어오는 대로.
   */
  policy: 'standard' | 'exclusive'
  /** 처리기가 던졌을 때 다시 돌리는 횟수. 0 이면 실패로 끝난다. */
  retryLimit: number
  retryDelay?: number
  retryBackoff?: boolean
  /** 한 잡이 이보다 오래 돌면 실패로 본다. pg-boss 상한은 24시간 미만이다. */
  expireInSeconds: number
  /**
   * 워커가 이 간격의 절반마다 «아직 돈다» 를 적는다. 그게 끊기면 워커가 죽은 것이다 —
   * 복구가 그걸 보고 턴을 닫는다(`recovery.ts` 의 `jobAlive`). 10 이상이어야 한다.
   */
  heartbeatSeconds?: number
  /** 끝난 잡을 몇 초 들고 있나. 복구가 «이 턴의 잡은 이미 끝났다» 를 알 수 있는 기간이다. */
  deleteAfterSeconds: number
  /** 이 워커가 한 번에 몇 개까지 돌리나(`localConcurrency`). */
  concurrency: number
}

/** 큐마다 실어 보내는 것. **id 만 싣는다** — 본문은 DB 에 있고, 잡이 그 사본을 들 이유가 없다. */
export interface JobPayloads {
  /** 코딩 세션 턴 하나 — 에이전트 루프(`AgentService.runTurn`). 키: 턴 id. */
  'code-session.turn': { turnId: string }
  /** 문서 세션 턴 하나(`DocSessionService.runTurn`). 키: 턴 id. */
  'doc-session.turn': { turnId: string }
  /** 첨부 요약·글 뽑기(`AttachmentDigestService.digest`). 키: 첨부 id. 모델 키는 올린 사람 것. */
  'attachment.digest': { attachmentId: string; userId: string }
  /** 팀 문서 승인본 색인(`DocDigestService.digest`). 키: 승인본 id. 모델 키는 승인한 사람 것. */
  'knowledge.doc-digest': { snapshotId: string; userId: string }
  /**
   * 자동화 규칙 발화(`RuleRunnerService`). 키 없음 — 사건마다 따로다.
   * `blockedBy` — 넣을 때 이미 어느 규칙의 액션 안이었다(루프 차단은 프로세스를 넘어서도 지킨다).
   */
  'automation.rule': { event: RuleEvent; blockedBy: string | null }
  /** 코드 저장소 하나를 끌어온다(`RepoSyncService.sync`). 키: 연결 id — 같은 저장소를 겹쳐 끌어오지 않는다. */
  'repo.sync': { connectionId: string }
  /**
   * 채팅방에 올리기(`MessengerService.deliver`). 키 없음. `channelId` 가 없으면 사건 하나다 — worker 가
   * 그 일을 고른 채팅방마다 나눠 다시 넣는다. 있으면 그 채팅방에 보낼 한 줄이다.
   */
  'messenger.post': MessengerJob
  /**
   * 맡긴 이슈의 작업 공간을 세우고 첫 턴을 연다(`DelegationService.prepare`). 키: 맡김 id.
   * 그 뒤의 턴은 `code-session.turn` 으로 돈다 — 여기는 소스를 받아 넘기는 데까지다.
   */
  'delegation.prepare': { delegationId: string }
}

export type QueueName = keyof JobPayloads

const HOUR = 3_600
/** 끝난 잡은 이틀 들고 있는다 — 그보다 오래된 «도는 중» 은 잡이 없어도 어차피 죽은 것이다. */
const KEEP = 2 * 24 * HOUR

/**
 * 턴 큐 공통.
 *
 * **다시 돌리지 않는다**(`retryLimit: 0`). 턴은 반쯤 돈 뒤에 처음부터 다시 돌리면 같은 편집
 * 제안·명령·MCP 호출이 두 번 나간다. 처리기가 넘어지거나 워커가 죽으면 복구가 실패로 닫고
 * 이유를 남긴다 — 다시 보낼지는 사람이 정한다.
 *
 * 시간 상한을 넉넉히 둔다. 상한을 넘기면 pg-boss 는 잡을 실패로 적지만 **이미 도는 루프를
 * 멈추지는 못한다** — 상한이 짧으면 살아 있는 턴이 복구에 닫힌다. 죽은 워커는 상한이 아니라
 * 하트비트로 안다(1분 주기 → 2분 조용하면 죽은 것).
 */
const TURN: Omit<QueueSpec, 'expireInSeconds' | 'concurrency'> = {
  policy: 'exclusive',
  retryLimit: 0,
  heartbeatSeconds: 60,
  deleteAfterSeconds: KEEP,
}

/**
 * 요약 큐 공통 — **다시 돌려도 된다.** 같은 칸을 덮어쓸 뿐이라 두 번 읽어도 해가 없다.
 * 모델·격리 실행기가 잠깐 끊긴 것은 조금 뒤에 다시 하면 된다.
 */
const DIGEST: Omit<QueueSpec, 'concurrency'> = {
  policy: 'exclusive',
  retryLimit: 2,
  retryDelay: 30,
  retryBackoff: true,
  expireInSeconds: HOUR / 2,
  heartbeatSeconds: 60,
  deleteAfterSeconds: KEEP,
}

export const QUEUES: Record<QueueName, QueueSpec> = {
  // 코딩 세션 — 모델 왕복 상한(60) × 호출 상한(LLM_TIMEOUT_MS)이 이론상 몇 시간이다.
  // 동시 처리 수는 «사람 수만큼은 동시에 돈다» 를 지키는 값이다(팀 하나짜리 서버, A-18).
  'code-session.turn': { ...TURN, expireInSeconds: 12 * HOUR, concurrency: 16 },
  // 문서 세션 — 한 턴은 모델 호출 두 번(펼치기)이 끝이다.
  'doc-session.turn': { ...TURN, expireInSeconds: 2 * HOUR, concurrency: 16 },
  // **한 번에 하나씩.** 글 뽑기는 사람이 «격리 실행» 을 누르는 길과 같은 컨테이너를 쓴다 —
  // 첨부 열 개를 한꺼번에 올리면 열 개가 동시에 파이썬을 띄워 남의 실행까지 굶긴다.
  'attachment.digest': { ...DIGEST, concurrency: 1 },
  // **한 번에 하나씩.** 승인이 몰리거나 옛 승인본을 채울 때 모델 호출이 한꺼번에 겹치지 않게.
  'knowledge.doc-digest': { ...DIGEST, concurrency: 1 },
  /*
    규칙은 **다시 돌리지 않는다** — 액션에 코멘트 달기가 있어서, 반쯤 된 사건을 다시 돌리면
    앞에서 성공한 규칙의 코멘트가 두 번 달린다. 한 줄로 세우는 것은 사건 순서(만들기 → 옮기기)를
    지키기 위해서다. 규칙은 짧으므로 하트비트 없이 시간 상한만 둔다.
  */
  'automation.rule': {
    policy: 'standard',
    retryLimit: 0,
    expireInSeconds: 5 * 60,
    deleteAfterSeconds: KEEP,
    concurrency: 1,
  },
  /*
    저장소 끌어오기 — **다시 돌리지 않는다.** 못 끌어온 사유는 연결 줄에 남고(`lastError`), 다음 차례는
    복구 순회가 간격(`REPO_SYNC_MINUTES`)마다 다시 넣는다. 잡 안에서 또 재시도하면 호스트가 호출 한도로
    거절하는 동안 같은 요청을 연달아 보낸다. 호출 몇십 번이 끝이라 하트비트 없이 시간 상한만 둔다.
  */
  'repo.sync': {
    policy: 'exclusive',
    retryLimit: 0,
    expireInSeconds: 15 * 60,
    deleteAfterSeconds: KEEP,
    concurrency: 2,
  },
  /*
    채팅방에 올리기 — **다시 해 본다.** 채팅방이 잠깐 안 받은 것은 조금 뒤에 받는다. 같은 줄이 두 번 올라갈 수는
    있지만(보냈는데 답을 못 받은 경우) 채팅방의 글 한 줄이라 해가 없다. 사건을 나누는 잡은 던지지 않으므로 다시 돌지 않는다.
  */
  'messenger.post': {
    policy: 'standard',
    retryLimit: 2,
    retryDelay: 20,
    retryBackoff: true,
    expireInSeconds: 2 * 60,
    deleteAfterSeconds: KEEP,
    concurrency: 2,
  },
  /*
    맡긴 이슈의 준비 — **다시 돌리지 않는다.** 반쯤 세운 작업 공간 위에 다시 세우지 않는다. 못 세운 사유는 맡김 줄에 남고,
    사람이 다시 맡긴다. 큰 저장소를 받아 푸는 데 몇 분이 걸릴 수 있어 시간 상한을 넉넉히 둔다.
  */
  'delegation.prepare': {
    policy: 'exclusive',
    retryLimit: 0,
    expireInSeconds: 20 * 60,
    deleteAfterSeconds: KEEP,
    concurrency: 2,
  },
}

/** pg-boss 스키마 이름. 마이그레이션 `20261016200000_jobs` 가 만든다 — 런타임 롤은 만들 권한이 없다. */
export const JOBS_SCHEMA = 'pgboss'
/** 스키마를 만든 마이그레이션. 열지 못하면 이 이름을 말해 준다. */
export const JOBS_MIGRATION = '20261016200000_jobs'
