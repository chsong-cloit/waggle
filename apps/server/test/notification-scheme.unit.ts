/**
 * 알림 스킴 — **이벤트 이름은 contracts 한 벌**(`NOTIFICATION_EVENTS`).
 *
 * 실제로 있었던 일: 프로젝트를 만들 때·시드는 `assigned` · `transitioned` · `comment_added` · `mentioned` 를
 * 넣고, 알림 탭 표·스킴 기본값·내 설정은 `issue.assigned` · `issue.transitioned` · `issue.commented` 를 읽었다.
 * 시드 프로젝트는 «담당 변경 → 담당자» 가 켜져 있는데 표에서는 꺼져 보였다(UI 시험 2026-10-24).
 *
 * 지키는 것:
 *  · 옛 이름으로 저장된 표는 읽을 때 지금 이름으로 접힌다 — 받는 사람은 그대로.
 *  · 모르는 이벤트·모르는 받는 사람은 남지 않는다. 사람이 비운 줄(`[]`)은 남는다.
 *  · 저장된 값이 jsonb 라 키 순서가 달라도 «같다» — 읽을 때마다 고쳐 적지 않는다.
 *  · 서버·시드 어디에도 옛 이름으로 스킴을 새로 쓰는 자리가 없다. 화면 표는 contracts 목록으로 줄을 세운다.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_NOTIFICATION_ROUTES,
  NOTIFICATION_EVENTS,
  normalizeNotificationRoutes,
  notificationEventName,
  sameNotificationRoutes,
} from '@waggle/contracts'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')

/** 2026-10 까지 «새 프로젝트» · 시드가 넣던 표 그대로. */
const LEGACY = {
  mentioned: ['assignee'],
  assigned: ['assignee'],
  transitioned: ['watchers'],
  comment_added: ['watchers', 'assignee'],
}

test('옛 이름의 표는 지금 이름으로 접힌다 — 받는 사람은 그대로, 순서는 고정', () => {
  assert.deepEqual(normalizeNotificationRoutes(LEGACY), {
    'issue.transitioned': ['watchers'],
    'issue.commented': ['assignee', 'watchers'],
    'issue.assigned': ['assignee'],
  })
})

test('옛 «새 프로젝트» 기본값을 접은 것이 지금 기본값이다 — 시드 프로젝트와 새 프로젝트가 같은 표를 본다', () => {
  assert.ok(sameNotificationRoutes(normalizeNotificationRoutes(LEGACY), DEFAULT_NOTIFICATION_ROUTES))
  assert.ok(sameNotificationRoutes(normalizeNotificationRoutes(DEFAULT_NOTIFICATION_ROUTES), DEFAULT_NOTIFICATION_ROUTES))
})

test('«mentioned» 는 이벤트로 접지 않는다 — 지금 표에서는 받는 사람 칸이다', () => {
  assert.equal(notificationEventName('mentioned'), null)
  assert.equal('mentioned' in normalizeNotificationRoutes({ mentioned: ['assignee'] }), false)
})

test('모르는 이벤트 · 모르는 받는 사람은 남지 않고, 비운 줄은 남는다', () => {
  assert.deepEqual(
    normalizeNotificationRoutes({ 'issue.due': ['lead', 'admin', 7], 'issue.nope': ['assignee'], 'run.finished': [], 'doc.promoted': 'lead' }),
    { 'issue.due': ['lead'], 'run.finished': [] },
  )
  assert.deepEqual(normalizeNotificationRoutes(null), {})
  assert.deepEqual(normalizeNotificationRoutes(['issue.due']), {})
})

test('옛 이름과 지금 이름이 같이 있으면 받는 사람을 합친다', () => {
  assert.deepEqual(normalizeNotificationRoutes({ assigned: ['assignee'], 'issue.assigned': ['lead', 'assignee'] }), {
    'issue.assigned': ['assignee', 'lead'],
  })
})

test('키 순서만 다른 저장값은 같다 — GET 마다 고쳐 적지 않는다', () => {
  const normalized = normalizeNotificationRoutes({ 'issue.commented': ['assignee', 'watchers'], 'issue.assigned': ['assignee'] })
  // jsonb 는 키를 길이 순으로 다시 늘어놓는다.
  assert.ok(sameNotificationRoutes(normalized, { 'issue.assigned': ['assignee'], 'issue.commented': ['assignee', 'watchers'] }))
  assert.equal(sameNotificationRoutes(normalized, { 'issue.assigned': ['assignee'], 'issue.commented': ['watchers', 'assignee'] }), false)
  assert.equal(sameNotificationRoutes(normalized, { assigned: ['assignee'], 'issue.commented': ['assignee', 'watchers'] }), false)
})

/** 주석을 뺀 소스 — 「무엇을 버렸는지」는 주석에 남을 수 있다. */
function code(file: string): string {
  return readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    if (e.isDirectory()) return sources(p)
    return e.name.endsWith('.ts') ? [p] : []
  })
}

test('서버 · 시드 어디에도 옛 이름으로 알림 스킴을 쓰는 자리가 없다', () => {
  const files = [...sources(join(ROOT, 'src')), join(ROOT, 'prisma', 'seed.ts')]
  const legacy = /(^|[\s{,])(assigned|transitioned|mentioned|comment_added)\s*:\s*\[/m
  const hits = files.filter((f) => legacy.test(code(f)))
  assert.deepEqual(hits, [])
})

test('알림 탭 표는 contracts 목록으로 줄을 세운다 — 화면이 이벤트 이름을 따로 들지 않는다', () => {
  const raw = readFileSync(join(ROOT, '..', '..', 'packages', 'ui', 'src', 'screens', 'settings-tabs.tsx'), 'utf8')
  // 알림 탭 부분만 — 자동화 탭의 트리거(`issue.created` …)는 다른 목록이다.
  const from = raw.indexOf('알림 (Set10)')
  const to = raw.indexOf('자동화 (Set11)')
  assert.ok(from > 0 && to > from, '알림 탭 구역을 못 찾았다')
  const tab = raw.slice(from, to).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  assert.match(tab, /NOTIFICATION_EVENTS\.map\(/)
  for (const e of NOTIFICATION_EVENTS) {
    assert.doesNotMatch(tab, new RegExp(`id: '${e.replace('.', '\\.')}'`), `${e} 를 화면이 따로 적었다`)
  }
})
