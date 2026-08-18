# Waggle AI 코딩 화면 UI 설계서

> 2026-08-18. claude-code-im `index.html`/`styles.css`/`chat.js` + Hermes 데스크톱 `routes.ts`/`layout-constants.ts` 실제 코드 기반.
> Waggle 디자인 토큰(`tokens.css`: canvas/panel/card/inset, honey amber accent) 준수.

## 1. 레이아웃 구조

### 1.1 전체 3패널 (claude-code-im 방식 + Waggle 토큰)

```
┌────────────���────────────────────────────────────────────────────────┐
│ 상단 바 (h-11, bg-panel, border-b border-line)                        │
│ [≡] ❯ waggle  📁/Users/.../waggle  ⎇agent/feature-x    [모델] ● [⚙] [☰] │
├──────────┬──────────────────────────────┬───────────────────────────┤
│ 세션 사이드  │      워크스페이스              │   에이전트 채팅            │
│ (w-56)      │  (flex-1)                    │   (w-[420px])            │
│ bg-panel    │  bg-canvas                   │   bg-panel               │
│ border-r    │                              │   border-l               │
│             │                              │                          │
│ ┌────────┐ │  ┌─ 탭 바 ──────────────┐    │  ┌─ 헤더 ────────────┐    │
│ │ 세션    │ │  │ a.ts ×│ b.ts × │ +  │    │  │ 에이전트 │ 배지│ 💾⚙│    │
│ │ + 새 세션│ │  └────────────────────┘    │  └──────────────────┘    │
│ │         │ │  ┌─ 경로 바 ───────────┐    │                          │
│ │ 세션1   │ │  │ src/a.ts    12.3KB  📋│    │  [이어가기 배너]         │
│ │ 세션2 ●  │ │  └────────────────────┘    │                          │
│ │ 세션3   │ │                              │  [빈 상태 / 제안 버튼]     │
│ │         │ │  ┌─ 코드 뷰어 ─────────┐    │  또는                     │
│ │         │ │  │                     │    │                          │
│ │         │ │  │  1  function foo() {│    │  [대화 메시지]             │
│ │         │ │  │  2    return bar     │    │  [도구 카드]              │
│ │         │ │  │  3  }               │    │  [승인 카드]              │
│ │         │ │  │                     │    │  [플랜 승인 카드]         │
│ │         │ │  └─────────────────────┘    │                          │
│ └────────┘ │                              │  ┌─ 입력 바 ──────────┐    │
│             │                              │  │ [📋] [📎]          │    │
│             │                              │  │ [textarea]     [▶] │    │
│             │                              │  │ usage: 1.2k tok    │    │
│             │                              │  └────────────────────┘    │
└──────────┴──────────────────────────────┴───────────────────────────┘
```

### 1.2 패널 토글

- `≡` (좌측) — 세션 사이드바 토글
- `☰` (우측) — 에이전트 패널 토글
- 토글 시 grid-template-columns 변경 (claude-code-im `body.hide-explorer` 방식)

### 1.3 Waggle Tailwind 클래스 매핑

| claude-code-im CSS | Waggle Tailwind |
|---------------------|------------------|
| `--bg` | `bg-canvas` |
| `--bg2` | `bg-panel` |
| `--bg3` | `bg-card` |
| `--bg-hover` | `bg-inset` |
| `--border` | `border-line` |
| `--border-soft` | `border-line-mid` (있으면) / `border-line` |
| `--text` | `text-ink` |
| `--text-dim` | `text-ink-muted` |
| `--text-faint` | `text-ink-muted/60` |
| `--accent` | `text-accent` / `bg-accent` |
| `--accent-soft` | `bg-accent/10` |
| `--green` | `text-success` |
| `--red` | `text-danger` |
| `--yellow` | `text-warning` |
| `--blue` | `text-running` |
| `--code-bg` | `bg-inset` |
| `--mono` | `font-mono` |
| `--sans` | `font-sans` |

## 2. 상단 바 (topbar)

### 2.1 구조
```html
<header class="flex h-11 items-center justify-between border-b border-line bg-panel px-2.5">
  <!-- 좌측: 브랜드 + 루트 칩 + 워크트리 배지 -->
  <div class="flex items-center gap-2 min-w-0">
    <button class="icon-btn" title="세션 사이드바 토글">≡</button>
    <span class="font-mono font-bold text-accent text-base">❯</span>
    <span class="font-mono font-bold text-[13px] tracking-tight text-ink">waggle</span>
    <span class="chip-dim" title="작업 루트">📁 .../waggle</span>
    <span class="wt-badge" hidden>⎇ agent/feature-x</span>
  </div>
  <!-- 우측: 모델 + 키 상태 + 테마 + 설정 + 패널 토글 -->
  <div class="flex items-center gap-1.5">
    <button class="model-btn">● GLM-5.2 ▾</button>
    <span class="text-[10px] text-ink-muted/60">●</span>
    <button class="icon-btn" title="설정">⚙</button>
    <button class="icon-btn" title="에이전트 패널 토글">☰</button>
  </div>
</header>
```

### 2.2 루트 칩
- 작업 루트 경로 표시 (마지막 22자 + `…`)
- `font-mono text-[10px] text-ink-muted/60 truncate max-w-[160px]`
- 로컬 브로커 연결 시 `📁` 아이콘, 샌드박스 시 빈

### 2.3 워크트리 배지
- 워크트리 활성 시 `⎇ agent/<branch>` 표시
- `font-mono text-[10.5px] font-semibold text-warning bg-warning/10 border border-warning rounded-full px-2 py-0.5`

### 2.4 모델 버튼
- 현재 모델명 표시 + 드롭다운 패널
- Waggle은 사내 vLLM 단일 포트이므로 모델 목록 고정 (변경 불가)
- 상태 점: `w-1.5 h-1.5 rounded-full bg-accent`

## 3. 세션 사이드바 (좌측)

### 3.1 구조
```html
<aside class="flex w-56 flex-none flex-col border-r border-line bg-panel">
  <!-- 헤더 -->
  <div class="flex items-center gap-2 px-3 pt-3 pb-2">
    <span class="text-[11px] font-bold uppercase tracking-wider text-ink-muted">세션</span>
    <div class="flex-1"></div>
    <button class="icon-btn-sm" title="새 세션">+</button>
  </div>
  <!-- 세션 목록 -->
  <div class="flex-1 overflow-y-auto px-1.5">
    <button class="session-item active">세션 1</button>
    <button class="session-item">세션 2</button>
    ...
  </div>
</aside>
```

### 3.2 세션 아이템
```html
<button class="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] hover:bg-inset
               [&.active]:bg-inset [&.active]:text-accent">
  <span class="h-1.5 w-1.5 rounded-full bg-success flex-none"></span>  <!-- open -->
  <span class="flex-1 truncate text-ink">코딩 세션</span>
  <span class="font-mono text-[10px] text-ink-muted/60">3분 전</span>
</button>
```

- `open` = 초록 점, `closed` = 회색 점
- 활성 세션: `bg-inset text-accent`

### 3.3 새 세션 패널 (단순)

"+" 클릭 시 인라인 패널:
```html
<div class="m-2 rounded-lg border border-line bg-card p-3 flex flex-col gap-2">
  <p class="text-[12px] text-ink-muted leading-relaxed m-0">
    프로젝트 설정이 자동 적용됩니다.
    자율 코딩: ON · 승인 모드: smart
  </p>
  <!-- 로컬 프로젝트 연결 (설정에 없을 때만) -->
  <button class="btn-outline-sm">📁 로컬 프로젝트 연결</button>
  <!-- 시작 -->
  <button class="btn-primary-sm">세션 시작</button>
</div>
```

- **체크박스 없음** — 프로젝트 설정(⚙)에서 영구 저장
- 설정 상태 요약만 표시 ("자율 코딩: ON · 승인 모드: smart")
- 로컬 프로젝트 연결 버튼 (설정에 경로 없을 때만)

## 4. 워크스페이스 (중앙)

### 4.1 탭 바
```html
<div class="flex border-b border-line bg-panel">
  <div class="flex items-center gap-2 border-r border-line px-3 py-2 text-[12px] text-ink">
    <span class="text-ink-muted">a.ts</span>
    <button class="text-ink-muted/60 hover:text-danger">×</button>
  </div>
  <button class="px-3 py-2 text-[12px] text-ink-muted/60">+</button>
</div>
```

### 4.2 경로 바
```html
<div class="flex items-center gap-2 border-b border-line-mid px-3 py-1.5">
  <span class="font-mono text-[11px] text-ink-muted">src/a.ts</span>
  <span class="font-mono text-[10px] text-ink-muted/60">12.3KB</span>
  <div class="flex-1"></div>
  <button class="icon-btn-sm" title="복사">📋</button>
</div>
```

### 4.3 코드 뷰어
```html
<div class="flex-1 overflow-auto bg-canvas">
  <div class="flex">
    <pre class="select-none border-r border-line-mid px-3 py-2 font-mono text-[11.5px] text-ink-muted/60 text-right">
1
2
3
    </pre>
    <pre class="flex-1 px-3 py-2 font-mono text-[11.5px] text-ink leading-relaxed">
function foo() {
  return bar
}
    </pre>
  </div>
</div>
```

- 구문 강조: `highlight.js` (claude-code-im 방식)
- 이미지 파일: `<img>` 태그
- 빈 상태: 로고 + 안내 텍스트

### 4.4 빈 상태
```html
<div class="flex h-full flex-col items-center justify-center gap-2">
  <div class="font-mono text-[30px] text-accent">❯_</div>
  <div class="font-bold text-[15px] text-ink">waggle</div>
  <div class="text-[12.5px] text-ink-muted text-center max-w-[300px] leading-relaxed">
    왼쪽에서 파일을 열거나, 오른쪽 에이전트에게 작업을 맡기세요
  </div>
</div>
```

## 5. 에이전트 패널 (우측)

### 5.1 헤더
```html
<div class="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
  <span class="text-[11px] font-bold uppercase tracking-wider text-ink-muted">에이전트</span>
  <!-- 모델 칩 -->
  <span class="font-mono text-[10px] text-ink-muted/60 truncate max-w-[120px]">GLM-5.2</span>
  <div class="flex-1"></div>
  <!-- 컨텍스트 배지 -->
  <span class="ctx-badge">📄 12개</span>
  <span class="ctx-badge">📚 3건</span>
  <span class="ctx-badge">🔌 2개</span>
  <!-- 💾 저장 -->
  <button class="icon-btn-sm" title="진행 상황 저장">💾</button>
  <!-- ⚙ 설정 -->
  <button class="icon-btn-sm" title="프로젝트 설정">⚙</button>
</div>
```

### 5.2 컨텍스트 배지
```html
<span class="inline-flex items-center gap-1 rounded-sm bg-inset px-1.5 py-0.5
             font-mono text-[10px] text-ink-muted">
  📄 12개
</span>
```

표시 조건:
| 배지 | 조건 | 내용 |
|------|------|------|
| 모드 | 항상 | 자율 코딩 / 승인 필요 / 플랜 모드 |
| 📁 | localWorkdir | 경로 (마지막 22자) |
| 📄 | tree.length > 0 | 파일 수 |
| 📚 | 구독 문서 > 0 | 문서 수 |
| 🔌 | mcpServers > 0 | MCP 서버 수 |
| ⎇ | worktreeBranch | 브랜치명 |

### 5.3 이어가기 배너 (progress.md 있을 때)

새 세션 빈 대화에서만 표시:
```html
<div class="m-3 flex items-center gap-2.5 rounded-xl border border-accent bg-accent/10 px-3 py-2.5 text-[12.5px]">
  <span class="text-accent flex-none">✳</span>
  <span class="flex-1 text-ink leading-relaxed">이전 세션에서 진행 중인 작업이 있습니다</span>
  <button class="rounded-md bg-accent px-3 py-1 text-[12px] font-semibold text-white">이어가기</button>
  <button class="rounded-md border border-line px-3 py-1 text-[12px] text-ink-muted">새로 시작</button>
</div>
```

- "이어가기" 클릭 → progress.md 내용을 시스템 프롬프트에 주입
- "새로 시작" 클릭 → 배너 숨김

### 5.4 빈 상태 + 제안 버튼

대화가 없을 때:
```html
<div class="flex flex-col items-center gap-2 px-6 pt-14 text-center">
  <div class="text-[30px] text-accent">✳</div>
  <div class="text-[15px] font-bold text-ink">AI 코딩 에이전트</div>
  <div class="text-[12.5px] text-ink-muted max-w-[300px] leading-relaxed">
    프로젝트를 직접 읽고 · 검색하고 · 수정할 수 있습니다
  </div>
  <div class="mt-3.5 flex w-full max-w-[320px] flex-col gap-2">
    <button class="suggestion">프로젝트 구조 정리</button>
    <button class="suggestion">실행·빌드 방법 파악</button>
    <button class="suggestion">TODO·FIXME 정리</button>
    <button class="suggestion">테스트 상태 점검</button>
  </div>
</div>
```

제안 버튼:
```html
<button class="rounded-lg border border-line bg-card px-3 py-2 text-left text-[12.5px] text-ink-muted
               hover:border-accent hover:text-ink">
  프로젝트 구조 정리
</button>
```

### 5.5 대화 메시지

사용자 메시지:
```html
<div class="flex justify-end gap-2.5 px-3.5 py-2">
  <div class="max-w-[88%] rounded-[14px_14px_4px_14px] border border-line-mid bg-card px-3 py-2
              text-[13.5px] leading-relaxed overflow-break-anywhere">
    로그 추가해
  </div>
</div>
```

에이전트 메시지:
```html
<div class="flex gap-2.5 px-3.5 py-2">
  <span class="mt-0.5 flex-none text-accent text-sm select-none">✳</span>
  <div class="flex min-w-0 flex-1 flex-col gap-2">
    <!-- 마크다운 렌더링 -->
    <div class="md text-[13.5px] leading-relaxed">
      <p>확인했습니다. <code class="md-ic">src/index.ts</code>를 읽겠습니다.</p>
    </div>
    <!-- 도구 카드 -->
    <div class="tool-card" data-status="done" data-name="read_file">...</div>
  </div>
</div>
```

### 5.6 도구 카드

완료된 도구:
```html
<div class="overflow-hidden rounded-lg border border-line bg-card" data-status="done" data-name="read_file">
  <button class="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12.5px] hover:bg-inset">
    <span class="text-accent flex-none">📄</span>
    <span class="font-semibold flex-none">read_file</span>
    <span class="font-mono text-[10.5px] text-ink-muted/60 flex-none">src/index.ts</span>
    <span class="flex-1 truncate font-mono text-[11px] text-ink-muted">function main()...</span>
    <span class="font-mono text-[10.5px] flex-none text-success">완료</span>
  </button>
  <!-- 펼침 시: 결과 본문 -->
  <div class="border-t border-dashed border-line-mid">
    <div class="px-2.5 pt-2">
      <div class="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted/60">결과</div>
      <pre class="max-h-60 overflow-auto whitespace-pre-wrap rounded-md border border-line-mid bg-inset
                 px-2.5 py-2 font-mono text-[11.5px] leading-relaxed">...</pre>
    </div>
  </div>
</div>
```

상태별 표시:
| status | 표시 | 색 |
|--------|------|-----|
| pending | 대기 | text-ink-muted/60 |
| wait | 승인 대기 (pulse 애니메이션) | text-accent |
| run | 실행 중 (spinner) | text-accent |
| done | 완료 | text-success |
| denied | 거부됨 | text-danger |
| error | 오류 | text-danger |

`exit_plan_mode` 도구 카드: `border-blue` (플랜 승인 카드로 특별 처리)

### 5.7 승인 카드 (도구 카드 하단)

일반 승인:
```html
<div class="flex items-center gap-2 bg-accent/10 px-2.5 py-2 text-[12px] border-t border-line-mid">
  <span class="flex-1 text-ink-muted">이 작업을 승인하시겠습니까?</span>
  <label class="flex items-center gap-1.5 text-[11px] text-ink-muted/60 cursor-pointer">
    <input type="checkbox" class="size-3.5 accent-accent" />
    이후 자동 승인
  </label>
  <button class="t-approve">승인</button>
  <button class="t-deny">거부</button>
</div>
```

SafetyCheck 위반 (unsafe):
```html
<div class="border-t border-danger bg-danger/10 px-2.5 py-2">
  <div class="mb-2 text-[12px] font-semibold text-danger">⚠ 보호 대상 — 항상 승인 필요</div>
  <!-- "이후 자동 승인" 체크박스 없음 -->
  <div class="flex items-center gap-2">
    <span class="flex-1 text-ink-muted text-[12px]">.git/ 경로 쓰기를 승인하시겠습니까?</span>
    <button class="t-approve">승인</button>
    <button class="t-deny">거부</button>
  </div>
</div>
```

파일 편집 시 diff 표시:
```html
<div class="border-t border-line-mid px-2.5 pt-2">
  <div class="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted/60">변경 전</div>
  <pre class="mb-2 max-h-32 overflow-auto whitespace-pre-wrap rounded-md border border-line-mid bg-inset
             px-2.5 py-2 font-mono text-[11.5px] text-ink-muted">기존 코드...</pre>
  <div class="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted/60">변경 후</div>
  <pre class="max-h-32 overflow-auto whitespace-pre-wrap rounded-md border border-line-mid bg-inset
             px-2.5 py-2 font-mono text-[11.5px] text-ink">새 코드...</pre>
</div>
```

### 5.8 플랜 승인 카드 (exit_plan_mode 도구 호출 시)

```html
<div class="overflow-hidden rounded-lg border border-running bg-card" data-name="exit_plan_mode">
  <div class="border-b border-line-mid px-3 py-2">
    <div class="text-[12px] font-semibold text-running">📋 구현 계획</div>
  </div>
  <div class="px-3 py-2">
    <div class="md text-[13px] leading-relaxed text-ink">
      <!-- AI가 작성한 마크다운 플랜 -->
      <h3>1. 로그 모듈 추가</h3>
      <p>src/logger.ts를 만들고...</p>
      <h3>2. 각 파일에 import</h3>
      <p>...</p>
    </div>
  </div>
  <div class="flex items-center gap-2 border-t border-line-mid bg-running/10 px-2.5 py-2">
    <span class="flex-1 text-[12px] text-ink-muted">이 계획을 승인하면 구현을 시작합니다</span>
    <button class="t-approve bg-running">승인 → 구현 시작</button>
    <button class="t-deny border-running text-running">거부</button>
  </div>
</div>
```

- `exit_plan_mode`는 autoApproved와 무관하게 **항상** 사용자 확인
- 승인 시 플랜 모드 해제 → AI가 구현 시작
- 거부 시 플랜 모드 유지

### 5.9 입력 바 (composer)

```html
<div class="border-t border-line px-3 pt-2 pb-2.5 relative">
  <!-- 슬래시 드롭다운 (hidden) -->
  <!-- 칩 행 -->
  <div class="mb-2 flex gap-2">
    <!-- 플랜 모드 칩 -->
    <button class="ctx-chip on" title="읽기 전용 조사 후 플랜 승인">
      <span>📋</span>
      <span>플랜 모드</span>
    </button>
    <!-- 파일 첨부 칩 -->
    <button class="ctx-chip" title="현재 열린 파일 첨부">
      <span>📎</span>
      <span>파일 첨부</span>
      <span class="font-mono text-[10px]">src/index.ts</span>
    </button>
  </div>
  <!-- 입력 영역 -->
  <div class="flex items-end gap-2 rounded-[13px] border border-line bg-card px-3 py-2
              focus-within:border-accent transition-colors">
    <textarea rows="1" placeholder="무엇이든 물어보거나, / 로 스킬 실행 (Enter 전송 · Shift+Enter 줄바꿈)"
              class="flex-1 resize-none border-none bg-transparent text-[13.5px] leading-relaxed
                     text-ink outline-none placeholder:text-ink-muted/60 max-h-[180px]">
    </textarea>
    <div class="flex gap-1.5">
      <button class="btn-primary-round" title="전송">▶</button>
      <button class="btn-danger-round hidden" title="중지">■</button>
    </div>
  </div>
  <!-- 사용량 라인 -->
  <div class="pt-1.5 font-mono text-[10.5px] text-ink-muted/60 min-h-[10px]">
    1.2k 토큰 · 컨텍스트 12% (4,096 / 32,768)
  </div>
</div>
```

### 5.10 플랜 모드 칩

```html
<!-- OFF -->
<button class="inline-flex items-center gap-1.5 rounded-full border border-dashed border-line
               px-2.5 py-1 text-[11.5px] text-ink-muted/60 cursor-pointer hover:border-ink-muted"
        title="읽기 전용으로 조사한 뒤 플랜 승인을 받고 구현하는 모드">
  <span>📋</span>
  <span>플랜 모드</span>
</button>

<!-- ON -->
<button class="inline-flex items-center gap-1.5 rounded-full border border-solid border-accent
               bg-accent/10 px-2.5 py-1 text-[11.5px] text-accent cursor-pointer"
        title="플랜 모드 활성 — 읽기 전용">
  <span>📋</span>
  <span>플랜 모드</span>
</button>
```

- 클릭 → `PATCH /api/coding-sessions/:id { planMode: !current }`
- ON 시: 시스템 프롬프트에 플랜 모드 지침 주입, 읽기 도구만 노출
- AI가 `exit_plan_mode` 도구 호출 → 플랜 승인 카드 표시

### 5.11 "계속" 체크포인트 (MAX_TOOL_STEPS 도달)

```html
<div class="flex items-center justify-center gap-2 py-2 text-[11px] text-ink-muted">
  <span>도구 호출 150회 도달</span>
  <button class="rounded-md bg-accent px-3 py-1 text-[11.5px] font-semibold text-white">계속</button>
</div>
```

## 6. ⚙ 프로젝트 설정 모달

```html
<div class="modal-backdrop fixed inset-0 bg-black/55 flex items-center justify-center z-[100]">
  <div class="modal w-[580px] max-h-[80vh] overflow-y-auto rounded-xl border border-line
              bg-panel shadow-2xl">
    <!-- 헤더 -->
    <div class="flex items-center border-b border-line px-4 py-3">
      <span class="font-semibold text-ink">프로젝트 코딩 설정</span>
      <div class="flex-1"></div>
      <button class="icon-btn" title="닫기">✕</button>
    </div>
    <!-- 본문 -->
    <div class="flex flex-col gap-3.5 px-4 py-4">
      <!-- 자율 코딩 -->
      <label class="flex items-center gap-2 text-[13px] text-ink cursor-pointer">
        <input type="checkbox" class="size-3.5 accent-accent" />
        자율 코딩 <span class="text-ink-muted/60 text-[12px]">(쓰기·실행 자동 승인)</span>
      </label>
      <!-- 승인 모드 -->
      <div class="flex flex-col gap-1">
        <label class="text-[12px] font-semibold text-ink">승인 모드</label>
        <select class="rounded-md border border-line bg-card px-2 py-1.5 text-[13px] text-ink">
          <option value="smart">smart (보조 LLM 위험 평가)</option>
          <option value="manual">manual (모든 쓰기·실행 승인)</option>
          <option value="off">off (모두 자동)</option>
        </select>
      </div>
      <!-- 모델 파라미터 -->
      <div class="flex flex-col gap-1">
        <label class="text-[12px] font-semibold text-ink">모델 파라미터 (JSON)</label>
        <input type="text" placeholder='{"temperature":1.0,"top_p":0.95,"top_k":40,"max_tokens":32768}'
               class="rounded-md border border-line bg-card px-2.5 py-1.5 font-mono text-[12px] text-ink
                      placeholder:text-ink-muted/60" />
        <p class="text-[11px] text-ink-muted/60">매 요청에 전송. 비우면 vLLM 기본값.</p>
      </div>
      <!-- 시스템 프롬프트 -->
      <div class="flex flex-col gap-1">
        <div class="flex items-center justify-between">
          <label class="text-[12px] font-semibold text-ink">시스템 프롬프트</label>
          <button class="btn-ghost-sm">기본값 복원</button>
        </div>
        <textarea rows="4" class="rounded-md border border-line bg-card px-2.5 py-1.5 text-[13px] text-ink"></textarea>
      </div>
      <!-- 로컬 프로젝트 경로 -->
      <div class="flex flex-col gap-1">
        <label class="text-[12px] font-semibold text-ink">로컬 프로젝트 경로</label>
        <div class="flex gap-2">
          <input type="text" placeholder="/Users/.../my-project"
                 class="flex-1 rounded-md border border-line bg-card px-2.5 py-1.5 font-mono text-[12px] text-ink" />
          <button class="btn-outline-sm">디렉토리 선택</button>
        </div>
      </div>
      <!-- MCP 서버 -->
      <div class="flex flex-col gap-1.5">
        <label class="text-[12px] font-semibold text-ink">MCP 서버</label>
        <div class="flex flex-col gap-1.5">
          <!-- 서버 아이템 -->
          <div class="flex items-center gap-2 rounded-md border border-line bg-card px-2.5 py-1.5">
            <span class="h-1.5 w-1.5 rounded-full bg-success"></span>
            <span class="font-mono text-[12px] text-ink">figma</span>
            <span class="flex-1 truncate font-mono text-[10px] text-ink-muted/60">http://127.0.0.1:3845/mcp</span>
            <button class="icon-btn-sm text-danger">✕</button>
          </div>
        </div>
        <button class="btn-outline-sm w-fit">+ MCP 서버 추가</button>
      </div>
      <!-- 자동 컨텍스트 -->
      <label class="flex items-center gap-2 text-[13px] text-ink cursor-pointer">
        <input type="checkbox" class="size-3.5 accent-accent" checked />
        자동 컨텍스트 수집
        <span class="text-ink-muted/60 text-[12px]">(AGENTS.md + git status + 파일 트리)</span>
      </label>
      <!-- command_allowlist -->
      <div class="flex flex-col gap-1.5">
        <label class="text-[12px] font-semibold text-ink">자동 승인 명령 목록</label>
        <div class="flex flex-wrap gap-1.5">
          <span class="inline-flex items-center gap-1 rounded-full border border-line bg-inset px-2 py-0.5
                       font-mono text-[10.5px] text-ink-muted">
            npm test <button class="text-danger">✕</button>
          </span>
          <span class="inline-flex items-center gap-1 rounded-full border border-line bg-inset px-2 py-0.5
                       font-mono text-[10.5px] text-ink-muted">
            pnpm build <button class="text-danger">✕</button>
          </span>
        </div>
        <p class="text-[11px] text-ink-muted/60">승인한 명령은 이후 자동 허용됩니다.</p>
      </div>
    </div>
    <!-- 푸터 -->
    <div class="flex justify-end gap-2 border-t border-line px-4 py-3">
      <button class="btn-ghost">취소</button>
      <button class="btn-primary">저장</button>
    </div>
  </div>
</div>
```

## 7. 상태 전이 다이어그램

### 7.1 세션 상태
```
[새 세션] → open → [닫기] → closed
                ↕
            (런타임 토글)
                ↕
         planMode ON/OFF
```

### 7.2 도구 실행 상태
```
pending → run → done
              → error
              → wait (승인 대기) → done (승인)
                                 → denied (거부)
```

### 7.3 플랜 모드 흐름
```
[📋 플랜 모드 ON]
  → AI가 읽기 도구만 사용 (read_file, list_files, search_code, git_*)
  → AI가 exit_plan_mode 도구 호출
  → [플랜 승인 카드 표시]
  → 사용자 승인 → 플랜 모드 OFF → AI가 구현 시작
  → 사용자 거부 → 플랜 모드 유지 → AI가 계획 수정
```

## 8. 반응형 동작

| 상황 | 동작 |
|------|------|
| 세션 사이드바 토글 | grid 0 → 224px |
| 에이전트 패널 토글 | grid 420px → 0 |
| 둘 다 숨김 | 워크스페이스 전체 폭 |
| 좁은 화면 (<1024px) | 사이드바 자동 숨김, 에이전트 패널 유지 |

## 9. 키보드 단축키

| 키 | 동작 |
|----|------|
| Enter | 메시지 전송 |
| Shift+Enter | 줄바꿈 |
| `/` | 슬래시 커맨드 드롭다운 |
| Esc | 승인 카드 거부 / 모달 닫기 |
| `Ctrl/Cmd+B` | 세션 사이드바 토글 |
| `Ctrl/Cmd+J` | 에이전트 패널 토글 |
