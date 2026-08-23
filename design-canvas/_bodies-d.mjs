import { secH } from './_shell.mjs'
const trunc = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
const W2 = 'margin:0 auto;width:100%;max-width:672px;padding:24px;display:flex;flex-direction:column;gap:16px'
const W3 = 'margin:0 auto;width:100%;max-width:768px;padding:24px;display:flex;flex-direction:column;gap:16px'
const outline = 'border-radius:6px;border:1px solid var(--w-border);background:transparent;padding:6px 12px;color:var(--w-ink-muted);cursor:pointer'
const mix = (v, p) => `color-mix(in srgb, ${v} ${p}%, transparent)`

/* ───────── releases — 내보내기 ───────── */
const relBadge = (state) => {
  const S = {
    planned: ['계획', 'var(--w-ink-muted)', 'var(--w-inset)', 'var(--w-border)'],
    in_progress: ['진행', 'var(--w-running)', 'var(--w-running-surface)', mix('var(--w-running)', 30)],
    released: ['릴리스됨', 'var(--w-success)', 'var(--w-success-surface)', mix('var(--w-success)', 30)],
  }
  const [l, fg, bg, bd] = S[state]
  return `<span class="t-xs" style="flex:none;border-radius:4px;border:1px solid ${bd};background:${bg};padding:2px 6px;color:${fg}">${l}</span>`
}
const RELS = [['0.9.0', 'in_progress', 24, true], ['0.8.2', 'released', 11, false], ['1.0.0', 'planned', 0, false]]
const CAND = [
  ['WGL-088', '상태 교체 영향 미리보기', null],
  ['WGL-081', '레일 권한 숨김이 새로고침 후 되돌아옴', null],
  ['WGL-097', '문서 승격 이력 스냅샷 비교', '0.8.2'],
]

export const releases = `<aside style="width:224px;flex:none;display:flex;flex-direction:column;border-right:1px solid var(--w-border);background:var(--w-panel)">
  <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 12px">
    <span class="t-sm" style="font-weight:500;color:var(--w-ink-primary)">릴리스</span>
    <button class="t-xs" style="border:none;background:transparent;color:var(--w-accent);cursor:pointer">새 릴리스</button>
  </div>
  <div style="flex:1;overflow:auto;padding:0 8px;display:flex;flex-direction:column;gap:2px">
${RELS.map(([n, s, c, on]) => `    <div style="width:100%;border-radius:6px;padding:8px;text-align:left${on ? ';background:var(--w-inset)' : ''}">
      <span class="t-sm" style="display:block;${trunc};color:var(--w-ink-primary)">${n}</span>
      <div style="display:flex;align-items:center;gap:8px;margin-top:2px">
        ${relBadge(s)}
        <span class="t-xs" style="color:var(--w-ink-muted)">${c}건</span>
      </div>
    </div>`).join('\n')}
  </div>
</aside>

<div style="display:flex;min-width:0;flex:1;flex-direction:column;overflow:auto">
<div style="${W2}">
  <div style="display:flex;align-items:center;gap:8px">
    <h1 class="t-xl" style="margin:0;flex:1;font-weight:600;color:var(--w-ink-primary)">0.9.0</h1>
    ${relBadge('in_progress')}
  </div>

  <div style="display:flex;flex-direction:column;gap:8px">
    ${secH('완료 이슈 (3건)')}
    <p class="t-xs" style="margin:0;color:var(--w-ink-muted)">완료 이슈가 후보로 제시됩니다. 다른 릴리스에 이미 담긴 것은 중복 표시됩니다.</p>
${CAND.map(([k, t, dup]) => `    <div style="display:flex;align-items:center;gap:8px;border-radius:6px;border:1px solid var(--w-border);background:var(--w-card);padding:6px 12px">
      <span class="mono t-xs" style="flex:none;color:var(--w-ink-muted)">${k}</span>
      <span class="t-sm" style="flex:1;min-width:0;${trunc};color:var(--w-ink-primary)">${t}</span>
      ${dup ? `<span class="t-xs" style="flex:none;border-radius:4px;border:1px solid ${mix('var(--w-warning)', 30)};background:var(--w-warning-surface);padding:2px 6px;color:var(--w-warning)">${dup}에 있음</span>` : ''}
    </div>`).join('\n')}
  </div>

  <div style="display:flex;flex-direction:column;gap:8px">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
      ${secH('설명')}
      <button class="t-sm" style="${outline};flex:none">설명 초안</button>
    </div>
    <textarea class="t-sm" style="width:100%;border-radius:6px;border:1px solid var(--w-border);background:var(--w-card);color:var(--w-ink-primary);padding:8px 12px;resize:none" rows="5">세션 근거 표시와 상태 교체 안전 장치</textarea>
    <div style="display:flex;gap:8px">
      <button class="btn-accent t-sm" style="padding:6px 12px;cursor:pointer">저장</button>
      <button class="t-sm" style="border-radius:6px;border:1px solid var(--w-success);background:transparent;padding:6px 12px;color:var(--w-success);cursor:pointer">릴리스 확정</button>
    </div>
  </div>
</div>
</div>`

/* ───────── trace — 실행 이력 ───────── */
const RUN_STATE = {
  queued: ['대기', 'var(--w-ink-secondary)', 'var(--w-inset)', 'var(--w-border-subtle)'],
  running: ['실행 중', 'var(--w-running)', 'var(--w-running-surface)', mix('var(--w-running)', 30)],
  awaiting: ['승인 대기', 'var(--w-accent)', 'var(--w-accent-surface)', mix('var(--w-accent)', 30)],
  done: ['완료', 'var(--w-success)', 'var(--w-success-surface)', mix('var(--w-success)', 30)],
  failed: ['실패', 'var(--w-danger)', 'var(--w-danger-surface)', mix('var(--w-danger)', 30)],
  cancelled: ['취소', 'var(--w-ink-muted)', 'var(--w-inset)', 'var(--w-border-subtle)'],
}
const runBadge = (s) => {
  const [l, fg, bg, bd] = RUN_STATE[s]
  return `<span class="t-label" style="flex:none;white-space:nowrap;border-radius:4px;border:1px solid ${bd};background:${bg};padding:2px 6px;font-weight:500;color:${fg}">${l}</span>`
}
const RUNS = [
  ['done', '이슈로 쪼개기', '송찬흠', '2026. 8. 21.', true],
  ['failed', '에픽 초안', '박서윤', '2026. 8. 20.', false],
  ['running', '세션 한 턴', '송찬흠', '2026. 8. 21.', false],
  ['awaiting', '회고 초안', '박서윤', '2026. 8. 20.', false],
  ['cancelled', '릴리스 노트', '김도현', '2026. 8. 19.', false],
]
const STEPS = [
  ['1', '단계', 'epicId=ep-1', '팀 문서 3건 · 이슈 12건'],
  ['2', '병렬 분기', 'maxCount=5', '후보 5건'],
  ['3', '검사', '중복 검사', '중복 1건 제외'],
]
const pre = 'margin:4px 0 0;overflow:auto;border-radius:4px;background:var(--w-surface-sunken);padding:8px;font-size:12px;line-height:16px;color:var(--w-ink-primary)'

export const trace = `<aside style="width:256px;flex:none;display:flex;flex-direction:column;border-right:1px solid var(--w-border);background:var(--w-panel)">
  <div style="display:flex;align-items:center;gap:4px;padding:8px">
    <button class="t-sm" style="border:none;border-radius:6px;background:var(--w-inset);padding:4px 10px;font-weight:500;color:var(--w-ink-primary);cursor:pointer">실행 이력</button>
    <button class="t-sm" style="border:none;border-radius:6px;background:transparent;padding:4px 10px;color:var(--w-ink-muted);cursor:pointer">전체 조회</button>
  </div>
  <div style="flex:1;overflow:auto;padding:0 8px;display:flex;flex-direction:column;gap:2px">
${RUNS.map(([s, kind, who, at, on]) => `    <div style="width:100%;border-radius:6px;padding:8px;text-align:left${on ? ';background:var(--w-inset)' : ''}">
      <div style="display:flex;align-items:center;gap:8px">
        ${runBadge(s)}
        <span class="t-sm" style="${trunc};color:var(--w-ink-primary)">${kind}</span>
      </div>
      <p class="t-xs" style="margin:2px 0 0;color:var(--w-ink-muted)">${who} · ${at}</p>
    </div>`).join('\n')}
  </div>
</aside>

<div style="display:flex;min-width:0;flex:1;flex-direction:column;overflow:auto">
<div style="${W2}">
  <div style="display:flex;align-items:center;gap:8px">
    ${runBadge('done')}
    <h1 class="t-heading" style="margin:0;flex:1;color:var(--w-ink-primary)">이슈로 쪼개기</h1>
  </div>
  <div class="t-sm" style="display:flex;gap:16px;color:var(--w-ink-muted)">
    <span>실행자: <span style="color:var(--w-ink-primary)">송찬흠</span></span>
    <span>시작: <span style="color:var(--w-ink-primary)">2026. 8. 21. 오전 3:20</span></span>
    <span>종료: <span style="color:var(--w-ink-primary)">2026. 8. 21. 오전 3:22</span></span>
  </div>

  <div style="display:flex;flex-direction:column;gap:8px">
    ${secH('스텝 (3)')}
${STEPS.map(([i, kind, input, output]) => `    <div class="card" style="padding:8px 12px">
      <div style="display:flex;align-items:center;gap:8px">
        <span class="mono t-xs" style="color:var(--w-ink-muted)">${i}</span>
        <span class="t-label" style="flex:none;white-space:nowrap;border-radius:4px;border:1px solid var(--w-border-subtle);background:var(--w-inset);padding:2px 6px;color:var(--w-ink-secondary)">${kind}</span>
        ${runBadge('done')}
      </div>
      <pre class="mono" style="${pre}">${input}</pre>
      <pre class="mono" style="${pre}">${output}</pre>
      <p class="t-xs" style="margin:4px 0 0;color:var(--w-ink-muted)">근거: 1건</p>
    </div>`).join('\n')}
  </div>

  <div style="display:flex;flex-direction:column;gap:8px">
    ${secH('산출물 (2)')}
${[1, 2].map(() => `    <div class="card" style="padding:8px 12px">
      <span class="t-xs" style="border-radius:4px;border:1px solid var(--w-border);background:var(--w-inset);padding:2px 6px;color:var(--w-ink-muted)">issue_candidate</span>
      <p class="t-xs" style="margin:4px 0 0;color:var(--w-ink-muted)">근거: 1건</p>
    </div>`).join('\n')}
  </div>

  <div>
    <button class="t-sm" style="border:none;background:transparent;padding:0;color:var(--w-accent);cursor:pointer">▶ 그때 것 보기</button>
  </div>
</div>
</div>`

/* ───────── admin — 공통 스킬 ───────── */
const deployed = (name, meta) => `    <div class="card" style="display:flex;align-items:center;gap:8px;padding:8px 12px">
      <div style="flex:1">
        <p class="t-sm" style="margin:0;font-weight:500;color:var(--w-ink-primary)">${name}</p>
        <p class="t-xs" style="margin:0;color:var(--w-ink-muted)">${meta}</p>
      </div>
      <span class="t-xs" style="flex:none;border-radius:4px;border:1px solid ${mix('var(--w-success)', 30)};background:var(--w-success-surface);padding:2px 8px;color:var(--w-success)">배포됨</span>
    </div>`

export const admin = `<div style="display:flex;min-height:0;flex:1;flex-direction:column;overflow:auto">
<div style="${W2};gap:24px">
  <div style="display:flex;flex-direction:column;gap:8px">
    ${secH('배포 후보 (1)')}
    <div class="card" style="display:flex;align-items:center;gap:8px;padding:8px 12px">
      <div style="flex:1">
        <p class="t-sm" style="margin:0;font-weight:500;color:var(--w-ink-primary)">내 회고 메모</p>
        <p class="t-xs" style="margin:0;color:var(--w-ink-muted)">내 이슈 이동 기록만 모은다</p>
        <p class="t-xs" style="margin:0;color:var(--w-ink-muted)">실행 3회 · v1</p>
      </div>
      <button class="btn-accent t-sm" style="flex:none;padding:6px 12px;cursor:pointer">전원에게 배포</button>
    </div>
  </div>

  <div style="display:flex;flex-direction:column;gap:8px">
    ${secH('배포됨 (2)')}
${deployed('에픽 쪼개기', '실행 62회 · v4')}
${deployed('릴리스 노트 초안', '실행 18회 · v2')}
  </div>

  <p class="t-xs" style="margin:0;border-radius:10px;border:1px solid var(--w-border);background:var(--w-inset);padding:8px 12px;color:var(--w-ink-muted)">공통 배포는 관리자만 합니다. 잘못된 절차가 전원에게 퍼지면 산출물이 전부 같은 방향으로 틀어집니다.</p>
</div>
</div>`

/* ───────── project-settings — 프로젝트 설정 (일반 탭) ───────── */
const psTab = (t, on) => `<button class="t-sm" style="border:none;border-bottom:2px solid ${on ? 'var(--w-accent)' : 'transparent'};background:transparent;padding:8px 12px;cursor:pointer;color:${on ? 'var(--w-ink-primary)' : 'var(--w-ink-muted)'}">${t}</button>`
const psLabel = 'display:block;margin-bottom:4px;font-size:12px;line-height:16px;color:var(--w-ink-muted)'
const psField = 'width:100%;border-radius:10px;border:1px solid var(--w-border);background:var(--w-inset);color:var(--w-ink-primary);padding:8px 12px;font-size:14px'

export const projectSettings = `<div style="display:flex;min-height:0;flex:1;flex-direction:column;overflow:auto">
<div style="${W3}">
  <div style="display:flex;gap:4px;border-bottom:1px solid var(--w-border)">
    ${psTab('일반', true)}${psTab('상태', false)}${psTab('워크플로', false)}
  </div>
  <form style="display:flex;flex-direction:column;gap:16px">
    <div><label style="${psLabel}">이름</label><input style="${psField}" value="Waggle"></div>
    <div><label style="${psLabel}">설명</label><textarea style="${psField};resize:none" rows="4">개발팀용 AI 통합 플랫폼</textarea></div>
    <div><label style="${psLabel}">키</label><input style="${psField};color:var(--w-ink-muted)" value="WGL" disabled></div>
    <div><button class="btn-accent t-sm" style="border-radius:10px;padding:8px 16px;cursor:pointer">저장</button></div>
  </form>
</div>
</div>`
