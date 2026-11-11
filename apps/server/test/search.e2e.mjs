/**
 * 검색 E2E (R-141 · R-142) — **낱말이 떨어져 있어도 · 설명에 있어도 찾고, 더 맞은 것이 앞선다.**
 *
 * 무엇을 재나:
 *  ① 이슈 — 검색어의 낱말이 붙어 있지 않아도 찾는다 · 한 낱말만 맞은 줄을 섞지 않는다 · 설명에서 맞은 것은 어디서 맞았는지 말한다
 *  ② 전부 맞은 것이 없으면 일부 맞은 것을 내고 그렇다고 말한다(`partial`)
 *  ③ 팀 문서 — 낱말이 제목과 본문에 흩어져 있어도 찾는다
 *  ④ 비슷한 이슈 — 낱말 둘 이상이 겹쳐야 하고, 끝난 이슈도 «끝났다» 고 내준다
 *
 * 권한(남의 개인 문서가 검색에 안 나온다)은 `v2-core.e2e.mjs` 가 본다.
 * 실행: pnpm e2e:up && pnpm test:e2e
 */
import { call, check, done, login, requireStack } from './_auth.mjs'

await requireStack()

const tokens = { lead: await login('lead'), member: await login('member') }
// 이 실행만의 낱말 — 다른 실행이 남긴 이슈와 섞이지 않게 검색어마다 넣는다
const tag = `zq${Math.random().toString(36).slice(2, 8)}`
const search = async (q, types = 'issue') => (await call(tokens.member, 'GET', `/api/search?q=${encodeURIComponent(q)}&types=${types}`)).body
const group = (res, type) => (res?.groups ?? []).find((g) => g.type === type)
const newIssue = async (title, description = '') => (await call(tokens.member, 'POST', '/api/issues', { type: 'task', title, description })).body

console.log('\n① 이슈 — 낱말로 찾는다')

const apart = await newIssue(`${tag} 오류가 나는 로그인`)
const onlyLogin = await newIssue(`${tag} 로그인 화면 정리`)
const onlyError = await newIssue(`${tag} 오류 문구 통일`)
const inBody = await newIssue(`${tag} 결제 정리`, `환불 금액을 다시 계산한다. 사파리에서만 반올림이 다르다.`)

const both = group(await search(`${tag} 로그인 오류`), 'issue')
check(
  both?.items.some((i) => i.id === apart.id) && !both.items.some((i) => i.id === onlyLogin.id || i.id === onlyError.id),
  '낱말이 붙어 있지 않아도 찾는다(「오류가 나는 로그인」) — 한 낱말만 맞은 줄은 섞지 않는다',
  `받은 것: ${JSON.stringify(both?.items.map((i) => i.title))}`,
)
check(both?.partial === false, '전부 맞은 것이 있으면 «일부만 맞음» 이 아니다')

const fromBody = group(await search(`${tag} 반올림`), 'issue')
const hit = fromBody?.items.find((i) => i.id === inBody.id)
check(
  hit?.match?.field === 'description' && String(hit.match.text).includes('반올림'),
  '설명에만 있는 말로도 찾고, 어디서 맞았는지와 그 앞뒤 글을 준다',
  `받은 것: ${JSON.stringify(hit)}`,
)

const exact = group(await search(`${tag} 로그인 화면 정리`), 'issue')
check(exact?.items[0]?.id === onlyLogin.id, '검색어가 통째로 든 제목이 맨 앞이다', `받은 것: ${JSON.stringify(exact?.items.map((i) => i.title))}`)

console.log('\n② 일부만 맞을 때')

const some = group(await search(`${tag} 로그인 없는낱말${tag}`), 'issue')
check(
  some?.partial === true && some.items.some((i) => i.id === apart.id) && some.items.some((i) => i.id === onlyLogin.id),
  '전부 맞은 것이 없으면 일부 맞은 것을 내고 그렇다고 말한다',
  `받은 것: ${JSON.stringify({ partial: some?.partial, n: some?.items.length })}`,
)
const none = group(await search(`없는낱말${tag}가나다`), 'issue')
check((none?.items ?? []).length === 0, '아무 낱말도 안 맞으면 아무것도 내지 않는다')

console.log('\n③ 팀 문서 — 낱말이 흩어져 있어도')

const doc = await call(tokens.lead, 'POST', '/api/docs', {
  title: `${tag} 배포 롤백`, state: 'team', content: `# 절차\n\n되돌리는 기준은 오류율 5% 다. ${tag}`,
})
const docs = group(await search(`${tag} 롤백 기준`, 'doc'), 'doc')
check(docs?.items.some((d) => d.id === doc.body?.id), '제목의 낱말과 본문의 낱말로 함께 찾는다(「롤백 기준」)', `받은 것: ${JSON.stringify(docs?.items.map((d) => d.title))}`)
const missing = group(await search(`${tag} 롤백 없는낱말${tag}`, 'doc'), 'doc')
check(!(missing?.items ?? []).some((d) => d.id === doc.body?.id), '문서는 낱말이 전부 맞아야 한다 — 하나만 맞아도 내면 거의 전부가 나온다')
await call(tokens.lead, 'DELETE', `/api/docs/${doc.body?.id}`)

console.log('\n④ 비슷한 이슈')

const similar = async (title, exceptId) =>
  (await call(tokens.member, 'GET', `/api/search/similar-issues?title=${encodeURIComponent(title)}${exceptId ? `&exceptId=${exceptId}` : ''}`)).body ?? []
const refund = await newIssue(`${tag} 환불 금액 계산`)

const dup = await similar(`${tag} 환불 금액 계산이 틀린다`)
check(dup.some((i) => i.id === refund.id && i.done === false && typeof i.status === 'string'), '낱말이 겹치는 이슈가 «비슷한 이슈» 로 온다 — 상태와 함께', `받은 것: ${JSON.stringify(dup)}`)
check(!dup.some((i) => i.id === onlyLogin.id), '꼬리표 한 낱말만 겹친 이슈는 비슷한 것이 아니다')
check((await similar(tag)).length === 0, '낱말 하나로는 찾지 않는다 — 모든 이슈가 비슷해진다')
check(!(await similar(`${tag} 환불 금액 계산`, refund.id)).some((i) => i.id === refund.id), '자기 자신은 빼고 준다(`exceptId`)')
check((await similar('')).length === 0, '제목이 없으면 빈 목록이다')

// 끝난 이슈도 내준다 — 「이건 전에 고쳤다」 가 중복만큼 쓸모 있다
const pid = (await call(tokens.lead, 'GET', '/api/me')).body?.projectId
const statuses = (await call(tokens.lead, 'GET', `/api/projects/${pid}/statuses`)).body ?? []
const transitions = async (id) => (await call(tokens.member, 'GET', `/api/issues/${id}/transitions`)).body ?? []
const move = async (id, category) => {
  const now = (await call(tokens.member, 'GET', `/api/issues/${id}`)).body
  const to = (await transitions(id)).find((t) => statuses.find((s) => s.id === t.to)?.category === category)
  return to ? call(tokens.member, 'POST', `/api/issues/${id}/transition`, { to: to.to, version: now.version }) : null
}
await move(refund.id, 'doing')
await move(refund.id, 'done')
const after = (await similar(`${tag} 환불 금액 계산이 틀린다`)).find((i) => i.id === refund.id)
check(after?.done === true, '끝난 이슈는 «끝났다» 고 표시해 준다', `받은 것: ${JSON.stringify(after)}`)

done('search')
