/**
 * 승인 없이 돌아도 되는 «확인» 명령.
 *
 * 확인은 바꾸는 일이 아니다 — 타입 검사·테스트·린트·읽기 전용 git. 이걸 매번
 * 사람에게 물으면 **아무도 확인을 안 시키게 된다.** 그래서 목록을 둔다.
 *
 * 목록에 없으면 실행하지 않고 승인 경로로 돌린다. **빠뜨려서 안전한 쪽**으로
 * 기울여 둔 것이다 — 새 도구가 늘 때 여기 안 적으면 승인을 받게 되지,
 * 몰래 돌지 않는다.
 */

/**
 * 도구를 «전역 설치 없이» 부르는 흔한 앞머리들.
 *
 * `npx tsc --noEmit` 은 저장소에서 tsc 를 부르는 가장 흔한 방법인데, 이게 목록에
 * 없어서 **검증 루프가 그걸 못 돌렸다.** 승인 경로로 밀려 사람을 기다렸다 —
 * 확인 한 번 하자고.
 *
 * 다만 `npx *` 를 통째로 열지는 않는다. `npx` 뒤에는 **아무 패키지나** 올 수 있고
 * 그건 임의 코드 실행이다. 아래 «확인 도구»가 뒤따를 때만 앞머리를 인정한다.
 */
export const RUNNER = String.raw`(?:(?:npx|pnpx|bunx|(?:pnpm|npm|yarn|bun)\s+(?:exec|dlx)|yarn\s+dlx)\s+(?:--?[\w-]+\s+)*)?`
/** 되돌릴 수 있는 «확인» 명령 — 승인 없이 돈다. 바꾸는 일은 여기 없다. */
export const REVERSIBLE = [
  // 모노레포에서는 `pnpm --filter web test` 처럼 깃발이 앞에 붙는다.
  // 깃발은 스크립트 이름을 바꾸지 않으므로, 뒤에 오는 스크립트만 보면 된다.
  // **이름이 «거기서 끝나야» 한다.** `\\b` 로 두면 `-` 에서도 걸려서
  // `npm run test-and-deploy` 가 통과한다 — 이름만 test 로 시작하는 배포 스크립트다.
  new RegExp(`^${RUNNER}(pnpm|npm|yarn|bun)\\s+(?:--?[\\w-]+(?:[= ][^\\s]+)?\\s+)*(run\\s+)?(test|lint|typecheck|build|check)(?=\\s|$)`),
  new RegExp(`^${RUNNER}(tsc|eslint|prettier|vitest|jest|biome|oxlint)(?=\\s|$)`),
  /^git\s+(status|diff|log|show|branch)(?=\s|$)/,
  /^(ls|cat|grep|rg|find|head|tail|wc)(?=\s|$)/,
]
