# UI E2E — 화면을 실제로 누르는 시험

Playwright(`@playwright/test` 1.64.1) + 이 컴퓨터의 Chrome(`channel: 'chrome'`, 브라우저를 내려받지 않는다).
대상은 **E2E 스택**(api `:53000`, 스텁 모델)이다. 기본 스택은 보지 않는다.

## 돌리는 법

```bash
pnpm e2e:up                                  # 스택이 없을 때만 (AGENTS.md 「E2E 스택」 — 비어 있으면 seed 도)
pnpm build:contracts                         # contracts/dist 가 없으면 화면이 안 뜬다
pnpm test:ui                                 # 전부: setup → ui(병렬 3) → global(하나씩)
pnpm test:ui board.spec.ts --no-deps         # 파일 하나만 (setup·global 을 건너뛴다 — 세션은 워커가 스스로 받는다)
pnpm test:ui --grep "로그아웃" --no-deps     # 이름으로
HEADED=1 pnpm test:ui entry.spec.ts --no-deps   # 창을 띄워 본다
pnpm --filter @waggle/ui exec playwright show-report e2e/.report   # 보고서
```

- 개발 서버(Vite, `:5275` → 프록시 `:53000`)는 설정이 띄운다. 이미 떠 있으면 그대로 쓴다 —
  여러 번 돌릴 거면 `.claude/launch.json` 의 `waggle-ui-e2e` 로 띄워 두면 실행마다 차가운 서버를 기다리지 않는다.
- 실패한 시험은 `e2e/.results/` 에 trace·스크린샷이 남는다 (`playwright show-trace …/trace.zip`).
- Claude Code 샌드박스 안에서는 `localhost` 접속과 Chrome 실행이 막힌다 — 이 명령은 샌드박스 밖에서 돌린다.

## 파일 놓는 자리

| 파일 | 프로젝트 | 언제 |
|---|---|---|
| `<표면>.spec.ts` | `ui` (병렬) | 거의 전부 |
| `<표면>.global.spec.ts` | `global` (`ui` 가 끝난 뒤 하나씩) | **다른 시험이 보는 것을 바꾸는** 시험 — 프로젝트 상태·전이·워크플로·이슈 타입·구성 요소·사용자 정의 칸, 공유 계정(`admin`·`lead`·`member`)의 내 설정(테마·홈 순서·표시 끄기) |

`global` 시험도 **끝나면 원래대로 돌려놓는다** — 다음 실행의 `ui` 가 그 위에서 돈다.

## 도우미 (`fixtures.ts`)

`@playwright/test` 대신 `./fixtures.ts` 에서 `test`·`expect` 를 가져온다.

| 이름 | 무엇 |
|---|---|
| `test.use({ role: 'lead' })` | 기본 `page` 가 그 역할로 로그인된 채 열린다. 기본 `member`, `null` 이면 로그인 안 함 |
| `page` · `me` | 그 역할의 브라우저 · 세션(`{ role, token, user, projectId }`) |
| `api.admin` / `api.lead` / `api.member` / `api.anon` | 역할별 API 호출기 (`WaggleApi`) |
| `api.X.call(method, path, body?)` | 던지지 않는다 → `{ status, ok, body, text }` — 거절을 단언할 때 |
| `api.X.ok(method, path, body?)` | 2xx 아니면 던진다 |
| `createEpic({ title })` · `createIssue({ type, title, epicId?, … })` · `createSubtask({ parentId, title })` | 일 만들기 |
| `createDoc({ title, content, epicId? })` · `requestReview(id)` · `approveDoc(id)` · `rejectDoc(id, reason)` · `getDoc(id)` | 문서 |
| `publishTeamDoc(api.member, api.lead, { … })` | 쓰고 → 검토 요청 → 승인까지 (팀 문서) |
| `createDocSession({ epicId, title })` · `createCodeSession({ epicId, title })` · `attachToIssue(id, file)` | 세션 · 첨부 |
| `me()` · `project()` · `statuses()` · `inbox()` | 읽기 — **상태 이름은 `statuses()` 로 읽는다**(박지 않는다, A-13) |
| `tag` · `uniqueTag()` | 난수 접미사. 만드는 모든 이름에 넣는다 |
| `pageAs('lead')` | 다른 역할로 로그인된 두 번째 브라우저 (팀원이 올리고 팀장이 승인하는 흐름) |
| `freshSession('member')` | 이 시험만의 세션 — 로그아웃·만료를 볼 때. `pageAs(session)` 로 연다 |
| `gotoSurface(page, 'issue', { key })` | `#/<id>?…` 로 연다 + 셸·화면 터짐 확인 |
| `openFromRail(page, 'board')` · `railItem(page, id)` · `rail(page)` | 레일로 가기 (마우스 도달) |
| `expectSurface(page, id)` | 주소 + 레일의 «현재» 표시 |
| `expectNoCrash(page)` | «…» 화면을 그리지 못했습니다 가 없다 |
| `liveRegions(page)` · `expectAnnounced(page, text)` | 저장·실패 안내 줄(`aria-live`·`role=status/alert`). 전역 토스트는 없다 |
| `dialog(page, name)` | 대화상자 |
| `waitForApi(page, 'PATCH', /^\/api\/issues\/[^/]+$/)` | 조작 **전에** 걸고 뒤에 await |
| `STUB.tool('create_doc')` · `STUB.expand('D1')` · `STUB.slow(ms)` · `STUB.fail(503)` · `STUB.noThink` | 스텁 모델 지시자 — 화면 입력 칸에 덧붙인다 |
| `failOnPageError` | 잡히지 않은 예외가 나면 시험 실패(기본). 끄려면 `test.use({ failOnPageError: false })` + 보고 |

## 규칙

1. **이름은 난수 접미사로** — `` `배포 절차 ${tag}` ``. 초 단위 시각 금지(같은 초에 두 워커가 겹친다).
2. **데이터는 시험마다 따로.** 모든 시험이 **같은 프로젝트 하나**를 쓴다(화면은 가장 먼저 만든 프로젝트만 본다 —
   새 프로젝트를 만들어도 화면에 안 나온다). 남이 만든 행·시드에 기대지 말고, 화면에서도 `tag` 로 찾는다.
   「목록 첫 줄」「열 개수」처럼 남의 데이터에 따라 바뀌는 단언을 쓰지 않는다.
3. **문구는 기획서 §7(마이크로카피) 또는 화면 코드에 있는 것으로** 단언한다. 둘이 다르면 맞춰 덮지 말고 보고.
4. **접근성 이름으로 찾는다** — `getByRole` / `getByLabel`. 클래스·DOM 순서로 찾지 않는다.
   이름이 없어 못 찾는 요소는 제품을 고치지 말고 목록으로 보고한다.
5. **`waitForTimeout` 금지.** `expect(…).toBeVisible()` · `expect.poll` · `waitForApi` 로 기다린다.
6. **제품 결함을 찾으면 보고한다.** 시험을 고쳐 덮지 않고, `test.fail()` 로 초록을 만들지도 않는다.
   결함을 드러내는 단언은 **그 결함만 담은 시험 하나**로 떼어 두고(이름에 기대 동작), 주석에 원인 위치를 적는다
   — 예: `entry.spec.ts` 「틀린 비밀번호 뒤에는 포커스가 비밀번호 칸으로 간다」.
7. **공유 세션으로 로그아웃하지 않는다** — 세션 행이 지워져 같은 역할의 다른 시험이 전부 끊긴다.
   로그아웃·만료는 `freshSession`. 공유 계정의 비밀번호·역할·활성 상태도 바꾸지 않는다(계정이 필요하면 새로 만든다).
8. 재시도는 0 이다. 두 번 연속 통과해야 끝난 것이다.

## 함정

- **로그인 시도 제한은 프록시 주소 하나로 센다.** 서버는 아이디마다 5분 5회, 주소마다 5분 30회 실패를 막는다.
  모든 시험이 같은 개발 서버를 거쳐 가므로 주소가 하나다 — 틀린 비밀번호 시험을 늘리면 **맞는 로그인까지 전부** 5분간 막힌다.
  틀린 로그인은 `entry.spec.ts` 의 셋으로 충분하다.
- **AI 턴은 worker 가 돈다.** 턴이 «도는 중»에서 안 끝나면 E2E 스택의 worker 가 살아 있는지 본다.
  스텁 지시자는 마지막 것만 읽는다(이전 턴 지시자는 무시). llm-stub 을 고쳤으면 컨테이너를 새로 띄워야 한다.
- **코딩 세션은 브라우저에서 성립하지 않는다**(데스크탑 앱 전용, 레일에 «앱 전용»). 화면이 그 사실을 말하는지까지만 본다.
- `#/<id>` 를 바꾸면 표면이 **다시 마운트**된다(`App.tsx` 의 `key={hash}`) — 입력 중이던 값은 사라진다.
- 레일 버튼의 이름은 라벨로 «시작»한다(코딩 세션 = «코딩 세션» + «앱 전용»). `railItem` 이 맞춰 찾는다.
- 이 폴더의 API 호출은 `scripts/check-wiring.mjs` 의 배선 셈에 들어가지 않는다(그 검사는 `src/` 만 본다).
- `.auth/` 에는 세션 토큰이 있다 — git 에 안 올라간다(`packages/ui/.gitignore`).
- **본문은 1~2초인데 15초 안팎으로 찍히는 시험**이 가끔 있다 — 로그인된 셸이 연 이벤트 스트림(하트비트 15초)과
  trace 기록이 겹쳐 컨텍스트 닫기가 늦어지는 것으로 보인다(`--trace off` 에서는 안 보였다). 실패가 아니다.
  시간 초과 여유를 깎아 먹으니, 시험 하나에 긴 AI 턴을 여럿 넣지 않는다.
- 개발 서버를 막 띄운 직후 **프록시를 지나는 첫 요청이 5~10초 멈춘 적**이 있다(원인 미확정, 두세 번에 한 번꼴로
  쉬었다 돌린 첫 실행에서). `auth.setup.ts` 와 워커 세션 확인은 그만큼 기다리게 해 두었다. 시험 안에서
  같은 증상(첫 API 호출 시간 초과)을 보면 재현 조건과 함께 보고한다.
