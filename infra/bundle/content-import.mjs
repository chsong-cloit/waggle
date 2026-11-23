/**
 * 팀 문서와 팀 컨벤션을 넣는다 — `scripts/docs-export.mjs` 가 꺼낸 파일을 표준 입력으로 받는다.
 *
 * 받는 컴퓨터에는 Node 가 없을 수 있어 **api 컨테이너 안에서** 돈다(`local-setup.sh` 가 그렇게 부른다):
 *   docker compose … exec -T -e WAGGLE_LOGIN -e WAGGLE_PASSWORD api node --input-type=module -e "$(cat content-import.mjs)" < waggle-content.json
 *
 * 몇 번을 돌려도 같다 — 같은 제목의 팀 문서 · 같은 문장의 컨벤션은 다시 넣지 않는다(고치지도 않는다).
 * 에픽에 묶였던 문서는 받는 쪽에 같은 제목의 에픽이 있으면 거기에, 없으면 전체 공통으로 넣고 그렇게 말한다.
 */
const api = (process.env.WAGGLE_API ?? `http://127.0.0.1:${process.env.PORT ?? 3000}`).replace(/\/$/, '')
const loginId = process.env.WAGGLE_LOGIN ?? 'lead'
const password = process.env.WAGGLE_PASSWORD
if (!password) { console.error('WAGGLE_PASSWORD 가 필요합니다.'); process.exit(1) }

let raw = ''
for await (const chunk of process.stdin) raw += chunk
let data
try { data = JSON.parse(raw) } catch { console.error('넣을 파일을 읽지 못했습니다(JSON 이 아닙니다).'); process.exit(1) }
if (data?.schema !== 'waggle-content.v1') { console.error('모르는 형식의 파일입니다.'); process.exit(1) }

async function call(token, method, path, body) {
  const res = await fetch(`${api}${path}`, {
    method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}
const signed = await fetch(`${api}/api/auth/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ loginId, password }),
})
const token = (await signed.json().catch(() => null))?.token
if (!signed.ok || !token) { console.error(`로그인하지 못했습니다(${loginId}, ${signed.status}). 팀장이나 관리자 계정이어야 합니다.`); process.exit(2) }

const rows = (v) => (Array.isArray(v) ? v : v?.items ?? v?.docs ?? [])
const me = (await call(token, 'GET', '/api/me')).body
const epics = rows((await call(token, 'GET', '/api/epics')).body)
const haveDocs = new Set(rows((await call(token, 'GET', '/api/docs?state=team')).body).map((d) => d.title))
const base = `/api/projects/${me.projectId}/conventions`
const haveRules = new Set((((await call(token, 'GET', base)).body ?? {}).rules ?? []).map((r) => r.rule))

const count = { docs: 0, docsSkipped: 0, docsFailed: 0, common: 0, rules: 0, rulesSkipped: 0, rulesFailed: 0 }
for (const rule of data.rules ?? []) {
  if (haveRules.has(rule)) { count.rulesSkipped += 1; continue }
  const r = await call(token, 'POST', base, { rule })
  if (r.status < 300) count.rules += 1
  else { count.rulesFailed += 1; console.error(`  컨벤션을 넣지 못했습니다(${r.status}): ${rule.slice(0, 40)}`) }
}
for (const doc of data.docs ?? []) {
  if (haveDocs.has(doc.title)) { count.docsSkipped += 1; continue }
  const epic = doc.epic ? epics.find((e) => e.title === doc.epic.title) : null
  if (doc.epic && !epic) count.common += 1
  const r = await call(token, 'POST', '/api/docs', { title: doc.title, content: doc.content, state: 'team', epicId: epic?.id ?? null })
  if (r.status < 300) count.docs += 1
  else { count.docsFailed += 1; console.error(`  문서를 넣지 못했습니다(${r.status}): ${doc.title}`) }
}
console.log(`팀 문서 ${count.docs}건을 넣었습니다(이미 있어 건너뜀 ${count.docsSkipped}건). 팀 컨벤션 ${count.rules}줄을 넣었습니다(건너뜀 ${count.rulesSkipped}줄).`)
if (count.common > 0) console.log(`  에픽에 묶였던 문서 ${count.common}건은 같은 제목의 에픽이 없어 전체 공통으로 넣었습니다.`)
if (count.docs > 0) console.log('  요약과 핵심어는 지금부터 한 장씩 만들어집니다(장당 10초쯤) — 그 전에는 제목과 절 제목으로만 찾힙니다.')
process.exit(count.docsFailed + count.rulesFailed > 0 ? 3 : 0)
