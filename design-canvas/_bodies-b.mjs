import { icon, secH } from './_shell.mjs'
const trunc = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap'

/* 이슈 타입 배지 — primitives.tsx TYPE_STYLE */
const TYPE = {
  story: ['스토리', 'var(--w-doc-team-surface)', 'var(--w-doc-team)'],
  task: ['작업', 'var(--w-inset)', 'var(--w-ink-secondary)'],
  bug: ['결함', 'var(--w-danger-surface)', 'var(--w-danger)'],
  subtask: ['하위', 'var(--w-inset)', 'var(--w-ink-muted)'],
}
const typeBadge = (t) => {
  const [l, bg, fg] = TYPE[t]
  return `<span class="tag" style="background:${bg};color:${fg}">${l}</span>`
}

/* 우선순위 배지 — 막대 높이 + 색 + 라벨 3중 부호화 */
const PRIO = {
  highest: ['최상', 3, 'var(--w-danger)'],
  high: ['상', 3, 'var(--w-warning)'],
  normal: ['보통', 2, 'var(--w-ink-secondary)'],
  low: ['하', 1, 'var(--w-ink-muted)'],
  lowest: ['최하', 1, 'var(--w-ink-muted)'],
}
const prioBadge = (p) => {
  const [l, bars, c] = PRIO[p]
  const b = [3, 6, 9].map((h, i) => i < bars
    ? `<span style="width:3px;height:${h}px;border-radius:1px;background:currentColor"></span>`
    : `<span style="width:3px;height:${h}px;border-radius:1px;background:transparent;opacity:0.25;box-shadow:inset 0 0 0 1px currentColor"></span>`).join('')
  return `<span class="t-label" style="display:inline-flex;align-items:center;gap:6px;color:${c}"><span style="display:flex;align-items:flex-end;gap:1px" aria-hidden="true">${b}</span>${l}</span>`
}

/* ───────── issues — 이슈 목록 ───────── */
const ROWS = [
  ['WGL-118', 'task', '세션 컨텍스트 패널 근거 인용 표시', 'high', 5, 3],
  ['WGL-121', 'bug', '승인 대기 인라인 처리 연결', 'highest', 3, 1],
  ['WGL-104', 'task', '워크플로 편집기 고립 상태 경고', 'normal', 8, 5],
  ['WGL-097', 'task', '문서 승격 이력 스냅샷 비교', 'normal', 5, 2],
  ['WGL-093', 'subtask', '스냅샷 diff 렌더러 분리', 'low', 2, 1],
  ['WGL-088', 'task', '상태 교체 영향 미리보기', 'high', 8, 7],
  ['WGL-081', 'bug', '레일 권한 숨김이 새로고침 후 되돌아옴', 'normal', 1, 2],
  ['WGL-076', 'task', '감사 로그 대상 종류 필터', 'low', 3, 1],
]
const th = 'padding:8px;text-align:left;font-weight:400'

export const issues = `<header class="top">
  <span class="mono t-mono-sm" style="color:var(--w-ink-secondary)">8건</span>
  <div class="grow"></div>
  <input class="t-sm" style="width:256px;border-radius:4px;border:1px solid var(--w-border);background:var(--w-inset);color:var(--w-ink-primary);padding:4px 12px" placeholder="key:WGL-1 AND type:story">
  <button class="t-xs" style="border-radius:4px;border:1px solid var(--w-border);background:transparent;padding:4px 12px;color:var(--w-ink-primary);cursor:pointer">검색</button>
  <button class="t-xs" style="border-radius:4px;border:1px solid var(--w-border);background:transparent;padding:4px 12px;color:var(--w-ink-primary);cursor:pointer">새로고침</button>
</header>

<div style="min-height:0;flex:1;overflow:auto">
  <table class="t-sm" style="width:100%;border-collapse:collapse">
    <thead style="background:var(--w-panel)">
      <tr class="t-xs" style="border-bottom:1px solid var(--w-border);color:var(--w-ink-muted)">
        <th style="width:32px;padding:8px"><input type="checkbox"></th>
        <th style="${th}">키</th><th style="${th}">타입</th><th style="${th}">제목</th>
        <th style="${th}">우선순위</th><th style="${th}">크기</th><th style="${th}">버전</th>
      </tr>
    </thead>
    <tbody>
${ROWS.map(([k, t, title, p, size, v]) => `      <tr style="border-bottom:1px solid var(--w-border)">
        <td style="padding:8px"><input type="checkbox"></td>
        <td class="mono t-xs" style="padding:8px;color:var(--w-ink-muted)">${k}</td>
        <td style="padding:8px">${typeBadge(t)}</td>
        <td style="padding:8px"><a href="#" style="color:var(--w-ink-primary)">${title}</a></td>
        <td style="padding:8px">${prioBadge(p)}</td>
        <td class="t-xs" style="padding:8px">${size}</td>
        <td class="t-xs" style="padding:8px;color:var(--w-ink-muted)">${v}</td>
      </tr>`).join('\n')}
    </tbody>
  </table>
</div>`

/* ───────── board — 스프린트 보드 ───────── */
const COLS = [
  { name: '할 일', count: 2, wip: 0 },
  { name: '진행 중', count: 2, wip: 1 },
  { name: '검토', count: 0, wip: 0 },
  { name: '완료', count: 2, wip: 0 },
]
const LANES = [
  ['세션 신뢰도', [[1, 'WGL-121', '승인 대기 인라인 처리 연결', 3, 'highest'], [0, 'WGL-118', '세션 컨텍스트 패널 근거 인용 표시', 5, 'high']]],
  ['프로젝트 설정', [[1, 'WGL-104', '워크플로 편집기 고립 상태 경고', 8, 'normal'], [3, 'WGL-088', '상태 교체 영향 미리보기', 8, 'high']]],
  ['에픽 없음', [[3, 'WGL-081', '레일 권한 숨김이 새로고침 후 되돌아옴', 1, 'normal'], [0, 'WGL-076', '감사 로그 대상 종류 필터', 3, 'low']]],
]
// LANES 항목의 첫 값은 열 인덱스다 — 화면은 card.statusId 로 열을 고른다.
function laneCol(lane, ci) {
  const cards = lane[1].filter(([c]) => c === ci)
  return `<div style="width:224px;flex:none;display:flex;flex-direction:column;gap:4px">
${cards.map(([, key, title, size, p]) => `        <div class="t-sm" style="border:1px solid var(--w-border);background:var(--w-card);border-radius:4px;padding:8px">
          <div style="display:flex;align-items:center;gap:6px">
            <span class="mono t-mono-sm" style="color:var(--w-ink-muted)">${key}</span>
            <span class="mono t-mono-sm" style="margin-left:auto;color:var(--w-ink-secondary)">${size}</span>
          </div>
          <p style="margin:4px 0 0;${trunc};color:var(--w-ink-primary)">${title}</p>
          <div style="margin-top:6px;display:flex;align-items:center;gap:8px">${prioBadge(p)}</div>
        </div>`).join('\n')}
      </div>`
}

export const board = `<header class="top">
  <select class="t-sm" style="border-radius:4px;border:1px solid var(--w-border);background:var(--w-inset);color:var(--w-ink-primary);padding:4px 8px">
    <option>스프린트 24 (active)</option><option>스프린트 23 (closed)</option>
  </select>
  <div class="grow"></div>
</header>

<div style="min-height:0;flex:1;overflow:auto">
  <div style="min-width:fit-content">
    <div style="display:flex;gap:8px;border-bottom:1px solid var(--w-border);background:var(--w-panel);padding:8px">
      <div style="width:128px;flex:none"></div>
${COLS.map((c) => {
  const over = c.wip > 0 && c.count > c.wip
  const wip = c.wip > 0
    ? `<span class="t-label" style="border-radius:4px;padding:0 4px;${over ? 'background:var(--w-warning-surface);color:var(--w-warning)' : 'color:var(--w-ink-muted)'}">${over ? `상한 ${c.wip} 초과` : `상한 ${c.wip}`}</span>`
    : ''
  return `      <div style="width:224px;flex:none">
        <div style="display:flex;align-items:center;gap:8px">
          <span class="t-sm" style="font-weight:500;color:var(--w-ink-primary)">${c.name}</span>
          <span class="mono t-mono-sm" style="border-radius:9999px;background:var(--w-inset);padding:0 6px;color:var(--w-ink-secondary)">${c.count}</span>
          ${wip}
        </div>
      </div>`
}).join('\n')}
    </div>
${LANES.map((lane) => `    <div style="display:flex;gap:8px;border-bottom:1px solid var(--w-border);padding:8px">
      <div class="t-xs" style="width:128px;flex:none;${trunc};padding:4px 0;color:var(--w-ink-muted)">${lane[0]}</div>
${[0, 1, 2, 3].map((ci) => '      ' + laneCol(lane, ci)).join('\n')}
    </div>`).join('\n')}
  </div>
</div>`

/* ───────── issue — 이슈 한 장 ───────── */
const DOD = [
  ['컨텍스트 항목마다 출처 종류·원본 링크가 보인다', true],
  ['인용문은 원문에서 잘라온 그대로다', true],
  ['근거가 없으면 «근거 없음»을 명시한다', false],
]
const ACT = [
  ['송찬흠', '상태', '2026. 8. 18. 오전 9:20'],
  ['박서윤', '담당자', '2026. 8. 18. 오전 9:22'],
  ['세션 r-201', '설명', '2026. 8. 19. 오후 2:00'],
]
const sideLabel = 'display:block;font-size:12px;line-height:16px;color:var(--w-ink-muted)'
const sideCtl = 'width:100%;margin-top:4px;border-radius:4px;border:1px solid var(--w-border);background:var(--w-inset);color:var(--w-ink-primary);padding:4px 8px;font-size:14px'

export const issue = `<header class="top">
  <span class="mono t-mono-sm" style="color:var(--w-ink-muted)">WGL-118</span>
  ${typeBadge('task')}
  ${prioBadge('high')}
  <div class="grow"></div>
  <div style="display:flex;gap:4px">
    <button class="btn-accent t-xs" style="border-radius:4px;padding:4px 8px;cursor:pointer">검토 요청</button>
    <button class="btn-accent t-xs" style="border-radius:4px;padding:4px 8px;cursor:pointer">되돌리기</button>
  </div>
</header>

<div style="display:flex;min-height:0;flex:1">
  <div style="min-height:0;flex:1;overflow:auto;padding:16px">
    <input class="t-lg" style="margin-bottom:8px;width:100%;border-radius:4px;border:1px solid var(--w-border);background:var(--w-inset);color:var(--w-ink-primary);padding:8px 12px;font-weight:600" value="세션 컨텍스트 패널 근거 인용 표시">
    <textarea class="t-sm" style="margin-bottom:16px;width:100%;border-radius:4px;border:1px solid var(--w-border);background:var(--w-inset);color:var(--w-ink-primary);padding:8px 12px;resize:none" rows="6">세션이 답을 만들 때 참조한 문서·이슈를 컨텍스트 패널에 인용문과 함께 보여준다.
인용은 원문 그대로여야 하고, 원본으로 가는 경로가 있어야 한다.</textarea>

    <div style="margin-bottom:16px">
      <h3 class="t-xs" style="margin:0 0 8px;font-weight:500;color:var(--w-ink-muted)">완료 조건</h3>
      <ul style="margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px">
${DOD.map(([t, c]) => `        <li class="t-sm" style="display:flex;align-items:center;gap:8px">
          <input type="checkbox"${c ? ' checked' : ''}>
          <span${c ? ' style="color:var(--w-ink-muted);text-decoration:line-through"' : ''}>${t}</span>
        </li>`).join('\n')}
      </ul>
    </div>

    <div style="margin-bottom:16px">
      <h3 class="t-xs" style="margin:0 0 8px;font-weight:500;color:var(--w-ink-muted)">코멘트</h3>
      <div style="display:flex;flex-direction:column;gap:8px">
        <div style="border:1px solid var(--w-border);background:var(--w-card);border-radius:4px;padding:12px">
          <p class="t-sm" style="margin:0;color:var(--w-ink-primary)">인용문 길이 상한이 필요합니다. 지금은 문단 전체가 들어옵니다.</p>
          <span class="t-xs" style="display:block;margin-top:4px;color:var(--w-ink-muted)">2026. 8. 20. 오전 11:10</span>
        </div>
        <div style="border:1px solid var(--w-border);background:var(--w-card);border-radius:4px;padding:12px">
          <p class="t-sm" style="margin:0;color:var(--w-ink-primary)">@박서윤 240자로 자르고 «원문 보기»를 답니다.</p>
          <span class="t-xs" style="display:block;margin-top:4px;color:var(--w-ink-muted)">2026. 8. 20. 오전 11:34</span>
        </div>
      </div>
      <div style="margin-top:8px;display:flex;gap:8px">
        <input class="t-sm" style="flex:1;border-radius:4px;border:1px solid var(--w-border);background:var(--w-inset);color:var(--w-ink-primary);padding:8px 12px" placeholder="코멘트 작성…">
        <button class="btn-accent t-sm" style="border-radius:4px;padding:8px 12px;cursor:pointer">작성</button>
      </div>
    </div>

    <div>
      <h3 class="t-xs" style="margin:0 0 8px;font-weight:500;color:var(--w-ink-muted)">활동 이력</h3>
      <div style="display:flex;flex-direction:column;gap:4px">
${ACT.map(([who, field, at]) => `        <div class="t-label" style="display:flex;align-items:center;gap:8px">
          <span class="tag" style="flex:none;white-space:nowrap;background:var(--w-inset);color:var(--w-ink-muted)">${who}</span>
          <span style="color:var(--w-ink-secondary)">${field}</span>
          <span class="mono t-mono-sm" style="margin-left:auto;color:var(--w-ink-muted)">${at}</span>
        </div>`).join('\n')}
      </div>
    </div>
  </div>

  <aside style="width:256px;flex:none;border-left:1px solid var(--w-border);background:var(--w-panel);padding:16px">
    <div style="display:flex;flex-direction:column;gap:12px">
      <div>
        <label style="${sideLabel}">상태</label>
        <div style="margin-top:4px"><span class="pill" style="background:var(--w-running-surface);color:var(--w-running)">진행 중</span></div>
      </div>
      <div><label style="${sideLabel}">우선순위</label><select style="${sideCtl}"><option>높음</option></select></div>
      <div><label style="${sideLabel}">크기</label><select style="${sideCtl}"><option>5</option></select></div>
      <div><label style="${sideLabel}">시작 예정일</label><input type="date" style="${sideCtl}" value="2026-08-18"></div>
      <div><label style="${sideLabel}">종료 예정일</label><input type="date" style="${sideCtl}" value="2026-08-22"></div>
      <div><label style="${sideLabel}">버전</label><div class="t-sm" style="margin-top:4px">3</div></div>
    </div>
  </aside>
</div>`

/* ───────── code-session — 코딩 세션 ───────── */
const sideItem = (t, on, dim) => `<div class="t-sm" style="width:100%;border-radius:6px;padding:6px 8px;text-align:left;${on ? 'background:var(--w-inset);color:var(--w-ink-primary)' : 'color:var(--w-ink-secondary)'}"><span style="display:block;${trunc}${dim ? ';opacity:0.6' : ''}">${t}</span></div>`
const sideCap = (t) => `<p class="t-label" style="margin:0;padding:4px;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;color:var(--w-ink-muted)">${t}</p>`
const tab = (t, on) => `<button class="t-sm" style="border:none;border-radius:6px;padding:4px 12px;cursor:pointer;${on ? 'background:var(--w-inset);color:var(--w-ink-primary);font-weight:500' : 'background:transparent;color:var(--w-ink-muted)'}">${t}</button>`
const bubble = (text, me) => `<div style="display:flex;justify-content:${me ? 'flex-end' : 'flex-start'}">
        <div class="t-sm" style="max-width:80%;border-radius:10px;padding:8px 12px;${me ? 'background:var(--w-accent);color:var(--w-accent-foreground)' : 'background:var(--w-card);border:1px solid var(--w-border);color:var(--w-ink-primary)'}">
          <p style="margin:0;white-space:pre-wrap">${text}</p>
        </div>
      </div>`

export const codeSession = `<aside style="width:224px;flex:none;display:flex;flex-direction:column;border-right:1px solid var(--w-border);background:var(--w-panel)">
  <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 12px">
    <span class="t-sm" style="font-weight:500;color:var(--w-ink-primary)">내 세션</span>
    <span style="display:flex;padding:4px;color:var(--w-ink-muted)">${icon('decompose', 14)}</span>
  </div>
  <div style="flex:1;overflow:auto;padding:0 8px">
    <div style="margin-bottom:12px">
      ${sideCap('열린 세션')}
      ${sideItem('컨텍스트 패널 인용 표시', true)}
      ${sideItem('상태 교체 영향 계산', false)}
    </div>
    <div>
      ${sideCap('닫힌 세션')}
      ${sideItem('레일 권한 숨김 원인 추적', false, true)}
    </div>
  </div>
</aside>

<div style="display:flex;min-width:0;flex:1;flex-direction:column">
  <div style="height:40px;flex:none;display:flex;align-items:center;gap:4px;border-bottom:1px solid var(--w-border);background:var(--w-panel);padding:0 12px">
    ${tab('대화', true)}${tab('컨텍스트', false)}${tab('접근 내역', false)}${tab('체크포인트', false)}
    <div class="grow"></div>
    <button class="t-xs" style="border-radius:6px;border:1px solid var(--w-border);background:transparent;padding:4px 10px;color:var(--w-ink-muted);cursor:pointer">계획 모드</button>
  </div>

  <div style="display:flex;min-height:0;flex:1;flex-direction:column">
    <div style="min-height:0;flex:1;overflow:auto;padding:16px">
      <div style="margin:0 auto;max-width:672px;display:flex;flex-direction:column;gap:12px">
      ${bubble('컨텍스트 패널에 인용을 붙이려면 어디를 고쳐야 해?', true)}
      ${bubble('<code class="mono">ContextPanel</code>이 <code class="mono">/api/sessions/:id/context</code>의 <code class="mono">quote</code>를 이미 받고 있습니다. 지금은 제목만 그리고 있어서 인용문 줄을 추가하면 됩니다.\n\n근거: 팀 문서 «세션 재개 규칙», WGL-118 본문.', false)}
      ${bubble('read packages/ui/src/screens/code-session.tsx (362줄)', false)}
      ${bubble('240자 상한도 같이 넣어줘', true)}
      </div>
    </div>
    <form style="flex:none;border-top:1px solid var(--w-border);padding:12px">
      <div style="margin:0 auto;display:flex;max-width:672px;gap:8px">
        <input class="t-sm" style="flex:1;border-radius:6px;border:1px solid var(--w-border);background:var(--w-card);color:var(--w-ink-primary);padding:8px 12px" placeholder="무엇을 할까요?">
        <button class="btn-accent t-sm" style="padding:8px 16px;opacity:0.5">전송</button>
      </div>
    </form>
  </div>
</div>`
