/**
 * safety 가 소비하는 **query port**.
 *
 * AD-1: 교차 모듈 읽기는 상대 모듈의 공개 query port 로만 허용되고,
 * **query port 는 인터페이스 토큰으로만 주입되며 구현 모듈을 import 하지 않는다** —
 * 이것이 읽기 순환(work-graph ↔ safety)이 모듈 초기화 순환으로 번지지 않는 조건이다.
 *
 * query port 는 **부작용이 없어야 한다**(감사 기록을 남기는 호출은 읽기가 아니라 쓰기다).
 */
export interface ProjectQueryPort {
  /** 해당 사용자가 프로젝트 구성원인가. 던지지 않고 boolean 을 돌려준다. */
  isMember(projectId: string, userId: string): Promise<boolean>
}

/** DI 토큰. 구현은 work-graph 가 부팅 시 제공한다. */
export const PROJECT_QUERY_PORT = Symbol('PROJECT_QUERY_PORT')
