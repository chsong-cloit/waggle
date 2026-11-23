# Cursor 실행기 — 코딩 세션의 턴을 Cursor SDK 로 돌린다

> 브랜치 `feat/cursor-sdk-engine` (2026-11-23). 기본은 꺼져 있다. 켜는 것은 배포한 사람이다(A-18).
> 진짜 Cursor 로 돌려 봤다(2026-11-23 · `composer-2.5`) — 격리 스택의 「AI에게 맡기기」 두 턴, 그리고 쓰는 스택에서 사람의 앱이 붙은 세션
> (승인 카드를 누르고 이어 가기 · 100초짜리 명령). 못 본 것은 아래 「확인한 것과 못 한 것」.

## 한 줄로

`CODE_ENGINE=cursor` 면 코딩 세션에서 **모델과 «다음에 무엇을 할지» 는 Cursor 가, 도구의 실행은 Waggle 이** 한다.
승인 카드 · 권한 규칙 · 브로커(사람 컴퓨터의 파일과 명령) · 실행 단계 · 감사 기록은 지금 그대로다.

## 왜 이 모양인가

Cursor SDK(`@cursor/sdk`)는 모델을 부르는 API 가 아니다 — **에이전트**를 띄우는 도구다(채팅 완성 주소를 주지 않는다).
그래서 `LLM_BASE_URL` 자리에 넣을 수 없다. 붙이는 길은 둘이었다.

| | Cursor 가 파일과 셸까지 쥔다 | **Cursor 는 모델만, 도구는 Waggle (택한 것)** |
|---|---|---|
| 어디서 도나 | 사람의 컴퓨터(앱) — 파일이 거기 있다 | 서버의 worker |
| 승인 카드 · deny 규칙 | 없어진다. SDK 에는 사람에게 묻는 길이 없다(훅은 파일로만) | 그대로 |
| 고칠 것 | 앱에 새 실행 길 · 브로커 규약 · 화면 · 키 보관 | 서버의 모델 호출 자리 한 군데 |
| 키가 있는 곳 | 사람마다 자기 컴퓨터 | 서버 설정 하나 |

SDK 는 자체 도구를 끄고(`tools: ['mcp']`) 우리 함수를 도구로 내줄 수 있다(`local.customTools`). 그 함수의 콜백을
**멈춰 세운다** — 모델이 도구를 부르면 콜백은 답하지 않고 기다리고, 그 호출을 Waggle 의 루프에 「모델이 이 도구를 불렀다」 로
돌려준다. Waggle 이 실행하고(승인 카드를 세우고 사람을 기다리는 것까지) 다음 왕복에 결과를 실어 오면 그때 콜백이 답한다.
Cursor 쪽에서는 도구가 좀 오래 걸린 것이고, Waggle 쪽에서는 모델을 한 번 더 부른 것이다.

```
AgentService.runTurn ── callLlmWith ──▶ CursorEngine.reply ──▶ CursorRouter(어느 대화로) ──▶ CursorConversation.step
        ▲                                                                                            │  실행을 열거나, 기다리던 호출에 결과를 준다
        │  도구 호출을 받아 실행한다(승인 · 권한 · 브로커 · 기록)                                          ▼
        └────────────── 글 또는 도구 호출 ◀────────────── customTools.execute 가 서서 기다린다 ◀── Cursor 에이전트(모델)
```

## 파일

| 파일 | 하는 일 |
|---|---|
| `code-session/cursor-turn.ts` | 실행 한 번 ↔ 왕복 여러 번(`CursorConversation`) · 어느 대화로 보낼지(`CursorRouter`) · 첫 글 짓기. **SDK 도 DB 도 모른다** — 단위 시험 `test/cursor-turn.unit.ts`(18개) |
| `code-session/cursor-sdk.ts` | 진짜 SDK 를 감싼다. SDK 를 아는 파일은 이것 하나다. 쓸 때만 읽어 들인다(`import()`) |
| `code-session/cursor-engine.service.ts` | 설정 · 턴의 범위(`AsyncLocalStorage`) · 기록 |
| `code-session/cursor-loopback.ts` | **시험용 대역** — Cursor 대신 `LLM_*` 모델로 같은 길을 돈다(`CODE_ENGINE=cursor-loopback`). 운영에 쓰지 않는다 |
| `code-session/agent.service.ts` | 끼운 자리 둘 — `runTurn` 머리(턴의 범위) · `callLlmWith` 머리(모델 호출) |
| `apps/server/scripts/cursor-probe.mjs` | 이 키 · 이 망 · 이 모델로 되는지 본다(`pnpm cursor:probe`) |

## 필요한 것

1. **Cursor 계정과 API 키.** 사용자 키(대시보드 › API Keys)나 서비스 계정 키(팀 설정). 팀 관리자 키는 SDK 가 받지 않는다.
   사용자 키는 그 사람의 요금제에서, 서비스 계정 키는 팀에서 요금이 나간다. **Waggle 을 쓰는 모두의 코딩 턴이 그 키 하나로 나간다.**
2. **쓸 모델의 id.** 계정 · 요금제 · 지역마다 목록이 다르다. `pnpm cursor:probe` 가 보여 준다. 기본값은 없다(A-3).
   중국 본토에서는 OpenAI · Anthropic · Google 모델이 목록에 뜨지 않는다고 Cursor 가 밝혔다(자기 모델과 일부는 뜬다).
3. **서버(worker 컨테이너)에서 Cursor 로 나가는 길.** `api2.cursor.sh` · `api.cursor.com` (HTTPS). 사내망이면 방화벽에서 열어야 한다.
4. **Node 22.13 이상 · glibc.** SDK 는 `apps/server` 의 의존성으로 들어 있다(1.4.2 · 공개 베타 — 판을 올릴 때 다시 확인한다).
   로컬 실행기가 네이티브 모듈(`@cursor/sdk-linux-<arch>` 의 tree-sitter)을 읽는데 **glibc 로 묶여 있다.** alpine(musl)에서는
   SDK 가 뜨고 키 확인까지는 되지만 첫 턴이 `Error loading shared library ld-linux-aarch64.so.1` 로 죽는다 — 그래서 서버 이미지를
   `node:24-bookworm-slim` 으로 바꿨다(`apps/server/Dockerfile`). 컴파일된 JS 를 다른 node 이미지에 얹어 도는 배포(`pack-deploy.sh` 의 묶음)는
   그 이미지도 glibc 여야 한다.
5. **`LLM_*` 는 그대로 필요하다.** 문서 세션 · 이슈 AI · 에픽 AI · 자리 정하기 · 첨부 요약 · 코딩 세션의 짧은 판정(완료 조건 대조)은
   여전히 그 주소로 간다. Cursor 는 코딩 세션의 턴만 맡는다.
6. **대화 기록을 둘 볼륨**(`cursor_state` → worker 의 `/data/cursor`). compose 에 들어 있다. 지워도 된다 —
   그때는 세션의 지난 대화를 글로 옮겨 새로 시작한다(도구 결과는 옮기지 않는다).

## 설정

`infra/compose/.env` 에 적는다(화면에 켜는 자리가 없다).

| 이름 | 값 | 뜻 |
|---|---|---|
| `CODE_ENGINE` | `builtin`(기본) · `cursor` | 코딩 세션의 턴을 누가 돌리나 |
| `CURSOR_API_KEY` | 키 | 비우면 턴이 사유와 함께 실패한다(서버는 뜬다) |
| `CURSOR_MODEL` | 모델 id | 비우면 턴이 사유와 함께 실패한다 |
| `CURSOR_MODEL_PARAMS` | `id=value,id=value` | 모델 매개변수(생각하는 정도 등). 무엇이 되는지는 모델 목록이 말한다 |
| `CURSOR_SYSTEM_PROMPT` | `prepend`(기본) · `replace` | Waggle 의 지침을 턴의 첫 글 앞에 붙이나, Cursor 의 시스템 프롬프트를 갈아 끼우나. `replace` 는 계정에 그 권한이 있어야 한다 |
| `CURSOR_IDLE_MS` | 기본 180000 | 이만큼 소식이 없으면 그 왕복을 끊는다 |

E2E 스택은 `.env` 의 `CODE_ENGINE` 을 받지 않는다(스텁으로 돈다 · 요금 없음). 그 길을 스텁으로 돌려 볼 때만 `E2E_CODE_ENGINE=cursor-loopback`.

## 켜는 차례

```bash
# 1. 키가 받아들여지는지와 쓸 수 있는 모델 — 키는 셸에 직접 넣는다(대화 · 문서 · 커밋에 적지 않는다)
CURSOR_API_KEY=… pnpm cursor:probe

# 2. 고른 모델로 Waggle 이 기대는 동작 넷을 실제로 돌려 본다 (짧은 요청 서너 번 · 요금이 붙는다)
CURSOR_API_KEY=… CURSOR_MODEL=… pnpm cursor:probe

# 3. 전부 「통과」 면 infra/compose/.env 에 CODE_ENGINE=cursor · CURSOR_API_KEY · CURSOR_MODEL 을 적고 api · worker 를 다시 띄운다
docker compose -f infra/compose/docker-compose.yml up -d --build api worker

# 4. **서버 컨테이너 안에서** 한 번 더 — 호스트에서 되는 것과 다른 일이다(망 · 플랫폼). 키와 모델은 컨테이너의 환경값을 쓴다
docker compose -f infra/compose/docker-compose.yml exec worker node scripts/cursor-probe.mjs
```

`--system-prompt` 를 붙이면 시스템 프롬프트 갈아 끼우기(`CURSOR_SYSTEM_PROMPT=replace`)가 이 계정에서 되는지도 본다.
안 돼도 실패가 아니다 — 기본값(`prepend`)은 그 권한 없이 돈다.

2번이 보는 것 — `cursor-turn.ts` 가 전부 여기에 기댄다.

- 우리 도구만 내준 에이전트가 우리 도구를 인자와 함께 부른다.
- 도구가 답할 때까지 모델이 기다린다(4초 세워 둔다. 실제로는 사람이 승인 카드를 누를 때까지다 — 아래 한계).
- Cursor 의 자체 파일 도구가 꺼져 있다(미끼 파일을 읽지 못한다).
- 같은 id 로 다시 붙으면 앞 대화를 기억한다.

## 바뀌는 것과 그대로인 것

| | `builtin` | `cursor` |
|---|---|---|
| 승인 카드 · 권한 규칙 · 훅 · 감사 기록 · 브로커 | 있다 | **그대로** |
| 이슈 자동화(진행 중으로 · 코멘트 · 상태 이동) · `publish_doc` | 있다 | 그대로(같은 도구다) |
| 팀 컨벤션 · 팀 문서 목록 · 세션의 형편 | 시스템 프롬프트 | 턴마다 첫 글 앞에 붙인다(`prepend`) |
| 지난 대화 | Waggle 이 싣고, 차면 접는다 | Cursor 가 들고 스스로 줄인다. Waggle 은 접지 않는다(`promptTokens: 0`) |
| 되풀이 가드(같은 호출 · 같은 읽기) · 왕복 상한 60 | 있다 | 그대로(Waggle 의 루프다) |
| 멈춤 · 끼어들기 | 홉 경계에서 | 홉 경계에서. 끼어든 말은 **다음 도구 결과 뒤에 붙어** 간다 |
| 갈래 조사(`probe`) | 같은 모델로 따로 부른다 | 쓰고 버리는 Cursor 에이전트를 따로 연다 |
| 도구가 그 턴 도중에 늘 때(브라우저를 방금 열었다) | 다음 왕복부터 보인다 | **그 실행에는 안 보인다.** 다음 턴부터 보인다 |
| 추론이 도는 곳 · 요금 | 배포가 정한 주소 | Cursor 의 서버 · Cursor 요금 |

## 확인한 것과 못 한 것

진짜 Cursor 로 확인한 것(2026-11-23 · 사용자 키 · `composer-2.5`).

- `pnpm cursor:probe` 의 넷 — 호스트(macOS · Node 22)와 **worker 컨테이너 안**(debian · Node 24 · linux-arm64) 둘 다 통과.
  우리 도구를 인자와 함께 부른다 · 도구가 답할 때까지 기다린다(4초) · 자체 파일 도구가 꺼져 있다 · 같은 id 로 이으면 앞 대화를 기억한다.
- **턴이 끝까지 간다.** 격리 스택에서 버그가 든 작은 저장소를 「AI에게 맡기기」 로 맡겼다. 읽기 → 부분 수정 둘 → `npm test` → 코멘트 →
  커밋과 PR 까지 21초. 같은 세션에서 이어 말한 두 번째 턴(시험 하나 더하기)은 18초, 같은 가지에 커밋이 더해졌다.
  올라온 코드에 숨은 시험 4/4 · 저장소의 시험 4/4. Cursor 의 저장소에 그 세션의 에이전트(`waggle-<세션 id>`)가 실행 둘로 남았다(이어 붙었다).
- 이슈 자동화가 그대로 돈다 — 모델이 턴마다 코멘트를 남겼고(한 번은 상태 이동까지) 턴이 끝날 때 반영됐다.

- **사람의 앱이 붙은 세션 · 매번 묻기.** 첫 턴이 앱으로 파일을 읽고 수정 카드와 명령 카드를 세우고 끝났다(25초 안). 화면에서 「반영」 을 누르자
  앱이 파일을 고쳤고, 「실행」 뒤에 서버가 연 턴(「승인한 것을 처리했습니다 …」)에서 **같은 Cursor 대화가 이어져** 결과를 확인하고 코멘트를 남겼다.
- **오래 세워 두기.** 권한 무시 세션에서 `sleep 100; echo …` 를 돌리게 했다. 콜백이 100초 서 있는 동안 Cursor 쪽 실행이 버텼고,
  끝난 뒤 출력을 그대로 답했다(턴 111초). 앱의 명령 상한(2분) 안쪽은 된다.

진짜로 돌려서 나온 것 둘(고쳤다).

- **alpine 에서 첫 턴이 죽는다**(위 「필요한 것」 4). 키 없이 한 확인으로는 드러나지 않았다 — 가짜 키는 에이전트를 만들기 전에 거절된다.
- **모델이 도구의 모양을 어긴다.** `composer-2.5` 가 `edit_file` 을 `{ path, search, replace }` 로 불렀다(모양은 `edits: [{ search, replace }]`).
  호출은 그대로 넘어왔고 Waggle 은 「편집 0곳을 적용했다」 고 답했다 — 모델은 파일이 그대로인 것을 보고 되풀이하다 전체 쓰기로 돌아갔다(48초 · 실패한 명령 넷).
  연결기가 도구의 모양에 맞춰 바로잡는다(`repairArgs` — 평평하게 온 원소의 칸을 배열로 묶고, JSON 글자로 온 배열을 푼다).
  못 바로잡으면 실행하지 않고 모양을 알려 돌려보낸다. 고친 뒤 같은 과제가 21초 · 실패한 단계 없음.
  ⚠ `builtin` 의 `edit_file` 은 지금도 빈 `edits` 를 «적용됨» 으로 답한다 — 이 브랜치는 그 자리를 건드리지 않았다.

키 없이 확인한 것.

- 연결기와 대화 고르기의 단위 시험 20개 — 가짜 에이전트가 모델 노릇을 한다.
- 서버 단위 시험 전체 · 타입 검사.
- 격리한 E2E 스택에서 기존 스위트 전체를 `builtin` 으로(회귀), 그리고 `cursor-loopback` 으로(Cursor 의 길을 스텁 모델로) — 「시험 기록」.

못 한 것.

- 큰 저장소 · 긴 턴(왕복 수십 번) · 갈래 조사(`probe`) · 끼어들기 · 멈춤 · 2분을 넘겨 끊기는 명령. 다른 모델. 본 과제는 전부 파일 두세 개짜리다. 요금(작은 요청 하나에 1만 토큰 남짓이 든다 — Cursor 의 자체 지침과 도구 설명이 실린다).
- 중국 망에서의 안정성.

## 한계 (알고 둔 것)

- **키가 서버에 하나다.** 사람마다 자기 키를 쓰게 하려면 「내 설정」 에 칸과 저장(봉투)이 필요하다 — 만들지 않았다.
- **Cursor 의 자체 도구를 쓰지 않는다**(코드 색인 · 웹 검색 · 하위 에이전트). 쓰면 Waggle 의 승인 길을 지나지 않는다.
- **그림은 넘기지 않는다.** 메시지에 든 그림은 글 조각만 간다.
- **모델 이름이 화면에 보이지 않는다.** 실행기가 무엇인지도 화면에 없다(서버 로그 `cursor 왕복`).
- worker 가 죽으면 그 턴은 닫힌다(지금과 같다). Cursor 쪽 실행은 연결이 끊겨 스스로 끝난다.

## 시험 기록

2026-11-23 · 이 브랜치의 코드로 따로 띄운 격리 스택에서. E2E 스위트는 스텁 모델, 아래 두 줄은 진짜 Cursor 다.

| 무엇 | 결과 |
|---|---|
| 타입 검사(서버) · 용어 · 배선 | 통과 |
| 서버 단위 시험 | 66/66 스위트 (`mcp-egress` 는 포트를 열어 샌드박스 밖에서) |
| `cursor-turn.unit.ts` | 20/20 |
| SDK 가 서버 이미지에서 뜨고 Cursor 에 닿는가 | 닿는다 — 가짜 키로 `GET /v1/me` 가 `AuthenticationError`, 에이전트 만들기도 같은 사유로 거절 (alpine 일 때. 첫 턴은 거기서 죽었다) |
| `cursor-probe` · 진짜 키 · 호스트와 worker 컨테이너(debian) | 넷 다 통과. 시스템 프롬프트 갈아 끼우기는 이 계정에 권한이 없다 |
| 진짜 Cursor 로 맡긴 일 두 턴 (`composer-2.5`) | 21초 + 18초 · 커밋 2 · PR 1 · 숨은 시험 4/4 |
| 진짜 Cursor · 쓰는 스택 · 앱이 붙은 세션(매번 묻기) | 카드 둘이 서고, 「반영」 · 「실행」 뒤에 열린 턴이 같은 대화를 이었다 |
| 진짜 Cursor · 100초짜리 명령(권한 무시) | 기다린 뒤 출력을 답했다 · 턴 111초 |
| E2E 전체 · `CODE_ENGINE=builtin` | 9/9 (단언 559). alpine 이미지 때의 첫 실행에서는 `v2-core` 의 문서 세션 「펼치기」 두 단언이 실패했고 다시 돌려 통과했다 — 이 브랜치가 건드리지 않는 길이다 |
| E2E 전체 · `CODE_ENGINE=cursor-loopback` | 9/9 (단언 559). worker 기록에 `cursor 왕복` 7번 — 맡긴 일의 턴이 그 길로 파일을 쓰고 PR 까지 갔다 |

격리 스택을 다시 띄우려면(기본 스택과 `waggle-e2e` 를 건드리지 않게 이름 · 볼륨 · 포트를 가른 오버레이를 하나 더 겹친다):

```yaml
# cx.yml
name: waggle-cx
networks: { default: { name: waggle-cx-net, external: false } }
volumes:
  pgdata: { name: waggle-cx_pgdata }
  attachments: { name: waggle-cx_attachments }
```

```bash
E2E_API_PORT=54000 E2E_POSTGRES_PORT=54432 E2E_LLM_PORT=54800 E2E_CODE_ENGINE=cursor-loopback \
  docker compose --profile stub -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.e2e.yml -f cx.yml -p waggle-cx up -d --build
WAGGLE_E2E_API=http://localhost:54000 pnpm --filter @waggle/server exec node test/run-all.mjs e2e
```

진짜 Cursor 로 같은 스택을 돌릴 때는 `E2E_CODE_ENGINE=cursor` 와 `CURSOR_API_KEY` · `CURSOR_MODEL` 을 셸에 주고 api · worker 만 다시 띄운다.
스텁의 `[[TOOL:…]]` 지시자는 진짜 모델에게 뜻이 없으니 E2E 스위트가 아니라 화면에서 세션을 열어 본다.
