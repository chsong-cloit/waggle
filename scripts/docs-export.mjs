#!/usr/bin/env node
/**
 * 팀 문서와 팀 컨벤션을 파일 하나로 꺼낸다 — 다른 컴퓨터의 Waggle 에 넣으려고(`infra/bundle/content-import.mjs`).
 *
 *   WAGGLE_PASSWORD=… node scripts/docs-export.mjs [--api http://localhost:3000] [--login lead] [--out waggle-content.json]
 *
 * 꺼내는 것: 팀 문서(게시본이 선 것)의 제목 · 본문 · 소속 에픽, 팀 컨벤션의 문장.
 * 꺼내지 않는 것: 개인 문서 · 세션 · 이슈 · 계정 · 감사 기록 · 요약(받는 쪽이 다시 만든다).
 * 파일이 곧 문서인 것(`fileId`)은 본문만 나간다 — 파일 자체는 싣지 않고, 몇 건인지 말한다.
 *
 * DB 를 통째로 옮기는 것은 `scripts/backup.sh` · `restore.sh` 다. 이것은 «남에게 줄 것만» 고른 것이다.
 */
import { writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback }
const api = opt('api', process.env.WAGGLE_API ?? 'http://localhost:3000').replace(/\/$/, '')
const loginId = opt('login', process.env.WAGGLE_LOGIN ?? 'lead')
const out = opt('out', 'waggle-content.json')
const password = process.env.WAGGLE_PASSWORD
if (!password) { console.error('WAGGLE_PASSWORD 가 필요합니다(그 계정의 비밀번호). 명령 줄에는 적지 않습니다.'); process.exit(1) }

async function call(token, path) {
  const res = await fetch(`${api}${path}`, { headers: { authorization: `Bearer ${token}` } })
  if (!res.ok) throw new Error(`${path} → ${res.status}`)
  return res.json()
}

const signed = await fetch(`${api}/api/auth/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ loginId, password }),
})
const token = (await signed.json().catch(() => null))?.token
if (!signed.ok || !token) { console.error(`로그인하지 못했습니다(${loginId}, ${signed.status}).`); process.exit(1) }

const me = await call(token, '/api/me')
const rows = (v) => (Array.isArray(v) ? v : v?.items ?? v?.docs ?? [])
const epics = new Map(rows(await call(token, '/api/epics')).map((e) => [e.id, { key: e.key ?? null, title: e.title }]))
const docs = []
let fileDocs = 0
for (const row of rows(await call(token, '/api/docs?state=team'))) {
  const full = await call(token, `/api/docs/${row.id}`)
  if (full.file) fileDocs += 1
  // 읽을 때의 칸은 `body` 다(쓸 때는 `content`) — 게시본이 아니라 지금 본문을 담는다.
  docs.push({ title: full.title ?? row.title, content: String(full.body ?? ''), epic: row.epicId ? epics.get(row.epicId) ?? null : null })
}
const conventions = await call(token, `/api/projects/${me.projectId}/conventions`)
const rules = (conventions.rules ?? []).map((r) => r.rule)

writeFileSync(out, JSON.stringify({ schema: 'waggle-content.v1', exportedAt: new Date().toISOString(), docs, rules }, null, 1))
console.log(`팀 문서 ${docs.length}건 · 팀 컨벤션 ${rules.length}줄 → ${out}`)
if (fileDocs > 0) console.log(`  파일이 곧 문서인 것 ${fileDocs}건은 본문만 담았습니다(파일은 싣지 않았습니다).`)
const empty = docs.filter((d) => !d.content.trim()).length
if (empty > 0) console.log(`  본문이 빈 문서 ${empty}건이 있습니다(그림 같은 파일 문서) — 받는 쪽에서는 제목만 생깁니다.`)
