import { icon, secH } from './_shell.mjs'

const WRAP = 'margin:0 auto;width:100%;max-width:896px;padding:24px;display:flex;flex-direction:column;gap:24px'
const trunc = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap'

/* ───────── entry — 관문 (셸 없음: 미인증) ───────── */
export const entry = `<div class="app {{ themeClass }}" style="align-items:center;justify-content:center">
<div style="width:320px;display:flex;flex-direction:column;gap:24px">
  <div style="text-align:center">
    <div style="margin-bottom:8px;display:flex;justify-content:center;color:var(--w-accent)">${icon('code', 32)}</div>
    <h1 class="t-lg" style="margin:0;font-weight:600;color:var(--w-ink-primary)">Waggle</h1>
    <p class="t-sm" style="margin:0;color:var(--w-ink-muted)">개발팀용 AI 통합 플랫폼</p>
  </div>
  <form style="display:flex;flex-direction:column;gap:12px">
    <input class="field" style="border-radius:10px" type="text" placeholder="아이디">
    <input class="field" style="border-radius:10px" type="password" placeholder="비밀번호">
    <button class="btn-accent t-sm" style="border-radius:10px;padding:8px 12px;opacity:0.5">로그인</button>
  </form>
</div>
</div>`

/* ───────── today — 오늘 ───────── */
const KIND = {
  promotion: ['승격', 'var(--w-doc-team-surface)', 'var(--w-doc-team)'],
  change: ['변경', 'var(--w-warning-surface)', 'var(--w-warning)'],
  question: ['질문', 'var(--w-ai-draft-surface)', 'var(--w-ai-draft)'],
  run_done: ['완료', 'var(--w-success-surface)', 'var(--w-success)'],
  mention: ['언급', 'var(--w-inset)', 'var(--w-ink-secondary)'],
}
const WAITING = [
  ['promotion', '«세션 재개 규칙» 문서를 팀 문서로 올리자는 요청', '근거 3건이 모두 팀 문서입니다', true],
  ['change', 'WGL-118 상태를 «검토»로 옮기는 전이 승인', null, true],
  ['question', '스킬 «릴리스 노트 초안»이 입력값을 되묻습니다', '대상 버전이 비어 있습니다', false],
  ['run_done', '실행 r-208 «에픽 쪼개기»가 끝났습니다', null, false],
  ['mention', '박서윤님이 WGL-102 댓글에서 언급했습니다', null, false],
]
const MY_ISSUES = [
  ['WGL-118', '세션 컨텍스트 패널 근거 인용 표시', '세션 신뢰도', false, '진행 중'],
  ['WGL-121', '승인 대기 인라인 처리 연결', '세션 신뢰도', true, '할 일'],
  ['WGL-104', '워크플로 편집기 고립 상태 경고', '프로젝트 설정', false, '진행 중'],
  ['WGL-097', '문서 승격 이력 스냅샷 비교', null, false, '검토'],
]

export const today = `<div style="display:flex;min-height:0;flex:1;flex-direction:column;overflow:auto">
<div style="${WRAP}">

  <section style="display:flex;flex-direction:column;gap:8px">
    ${secH('나를 기다리는 것', 5)}
    <div style="display:flex;flex-direction:column;gap:6px">
${WAITING.map(([k, title, notice, ok]) => {
  const [label, bg, fg] = KIND[k]
  return `      <div class="card" style="display:flex;align-items:flex-start;gap:12px;padding:10px 12px${ok ? ';border-left:2px solid var(--w-accent)' : ''}">
        <span class="tag" style="margin-top:2px;width:40px;flex:none;justify-content:center;background:${bg};color:${fg}">${label}</span>
        <div style="min-width:0;flex:1">
          <p class="t-body" style="margin:0;color:var(--w-ink-primary)">${title}</p>
          ${notice ? `<p class="t-caption" style="margin:2px 0 0;color:var(--w-ink-muted)">${notice}</p>` : ''}
        </div>
        ${ok ? `<div style="display:flex;flex:none;gap:4px">
          <button class="t-label" style="border-radius:6px;border:1px solid var(--w-border);background:transparent;padding:4px 10px;font-weight:500;color:var(--w-success);cursor:pointer">승인</button>
          <button class="t-label" style="border-radius:6px;border:1px solid var(--w-border);background:transparent;padding:4px 10px;font-weight:500;color:var(--w-danger);cursor:pointer">반려</button>
        </div>` : ''}
      </div>`
}).join('\n')}
    </div>
  </section>

  <section style="display:flex;flex-direction:column;gap:8px">
    ${secH('내 이슈', 4)}
    <div style="display:flex;flex-direction:column;gap:6px">
${MY_ISSUES.map(([key, title, epic, over, status]) => `      <div class="card" style="display:flex;align-items:center;gap:12px;padding:8px 12px">
        <span class="mono t-mono-sm" style="width:64px;flex:none;color:var(--w-ink-muted)">${key}</span>
        <span class="t-body" style="min-width:0;flex:1;${trunc};color:var(--w-ink-primary)">${title}</span>
        ${epic ? `<span class="tag" style="flex:none;background:var(--w-inset);color:var(--w-ink-secondary)">${epic}</span>` : ''}
        ${over ? `<span class="tag" style="flex:none;background:var(--w-danger-surface);color:var(--w-danger)">기한 지남</span>` : ''}
        <span class="t-label" style="width:56px;flex:none;text-align:right;color:var(--w-ink-secondary)">${status}</span>
      </div>`).join('\n')}
    </div>
  </section>

  <section style="display:flex;flex-direction:column;gap:8px">
    ${secH('오늘 일정', 2)}
    <div style="display:flex;flex-direction:column;gap:6px">
      <div class="card" style="display:flex;align-items:center;gap:12px;padding:8px 12px">
        <span class="mono t-mono-sm" style="width:64px;flex:none;color:var(--w-ink-secondary)">10:00</span>
        <span class="t-body" style="min-width:0;flex:1;${trunc};color:var(--w-ink-primary)">스프린트 24 회고</span>
      </div>
      <div class="card" style="display:flex;align-items:center;gap:12px;padding:8px 12px">
        <span class="mono t-mono-sm" style="width:64px;flex:none;color:var(--w-ink-secondary)">14:30</span>
        <span class="t-body" style="min-width:0;flex:1;${trunc};color:var(--w-ink-primary)">릴리스 0.9.0 컷오프</span>
      </div>
    </div>
  </section>

  <div class="card" style="padding:16px">
    <div style="display:flex;align-items:baseline;gap:8px">
      <h2 class="t-heading-sm" style="margin:0;color:var(--w-ink-primary)">스프린트 24</h2>
      <span class="t-label" style="color:var(--w-ink-muted)">2026-08-26 마감</span>
      <span class="t-label" style="margin-left:auto;font-weight:500;color:var(--w-ink-secondary)">5일 남음</span>
    </div>
    <div style="margin-top:12px;height:6px;overflow:hidden;border-radius:9999px;background:var(--w-inset)">
      <div style="height:100%;width:56%;border-radius:9999px;background:var(--w-success)"></div>
    </div>
    <p class="t-label" style="margin:8px 0 0;color:var(--w-ink-secondary)">완료 <span class="mono" style="color:var(--w-ink-primary)">19</span> / 예정 <span class="mono" style="color:var(--w-ink-primary)">34</span></p>
  </div>

</div>
</div>`

/* ───────── calendar — 캘린더 ───────── */
// 2026년 8월: 1일이 토요일. 셀 내용은 fixtures.calendar + sprints 에서 나온다.
const CAL_MARK = {
  11: [['스프린트 23 ▸종료', 'run']],
  12: [['스프린트 24 ▸시작', 'run']],
  19: [['WGL-121 마감', 'ev']],
  21: [['스프린트 24 회고', 'ev'], ['릴리스 0.9.0 컷오프', 'ev']],
  25: [['분기 계획 워크숍', 'ev']],
  26: [['스프린트 24 ▸종료', 'run']],
}
function calCell(day, dow) {
  const sun = dow === 0 ? 'background:color-mix(in srgb, var(--w-danger-surface) 30%, transparent);' : ''
  if (!day) return `<div style="min-height:80px;border-right:1px solid var(--w-border);padding:4px;${sun}"></div>`
  const isToday = day === 21
  const marks = (CAL_MARK[day] || []).map(([t, kind]) => {
    const st = kind === 'run'
      ? 'background:var(--w-running-surface);color:var(--w-running)'
      : 'background:var(--w-accent-surface);color:var(--w-accent)'
    return `<div class="t-xs" style="${trunc};border-radius:4px;padding:2px 4px;${st}">${t}</div>`
  }).join('')
  return `<div style="min-height:80px;border-right:1px solid var(--w-border);padding:4px;${sun}">
    <div class="t-xs" style="margin-bottom:4px;${isToday ? 'font-weight:700;color:var(--w-accent)' : 'color:var(--w-ink-muted)'}">${day}</div>
    <div style="display:flex;flex-direction:column;gap:2px">${marks}</div>
  </div>`
}
const WEEKS = (() => {
  const out = []
  let d = 1
  for (let w = 0; w < 6; w++) {
    const week = []
    for (let i = 0; i < 7; i++) {
      if (w === 0 && i < 6) week.push(null)        // 8/1 = 토요일 → 앞 6칸 빈칸
      else if (d > 31) week.push(null)
      else week.push(d++)
    }
    if (week.some((x) => x !== null)) out.push(week)
  }
  return out
})()

export const calendar = `<div style="display:flex;min-height:0;flex:1;flex-direction:column;overflow:auto">
<div style="${WRAP};gap:16px">
  <div style="display:flex;align-items:center;gap:8px">
    <h2 class="t-heading-sm" style="margin:0;color:var(--w-ink-primary)">2026년 8월</h2>
    <div style="display:flex;gap:4px">
      <button class="btn-line t-sm" style="padding:4px 8px;cursor:pointer">‹</button>
      <button class="btn-line t-sm" style="padding:4px 8px;cursor:pointer">›</button>
    </div>
    <div class="grow"></div>
    <button class="btn-accent t-sm" style="padding:6px 12px;cursor:pointer">일정 등록</button>
  </div>

  <div class="card" style="overflow:hidden">
    <div style="display:grid;grid-template-columns:repeat(7,minmax(0,1fr));border-bottom:1px solid var(--w-border);background:var(--w-inset)">
${['일', '월', '화', '수', '목', '금', '토'].map((d, i) => `      <div class="t-xs" style="padding:6px 8px;text-align:center;font-weight:500;color:${i === 0 ? 'var(--w-danger)' : 'var(--w-ink-muted)'}">${d}</div>`).join('\n')}
    </div>
${WEEKS.map((week, wi) => `    <div style="display:grid;grid-template-columns:repeat(7,minmax(0,1fr))${wi < WEEKS.length - 1 ? ';border-bottom:1px solid var(--w-border)' : ''}">
${week.map((d, i) => '      ' + calCell(d, i)).join('\n')}
    </div>`).join('\n')}
  </div>

  <p class="t-xs" style="margin:0;color:var(--w-ink-muted)">스프린트 시작·종료·계획·회고·릴리스 예정일이 자동으로 등록됩니다. 사람이 옮겨 적지 않습니다.</p>
</div>
</div>`

/* ───────── epics — 에픽 ───────── */
// 분기 뷰(3개월, 7/1~9/30, 91일). left/width 는 화면 코드의 계산식 그대로.
const BARS = [
  { row: 0, left: 43.96, width: 19.78, title: '세션 신뢰도', prog: '7/12 (58%)', delay: false },
  { row: 1, left: 38.46, width: 18.68, title: '프로젝트 설정', prog: '9/11 (82%)', delay: true },
  { row: 1, left: 59.34, width: 18.68, title: '지식 승격 흐름', prog: '0/8 (0%)', delay: false },
]
function bar(b, selected) {
  const bg = b.delay ? 'var(--w-danger-surface)' : 'var(--w-card)'
  const bd = selected
    ? 'border:1px solid var(--w-accent);box-shadow:0 0 0 1px var(--w-accent)'
    : 'border:1px solid var(--w-border)'
  return `<div class="t-xs" style="position:absolute;top:0;left:${b.left}%;width:${b.width}%;height:36px;display:flex;align-items:center;border-radius:4px;padding:0 8px;background:${bg};${bd}">
      <span style="${trunc}">${b.title}</span>
      <span style="margin-left:auto;flex:none;padding-left:8px;color:var(--w-ink-muted)">${b.prog}</span>
      ${b.delay ? '<span style="flex:none;padding-left:4px;font-weight:500;color:var(--w-danger)">지연</span>' : ''}
    </div>`
}

export const epics = `<header class="top" style="gap:12px">
  <span class="mono t-mono-sm" style="color:var(--w-ink-secondary)">3건</span>
  <div class="grow"></div>
  <div style="display:flex;gap:4px">
    <button class="t-xs" style="border:none;border-radius:4px;padding:4px 8px;background:var(--w-accent);color:var(--w-accent-foreground);cursor:pointer">분기</button>
    <button class="t-xs" style="border:none;border-radius:4px;padding:4px 8px;background:transparent;color:var(--w-ink-muted);cursor:pointer">반기</button>
    <button class="t-xs" style="border:none;border-radius:4px;padding:4px 8px;background:transparent;color:var(--w-ink-muted);cursor:pointer">연</button>
  </div>
  <button class="btn-accent t-xs" style="border-radius:10px;padding:6px 12px;cursor:pointer">새 에픽</button>
</header>

<div style="min-height:0;flex:1;overflow:auto;padding:16px">
  <div style="position:relative;min-width:600px">
    <div style="position:relative;height:24px;border-bottom:1px solid var(--w-border)">
      <div class="t-label" style="position:absolute;top:0;left:0%;padding-left:6px;color:var(--w-ink-secondary)">7월</div>
      <div class="t-label" style="position:absolute;top:0;left:34.07%;padding-left:6px;color:var(--w-ink-secondary)">8월</div>
      <div class="t-label" style="position:absolute;top:0;left:68.13%;padding-left:6px;color:var(--w-ink-secondary)">9월</div>
    </div>
    <div style="position:absolute;top:0;bottom:0;left:0%;width:1px;background:var(--w-border-subtle)" aria-hidden="true"></div>
    <div style="position:absolute;top:0;bottom:0;left:34.07%;width:1px;background:var(--w-border-subtle)" aria-hidden="true"></div>
    <div style="position:absolute;top:0;bottom:0;left:68.13%;width:1px;background:var(--w-border-subtle)" aria-hidden="true"></div>
    <div style="position:absolute;top:0;bottom:0;left:56.04%;width:1px;background:var(--w-accent)">
      <span class="t-label" style="position:absolute;top:-2px;left:4px;white-space:nowrap;border-radius:4px;background:var(--w-accent);padding:0 4px;font-weight:600;color:var(--w-accent-foreground)">오늘</span>
    </div>
    <div style="position:relative;display:flex;flex-direction:column;gap:4px;padding-top:4px">
      <div style="position:relative;height:40px">${bar(BARS[0], true)}</div>
      <div style="position:relative;height:40px">${bar(BARS[1], false)}${bar(BARS[2], false)}</div>
    </div>
  </div>
</div>

<div style="flex:none;border-top:1px solid var(--w-border);background:var(--w-panel);padding:16px;max-height:360px;overflow-y:auto">
  <div style="margin-bottom:12px;display:flex;align-items:center;gap:8px">
    <h2 class="t-sm" style="margin:0;font-weight:600;color:var(--w-ink-primary)">세션 신뢰도</h2>
    <span class="mono t-xs" style="color:var(--w-ink-muted)">WGL-E1</span>
  </div>
  <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px">
    <div style="display:flex;flex-direction:column;gap:8px">
      <div>
        <label class="t-xs" style="color:var(--w-ink-muted)">목표</label>
        <textarea class="field" style="padding:4px 8px;resize:none" rows="2">세션이 무엇을 근거로 답했는지 항상 되짚을 수 있게 한다</textarea>
      </div>
      <div>
        <label class="t-xs" style="color:var(--w-ink-muted)">범위</label>
        <textarea class="field" style="padding:4px 8px;resize:none" rows="2">project</textarea>
      </div>
    </div>
    <div style="display:flex;flex-direction:column;gap:8px">
      <div class="t-xs" style="color:var(--w-ink-muted)">하위 이슈 12 (완료 7) · 크기 34%</div>
      <div style="display:flex;gap:8px">
        <button class="btn-accent t-xs" style="border-radius:4px;padding:6px 12px;cursor:pointer">AI로 채우기</button>
        <button class="t-xs" style="border-radius:4px;border:1px solid var(--w-border);background:transparent;padding:6px 12px;color:var(--w-ink-primary);cursor:pointer">이슈로 쪼개기</button>
      </div>
    </div>
  </div>
</div>`
