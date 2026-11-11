/**
 * 세션 인계(`code-session/handoff.ts`) — 세션에서 있었던 일을 이슈에 남길 글로 짓는다.
 *
 * 지키는 것: **기록에 있는 것만 적는다**(모델이 요약하지 않는다) · 빈 묶음은 적지 않는다 · 남은 것이 드러난다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { handoffDraft, hasHandoff } from '../src/modules/code-session/handoff.ts'

const base = { title: 'WGL-142 로그인 폼', resumeNote: '', branch: null }
const card = (over: Record<string, unknown>) => ({ kind: 'edit', accepted: false, declined: false, waiting: false, ...over })

test('요청한 것 · 반영한 파일 · 돌린 명령 · 남은 것을 차례로 적는다', () => {
  const text = handoffDraft({
    ...base,
    turns: [
      { seq: 1, input: '로그인 폼에 검증을\n넣어 줘', state: 'done' },
      { seq: 2, input: '실패 문구도 고쳐 줘', state: 'cancelled' },
    ],
    cards: [
      card({ accepted: true, path: 'src/login.tsx' }),
      card({ accepted: true, path: 'src/login.tsx' }),
      card({ kind: 'command', accepted: true, command: 'pnpm test login', exitCode: 1 }),
      card({ waiting: true, path: 'src/copy.ts' }),
      card({ declined: true, path: 'src/old.ts' }),
    ],
    resumeNote: '문구는 기획서 §7 을 따른다',
    branch: 'agent/wgl-142',
  })
  assert.equal(text, [
    '## 인계 — WGL-142 로그인 폼',
    '',
    '**요청한 것**',
    '1. 로그인 폼에 검증을 넣어 줘',
    '2. 실패 문구도 고쳐 줘 (멈춤)',
    '',
    '**반영한 파일** 1개',
    '- `src/login.tsx`',
    '',
    '**돌린 명령**',
    '- `pnpm test login` → 종료 코드 1',
    '',
    '**남은 것**',
    '- 아직 반영하지 않은 변경 — `src/copy.ts`',
    '- 끝나지 못한 요청 1건 — 위 «요청한 것» 에 표시',
    '',
    '**건너뛴 변경**',
    '- `src/old.ts`',
    '',
    '**이어가기 메모**',
    '문구는 기획서 §7 을 따른다',
    '',
    '작업 가지: `agent/wgl-142`',
  ].join('\n'))
})

test('빈 묶음은 적지 않는다 — 요청만 한 세션은 요청만 남는다', () => {
  const text = handoffDraft({ ...base, turns: [{ seq: 1, input: '구조를 설명해 줘', state: 'done' }], cards: [] })
  assert.equal(text, '## 인계 — WGL-142 로그인 폼\n\n**요청한 것**\n1. 구조를 설명해 줘')
})

test('긴 요청은 한 줄로 줄이고, 많은 줄은 «외 N건» 으로 센다', () => {
  const long = handoffDraft({ ...base, turns: [{ seq: 1, input: '가'.repeat(400), state: 'done' }], cards: [] })
  assert.ok(long.split('\n')[3]!.length <= 164)
  assert.ok(long.endsWith('…'))

  const many = handoffDraft({
    ...base,
    turns: [{ seq: 1, input: 'x', state: 'done' }],
    cards: Array.from({ length: 15 }, (_, i) => card({ accepted: true, path: `src/f${i}.ts` })),
  })
  assert.ok(many.includes('**반영한 파일** 15개'))
  assert.ok(many.includes('- 외 3건'))
})

test('아직 누르지 않은 제안은 종류마다 그렇다고 적는다', () => {
  const text = handoffDraft({
    ...base,
    turns: [{ seq: 1, input: 'x', state: 'done' }],
    cards: [
      card({ kind: 'command', waiting: true, command: 'pnpm build' }),
      card({ kind: 'process', waiting: true, command: 'pnpm dev' }),
      card({ kind: 'mcp_call', waiting: true }),
    ],
  })
  assert.ok(text.includes('- 아직 돌리지 않은 명령 — `pnpm build`'))
  assert.ok(text.includes('- 아직 띄우지 않은 프로세스 — `pnpm dev`'))
  assert.ok(text.includes('- 아직 처리하지 않은 제안'))
})

test('한 번도 요청하지 않은 세션은 인계할 것이 없다', () => {
  assert.equal(hasHandoff({ turns: [] }), false)
  assert.equal(hasHandoff({ turns: [{ seq: 1, input: 'x', state: 'done' }] }), true)
})
