import { secH } from './_shell.mjs'
const trunc = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
const W2 = 'margin:0 auto;width:100%;max-width:672px;padding:24px;display:flex;flex-direction:column;gap:16px'
const W3 = 'margin:0 auto;width:100%;max-width:768px;padding:24px;display:flex;flex-direction:column;gap:16px'
const outline = 'border-radius:6px;border:1px solid var(--w-border);background:transparent;padding:6px 12px;color:var(--w-ink-muted);cursor:pointer'

/* ───────── craft-session — 일반 세션 (phase: select) ───────── */
const SKILLS = [
  ['공통', '에픽 쪼개기', '에픽 본문과 팀 문서에서 후보 이슈를 뽑는다', true],
  ['공통', '릴리스 노트 초안', '완료 이슈만 모아 사실 위주 초안을 쓴다', true],
  ['내 것', '내 회고 메모', '내 이슈 이동 기록만 모은다', false],
]

export const craftSession = `<div style="display:flex;min-height:0;flex:1;overflow:auto">
<div style="${W2}">
  <div>
    <label class="t-sm" style="display:block;margin-bottom:6px;font-weight:500;color:var(--w-ink-primary)">에픽</label>
    <select class="t-sm" style="width:100%;border-radius:6px;border:1px solid var(--w-border);background:var(--w-card);color:var(--w-ink-primary);padding:8px 12px">
      <option>WGL-E1 — 세션 신뢰도</option><option>WGL-E2 — 프로젝트 설정</option><option>WGL-E3 — 지식 승격 흐름</option>
    </select>
  </div>
  <div style="display:flex;flex-direction:column;gap:8px">
    ${secH('스킬')}
${SKILLS.map(([scope, name, desc, common]) => `    <div style="width:100%;border-radius:10px;border:1px solid var(--w-border);background:var(--w-card);padding:8px 12px;text-align:left">
      <div style="display:flex;align-items:center;gap:8px">
        <span class="t-xs" style="border-radius:4px;border:1px solid ${common ? 'color-mix(in srgb, var(--w-doc-team) 30%, transparent)' : 'var(--w-border)'};padding:2px 6px;color:${common ? 'var(--w-doc-team)' : 'var(--w-ink-muted)'}">${scope}</span>
        <span class="t-sm" style="font-weight:500;color:var(--w-ink-primary)">${name}</span>
      </div>
      <p class="t-xs" style="margin:4px 0 0;color:var(--w-ink-muted)">${desc}</p>
    </div>`).join('\n')}
  </div>
</div>
</div>`

/* ───────── knowledge — 팀 문서 ───────── */
const kTab = (t, on) => `<button class="t-sm" style="border:none;border-radius:6px;padding:4px 10px;cursor:pointer;${on ? 'background:var(--w-inset);color:var(--w-ink-primary);font-weight:500' : 'background:transparent;color:var(--w-ink-muted)'}">${t}</button>`
const stateBadge = (t, fg, bg, bd) => `<span class="t-xs" style="flex:none;border-radius:4px;border:1px solid ${bd};background:${bg};padding:2px 6px;font-weight:500;color:${fg}">${t}</span>`
const teamBadge = stateBadge('팀', 'var(--w-doc-team)', 'var(--w-doc-team-surface)', 'color-mix(in srgb, var(--w-doc-team) 30%, transparent)')

export const knowledge = `<aside style="width:256px;flex:none;display:flex;flex-direction:column;border-right:1px solid var(--w-border);background:var(--w-panel)">
  <div style="display:flex;align-items:center;gap:4px;padding:8px">
    ${kTab('팀', true)}${kTab('검토 중', false)}${kTab('개인', false)}
  </div>
  <div style="display:flex;align-items:center;justify-content:space-between;padding:4px 12px">
    <span class="t-xs" style="color:var(--w-ink-muted)">1건</span>
    <button class="t-xs" style="border:none;background:transparent;color:var(--w-accent);cursor:pointer">새 문서</button>
  </div>
  <div style="flex:1;overflow:auto;padding:0 8px">
    <div style="width:100%;border-radius:6px;background:var(--w-inset);padding:8px;text-align:left">
      <div style="display:flex;align-items:center;gap:8px">
        ${teamBadge}
        <span class="t-sm" style="${trunc};color:var(--w-ink-primary)">세션 재개 규칙</span>
      </div>
      <p class="t-xs" style="margin:2px 0 0;color:var(--w-ink-muted)">2026. 8. 19.</p>
    </div>
  </div>
</aside>

<div style="display:flex;min-width:0;flex:1;flex-direction:column;overflow:auto">
<div style="${W3}">
  <div style="display:flex;align-items:center;gap:8px">
    ${teamBadge}
    <h1 class="t-xl" style="margin:0;flex:1;font-weight:600;color:var(--w-ink-primary)">세션 재개 규칙</h1>
    <button class="t-sm" style="${outline}">편집</button>
  </div>
  <p class="t-xs" style="margin:0;border-radius:10px;border:1px solid var(--w-border);background:var(--w-inset);padding:8px 12px;color:var(--w-ink-muted)">승인된 문서만 전원의 세션에 흐릅니다.</p>
  <div class="card" style="padding:16px">
    <pre class="t-sm" style="margin:0;white-space:pre-wrap;font-family:inherit;color:var(--w-ink-primary)">재개 시 이전 턴의 근거 목록을 그대로 잇는다.
근거 없이 이어붙이지 않는다.

## 예외
체크포인트로 되돌린 경우 되돌린 지점의 근거를 쓴다.</pre>
  </div>
  <div>
    <button class="t-sm" style="border:none;background:transparent;padding:0;color:var(--w-accent);cursor:pointer">▶ 스냅샷 이력</button>
  </div>
</div>
</div>`

/* ───────── skills — 스킬 ───────── */
const skItem = (name, runs, on) => `<div style="width:100%;border-radius:6px;padding:8px;text-align:left${on ? ';background:var(--w-inset)' : ''}">
      <span class="t-sm" style="display:block;${trunc};color:var(--w-ink-primary)">${name}</span>
      <span class="t-xs" style="color:var(--w-ink-muted)">실행 ${runs}회</span>
    </div>`
const skCap = (t) => `<p class="t-label" style="margin:0;padding:4px;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;color:var(--w-ink-muted)">${t}</p>`

export const skills = `<aside style="width:240px;flex:none;display:flex;flex-direction:column;border-right:1px solid var(--w-border);background:var(--w-panel)">
  <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 12px">
    <span class="t-sm" style="font-weight:500;color:var(--w-ink-primary)">스킬</span>
    <button class="t-xs" style="border:none;background:transparent;color:var(--w-accent);cursor:pointer">새 스킬</button>
  </div>
  <div style="flex:1;overflow:auto;padding:0 8px">
    <div style="margin-bottom:12px">
      ${skCap('공통')}
      ${skItem('에픽 쪼개기', 62, true)}
      ${skItem('릴리스 노트 초안', 18, false)}
    </div>
    <div>
      ${skCap('내 것')}
      ${skItem('내 회고 메모', 3, false)}
    </div>
  </div>
  <div style="border-top:1px solid var(--w-border);padding:8px 12px">
    <p class="t-xs" style="margin:0;color:var(--w-ink-muted)">같은 걸 세 번쯤 비슷하게 만들었으면 절차로 고정합니다.</p>
  </div>
</aside>

<div style="display:flex;min-width:0;flex:1;flex-direction:column;overflow:auto">
<div style="${W2}">
  <div style="display:flex;align-items:center;gap:8px">
    <h1 class="t-xl" style="margin:0;flex:1;font-weight:600;color:var(--w-ink-primary)">에픽 쪼개기</h1>
    <button class="t-sm" style="${outline}">편집</button>
    <button class="t-sm" style="${outline}">검사</button>
    <button class="t-sm" style="${outline}">한 번 돌려보기</button>
  </div>
  <p class="t-sm" style="margin:0;color:var(--w-ink-muted)">에픽 본문과 팀 문서에서 후보 이슈를 뽑는다</p>
  ${secH('단계 (2)')}
  <div style="display:flex;flex-direction:column;gap:8px">
    <div class="card" style="padding:8px 12px">
      <div style="display:flex;align-items:center;gap:8px">
        <span class="mono t-xs" style="color:var(--w-ink-muted)">1</span>
        <span class="t-sm" style="font-weight:500;color:var(--w-ink-primary)">근거 수집</span>
      </div>
      <p class="t-xs" style="margin:4px 0 0;color:var(--w-ink-muted)">입력: epicId</p>
      <p class="t-xs" style="margin:0;color:var(--w-ink-muted)">근거: 1건</p>
    </div>
    <div class="card" style="padding:8px 12px">
      <div style="display:flex;align-items:center;gap:8px">
        <span class="mono t-xs" style="color:var(--w-ink-muted)">2</span>
        <span class="t-sm" style="font-weight:500;color:var(--w-ink-primary)">후보 생성</span>
      </div>
      <p class="t-xs" style="margin:4px 0 0;color:var(--w-ink-muted)">입력: maxCount</p>
    </div>
  </div>
</div>
</div>`

/* ───────── flow — 흐름 ───────── */
const METRICS = ['남은 양 추이', '처리량', '누적 흐름', '리드타임', '에픽 진척', '버전 번다운', '스프린트 비교']
const EVENTS = [
  ['상태 옮김', 'WGL-118', '2026. 8. 18. 오전 10:00'],
  ['차단 무시하고 옮김', 'WGL-121', '2026. 8. 16. 오후 2:00'],
  ['이슈 생김', 'WGL-134', '2026. 8. 16. 오전 8:10'],
]

export const flow = `<div style="display:flex;min-height:0;flex:1;flex-direction:column;overflow:auto">
<div style="${W3}">
  <p class="t-body-sm" style="margin:0;color:var(--w-ink-muted)">스프린트가 어떻게 흘렀나</p>

  <div style="display:flex;flex-wrap:wrap;gap:4px;border-bottom:1px solid var(--w-border)">
${METRICS.map((m, i) => `    <button class="t-sm" style="border:none;background:transparent;border-radius:6px 6px 0 0;padding:6px 12px;cursor:pointer;${i === 0 ? 'border-bottom:2px solid var(--w-accent);color:var(--w-ink-primary);font-weight:500' : 'color:var(--w-ink-muted)'}">${m}</button>`).join('\n')}
  </div>

  <div class="card" style="padding:16px;display:flex;flex-direction:column;gap:12px">
    <div class="t-sm" style="display:flex;gap:24px">
      <span style="color:var(--w-ink-muted)">전체: <span class="mono" style="color:var(--w-ink-primary)">34</span></span>
      <span style="color:var(--w-ink-muted)">완료: <span class="mono" style="color:var(--w-success)">19</span></span>
      <span style="color:var(--w-ink-muted)">남은: <span class="mono" style="color:var(--w-ink-primary)">15</span></span>
    </div>
    <div style="height:16px;overflow:hidden;border-radius:9999px;background:var(--w-inset)">
      <div style="height:100%;width:56%;background:var(--w-success)"></div>
    </div>
  </div>

  <div style="display:flex;flex-direction:column;gap:8px">
    ${secH('꺾인 구간')}
${EVENTS.map(([a, t, at]) => `    <div class="card" style="display:flex;align-items:center;gap:12px;padding:8px 12px">
      <span class="tag" style="flex:none;white-space:nowrap;background:var(--w-inset);color:var(--w-ink-secondary)">${a}</span>
      <span class="mono t-mono-sm" style="min-width:0;flex:1;${trunc};color:var(--w-ink-muted)">${t}</span>
      <span class="mono t-mono-sm" style="flex:none;color:var(--w-ink-muted)">${at}</span>
    </div>`).join('\n')}
  </div>

  <div style="display:flex;flex-direction:column;gap:8px">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
      ${secH('회고 초안')}
      <button class="t-sm" style="${outline};flex:none">초안 생성</button>
    </div>
    <p class="t-sm" style="margin:0;color:var(--w-ink-muted)">초안을 생성하려면 «초안 생성»을 누르세요.</p>
  </div>
</div>
</div>`
