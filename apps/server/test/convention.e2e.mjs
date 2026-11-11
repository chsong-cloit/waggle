/**
 * 팀 컨벤션 E2E (R-144) — **되풀이한 정정이 주인에게 먼저 가고, 주인이 내놓은 문장만 팀장에게 간다.**
 *
 * 무엇을 재나:
 *  ① 컨벤션 — 팀장이 적고 고치고 지운다 · 팀원은 읽기만 · 같은 문장은 두 번 못 적는다 · 기록에 남는다
 *  ② 되풀이 → 후보 — 서로 다른 세션 둘에서 한 같은 정정이 주인의 후보가 된다 · 한 세션에서 여러 번은 아니다 ·
 *     그냥 요청은 아니다 · 팀장에게는 보이지 않는다(A-10)
 *  ③ 제안 → 받아들이기 — 팀장이 보는 것은 다듬은 문장과 세션 수뿐이다 · 받아들이면 코딩 세션의 맥락에 선다
 *  ④ 넘기기 · 받지 않기 — 넘긴 것은 같은 말을 또 해도 되살아나지 않는다
 *
 * 이 스택에는 데스크톱 앱이 없어 턴은 곧 실패로 끝난다 — 관찰은 턴을 **보낼 때** 하므로 상관없다.
 * 판정(무엇이 정정이고 무엇이 같은 말인가)은 `corrections.unit.ts` 가 본다.
 * 실행: pnpm e2e:up && pnpm test:e2e
 */
import { call, check, done, login, requireStack } from './_auth.mjs'

await requireStack()

const tokens = { lead: await login('lead'), member: await login('member') }
const tag = `zc${Math.random().toString(36).slice(2, 8)}`
const projectId = (await call(tokens.lead, 'GET', '/api/me')).body?.projectId
const base = `/api/projects/${projectId}/conventions`
const listAs = async (who) => (await call(tokens[who], 'GET', base)).body
const mine = async (who = 'member') => (await call(tokens[who], 'GET', '/api/me/convention-candidates')).body ?? []
const audit = async (action) => (await call(tokens.lead, 'GET', `/api/audit?action=${action}`)).body ?? []

// 앞 실행이 남긴 시험용 컨벤션을 치운다 — 프로젝트의 컨벤션은 50개까지다
for (const r of (await listAs('lead'))?.rules ?? []) {
  if (r.rule.startsWith('e2e ')) await call(tokens.lead, 'DELETE', `/api/conventions/${r.id}`)
}

const epic = (await call(tokens.lead, 'POST', '/api/epics', { title: `컨벤션 ${tag}` })).body
const newSession = async (n) => (await call(tokens.member, 'POST', '/api/sessions', { epicId: epic.id, title: `컨벤션 세션 ${n} ${tag}` })).body
const say = (sessionId, input) => call(tokens.member, 'POST', `/api/sessions/${sessionId}/turns`, { input })
/** 턴이 끝나기를 기다린다 — 도는 중에 보내면 새 턴이 아니라 끼어든 말이 된다. */
const settle = async (sessionId) => {
  for (let i = 0; i < 40; i++) {
    const turns = (await call(tokens.member, 'GET', `/api/sessions/${sessionId}/turns`)).body ?? []
    if (turns.every((t) => t.state !== 'running')) return
    await new Promise((r) => setTimeout(r, 500))
  }
}
/** 관찰은 응답 뒤에 돈다 — 후보가 설 때까지 잠깐 본다. */
const candidateWith = async (word, tries = 20) => {
  for (let i = 0; i < tries; i++) {
    const hit = (await mine()).find((c) => c.rule.includes(word) || c.evidence.some((e) => e.text.includes(word)))
    if (hit) return hit
    await new Promise((r) => setTimeout(r, 250))
  }
  return null
}

console.log('\n① 컨벤션')

const added = await call(tokens.lead, 'POST', base, { rule: `e2e ${tag} 에러 메시지는 한국어로 쓴다` })
check(added.status === 201 && added.body?.source === 'manual' && !!added.body?.createdBy?.name, '팀장이 컨벤션을 적는다', `받은 것: ${added.status} ${added.text?.slice(0, 200)}`)
const dup = await call(tokens.lead, 'POST', base, { rule: `e2e ${tag}  에러 메시지는 한국어로 쓴다 ` })
check(dup.status === 422, '같은 문장은 두 번 적지 못한다(공백만 다른 것도)', `받은 것: ${dup.status}`)
const blank = await call(tokens.lead, 'POST', base, { rule: '   ' })
check(blank.status === 400, '빈 문장은 400', `받은 것: ${blank.status}`)
const byMember = await call(tokens.member, 'POST', base, { rule: `e2e ${tag} 팀원이 적는 것` })
check(byMember.status === 403, '팀원은 컨벤션을 적지 못한다', `받은 것: ${byMember.status}`)

const seen = await listAs('member')
check(
  seen?.rules?.some((r) => r.id === added.body?.id) && seen.canEdit === false && seen.candidates.length === 0,
  '팀원도 컨벤션을 읽는다 — 고칠 수는 없고, 제안된 후보는 내려오지 않는다',
  `받은 것: ${JSON.stringify({ canEdit: seen?.canEdit, candidates: seen?.candidates?.length })}`,
)
const edited = await call(tokens.lead, 'PATCH', `/api/conventions/${added.body?.id}`, { rule: `e2e ${tag} 에러 메시지와 로그는 한국어로 쓴다` })
check(edited.status === 200 && edited.body?.rule.includes('로그는'), '팀장이 문장을 고친다', `받은 것: ${edited.status}`)
const addLog = (await audit('convention.added')).filter((e) => e.targetId === added.body?.id)
const editLog = (await audit('convention.updated')).filter((e) => e.targetId === added.body?.id)
check(addLog.length === 1 && editLog.length === 1 && editLog[0].detail?.before?.includes('한국어로 쓴다'), '적고 고친 것이 기록에 남는다(고치기 전 문장과 함께)', JSON.stringify(editLog).slice(0, 200))

console.log('\n② 되풀이한 정정 → 후보')

const s1 = await newSession(1)
const s2 = await newSession(2)
const topic = `${tag}모듈 ${tag}내보내기`
await say(s1.id, `${topic} 는 default 로 쓰지 마`)
await settle(s1.id)
// 한 세션에서 여러 번 한 말은 되풀이가 아니다
await say(s1.id, `${topic} 쓰지 말라고 했잖아`)
await settle(s1.id)
// 정정이 아닌 말 — 두 세션에서 해도 후보가 아니다
const chore = `${tag}단위 ${tag}시험`
await say(s1.id, `${chore} 돌려 줘`)
await settle(s1.id)
await say(s2.id, `${chore} 돌려 줘`)
await settle(s2.id)
await new Promise((r) => setTimeout(r, 800))
check(!(await mine()).some((c) => c.evidence.some((e) => e.text.includes(tag))), '한 세션에서 여러 번 한 정정 · 정정이 아닌 말은 후보가 아니다')

const latest = `${topic} 말고 이름 붙여서 내보내`
await say(s2.id, latest)
const cand = await candidateWith(`${tag}모듈`)
check(
  cand?.state === 'suggested' && cand.sessions === 2 && cand.rule === latest,
  '서로 다른 세션 둘에서 한 같은 정정이 후보가 된다 — 문장은 가장 최근에 한 말',
  `받은 것: ${JSON.stringify(cand)?.slice(0, 300)}`,
)
check(
  cand?.evidence.length === 3 && cand.evidence.every((e) => [s1.id, s2.id].includes(e.sessionId) && e.sessionTitle.includes(tag)),
  '후보에는 그 말을 한 세션과 그 말이 근거로 붙는다(주인에게만)',
  `받은 것: ${JSON.stringify(cand?.evidence)?.slice(0, 300)}`,
)
const inbox = (await call(tokens.member, 'GET', '/api/inbox')).body ?? []
const row = (Array.isArray(inbox) ? inbox : inbox.items ?? []).find((i) => i.kind === 'suggestion' && String(i.notice ?? '').includes(`${tag}모듈`))
check(!!row && row.deepLink === '#/my-settings?section=conventions', '주인의 «나를 기다리는 것» 에 한 줄이 선다 — 내 설정의 그 절로', `받은 것: ${JSON.stringify(row)?.slice(0, 200)}`)

// 팀장에게는 보이지 않는다 — 세션에서 한 말이 주인 모르게 나가지 않는다
const leadBefore = await listAs('lead')
check(!JSON.stringify(leadBefore).includes(`${tag}모듈`), '제안하기 전에는 팀장의 목록에 없다 (A-10)')
check(!(await mine('lead')).some((c) => c.id === cand?.id), '팀장의 «컨벤션 후보» 에도 없다')
const leadPropose = await call(tokens.lead, 'POST', `/api/convention-candidates/${cand?.id}/propose`, { rule: '남이 내놓는 문장' })
const leadAccept = await call(tokens.lead, 'POST', `/api/convention-candidates/${cand?.id}/accept`, {})
check(leadPropose.status === 404 && leadAccept.status === 404, '남의 후보는 제안도 받아들이기도 못 한다 — 아직 주인만 아는 것이다', `받은 것: ${leadPropose.status} · ${leadAccept.status}`)

console.log('\n③ 제안 → 받아들이기')

const polished = `e2e ${tag} 모듈은 이름 붙여 내보낸다`
const proposed = await call(tokens.member, 'POST', `/api/convention-candidates/${cand?.id}/propose`, { rule: polished })
check((proposed.status === 200 || proposed.status === 201) && proposed.body?.state === 'proposed', '주인이 문장을 다듬어 제안한다', `받은 것: ${proposed.status} ${proposed.text?.slice(0, 160)}`)
const again = await call(tokens.member, 'POST', `/api/convention-candidates/${cand?.id}/propose`, { rule: polished })
check(again.status === 422, '이미 제안한 후보는 다시 제안하지 못한다', `받은 것: ${again.status}`)

const leadSees = (await listAs('lead'))?.candidates?.find((c) => c.id === cand?.id)
check(
  leadSees?.rule === polished && leadSees.sessions === 2 && !!leadSees.proposedBy?.name,
  '팀장의 목록에 다듬은 문장 · 세션 수 · 제안한 사람이 보인다',
  `받은 것: ${JSON.stringify(leadSees)}`,
)
check(
  !JSON.stringify(leadSees).includes(s1.id) && !JSON.stringify(leadSees).includes('말고 이름 붙여서') && !('evidence' in (leadSees ?? {})),
  '팀장에게는 어느 세션에서 무슨 말을 했는지 가지 않는다 (A-10)',
)
const leadInbox = (await call(tokens.lead, 'GET', '/api/inbox')).body ?? []
const leadRow = (Array.isArray(leadInbox) ? leadInbox : leadInbox.items ?? []).find((i) => i.kind === 'suggestion' && i.notice === polished)
check(!!leadRow && leadRow.deepLink === '#/project-settings?tab=conventions', '팀장의 «나를 기다리는 것» 에 한 줄이 선다 — 프로젝트 설정의 그 탭으로', `받은 것: ${JSON.stringify(leadRow)?.slice(0, 200)}`)

const memberAccept = await call(tokens.member, 'POST', `/api/convention-candidates/${cand?.id}/accept`, {})
check(memberAccept.status === 403, '팀원은 받아들이지 못한다 — 자기가 제안한 것이어도', `받은 것: ${memberAccept.status}`)

const final = `e2e ${tag} 모듈은 default 가 아니라 이름을 붙여 내보낸다`
const accepted = await call(tokens.lead, 'POST', `/api/convention-candidates/${cand?.id}/accept`, { rule: final })
check(
  (accepted.status === 200 || accepted.status === 201) && accepted.body?.rule === final && accepted.body?.source === 'correction',
  '팀장이 문장을 고쳐서 받아들이면 컨벤션이 된다',
  `받은 것: ${accepted.status} ${accepted.text?.slice(0, 200)}`,
)
const after = await listAs('lead')
check(after?.rules?.some((r) => r.id === accepted.body?.id) && !after.candidates.some((c) => c.id === cand?.id), '컨벤션 목록에 서고, 제안 목록에서는 빠진다')
check((await mine()).find((c) => c.id === cand?.id)?.state === 'accepted', '제안한 사람의 후보에 «받아들여졌다» 가 보인다')
const ctx = (await call(tokens.member, 'GET', `/api/sessions/${s1.id}/context`)).body
check((ctx?.conventions ?? []).some((c) => c.rule === final), '이미 열려 있던 코딩 세션의 맥락에도 그 컨벤션이 선다', `받은 것: ${JSON.stringify(ctx?.conventions)?.slice(0, 200)}`)

const proposedLog = (await audit('convention.proposed')).filter((e) => e.targetId === cand?.id)
const acceptedLog = (await audit('convention.accepted')).filter((e) => e.targetId === accepted.body?.id)
check(
  proposedLog.length === 1 && acceptedLog.length === 1 && acceptedLog[0].detail?.candidateId === cand?.id
    && !JSON.stringify([proposedLog, acceptedLog]).includes(s1.id) && !JSON.stringify([proposedLog, acceptedLog]).includes('말고 이름 붙여서'),
  '제안과 받아들임이 기록에 남는다 — 세션도 그때 한 말도 싣지 않는다',
  JSON.stringify([proposedLog, acceptedLog]).slice(0, 300),
)

// 이미 컨벤션이 된 말을 또 해도 후보가 다시 서지 않는다
const s3 = await newSession(3)
await say(s3.id, `${topic} 쓰지 마`)
await new Promise((r) => setTimeout(r, 1000))
check((await mine()).filter((c) => c.evidence.some((e) => e.text.includes(`${tag}모듈`)) || c.id === cand?.id).length === 1, '이미 올린 말은 또 해도 후보가 새로 서지 않는다')
await settle(s3.id)

console.log('\n④ 넘기기 · 받지 않기')

const skipTopic = `${tag}주석 ${tag}영어`
await say(s1.id, `${skipTopic} 로 달지 마`)
await settle(s1.id)
await say(s2.id, `${skipTopic} 말고 한국어로 달아`)
const skip = await candidateWith(`${tag}주석`)
const dismissed = await call(tokens.member, 'POST', `/api/convention-candidates/${skip?.id}/dismiss`, {})
check(!!skip && (dismissed.status === 200 || dismissed.status === 201) && !(await mine()).some((c) => c.id === skip.id), '넘긴 후보는 목록에서 빠진다', `받은 것: ${dismissed.status}`)
await settle(s2.id)
await say(s3.id, `${skipTopic} 로 달지 말라니까`)
await new Promise((r) => setTimeout(r, 1000))
check(!(await mine()).some((c) => c.evidence.some((e) => e.text.includes(`${tag}주석`))), '넘긴 말은 또 해도 되살아나지 않는다')
await settle(s3.id)

const noTopic = `${tag}로그 ${tag}콘솔`
await say(s1.id, `${noTopic} 로 찍지 마`)
await settle(s1.id)
await say(s2.id, `${noTopic} 대신 로거를 써`)
const no = await candidateWith(`${tag}로그`)
await call(tokens.member, 'POST', `/api/convention-candidates/${no?.id}/propose`, { rule: `e2e ${tag} 콘솔 대신 로거를 쓴다` })
const declined = await call(tokens.lead, 'POST', `/api/convention-candidates/${no?.id}/decline`, {})
check((declined.status === 200 || declined.status === 201) && declined.body?.state === 'declined', '팀장이 받지 않는다', `받은 것: ${declined.status} ${declined.text?.slice(0, 160)}`)
check((await mine()).find((c) => c.id === no?.id)?.state === 'declined', '제안한 사람의 후보에 «받지 않았다» 가 보인다')
check(!(await listAs('lead')).rules.some((r) => r.rule.includes(`${tag} 콘솔`)), '받지 않은 것은 컨벤션이 되지 않는다')
const twice = await call(tokens.lead, 'POST', `/api/convention-candidates/${no?.id}/accept`, {})
check(twice.status === 422, '이미 처리한 제안은 다시 받아들이지 못한다', `받은 것: ${twice.status}`)
const leadInboxAfter = (await call(tokens.lead, 'GET', '/api/inbox')).body ?? []
check(
  !(Array.isArray(leadInboxAfter) ? leadInboxAfter : leadInboxAfter.items ?? []).some((i) => i.kind === 'suggestion' && String(i.notice ?? '').includes(tag)),
  '처리한 제안은 팀장의 «나를 기다리는 것» 에서 빠진다',
)

// 치운다 — 프로젝트의 컨벤션은 50개까지다
const removed = await call(tokens.lead, 'DELETE', `/api/conventions/${accepted.body?.id}`)
await call(tokens.lead, 'DELETE', `/api/conventions/${added.body?.id}`)
const removeLog = (await audit('convention.removed')).filter((e) => e.targetId === accepted.body?.id)
check(removed.status === 200 && removeLog.length === 1 && removeLog[0].detail?.rule === final, '컨벤션을 삭제한다 — 무엇이었는지 기록에 남는다', `받은 것: ${removed.status}`)
const ctxAfter = (await call(tokens.member, 'GET', `/api/sessions/${s1.id}/context`)).body
check(!(ctxAfter?.conventions ?? []).some((c) => c.rule === final), '삭제하면 세션의 맥락에서도 빠진다')

done('팀 컨벤션')
