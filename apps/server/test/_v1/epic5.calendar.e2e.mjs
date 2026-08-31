/** Epic 5 E2E — 캘린더·회의 연동(FR-11·12, AD-16 서버 투영). */
const KC = process.env.WAGGLE_E2E_KC ?? 'http://localhost:8080'
const API = process.env.WAGGLE_E2E_API ?? 'http://localhost:3000'
const REALM = 'waggle'

const pass = (m) => console.log(`  ✅ ${m}`)
const fail = (m) => {
  console.log(`  ❌ ${m}`)
  process.exitCode = 1
}
const check = (c, m) => (c ? pass(m) : fail(m))

const adminToken = async () =>
  (
    await (
      await fetch(`${KC}/realms/master/protocol/openid-connect/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: 'admin-cli', grant_type: 'password',
          username: 'admin', password: 'admin_dev_only',
        }),
      })
    ).json()
  ).access_token

async function setDirectGrant(admin, enabled) {
  const [c] = await (
    await fetch(`${KC}/admin/realms/${REALM}/clients?clientId=waggle-spa`, {
      headers: { authorization: `Bearer ${admin}` },
    })
  ).json()
  await fetch(`${KC}/admin/realms/${REALM}/clients/${c.id}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${admin}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...c, directAccessGrantsEnabled: enabled }),
  })
}

const userToken = async (u) =>
  (
    await (
      await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: 'waggle-spa', grant_type: 'password',
          username: u, password: 'waggle-dev', scope: 'openid profile email',
        }),
      })
    ).json()
  ).access_token

const call = async (token, method, path, body) => {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const t = await r.text()
  try {
    return { status: r.status, body: t ? JSON.parse(t) : null }
  } catch {
    return { status: r.status, body: t }
  }
}

const admin = await adminToken()
await setDirectGrant(admin, true)

try {
  const jihoon = await userToken('jihoon')
  const sujin = await userToken('sujin')
  const claims = JSON.parse(Buffer.from(sujin.split('.')[1], 'base64url').toString())

  const key = `CAL${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: '캘린더 검증' })
  const projectId = proj.body.id
  await call(jihoon, 'POST', `/api/projects/${projectId}/members`, {
    userId: claims.sub, username: claims.preferred_username, name: claims.given_name ?? claims.name,
  })

  const base = new Date('2026-09-01T00:00:00Z')
  const at = (h) => new Date(base.getTime() + h * 3600_000).toISOString()
  const from = at(0)
  const to = at(72)

  console.log('\n▶ 일정 생성 (FR-11)')
  const pub = await call(jihoon, 'POST', '/api/calendar', {
    projectId, title: '스프린트 리뷰 사전 점검', visibility: 'public',
    startsAt: at(10), endsAt: at(11),
  })
  check(pub.status === 201, `공개 일정 생성 (${pub.status})`)
  const busy = await call(jihoon, 'POST', '/api/calendar', {
    projectId, title: '민감한 1:1 면담', visibility: 'busy_only',
    startsAt: at(13), endsAt: at(14),
  })
  const priv = await call(jihoon, 'POST', '/api/calendar', {
    projectId, title: '병원 예약', visibility: 'private',
    startsAt: at(15), endsAt: at(16),
  })
  check(busy.body.visibility === 'busy_only', '기본 가시성 busy_only')

  const bad = await call(jihoon, 'POST', '/api/calendar', {
    projectId, title: '뒤집힌 일정', startsAt: at(20), endsAt: at(19),
  })
  check(bad.status === 403 || bad.status === 400, '종료가 시작보다 빠른 일정 거부')

  console.log('\n▶ 가시성 3단 서버 투영 (AD-16)')
  const mine = await call(jihoon, 'GET', `/api/calendar?projectId=${projectId}&from=${from}&to=${to}`)
  check(mine.body.length === 3, '소유자에게는 3건 모두 보임')
  check(mine.body.every((e) => !e.projected), '소유자에게는 투영이 적용되지 않음')
  check(mine.body.some((e) => e.title === '병원 예약'), '소유자는 private 일정 내용을 봄')

  const other = await call(sujin, 'GET', `/api/calendar?projectId=${projectId}&from=${from}&to=${to}`)
  check(other.body.length === 2, '타인에게 private 일정은 **존재 자체가 안 보임**')
  const otherTitles = other.body.map((e) => e.title)
  check(otherTitles.includes('스프린트 리뷰 사전 점검'), 'public 일정은 내용까지 보임')
  check(otherTitles.includes('바쁨'), 'busy_only 는 "바쁨"으로 투영')
  check(!otherTitles.includes('민감한 1:1 면담'), '**busy_only 원본 제목이 응답에 없음**')
  check(!otherTitles.includes('병원 예약'), 'private 제목이 응답에 없음')
  const busyRow = other.body.find((e) => e.title === '바쁨')
  check(busyRow?.projected === true, '투영됨 플래그로 클라이언트가 구분 가능')
  check(!!busyRow?.startsAt && !!busyRow?.endsAt, 'busy_only 도 시간은 노출(일정 조율 목적)')

  console.log('\n▶ 회의 ↔ 워크 아이템 상호 연결 (FR-12)')
  const item = await call(jihoon, 'POST', '/api/work-items', {
    projectId, kind: 'story', title: '번들 내보내기 API',
  })
  const link = await call(jihoon, 'POST', `/api/calendar/${pub.body.id}/work-items`, {
    workItemId: item.body.id,
  })
  check(link.status === 201 || link.status === 200, '회의에 워크 아이템 연결')

  const withLinks = await call(jihoon, 'GET', `/api/calendar?projectId=${projectId}&from=${from}&to=${to}`)
  const linked = withLinks.body.find((e) => e.id === pub.body.id)
  check(linked?.workItems?.[0]?.displayId === `${key}-1`, `회의 카드에 워크 아이템 ${key}-1 표시`)

  const meetings = await call(jihoon, 'GET', `/api/work-items/${item.body.id}/meetings`)
  check(meetings.body.length === 1, '스토리 상세에 연결 회의 표시 (역방향)')
  check(meetings.body[0].title === '스프린트 리뷰 사전 점검', '회의 제목·일시 노출')

  console.log('\n▶ busy_only 회의의 연결 항목 은닉')
  await call(jihoon, 'POST', `/api/calendar/${busy.body.id}/work-items`, { workItemId: item.body.id })
  const otherAgain = await call(sujin, 'GET', `/api/calendar?projectId=${projectId}&from=${from}&to=${to}`)
  const busyToOther = otherAgain.body.find((e) => e.title === '바쁨')
  check(busyToOther?.workItems?.length === 0, 'busy_only 회의의 연결 워크 아이템도 숨겨짐')

  console.log('\n▶ 접근 통제')
  const outsider = await userToken('sujin')
  const otherProj = await call(outsider, 'POST', '/api/projects', { key: `${key}Z`, name: 'x' })
  const cross = await call(jihoon, 'GET', `/api/calendar?projectId=${otherProj.body.id}&from=${from}&to=${to}`)
  check(cross.status === 403, '비구성원은 프로젝트 캘린더 조회 불가 (403)')
} finally {
  await setDirectGrant(admin, false)
}
