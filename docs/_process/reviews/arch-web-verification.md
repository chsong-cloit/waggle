# 리뷰 — 웹 검증 렌즈 (Web-Verification Lens)

- **대상**: `ARCHITECTURE-SPINE.md` (architecture-waggle-2026-08-15)
- **렌즈**: 확정된 모든 기술 결정이 학습 데이터의 단언이 아니라 웹·레지스트리로 실검증되었는지 — 버전 정확성, 기술 실재성, 상호 정합성
- **검증일**: 2026-08-15 (스파인의 Stack 검증 주장일과 동일)
- **검증 수단**: `npm view`(레지스트리 직접 조회), PyPI JSON API, endoflife.date API, GitHub API/raw, WebSearch/WebFetch

## 총평

Stack 표의 npm 버전 수치는 **전 행이 오늘자 `latest`와 정확히 일치**합니다 (typescript 7.0.2, @nestjs/core 11.2.1, prisma 7.9.1, pg-boss 12.27.0, openai 7.4.0, zod 4.4.3, pino 10.3.1, electron 43.4.0, electron-builder 26.15.3, vitest 4.1.10, playwright 1.62.1, react 19.2.8, vite 8.2.1, tailwindcss 4.3.3, pnpm 11.21.0 — 모두 `npm view <pkg> dist-tags.latest` 확인). "2026-08-15 웹·npm 레지스트리 검증 완료" 주장은 **버전 수치 수준에서는 진실**입니다. 존재하지 않는 패키지·버전은 하나도 없습니다.

그러나 **버전 수치의 신선함과 조합의 정합성은 다른 문제**이며, 조합 검증에서 빠져나간 문제가 3건 발견되었습니다: (1) electron-vite 5 ↔ Vite 8 peer 비호환, (2) Keycloak의 RFC 8707 미구현(AD-9가 사실로 단언), (3) TypeScript 7.0의 프로그래매틱 API 부재로 인한 Nest 빌드 파이프라인 비호환(Open item으로 격하되어 있으나 이미 알려진 확정 제약). Critical(가공의 기술·버전 날조)은 없습니다.

---

## Critical

**없음.** 명명된 모든 기술이 실재하고, 모든 버전이 레지스트리에 존재하며, 날조·환각으로 보이는 항목은 발견되지 않았습니다. 특히 의심하고 들어간 `@modelcontextprotocol/server` 2.0.x는 실재합니다 (아래 Medium-2 참조).

---

## High

### H-1. electron-vite 5.0.x ↔ Vite 8.2.x — peer dependency 비호환 (Stack 표 내부 모순)

Stack 표는 Vite `8.2.x`와 electron-vite `5.0.x`를 나란히 확정했으나, **electron-vite 5.0.0의 peerDependencies는 Vite 8을 포함하지 않습니다**:

```
$ npm view electron-vite@5.0.0 peerDependencies
{ vite: '^5.0.0 || ^6.0.0 || ^7.0.0', '@swc/core': '^1.0.0' }
```

Vite 8 지원은 **베타 라인에만** 존재합니다:

```
$ npm view electron-vite@6.0.0-beta.1 peerDependencies
{ '@swc/core': '^1.0.0', vite: '^6.0.0 || ^7.0.0 || ^8.0.0' }
```

electron-vite 안정 최신은 5.0.0이고 6.0.0은 beta.1까지만 발행되었습니다 (`npm view electron-vite versions`). 즉 이 Stack대로면 `apps/desktop` 빌드는 성립하지 않습니다 (pnpm은 peer 불일치를 경고로 낮출 수 있으나 미검증 조합).

**권고**: 셋 중 하나를 명시 — (a) 데스크톱 빌드 체인만 Vite 7.x로 분리(모노레포 내 vite 이중 버전 허용을 컨벤션에 기록), (b) electron-vite 6.0.0-beta 채택을 리스크와 함께 명시, (c) 데스크톱 셸은 main+preload만 번들하므로 electron-vite 대신 단순 도구(tsup/esbuild) 사용으로 회피. 현재 표기는 그대로 스캐폴딩하면 즉시 깨집니다.

### H-2. AD-9 "RFC 8707 audience 검증 → Keycloak AS" — Keycloak은 RFC 8707을 아직 구현하지 않음

AD-9는 "인증은 OAuth 2.1 리소스 서버 패턴(RFC 9728 Protected Resource Metadata → Keycloak AS, **RFC 8707 audience 검증**)"을 확정 규칙으로 서술합니다. 그러나:

- keycloak/keycloak **이슈 #14355 (Resource Indicators for OAuth 2.0, RFC 8707)는 여전히 open**이며, 마일스톤이 **26.8.0**(미출시)으로 잡혀 있습니다. 이슈 본문 스스로 "Resource indicators support is a MUST in Model Context Protocol specification"이라며 MCP 연동을 명시된 동기로 들고 있습니다. — https://github.com/keycloak/keycloak/issues/14355
- 현재 최신 Keycloak은 26.7.1 (2026-08 릴리스, keycloak.org 릴리스 공지 확인) — Stack의 `26.7.x` 표기 자체는 정확합니다.
- 현행 우회책은 **scope 파라미터 + audience protocol mapper**로 audience를 흉내내는 비표준 구성입니다 (동 이슈 및 discussion #35743).

즉 MCP 클라이언트가 스펙대로 `resource` 파라미터를 보내도 **Keycloak 26.7은 이를 해석해 audience를 제한하지 못합니다**. RFC 9728 쪽(Protected Resource Metadata)은 리소스 서버(우리 api)가 제공하는 것이라 문제없으나, AS 측 RFC 8707은 현재 사실이 아닌 것을 사실로 단언한 상태입니다.

**권고**: AD-9 문면을 "RFC 8707은 Keycloak 26.8 출시 시 활성화, 그 전까지 audience mapper 우회 구성"으로 수정하거나 Open items에 추가. MVP 인증 플로우 설계에 직접 영향이 있으므로 스캐폴딩 전 반영 필요.

### H-3. TypeScript 7.0.x — Nest **빌드 파이프라인**이 돌지 않는 것은 "실검증 대상"이 아니라 이미 알려진 확정 제약

Open item 3은 "TS 7 ↔ NestJS 11 데코레이터 파이프라인 호환 — 스캐폴딩 시점 실검증, 문제 시 TS 6.x 폴백"이라 했습니다. 검증 결과, 이 질문의 답은 이미 웹에 공개되어 있으며 절반은 낙관적이고 절반은 확정적으로 부정적입니다:

- **데코레이터 자체는 문제없음**: TS 7.0(네이티브 Go 컴파일러, 7.0.2가 npm latest)은 `experimentalDecorators`/`emitDecoratorMetadata`를 지원하므로 Nest DI가 읽는 `design:paramtypes` 메타데이터는 방출됩니다.
- **그러나 TS 7.0은 프로그래매틱 컴파일러 API 없이 출시**되었습니다. `nest build`는 `typescript`를 import해 `createProgram()`/`program.emit()`을 호출하는 프로그램이므로 TS 7 위에서 돌지 않으며, @nestjs/swagger·GraphQL CLI 플러그인, ts-jest, 타입 인지 ESLint도 마찬가지입니다. 안정 API는 **7.1 목표(약 2026-10 추정)**입니다.
- 업계 표준 구성은 **"TS 7으로 typecheck + TS 6.x로 emit·툴링" 병행 설치**입니다.

근거: [InfoQ — TypeScript 7.0 릴리스](https://www.infoq.com/news/2026/08/typescript-7-released/), [NestJS and TypeScript 7 (tsgo): what works, what doesn't](https://fernforge.github.io/devnotes/nestjs-typescript-7/), [TypeScript 7 migration readiness](https://ecorpit.com/typescript-7-migration-readiness-eslint-astro-blockers-2026/).

**권고**: Stack 표를 "TypeScript 7.0.x (typecheck) + 6.x (빌드·툴링 emit)" 이중 표기로 수정하고, Open item 3을 "7.1 프로그래매틱 API 출시 시 단일화"라는 재방문 조건으로 바꿀 것. 현재 표기는 스캐폴딩 첫날 `nest build`에서 깨지는 것이 예정된 사실입니다. (참고: Vitest 채택으로 ts-jest 리스크는 없음 — 이 부분은 정합.)

---

## Medium

### M-1. Stack "OpenTelemetry JS SDK 2.x (전 패키지 동일 라인)" — 문면 그대로는 달성 불가능

OTel JS는 안정 코어(api/sdk-trace 등)만 2.x이고, NestJS에서 통상 진입점이 되는 `@opentelemetry/sdk-node`와 instrumentation 계열은 **0.x 실험 라인**입니다:

```
$ npm view @opentelemetry/sdk-node version
0.221.0
```

"전 패키지 동일 릴리스 라인 동기화"라는 컨벤션의 취지(같은 릴리스 트레인)는 옳으나, Stack 행의 "2.x (전 패키지 동일 라인)"은 문면 그대로 이행 불가합니다. **권고**: "코어 2.x + 실험 패키지 0.2xx, 단일 릴리스 트레인 동기화"로 정정.

### M-2. MCP SDK v2 — 실재 확인 완료, 다만 Open item 2의 리스크 서술이 실제 메커니즘과 어긋남

검증 결과 (모두 실재):

- 스펙 리비전 **2026-07-28은 정식 발행** — [스펙](https://modelcontextprotocol.io/specification/2026-07-28), [공식 블로그](https://blog.modelcontextprotocol.io/posts/2026-07-28/). stateless 코어, initialize 핸드셰이크·`Mcp-Session-Id` 제거, `Mcp-Method`/`Mcp-Name` 헤더 라우팅.
- `@modelcontextprotocol/server` **2.0.0 실재** (`npm view` 확인: deps `zod ^4.2.0`, `@modelcontextprotocol/core 2.0.0`, engines node>=20) — 모놀리식 `@modelcontextprotocol/sdk`를 대체하는 v2 안정 라인. zod 4.4와도 정합.
- 폴백으로 지목한 v1 `1.30`도 실재 (`@modelcontextprotocol/sdk` latest = 1.30.0).

다만 Open item 2("상호운용 실패 시 v1 SDK 1.30 폴백")는 v2의 실제 동작과 어긋납니다: [v2 마이그레이션 문서](https://ts.sdk.modelcontextprotocol.io/v2/migration/support-2026-07-28)에 따르면 **v2 서버는 기본값으로는 2026-07-28 바이트를 와이어에 싣지 않고, 2025-era 클라이언트와 2026-07-28 클라이언트를 한 서버에서 동시 서빙**합니다. 즉 현재의 Claude Code·Cursor(2025-era Streamable HTTP)와의 상호운용을 위해 **SDK를 갈아탈 필요가 없고**, 신 리비전 서빙은 opt-in 설정 문제입니다. Anthropic은 2026-07-28 지원을 제품군에 롤아웃 중입니다. **권고**: Open item 2를 "v1 폴백" 대신 "v2 서버의 프로토콜 버전 설정(기본 하위호환 유지)을 파일럿에서 검증"으로 재서술 — 계획 자체는 안전하나 폴백 경로 서술이 부정확.

### M-3. 컨벤션이 의존하는 nestjs-zod가 Stack 표에 누락

Consistency Conventions("서버는 nestjs-zod 파이프")가 명명한 nestjs-zod는 **실재하고 활발히 유지되며 이 스택과 정합**합니다:

```
$ npm view nestjs-zod version            → 5.5.0
$ npm view nestjs-zod@5.5.0 peerDependencies
{ '@nestjs/common': '^10.0.0 || ^11.0.0', '@nestjs/swagger': '^7.4.2 || ^8.0.0 || ^11.0.0',
  rxjs: '^7.0.0', zod: '^3.25.0 || ^4.0.0' }
```

Nest 11 + zod 4 조합 지원 확인. 다만 버전 확정 대상(Stack 표)에는 빠져 있습니다. **권고**: Stack에 `nestjs-zod 5.5.x` 행 추가. (주의: @nestjs/swagger CLI 플러그인 경유 시 H-3의 TS7 제약과 교차.)

---

## Low

### L-1. Python 3.13 — 최신 안정은 3.14

endoflife.date 기준 현재 Python 최신 안정은 **3.14 (3.14.7)**, 3.13은 3.13.15 (보안 지원 중). 샌드박스 런타임으로 3.13은 문제없는 선택이나, "최신"의 의도였다면 한 버전 뒤입니다. 의도적 보수 선택이면 그렇게 주석 권고.

### L-2. Node.js 24 "Active LTS" — 오늘은 정확, 유효기간 짧음

endoflife.date 확인: Node 24는 2025-10-28부터 LTS (EOL 2028-04-30) — 표기 정확. 다만 **Node 26이 2026-10-28에 Active LTS로 승격** 예정이므로 파일럿 시점(가을 이후)에는 26 전환 검토 대상. 참고: openai@7.4.0 engines `node >=22`, pg-boss engines `node >=22.12` — Node 24와 모두 정합.

### L-3. 검증 통과 항목 목록 (이상 없음 확인 기록)

| 항목 | 검증 결과 |
| --- | --- |
| pg-boss 12.27 + PostgreSQL 18 | README 요구사항 "Node 22.12+, **PostgreSQL 13 이상**" — PG 18 정합. SKIP LOCKED 사용도 AD-5·컨벤션 서술과 일치 (raw.githubusercontent.com/timgit/pg-boss README) |
| PostgreSQL 18 | 현행 최신 메이저 (18.6, EOL 2030-11) — endoflife.date |
| openai 7.4.0 (vLLM 연동) | latest 일치, engines node>=22, peer zod `^3.25 \|\| ^4.0` — zod 4.4와 정합. 서버(llm-gateway) 전용 사용이므로 Electron 렌더러 제약과 무관 |
| Electron 43.x | 43.4.0 latest. **번들 Node 24.17→24.18.1** (releases.electronjs.org v43.0.0~v43.3.0) — Stack의 Node 24와 코히런트 |
| electron-builder 26.15.3 | latest 일치. 동봉 electron-updater 6.8.9 실재 — generic provider 방식 유효 (스파인은 electron-updater를 직접 명명하지는 않음, AD-10 "자동 업데이트"만) |
| Vitest 4.1.10 / Playwright 1.62.1 | latest 일치. Vitest peer `vite ^6\|\|^7\|\|^8` — Vite 8 정합. @vitejs/plugin-react 6.0.5 peer `vite ^8` 정합 |
| Keycloak 26.7.x | 26.7.0 (2026-07-09), 26.7.1 (2026-08) — 버전 표기 정확 (keycloak.org). 단 H-2의 RFC 8707 제약 |
| vLLM 0.27.x | **PyPI latest 0.27.1** (`pypi.org/pypi/vllm/json`) — 표기 정확. AD-3의 tool calling·`--tool-call-parser` 서버측 흡수 전략은 현행 vLLM 공식 문서(docs.vllm.ai tool_calling — named function calling, tool_choice auto/required/none, 모델별 parser)와 일치 |
| Caddy 2.x | v2.11.4 (2026-06-03, GitHub latest release) — 2.x 계열 유효 |
| React 19.2.x / Vite 8.2.x / Tailwind 4.3.x / pnpm 11.x / zod 4.4.x / pino 10.3.x / Prisma 7.9.x / NestJS 11.2.x | 전부 npm latest와 일치 (2026-08-15 조회) |
| Yjs 13.6 (Deferred 후보) | 13.6.32 — 실재·현행 |
| MCP v1 폴백 1.30 | @modelcontextprotocol/sdk 1.30.0 — 실재 |
| RFC 9728 / RFC 8707 | 실재하는 RFC (Protected Resource Metadata / Resource Indicators) — MCP 인가 스펙이 요구하는 조합 맞음. AS측 구현 공백은 H-2 |

---

## 종합 권고

1. **스캐폴딩 전 수정 필수**: H-1 (electron-vite/Vite 8), H-3 (TS 7 이중 툴체인 표기).
2. **AD-9 문면 수정**: H-2 (Keycloak RFC 8707 — 26.8 대기 또는 audience mapper 우회를 명시).
3. **문면 정정**: M-1 (OTel 라인 표기), M-2 (Open item 2 재서술), M-3 (nestjs-zod Stack 행 추가).
4. Stack 표의 버전 신선도 자체는 모범적 — 검증 주장에 대한 신뢰를 유지하되, 이후 갱신 시 **"버전 존재" 검증에 "조합 정합성"(peer deps, 툴체인 API, AS 기능 플래그) 검증을 추가**할 것을 프로세스 개선으로 제안.

*검증 명령·URL은 각 항목에 인라인 기재. 조회 시각: 2026-08-15 (KST 기준 당일).*
