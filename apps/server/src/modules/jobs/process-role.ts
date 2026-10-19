/**
 * 이 프로세스가 **어느 진입점으로 떴나**(A-2).
 *
 * 두 진입점은 같은 `AppModule` 을 올린다. 그런데 잡 큐는 둘이 하는 일이 다르다 —
 * api 는 넣기만 하고, worker 만 받아 돌리고 복구한다. 그 차이는 pg-boss 를 **만들 때**
 * 정해야 해서(감시·LISTEN 은 생성 옵션이다) 모듈이 뜨기 전에 진입점이 먼저 말해 둔다.
 *
 * 기본은 api 다 — 진입점이 말하지 않으면 **받아 돌리지 않는다.** 기본값이 반대면 무거운 AI
 * 실행이 api 로 다시 새어 들어오는데, 그건 오류 없이 «잘 도는» 모양이라 아무도 모른다.
 */
let worker = false

/** `entry/worker.ts` 가 `NestFactory` 를 부르기 **전에** 한 번 부른다. */
export function runAsWorker(): void {
  worker = true
}

export function isWorkerProcess(): boolean {
  return worker
}
