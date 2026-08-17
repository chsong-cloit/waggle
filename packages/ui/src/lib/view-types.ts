/**
 * 화면 표현 전용 타입.
 *
 * 서버 계약(`@waggle/contracts`)에 없는 **UI 어휘**만 여기 둔다 — 문서 등급 배지 4종,
 * 잡 상태 칩 7종처럼 서버 상태를 사람이 읽는 형태로 투영한 것들이다.
 * 초기에는 시안 픽스처가 이 타입들의 출처였는데, 그러면 픽스처를 지울 수 없다 —
 * 화면이 실데이터로 옮겨간 뒤에도 타입 때문에 죽은 파일이 남는다. 그래서 분리했다.
 */

/** 문서 등급 배지 — 저장 상태(`draft|in_review|team`) + 가시성의 투영. */
export type DocGrade = 'personal' | 'draft' | 'review' | 'team'

/** 잡 상태 칩 — 런 상태의 투영. `awaiting` 은 대기가 아니라 **사람 차례**다. */
export type JobState = 'running' | 'queued' | 'done' | 'failed' | 'cancelled' | 'awaiting' | 'unknown'
