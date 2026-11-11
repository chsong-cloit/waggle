# UI E2E — 화면을 실제로 누르는 시험

Playwright(`@playwright/test` 1.64.1) + 이 컴퓨터의 Chrome(`channel: 'chrome'`, 브라우저를 내려받지 않는다).
대상은 **E2E 스택**(api `:53000`, 스텁 모델)이다. 기본 스택은 보지 않는다.

## 돌리는 법

```bash
pnpm e2e:up                                  # 스택이 없을 때만 (AGENTS.md 「E2E 스택」 — 비어 있으면 seed 도)
pnpm build:contracts                         # contracts/dist 가 없으면 화면이 안 뜬다
pnpm test:ui                                 # 전부: setup → ui(병렬 3) → global(하나씩, 전역 잠금)
pnpm test:ui board.spec.ts                   # 그 파일만 (+ setup). 걸린 전역 시험이 없으면 global 단계는 건너뛴다
pnpm test:ui entry.spec.ts admin.global.spec.ts   # ui 하나 + 전역 하나 — 필터에 걸린 것만 돈다
pnpm test:ui board.spec.ts --no-deps         # setup 도 건너뛴다 (세션은 워커가 스스로 받는다)
pnpm test:ui --grep "로그아웃"               # 이름으로
pnpm test:ui entry.spec.ts --list            # 무엇이 걸리는지만 본다
pnpm test:ui:frozen issue.spec.ts            # 얼린 빌드로 (아래)
HEADED=1 pnpm test:ui entry.spec.ts --no-deps   # 창을 띄워 본다
pnpm --filter @waggle/ui exec playwright show-report e2e/.report/<실행 id>   # 보고서 (실행 끝에 경로를 찍어 준다)
```

`pnpm test:ui` 는 playwright 를 바로 부르지 않고 **실행기 `e2e/run.ts`** 를 부른다.

1. 걸리는 시험을 먼저 센다(`--list`) — 빈 단계는 건너뛴다.
2. **ui 단계**: `playwright test --project=ui <같은 인자>` (setup 이 앞에 붙는다).
3. **global 단계**: 전역 잠금을 쥐고 `playwright test --project=global <같은 인자>`. **ui 가 실패해도 돈다**(Ctrl-C 로 멈췄으면 안 돈다).
4. 두 단계 보고를 html 하나로 합친다. 종료 코드는 처음으로 실패한 단계의 것.

- 같은 인자가 두 단계에 그대로 가므로 파일·`--grep`·`--no-deps` 가 말 그대로 먹는다.
  `--project=global` 을 주면 그 단계만, `--ui`·`--help` 는 playwright 를 그대로 한 번 부른다.
  (예전에는 global 이 ui 의 teardown 이라 파일을 골라도 전역 시험이 **전부** 돌았다.)
- 화면 서버: `:5275` 에 떠 있으면 그대로 쓰고, 없으면 실행기가 개발 서버를 띄웠다가 끝나면 내린다(두 단계가 같은 서버를 쓴다).
  여러 번 돌릴 거면 `.claude/launch.json` 의 `waggle-ui-e2e` 로 띄워 두면 실행마다 차가운 서버를 기다리지 않는다.
  `WAGGLE_E2E_UI_PORT=<포트>` 를 주면 **그 포트에 떠 있는 것만** 쓰고 아무것도 띄우지 않는다.
- 실행기 없이 `pnpm --filter @waggle/ui exec playwright test -c e2e/playwright.config.ts …` 로 불러도 되지만,
  그때는 단계 순서가 없다(프로젝트를 고르지 않으면 ui·global 이 섞여 돈다). 전역 잠금은 워커가 쥔다.
- Claude Code 샌드박스 안에서는 `localhost` 접속과 Chrome 실행이 막힌다 — 이 명령은 샌드박스 밖에서 돌린다.

### 결과 폴더 — 실행마다 따로

- 실패한 시험의 trace·스크린샷: `e2e/.results/<실행 id>/<프로젝트>/` (`playwright show-trace …/trace.zip`)
- 보고서: `e2e/.report/<실행 id>/` — 실행 끝에 경로를 찍는다.
- 실행 id 는 `시각-pid`. 동시에 돈 실행이 공용 폴더를 지워 서로의 trace 쓰기가 `ENOENT` 로 깨졌던 것을 막는다.
  바꾸려면 `WAGGLE_E2E_RUN_ID` · `WAGGLE_E2E_RESULTS`(결과) · `WAGGLE_E2E_REPORT`(보고서).
- 하루 지난 실행 폴더는 다음 실행이 치운다. `--last-failed` 는 단계마다 `e2e/.results/.last-run-<단계>.json` 을 본다.

### 얼린 빌드 — `pnpm test:ui:frozen`

개발 서버(Vite)는 `src/` 가 바뀔 때마다 페이지를 새로 고친다. 다른 사람(에이전트)이 제품 코드를 고치는 동안 돌리면
시험이 무더기로 떨어진다(입력하던 칸이 비고, 기다리던 요소가 사라진다). 얼린 빌드는 **시작 시점의 작업 트리**로 돈다.

```bash
pnpm test:ui:frozen                       # 전부
pnpm test:ui:frozen issue.spec.ts         # 인자는 test:ui 와 같다
```

1. `vite build` → `e2e/.frozen/<실행 id>/` (실행마다 따로 — 동시에 여럿 돌려도 된다)
2. 빈 포트에 `vite preview` 로 띄운다(`/api` 프록시는 개발 서버와 같다 → `:53000`)
3. `WAGGLE_E2E_UI_PORT=<그 포트>` 로 위 실행기를 돌리고, 끝나면 preview 를 내리고 빌드를 지운다.

- contracts 는 지금 있는 `packages/contracts/dist` 를 쓴다 — contracts 를 고쳤으면 먼저 `pnpm build:contracts`
  (이 스크립트가 다시 빌드하지 않는 이유: dist 를 바꾸면 남의 개발 서버가 새로 고쳐진다).
- 운영 빌드라 `StrictMode` 의 두 번 읽기가 없다. 개발 서버에서만 드러나는 결함(두 번째 응답이 덮어쓰기)은 개발 서버로 본다.
- 이미 띄워 둔 preview 가 있으면 `WAGGLE_E2E_UI_PORT=<포트> pnpm test:ui …` 로 그걸 써도 된다.

### 전역 시험 잠금

`*.global.spec.ts` 는 모두가 보는 것을 바꿨다 되돌린다 — 두 실행이 동시에 돌리면 서로의 «되돌리기» 를 덮는다.
그래서 **같은 컴퓨터·같은 스택에서 전역 시험은 한 번에 한 실행만** 돈다(`global-lock.ts`).

- 실행기가 global 단계 **전체**를 잡는다(단계 안에서 워커가 다시 떠도 놓지 않는다). 다른 실행이 쥐고 있으면
  `[test:ui] 전역 시험 잠금을 기다립니다 — 실행기 pid … · 실행 …` 을 30초마다 찍으며 기다린다(기본 30분, `WAGGLE_E2E_GLOBAL_LOCK_WAIT_MS`).
- 실행기 없이 돌리면 `fixtures.ts` 의 `_globalLock` 이 global 워커마다 잡는다. **시험 파일은 따로 잠그지 않는다**
  (`helpers/g3.ts` 의 `testGlobal` 은 이제 `test` 와 같다 — 이름만 남았다).
- 잠금은 `e2e/.locks/global-<api 포트>/`. 쥔 프로세스가 죽었거나 30초 넘게 갱신이 없으면 다음 실행이 치운다.
- ⚠ 막는 것은 **전역 시험끼리**다. 다른 실행의 ui 시험은 그동안에도 돈다 — 전역 시험이 잠깐 바꾼 상태·설정을
  남의 ui 시험이 볼 수 있다. 그래서 전역 시험은 바꾼 것을 **곧바로** 되돌린다.

## 파일 놓는 자리

| 파일 | 프로젝트 | 언제 |
|---|---|---|
| `<표면>.spec.ts` | `ui` (병렬) | 거의 전부 |
| `<표면>.global.spec.ts` | `global` (`ui` 단계가 끝난 뒤 하나씩, 전역 잠금) | **다른 시험이 보는 것을 바꾸는** 시험 — 프로젝트 상태·전이·워크플로·이슈 타입·구성 요소·사용자 정의 칸, 공유 계정(`admin`·`lead`·`member`)의 내 설정(테마·홈 순서·표시 끄기) |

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
| `createDoc({ title, content, epicId?, state? })` · `getDoc(id)` | 문서 — `state` 를 안 주면 개인 문서 |
| `publishTeamDoc(api.member, { … })` | 팀 문서 하나 — 올리는 순간 게시본이 선다(승인 절차 없음) |
| `createDocSession({ epicId, title })` · `createCodeSession({ epicId, title })` · `attachToIssue(id, file)` | 세션 · 첨부 |
| `me()` · `project()` · `statuses()` · `inbox()` | 읽기 — **상태 이름은 `statuses()` 로 읽는다**(박지 않는다, A-13) |
| `tag` · `uniqueTag()` | 난수 접미사. 만드는 모든 이름에 넣는다 |
| `pageAs('lead')` | 다른 역할로 로그인된 두 번째 브라우저 (팀원이 올린 팀 문서를 팀장이 여는 흐름) |
| `freshSession('member')` | 이 시험만의 세션 — 로그아웃·만료를 볼 때. `pageAs(session)` 로 연다 |
| `gotoSurface(page, 'issue', { key })` | `#/<id>?…` 로 연다 + 셸·화면 터짐 확인 |
| `openFromRail(page, 'board')` · `railItem(page, id)` · `rail(page)` | 레일로 가기 (마우스 도달) |
| `expectSurface(page, id)` | 주소 + 레일의 «현재» 표시 |
| `expectNoCrash(page)` | «…» 화면을 그리지 못했습니다 가 없다 |
| `liveRegions(page)` · `expectAnnounced(page, text)` | 저장·실패 안내 줄(`aria-live`·`role=status/alert`). 전역 토스트는 없다 |
| `dialog(page, name)` | 대화상자 |
| `waitForApi(page, 'PATCH', /^\/api\/issues\/[^/]+$/)` | 조작 **전에** 걸고 뒤에 await |
| `STUB.tool('create_doc')` · `STUB.expand('D1')` · `STUB.slow(ms)` · `STUB.fail(503)` · `STUB.noThink` | 스텁 모델 지시자 — 화면 입력 칸에 덧붙인다 (아래 「스텁 모델」) |
| `failOnPageError` | 잡히지 않은 예외가 나면 시험 실패(기본). 끄려면 `test.use({ failOnPageError: false })` + 보고 |

## 스텁 모델 (`infra/compose/llm-stub/server.mjs`)

**지시자** — 사람이 치는 입력 칸(문서 세션·코딩 세션 입력, 이슈 AI 요청 등)에 덧붙인다. user 메시지 전부에서 **마지막 것**만 읽는다.

| 지시자 | 도우미 | 무엇 |
|---|---|---|
| `[[TOOL:create_doc]]` | `STUB.tool(name)` | 그 도구를 tool_call 로 부른다(제공된 도구일 때만, 결과를 받기 전까지만). 인자는 도구의 `parameters` 스키마대로 채운다 |
| `[[EXPAND:D1]]` | `STUB.expand(ref)` | 첫 호출에서 팀 문서 D1(첨부는 A1)을 펼쳐 달라고 한다 |
| `[[SLOW:3000]]` | `STUB.slow(ms)` | 그만큼 늦게 답한다 |
| `[[FAIL:503]]` | `STUB.fail(status)` | 그 상태로 실패한다 |
| `[[THINK:없음]]` | `STUB.noThink` | 생각(`delta.reasoning`)을 내놓지 않는다 |

형식 견본의 `path` 칸은 프롬프트에 실린 변경의 파일 경로(`### 경로 (modified)`)로 채운다 — «팀 문서에 비춰 보기» 가 실리지 않은 파일의 지적을 버리기 때문이다.

**형식 맞추기** — 지시자 없이 저절로. 에픽 «AI로 채우기»·이슈로 쪼개기·하위 이슈 쪼개기·스프린트 쪼개기의
**성공 경로가 스텁에서 그대로 돈다**(예전에는 늘 `llm_format`·`unparsable` 이라 시험이 응답을 바꿔 끼워야 했다).

- 프롬프트 끝의 `형식: {…}` 견본을 **중첩 객체·배열까지** 채운다.
  - `cites` → 컨텍스트에 실제로 실린 절 번호 앞 두 개(없으면 빈 배열 — 서버가 «근거 없음»으로 떨군다)
  - `size: 3` 같은 숫자·`"story"` 같은 소문자 열거값 → 견본 그대로, `"이름 또는 null"` → `null`
  - 그 밖의 글 → 칸마다 **다른** 고정 문장 `[stub] …` — 목표·범위·완료 조건이 서로 닮지 않고 지시문을 옮기지 않아서
    «되뱉기»(`work/echo-guard.ts`)로 버려지지 않는다
  - 후보 목록(객체 배열)은 **두 건**, 제목은 `[stub] <에픽·이슈 제목> — 후보 1` · `… — 후보 2`.
    에픽·이슈 제목에 `tag` 를 넣어 두면 후보도 tag 로 찾힌다.
- 평평한 견본(문서 요약 `{"summary":"...",…}` 등)은 **예전 답 그대로**다 — 서버 E2E 가 기대는 답을 바꾸지 않는다.
- 요청에 `response_format.json_schema.schema` 가 실리면 그 스키마대로 채운다(지금 제품은 보내지 않는다).
- 자연어 질의 초안(`/api/issues/query/draft`)은 형식 견본이 아니라 조건식이라 여기에 들지 않는다 — 스텁에서는 `unparsable`.
- llm-stub 을 고쳤으면 프로세스를 다시 띄워야 한다(파일은 붙어 있지만 떠 있는 프로세스는 옛 코드) —
  `docker restart waggle-e2e-llm-1` 이면 된다(소스가 bind mount 라 다시 시작하면 새 코드를 읽는다). llm 만 — api·worker 는 그대로 둔다.
  몇 초 동안 다른 실행의 AI 호출이 실패할 수 있다.
  ⚠ `compose up --force-recreate llm` 은 이 스택에서 실패하고 **스텁을 내린 채로 둔다**(2026-10-24) — 옛 `waggle-e2e_default`
  망(seed·keycloak 잔재)을 지우려다 «not connected to the network» 로 멈춘다. 그렇게 됐으면 `docker start waggle-e2e-llm-1`.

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
- **공유 세션으로 로그아웃하지 않는다**(규칙 7) — 세션 행이 지워져 같은 역할의 다른 시험이, 다른 실행의 시험까지 전부 끊긴다.
- **모두가 한 프로젝트를 나눠 쓴다**(규칙 2) — 다른 실행(사람·에이전트)이 같은 스택에서 동시에 돌고 있을 수 있다.
  그 실행이 만든 행·바꾼 설정이 내 화면에 보인다. 전역 잠금은 전역 시험끼리만 막는다.
- **개발 서버는 `src/` 가 바뀌면 페이지를 새로 고친다(HMR)** — 실행 중 누가 제품 코드를 고치면 시험이 무더기로 떨어진다.
  남이 고치는 중이면 `pnpm test:ui:frozen`.
- **날짜는 UTC 경계를 조심한다** — 브라우저는 `Asia/Seoul`, 서버·컨테이너는 UTC 다. 한국 시각 0~9시에는 「오늘」이
  둘이 다르다. 날짜 칸을 단언할 때는 `page.clock.setFixedTime` 으로 한낮(UTC 03:00 = 서울 12:00)에 고정한다(`calendar.spec.ts`).
- **AI 턴은 worker 가 돈다.** 턴이 «도는 중»에서 안 끝나면 E2E 스택의 worker 가 살아 있는지 본다.
  스텁 지시자는 마지막 것만 읽는다(이전 턴 지시자는 무시). llm-stub 을 고쳤으면 컨테이너를 새로 띄워야 한다(위 「스텁 모델」).
- **코딩 세션은 브라우저에서 성립하지 않는다**(데스크탑 앱 전용, 레일에 «앱 전용»). 화면이 그 사실을 말하는지까지만 본다.
- `#/<id>` 를 바꾸면 표면이 **다시 마운트**된다(`App.tsx` 의 `key={hash}`) — 입력 중이던 값은 사라진다.
- 레일 버튼의 이름은 라벨로 «시작»한다(코딩 세션 = «코딩 세션» + «앱 전용»). `railItem` 이 맞춰 찾는다.
- 이 폴더의 API 호출은 `scripts/check-wiring.mjs` 의 배선 셈에 들어가지 않는다(그 검사는 `src/` 만 본다).
- `.auth/` 에는 세션 토큰이 있다 — git 에 안 올라간다(`packages/ui/.gitignore`, `.results`·`.report`·`.locks`·`.frozen` 도).
- **본문은 1~2초인데 15초 안팎으로 찍히는 시험**이 가끔 있다 — 로그인된 셸이 연 이벤트 스트림(하트비트 15초)과
  trace 기록이 겹쳐 컨텍스트 닫기가 늦어지는 것으로 보인다(`--trace off` 에서는 안 보였다). 실패가 아니다.
  시간 초과 여유를 깎아 먹으니, 시험 하나에 긴 AI 턴을 여럿 넣지 않는다.
- 개발 서버를 막 띄운 직후 **프록시를 지나는 첫 요청이 5~10초 멈춘 적**이 있다(원인 미확정, 두세 번에 한 번꼴로
  쉬었다 돌린 첫 실행에서). `auth.setup.ts` 와 워커 세션 확인은 그만큼 기다리게 해 두었다. 시험 안에서
  같은 증상(첫 API 호출 시간 초과)을 보면 재현 조건과 함께 보고한다.
