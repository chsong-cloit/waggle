/**
 * v2 코어 E2E — **아키텍처 불변식을 실행 가능한 단언으로.**
 *
 * v1 스위트 19개는 Keycloak·JWT 클레임·없어진 라우트를 향해 있어 v2 에서는 돌지 않는다
 * (`test/_v1/README.md`). 여기는 v2 형상을 향해 처음부터 다시 쓴 것이다.
 *
 * 무엇을 재나 — **기능 목록이 아니라 「깨지면 제품이 거짓말을 하게 되는 것」**:
 *  ① 인증이 실제로 막는가 (토큰 없이 · 틀린 비밀번호로)
 *  ② 개인 문서가 AI 근거로 새지 않는가 (팀 문서로 올리기 전에는 쓴 사람만 본다)
 *  ③ 남의 세션·남의 개인 문서가 검색에 나오지 않는가
 *  ④ 첨부가 올라가고 그대로 내려오는가 (파일 보관소를 거쳐서)
 *  ⑤ 팀 문서로 올리면 **그 자리에서** 팀에 나가는가 — 승인 절차는 없다(게시본이 서고, 고치면 바뀐다)
 *  ⑥ 이벤트 스트림이 붙는가
 *  ⑦ 완료 조건을 못 채운 이슈가 완료로 못 넘어가는가
 *
 * 실행: pnpm e2e:up && pnpm test:e2e
 */

import { ACCOUNTS, API, call, check, done, login, requireStack } from './_auth.mjs'

await requireStack()

/* ── ① 인증 ─────────────────────────────────────────────────────────── */

console.log('\n① 인증')

const noToken = await call(null, 'GET', '/api/me')
check(noToken.status === 401, '토큰 없이 /api/me → 401', `받은 것: ${noToken.status}`)

const wrongPassword = await call(null, 'POST', '/api/auth/login', { loginId: 'admin', password: 'nope' })
check(wrongPassword.status === 401, '틀린 비밀번호 → 401', `받은 것: ${wrongPassword.status}`)
check(
  wrongPassword.body?.code === 'invalid_credentials',
  '거절 사유가 코드로 온다',
  `받은 것: ${JSON.stringify(wrongPassword.body)}`,
)

const tokens = {}
for (const id of ACCOUNTS) tokens[id] = await login(id)
check(Object.keys(tokens).length === 3, '시드 계정 셋이 전부 로그인된다')

const me = await call(tokens.member, 'GET', '/api/me')
check(me.status === 200 && me.body?.user?.role === 'member', '팀원 토큰의 역할이 member 다')

const badToken = await call('made-up-token', 'GET', '/api/me')
check(badToken.status === 401, '지어낸 토큰 → 401', `받은 것: ${badToken.status}`)

/* ── ② 개인 문서는 남에게 안 보이고 AI 근거로 새지 않는다 ─────────────── */

console.log('\n② 개인 문서')

const stamp = Date.now()
const memberId = me.body?.user?.id
const leadId = (await call(tokens.lead, 'GET', '/api/me')).body?.user?.id

const inboxOf = async (who) => {
  const r = await call(tokens[who], 'GET', '/api/inbox')
  return Array.isArray(r.body) ? r.body : []
}
const auditOf = async (action, targetId) => {
  const r = await call(tokens.lead, 'GET', `/api/audit?action=${action}`)
  return (Array.isArray(r.body) ? r.body : []).filter((e) => e.targetId === targetId)
}

/*
 * AI 가 읽는 범위(`docScopeWhere` — 이 에픽 + 전체 공통의 팀 문서)를 밖에서 보는 창.
 * «이 에픽의 문서»(`GET /api/epics/:id/docs`)가 같은 조건 한 벌을 쓴다 — 여기 없으면 AI 맥락에도 없다.
 * 에픽 이름에는 `stamp` 를 넣지 않는다 — 아래 «검색에 안 나온다» 단언이 응답에서 `stamp` 를 찾는다.
 */
const scopeEpic = await call(tokens.lead, 'POST', '/api/epics', { title: `문서 범위 ${Math.random().toString(36).slice(2, 8)}` })
check(!!scopeEpic.body?.id, 'AI 범위를 볼 에픽을 만든다', `받은 것: ${scopeEpic.status} ${scopeEpic.text?.slice(0, 120)}`)
const inAiScope = async (id) => {
  const r = await call(tokens.member, 'GET', `/api/epics/${scopeEpic.body?.id}/docs`)
  return Array.isArray(r.body) && r.body.some((d) => d.id === id)
}

const draft = await call(tokens.member, 'POST', '/api/docs', {
  title: `E2E 개인 문서 ${stamp}`,
  content: `비밀표식-${stamp}`,
})
check(draft.status === 201 || draft.status === 200, '개인 문서를 만든다', `받은 것: ${draft.status}`)
check(
  draft.body?.state === 'personal' && draft.body?.currentSnapshotId === null,
  '올릴 때 고르지 않으면 **개인 문서**다 — 게시본이 없다',
  `받은 것: ${JSON.stringify(draft.body)?.slice(0, 200)}`,
)
const docId = draft.body?.id

const badState = await call(tokens.member, 'POST', '/api/docs', { title: `E2E 없는 자리 ${stamp}`, content: 'x', state: 'review' })
check(
  badState.status === 422 && badState.body?.detail === '개인 문서와 팀 문서 중에서 고르세요.',
  '자리는 개인 문서 · 팀 문서 둘뿐이다 — «검토 중» 으로는 못 올린다 (422)',
  `받은 것: ${badState.status} ${badState.text?.slice(0, 160)}`,
)

if (docId) {
  const asLead = await call(tokens.lead, 'GET', `/api/docs/${docId}`)
  check(
    asLead.status === 403 || asLead.status === 404,
    '개인 문서는 **남이 못 본다**',
    `받은 것: ${asLead.status}`,
  )

  const leadSearch = await call(tokens.lead, 'GET', `/api/search?q=${encodeURIComponent(`E2E 개인 문서 ${stamp}`)}`)
  const leaked = JSON.stringify(leadSearch.body ?? {}).includes(String(stamp))
  check(!leaked, '남의 개인 문서는 검색 결과에 **안 나온다**')

  // 목록도 같다 — 상세와 검색만 막고 목록이 전부를 내려주던 때가 있었다.
  const leadList = await call(tokens.lead, 'GET', '/api/docs')
  check(
    leadList.status === 200 && !JSON.stringify(leadList.body ?? []).includes(String(stamp)),
    '남의 개인 문서는 목록에도 **안 나온다**',
    `받은 것: ${leadList.status}`,
  )
  const myList = await call(tokens.member, 'GET', '/api/docs')
  check((myList.body ?? []).some?.((d) => d.id === docId), '내 개인 문서는 내 목록에 나온다')

  const mySearch = await call(tokens.member, 'GET', `/api/search?q=${encodeURIComponent(`E2E 개인 문서 ${stamp}`)}`)
  check(
    JSON.stringify(mySearch.body ?? {}).includes(String(stamp)),
    '내 개인 문서는 내 검색에 나온다',
  )

  // 쓴 사람의 눈으로 물어도 없다 — 범위는 «누가 보나» 가 아니라 «팀에 나갔나» 로 정한다.
  check(!(await inAiScope(docId)), '개인 문서는 **AI 가 읽는 범위에 들지 않는다** — 쓴 사람에게도')
}

/* ── ③ 팀 문서로 올리면 그 자리에서 팀에 나간다 — 승인 절차는 없다 ──── */

console.log('\n③ 팀 문서로 올리기')

if (docId) {
  const countOf = async () => (await call(tokens.member, 'GET', '/api/home')).body?.teamDocs?.count
  const countBefore = await countOf()

  const up = await call(tokens.member, 'PATCH', `/api/docs/${docId}`, { state: 'team', version: draft.body?.version })
  check(
    up.status === 200 && up.body?.state === 'team' && !!up.body?.currentSnapshotId,
    '작성자가 개인 문서를 팀 문서로 올린다 — 응답에 게시본 id 가 온다',
    `받은 것: ${up.status} ${up.text?.slice(0, 160)}`,
  )

  const asLead = await call(tokens.lead, 'GET', `/api/docs/${docId}`)
  check(
    asLead.status === 200 && asLead.body?.state === 'team',
    '팀 문서는 올리는 순간 **남에게 보인다** — 기다리는 사람이 없다',
    `받은 것: ${asLead.status} ${asLead.body?.state}`,
  )
  check(
    String(asLead.body?.approvedBody ?? '').includes(`비밀표식-${stamp}`) && asLead.body?.currentSnapshotId === up.body?.currentSnapshotId,
    '그 자리에서 **게시본이 선다** — AI 가 읽는 판이 올린 본문 그대로다',
    `받은 것: ${JSON.stringify(asLead.body?.approvedBody)?.slice(0, 120)}`,
  )

  const leadSearch = await call(tokens.lead, 'GET', `/api/search?q=${encodeURIComponent(`E2E 개인 문서 ${stamp}`)}`)
  check(JSON.stringify(leadSearch.body ?? {}).includes(String(stamp)), '팀 문서는 남의 **검색에 나온다**')
  const leadList = await call(tokens.lead, 'GET', '/api/docs')
  check(
    (leadList.body ?? []).some?.((d) => d.id === docId && d.state === 'team' && d.currentSnapshotId === up.body?.currentSnapshotId),
    '팀 문서는 남의 목록에도 나온다',
  )
  check(await inAiScope(docId), '팀 문서는 곧바로 **AI 가 읽는 범위에 든다**')
  const countAfter = await countOf()
  check(
    typeof countBefore === 'number' && countAfter > countBefore,
    '홈의 팀 문서 수가 는다',
    `전 ${countBefore} → 후 ${countAfter}`,
  )

  // 예전에는 여기서 팀장·관리자의 「나를 기다리는 것」에 승인 요청이 섰다. 이제 줄이 생기지 않는다.
  check(
    !(await inboxOf('lead')).some((i) => i.refId === docId) && !(await inboxOf('admin')).some((i) => i.refId === docId),
    '팀장·관리자의 「나를 기다리는 것」에 **승인 요청 줄이 생기지 않는다**',
  )

  const hist = await call(tokens.lead, 'GET', `/api/docs/${docId}/history`)
  check(
    Array.isArray(hist.body) && hist.body.length === 1 && hist.body[0].kind === 'published'
      && hist.body[0].actorId === memberId && hist.body[0].snapshotId === up.body?.currentSnapshotId,
    '이력에 «팀에 나간 판» 한 줄이 올린 사람 이름으로 선다 (kind: published)',
    `받은 것: ${hist.status} ${JSON.stringify(hist.body)?.slice(0, 240)}`,
  )

  const rows = await auditOf('doc.published', docId)
  check(
    rows.length === 1 && rows[0].actorId === memberId && rows[0].actorKind === 'human',
    '감사 기록에 「팀 문서로 올림」 **한 줄**이 올린 사람 이름으로 남는다 (doc.published)',
    `받은 것: ${JSON.stringify(rows).slice(0, 240)}`,
  )
  check(
    rows[0]?.detail?.title === `E2E 개인 문서 ${stamp}` && rows[0]?.detail?.snapshotId === up.body?.currentSnapshotId,
    '팀 문서의 감사 기록은 **제목과 게시본 id 를 남긴다**',
    JSON.stringify(rows[0]?.detail ?? null),
  )
  const oldActions = []
  for (const action of ['doc.review_requested', 'doc.approved', 'doc.rejected', 'doc.review_withdrawn', 'doc.revision_discarded']) {
    if ((await auditOf(action, docId)).length > 0) oldActions.push(action)
  }
  check(oldActions.length === 0, '승인 절차의 행위(검토 요청 · 승인 · 반려 …)는 더 이상 적히지 않는다', oldActions.join(' · '))

  // 없어진 라우트 — 팀장 토큰으로 불러도(예전에는 승인하던 사람) 받는 곳이 없다.
  const alive = []
  for (const [method, path, body] of [
    ['POST', `/api/docs/${docId}/promote`, undefined],
    ['POST', `/api/docs/${docId}/approve`, undefined],
    ['POST', `/api/docs/${docId}/reject`, { reason: 'E2E — 없는 라우트' }],
    ['POST', `/api/docs/${docId}/withdraw`, undefined],
    ['GET', `/api/docs/${docId}/diff`, undefined],
    ['DELETE', `/api/docs/${docId}/revision`, undefined],
    // 스냅샷 목록도 없다 — 팀에 나간 판은 이력(`/history`)의 줄이 snapshotId 로 말한다.
    ['GET', `/api/docs/${docId}/snapshots`, undefined],
  ]) {
    const r = await call(tokens.lead, method, path, body)
    if (r.status !== 404) alive.push(`${method} ${path.replace(docId, ':id')} → ${r.status}`)
  }
  check(alive.length === 0, '승인 절차의 라우트는 없다 — 올리기 요청 · 승인 · 반려 · 요청 취소 · 대조 · 수정본 버리기 · 스냅샷 목록 모두 404', alive.join(' · '))
  const untouched = await call(tokens.lead, 'GET', `/api/docs/${docId}`)
  check(
    untouched.body?.state === 'team' && untouched.body?.currentSnapshotId === up.body?.currentSnapshotId && untouched.body?.version === up.body?.version,
    '없는 라우트를 불러도 문서는 그대로다',
    `받은 것: ${untouched.body?.state} v${untouched.body?.version}`,
  )
}

/* ── ③-2 팀 문서를 고치면 게시본이 바뀐다 · 자리는 작성자만 바꾼다 ──── */

console.log('\n③-2 팀 문서 고치기 · 자리 바꾸기')

if (docId) {
  const teamTitle = `E2E 팀 문서 ${stamp}`
  const cur = await call(tokens.member, 'GET', `/api/docs/${docId}`)

  const edited = await call(tokens.member, 'PATCH', `/api/docs/${docId}`, {
    content: `${cur.body?.body ?? ''}\n\n개정-${stamp}`,
    version: cur.body?.version,
  })
  check(
    edited.status === 200 && edited.body?.state === 'team' && !!edited.body?.currentSnapshotId
      && edited.body.currentSnapshotId !== cur.body?.currentSnapshotId,
    '팀 문서의 본문을 고치면 **게시본이 새로 선다**',
    `받은 것: ${edited.status} ${edited.text?.slice(0, 160)}`,
  )
  const seen = await call(tokens.lead, 'GET', `/api/docs/${docId}`)
  check(
    String(seen.body?.approvedBody ?? '').includes(`개정-${stamp}`) && seen.body?.currentSnapshotId === edited.body?.currentSnapshotId,
    '고친 본문은 저장하는 순간 팀에 나간다 — 검토를 기다리는 수정본이 없다',
    `받은 것: ${JSON.stringify(seen.body?.approvedBody)?.slice(0, 160)}`,
  )

  const retitled = await call(tokens.member, 'PATCH', `/api/docs/${docId}`, { title: teamTitle, version: edited.body?.version })
  check(
    retitled.status === 200 && retitled.body?.title === teamTitle && retitled.body?.currentSnapshotId === edited.body?.currentSnapshotId,
    '본문이 그대로면(제목만 고치면) 게시본도 그대로다',
    `받은 것: ${retitled.status} ${retitled.text?.slice(0, 160)}`,
  )

  // 팀 문서는 팀이 고친다 — 작성자가 아니어도 본문을 고칠 수 있다.
  const byLead = await call(tokens.lead, 'PATCH', `/api/docs/${docId}`, {
    content: `${seen.body?.body ?? ''}\n\n팀장이 보탬-${stamp}`,
    version: retitled.body?.version,
  })
  check(
    byLead.status === 200 && !!byLead.body?.currentSnapshotId && byLead.body.currentSnapshotId !== edited.body?.currentSnapshotId,
    '팀 문서는 **작성자가 아니어도** 고친다 — 그것도 새 게시본이다',
    `받은 것: ${byLead.status} ${byLead.text?.slice(0, 160)}`,
  )

  const stale = await call(tokens.member, 'PATCH', `/api/docs/${docId}`, { content: '낡은 판으로 덮어쓰기', version: cur.body?.version })
  check(
    stale.status === 422 && stale.body?.code === 'conflict',
    '낡은 version 으로는 못 고친다 (422 conflict) — 남이 고친 것을 덮지 않는다',
    `받은 것: ${stale.status} ${stale.text?.slice(0, 160)}`,
  )

  const hist = await call(tokens.lead, 'GET', `/api/docs/${docId}/history`)
  check(
    Array.isArray(hist.body) && hist.body.length === 3 && hist.body.every((h) => h.kind === 'published')
      && hist.body[0].snapshotId === byLead.body?.currentSnapshotId && hist.body[0].actorId === leadId,
    '이력은 **본문을 저장할 때마다 한 줄**이다 — 올림 · 고침 · 팀장이 고침 (최근 것이 위)',
    `받은 것: ${JSON.stringify(hist.body)?.slice(0, 300)}`,
  )
  const updated = await auditOf('doc.updated', docId)
  check(
    updated.some((e) => e.actorId === leadId && e.actorKind === 'human' && e.detail?.title === teamTitle
      && e.detail?.snapshotId === byLead.body?.currentSnapshotId && e.detail?.previousSnapshotId === edited.body?.currentSnapshotId),
    '팀 문서를 고친 기록이 남는다 (doc.updated — 누가 · 제목 · 새 게시본 · 앞 게시본)',
    `받은 것: ${JSON.stringify(updated.map((e) => e.detail)).slice(0, 300)}`,
  )

  // 자리 바꾸기(개인 ↔ 팀)는 작성자만 한다 — 남이 내 문서를 팀에서 내릴 수 없다.
  const v = byLead.body?.version
  const notAuthor = await call(tokens.lead, 'PATCH', `/api/docs/${docId}`, { state: 'personal', version: v })
  check(
    notAuthor.status === 403 && notAuthor.body?.detail === '작성자만 개인 문서와 팀 문서를 바꿀 수 있습니다.',
    '작성자가 아니면(팀장이라도) **자리를 바꾸지 못한다** (403)',
    `받은 것: ${notAuthor.status} ${notAuthor.text?.slice(0, 160)}`,
  )
  const noSuchState = await call(tokens.member, 'PATCH', `/api/docs/${docId}`, { state: 'review', version: v })
  check(
    noSuchState.status === 422 && noSuchState.body?.detail === '개인 문서와 팀 문서 중에서 고르세요.',
    '작성자도 «검토 중» 으로는 못 돌린다 (422)',
    `받은 것: ${noSuchState.status} ${noSuchState.text?.slice(0, 160)}`,
  )
  const still = await call(tokens.lead, 'GET', `/api/docs/${docId}`)
  check(
    still.body?.state === 'team' && still.body?.version === v && still.body?.currentSnapshotId === byLead.body?.currentSnapshotId,
    '거절된 자리 바꾸기 뒤에도 팀 문서 그대로다',
    `받은 것: ${still.body?.state} v${still.body?.version}`,
  )

  const down = await call(tokens.member, 'PATCH', `/api/docs/${docId}`, { state: 'personal', version: v })
  check(
    down.status === 200 && down.body?.state === 'personal' && down.body?.currentSnapshotId === null,
    '작성자가 개인 문서로 돌린다 — 게시본을 가리키지 않는다 (currentSnapshotId: null)',
    `받은 것: ${down.status} ${down.text?.slice(0, 160)}`,
  )
  const gone = await call(tokens.lead, 'GET', `/api/docs/${docId}`)
  check(gone.status === 404, '개인으로 돌리면 **남에게 다시 안 보인다** (404)', `받은 것: ${gone.status}`)
  const searchAfter = await call(tokens.lead, 'GET', `/api/search?q=${encodeURIComponent(teamTitle)}`)
  check(!JSON.stringify(searchAfter.body ?? {}).includes(docId), '남의 검색에서도 빠진다')
  check(!(await inAiScope(docId)), 'AI 가 읽는 범위에서도 빠진다')
  const mine = await call(tokens.member, 'GET', `/api/docs/${docId}`)
  check(
    mine.status === 200 && String(mine.body?.body ?? '').includes(`팀장이 보탬-${stamp}`) && mine.body?.approvedBody === null,
    '내 글은 그대로 남는다 — 본문은 있고, AI 가 읽는 판은 없다',
    `받은 것: ${mine.status} ${JSON.stringify(mine.body?.approvedBody)?.slice(0, 80)}`,
  )
  const unpublished = await auditOf('doc.unpublished', docId)
  check(
    unpublished.length === 1 && unpublished[0].actorId === memberId && unpublished[0].detail?.title === teamTitle,
    '팀에서 내린 기록은 **제목을 남긴다** — 내리기 전에는 팀 문서였다 (doc.unpublished)',
    `받은 것: ${JSON.stringify(unpublished).slice(0, 240)}`,
  )
}

/* ── ③-3 파일로 올리면 그 파일이 문서다 · 삭제 권한 ───────────────── */

console.log('\n③-3 파일로 올리기 · 삭제 권한')

{
  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64')
  const fileTitle = `E2E 파일 문서 ${stamp}`
  const fileName = `${fileTitle}.md`
  const fileText = `# 개요\n파일로 올린 문서다. 파일표식-${stamp}\n\n# 절차\n파일이 곧 문서다.\n`

  // 제목도 본문도 안 준다 — 둘 다 파일에서 온다.
  const up = await call(tokens.member, 'POST', '/api/docs', {
    state: 'team',
    file: { filename: fileName, mimeType: 'text/markdown', contentBase64: b64(fileText) },
  })
  const fid = up.body?.id
  check(
    (up.status === 200 || up.status === 201) && up.body?.title === fileTitle && up.body?.state === 'team' && !!up.body?.currentSnapshotId,
    '파일을 팀 문서로 올린다 — 제목을 비우면 **파일 이름**(확장자 뗌)이 제목이고, 그 자리에서 게시본이 선다',
    `받은 것: ${up.status} ${up.text?.slice(0, 200)}`,
  )
  check(
    up.body?.file?.filename === fileName && up.body?.file?.readable === true && up.body?.file?.partial === false,
    '파일에서 글을 다 꺼냈는지 응답이 말한다 (file.readable · file.partial)',
    JSON.stringify(up.body?.file ?? null),
  )

  if (fid) {
    const detail = await call(tokens.lead, 'GET', `/api/docs/${fid}`)
    check(
      detail.status === 200 && detail.body?.body === fileText && detail.body?.approvedBody === fileText,
      '본문은 파일에서 꺼낸 글 **통째로**이고, 그대로 게시본이다',
      `받은 것: ${detail.status} ${JSON.stringify(detail.body?.body)?.slice(0, 160)}`,
    )
    check(
      !!detail.body?.file?.id && detail.body?.file?.filename === fileName,
      '상세의 file 에 그 파일이 선다',
      JSON.stringify(detail.body?.file ?? null),
    )
    const created = await auditOf('doc.created', fid)
    check(
      created.length === 1 && created[0].actorKind === 'human' && created[0].actorId === memberId
        && created[0].detail?.title === fileTitle && created[0].detail?.file === fileName,
      '화면에서 올린 팀 문서는 감사 기록에 남는다 (doc.created — 제목 · 파일 이름)',
      `받은 것: ${JSON.stringify(created).slice(0, 240)}`,
    )

    // 문서 자체인 파일과 딸린 파일은 다른 자리에 선다 — 같은 파일이 두 번 보이지 않게.
    const none = await call(tokens.member, 'GET', `/api/docs/${fid}/attachments`)
    check(
      none.status === 200 && Array.isArray(none.body) && none.body.length === 0,
      '문서 자체인 파일은 «딸린 파일» 목록에 **안 나온다**',
      `받은 것: ${none.status} ${JSON.stringify(none.body)?.slice(0, 160)}`,
    )
    const extra = await call(tokens.member, 'POST', `/api/docs/${fid}/attachments`, {
      filename: `딸린 자료 ${stamp}.txt`, mimeType: 'text/plain', contentBase64: b64(`딸린 자료 ${stamp}`),
    })
    const withExtra = await call(tokens.member, 'GET', `/api/docs/${fid}/attachments`)
    check(
      (extra.status === 200 || extra.status === 201) && Array.isArray(withExtra.body) && withExtra.body.length === 1
        && withExtra.body[0].id === extra.body?.id && withExtra.body[0].id !== detail.body?.file?.id,
      '딸린 파일은 따로 붙이고, 목록에는 그것만 나온다',
      `받은 것: ${extra.status} ${JSON.stringify(withExtra.body)?.slice(0, 200)}`,
    )

    // 파일 바꾸기 — 파일로 올린 문서의 새 판
    const nextName = `E2E 새 판 ${stamp}.md`
    const nextText = `# 개요\n바꿔 올린 판이다. 새판표식-${stamp}\n`
    const swapped = await call(tokens.member, 'POST', `/api/docs/${fid}/file`, {
      filename: nextName, mimeType: 'text/markdown', contentBase64: b64(nextText), version: detail.body?.version,
    })
    check(
      (swapped.status === 200 || swapped.status === 201) && swapped.body?.version === (detail.body?.version ?? 0) + 1
        && swapped.body?.file?.filename === nextName && swapped.body?.file?.readable === true,
      '파일을 바꿔 올린다 → { id, version, file }',
      `받은 것: ${swapped.status} ${swapped.text?.slice(0, 200)}`,
    )
    const after = await call(tokens.lead, 'GET', `/api/docs/${fid}`)
    check(
      after.body?.body === nextText && after.body?.approvedBody === nextText && after.body?.file?.filename === nextName
        && !!after.body?.currentSnapshotId && after.body.currentSnapshotId !== detail.body?.currentSnapshotId,
      '파일을 바꾸면 본문 · 파일 · 게시본이 새 판으로 바뀐다',
      `받은 것: ${JSON.stringify({ body: after.body?.body, file: after.body?.file?.filename })?.slice(0, 200)}`,
    )
    check(after.body?.title === fileTitle, '제목은 그대로다 — 파일 이름을 따라 바뀌지 않는다', `받은 것: ${after.body?.title}`)
    const afterSwap = await call(tokens.member, 'GET', `/api/docs/${fid}/attachments`)
    check(
      Array.isArray(afterSwap.body) && afterSwap.body.length === 1 && afterSwap.body[0].id === extra.body?.id,
      '앞 파일은 딸린 파일로 남지 않는다 — 문서 한 장에 원본은 하나다',
      JSON.stringify(afterSwap.body)?.slice(0, 200),
    )
    const staleFile = await call(tokens.member, 'POST', `/api/docs/${fid}/file`, {
      filename: nextName, mimeType: 'text/markdown', contentBase64: b64('낡은 판'), version: detail.body?.version,
    })
    check(staleFile.status === 422 && staleFile.body?.code === 'conflict', '낡은 version 으로는 파일도 못 바꾼다 (422 conflict)', `받은 것: ${staleFile.status}`)
    const emptyFile = await call(tokens.member, 'POST', '/api/docs', { state: 'team', file: { filename: `빈 파일 ${stamp}.md`, contentBase64: '' } })
    check(
      emptyFile.status === 422 && emptyFile.body?.detail === '빈 파일은 올릴 수 없습니다.',
      '빈 파일은 문서가 되지 않는다 (422)',
      `받은 것: ${emptyFile.status} ${emptyFile.text?.slice(0, 160)}`,
    )

    // 삭제 — 작성자, 또는 팀 문서면 팀장·관리자
    const leadDoc = await call(tokens.lead, 'POST', '/api/docs', { title: `E2E 팀장 문서 ${stamp}`, content: `팀장이 쓴 팀 문서 ${stamp}`, state: 'team' })
    check(
      (leadDoc.status === 200 || leadDoc.status === 201) && leadDoc.body?.state === 'team' && !!leadDoc.body?.currentSnapshotId,
      '글로 쓴 문서도 올릴 때 팀 문서를 고르면 그 자리에서 게시본이 선다',
      `받은 것: ${leadDoc.status} ${leadDoc.text?.slice(0, 160)}`,
    )
    const byMember = await call(tokens.member, 'DELETE', `/api/docs/${leadDoc.body?.id}`)
    check(
      byMember.status === 403 && byMember.body?.detail === '작성자만 삭제할 수 있습니다.',
      '팀원은 남이 쓴 팀 문서를 **못 지운다** (403)',
      `받은 것: ${byMember.status} ${byMember.text?.slice(0, 160)}`,
    )
    check((await call(tokens.member, 'GET', `/api/docs/${leadDoc.body?.id}`)).status === 200, '거절된 문서는 그대로 있다')
    const byAuthor = await call(tokens.lead, 'DELETE', `/api/docs/${leadDoc.body?.id}`)
    check(byAuthor.status === 200 && byAuthor.body?.id === leadDoc.body?.id, '작성자는 제 문서를 지운다', `받은 것: ${byAuthor.status}`)

    const byLead = await call(tokens.lead, 'DELETE', `/api/docs/${fid}`)
    check(byLead.status === 200, '팀 문서는 **팀장도 지운다** — 작성자가 아니어도', `받은 것: ${byLead.status} ${byLead.text?.slice(0, 160)}`)
    check((await call(tokens.member, 'GET', `/api/docs/${fid}`)).status === 404, '지운 문서는 작성자에게도 없다 (404)')
    const deleted = await auditOf('doc.deleted', fid)
    check(
      deleted.length === 1 && deleted[0].actorId === leadId && deleted[0].detail?.title === fileTitle,
      '팀 문서를 지운 기록은 **누가 · 무엇을**(제목) 남긴다 (doc.deleted)',
      `받은 것: ${JSON.stringify(deleted).slice(0, 240)}`,
    )
  }

  // 개인 문서 — ③-2 에서 개인으로 돌려 둔 그 문서다. 남에게는 없는 문서라 팀장도 지우지 못한다.
  if (docId) {
    const byLead = await call(tokens.lead, 'DELETE', `/api/docs/${docId}`)
    check(byLead.status === 404, '남의 개인 문서는 팀장도 못 지운다 — 없는 것이다 (404)', `받은 것: ${byLead.status}`)
    const byOwner = await call(tokens.member, 'DELETE', `/api/docs/${docId}`)
    check(byOwner.status === 200, '작성자는 제 개인 문서를 지운다', `받은 것: ${byOwner.status} ${byOwner.text?.slice(0, 160)}`)
    const rows = await auditOf('doc.deleted', docId)
    check(
      rows.length === 1 && rows[0].actorId === memberId && !JSON.stringify(rows[0].detail ?? {}).includes(String(stamp)),
      '개인 문서의 감사 기록에는 **제목이 없다** — 문서 id 만',
      JSON.stringify(rows[0]?.detail ?? null),
    )
  }
}

/* ── ④ 첨부 — 올린 것이 그대로 내려온다 ─────────────────────────────── */

console.log('\n④ 첨부')

// **재료를 스스로 만든다.** 예전에는 이미 있는 이슈를 하나 집어 왔는데, 시드는 이슈를
// 0개 만든다 — 깨끗한 DB 에서는 이 절이 통째로 「이슈가 없습니다」로 끝났다.
// 남이 남긴 데이터에 기대는 검사는 처음 돌리는 사람에게만 빨갛게 보인다.
const issues = await call(tokens.member, 'GET', '/api/issues?limit=1')
let anyIssue = (issues.body?.items ?? issues.body ?? [])[0]

if (!anyIssue?.id) {
  const made = await call(tokens.member, 'POST', '/api/issues', {
    type: 'task',
    title: `E2E 첨부용 이슈 ${stamp}`,
  })
  check(made.status === 200 || made.status === 201, '첨부를 붙일 이슈를 만든다', `받은 것: ${made.status} ${made.text?.slice(0, 120)}`)
  anyIssue = made.body
}

if (anyIssue?.id) {
  // 1×1 투명 PNG. 내용을 아는 바이트라 왕복이 어긋나면 바로 보인다.
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  const up = await call(tokens.member, 'POST', `/api/issues/${anyIssue.id}/attachments`, {
    filename: `e2e-${stamp}.png`,
    mimeType: 'image/png',
    contentBase64: png,
  })
  check(up.status === 200 || up.status === 201, '그림을 올린다', `받은 것: ${up.status} ${up.text?.slice(0, 120)}`)

  const attachmentId = up.body?.id
  if (attachmentId) {
    const down = await call(tokens.member, 'GET', `/api/attachments/${attachmentId}`)
    check(down.status === 200, '올린 그림이 내려온다', `받은 것: ${down.status}`)

    /**
     * 요약 — **붙이면 읽기 시작한다.**
     *
     * 올리기 응답이 「읽는 중」이어야 화면이 빈 칸 대신 상태를 보여 준다. 요약 자체는
     * 뒤에서 만들어지므로 여기서 내용을 단언하지 않는다 — 스텁 모델이 무엇을 답하든
     * 상태가 네 값 중 하나로 **끝나는 것**이 이 검사의 대상이다.
     */
    check(up.body?.summaryState === 'pending', '첨부를 붙이면 읽기 시작한다', `받은 것: ${up.body?.summaryState}`)

    const listed = await call(tokens.member, 'GET', `/api/issues/${anyIssue.id}/attachments`)
    const mine = (listed.body ?? []).find((a) => a.id === attachmentId)
    check(mine && 'summaryState' in mine, '첨부 목록이 요약 상태를 함께 준다', `받은 것: ${JSON.stringify(mine)?.slice(0, 120)}`)

    const again = await call(tokens.member, 'POST', `/api/attachments/${attachmentId}/digest`, {})
    const states = ['ready', 'unsupported', 'failed', 'pending']
    check(
      again.status === 200 || again.status === 201,
      '다시 읽기를 누를 수 있다',
      `받은 것: ${again.status} ${again.text?.slice(0, 120)}`,
    )
    check(
      states.includes(again.body?.summaryState),
      '다시 읽으면 상태가 정해진다 (요약이든 사유든)',
      `받은 것: ${again.body?.summaryState}`,
    )
  }

  const empty = await call(tokens.member, 'POST', `/api/issues/${anyIssue.id}/attachments`, {
    filename: 'empty.png',
    mimeType: 'image/png',
    contentBase64: '',
  })
  check(empty.status === 422 || empty.status === 400, '빈 파일은 거절된다', `받은 것: ${empty.status}`)
} else {
  check(false, '첨부를 붙일 이슈가 없습니다 — 시드가 이슈를 만들지 않았습니까?')
}

/* ── ⑤ 이벤트 스트림 ────────────────────────────────────────────────── */

console.log('\n⑤ 이벤트 스트림')

{
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 4_000)
  try {
    const res = await fetch(`${process.env.WAGGLE_E2E_API ?? 'http://localhost:53000'}/api/stream`, {
      headers: { authorization: `Bearer ${tokens.member}`, accept: 'text/event-stream' },
      signal: controller.signal,
    })
    check(res.ok, '스트림에 붙는다', `받은 것: ${res.status}`)
    check(
      (res.headers.get('content-type') ?? '').includes('text/event-stream'),
      '스트림이 event-stream 으로 온다',
      `받은 것: ${res.headers.get('content-type')}`,
    )
    void res.body?.cancel()
  } catch (e) {
    check(false, '스트림에 붙는다', String(e instanceof Error ? e.message : e))
  } finally {
    clearTimeout(timer)
  }

  const noAuth = await call(null, 'GET', '/api/stream')
  check(noAuth.status === 401, '토큰 없이는 스트림도 못 붙는다', `받은 것: ${noAuth.status}`)
}

/* ── ⑥ 기록은 고칠 수 없다 ──────────────────────────────────────────── */

console.log('\n⑥ 기록')

{
  // 감사 기록을 고치거나 지우는 **컨트롤이 API 에 없어야** 한다.
  // (DB 권한까지 재려면 소유자 연결이 필요해 여기서는 표면만 본다.)
  const del = await call(tokens.admin, 'DELETE', '/api/audit/1')
  check(del.status === 404 || del.status === 405, '감사 기록을 지우는 길이 없다', `받은 것: ${del.status}`)
}

/* ── ⑦ 스킬 묶음과 바깥 도구 ────────────────────────────────────────── */

console.log('\n⑦ 스킬·바깥 도구')

{
  // 함께 실려 오는 스킬은 **본문과 딸린 파일까지** 있어야 한다. 단계 칸만 옮기면
  // 밖에서 온 스킬은 이름만 남는다(실제로 그랬다).
  const skills = (await call(tokens.member, 'GET', '/api/skills')).body
  const bmad = Array.isArray(skills) ? skills.filter((s) => String(s.origin ?? '').startsWith('bmad/')) : []
  check(bmad.length > 0, '함께 실려 오는 BMAD 스킬이 있다', `받은 것: ${bmad.length}`)

  if (bmad.length > 0) {
    const full = (await call(tokens.member, 'GET', `/api/skills/${bmad[0].id}`)).body
    check(String(full.currentBody ?? '').length > 200, '스킬 본문이 실려 있다', `받은 것: ${String(full.currentBody ?? '').length}자`)
    check(Array.isArray(full.files), '딸린 파일 목록이 온다')
    if (full.files?.length > 0) {
      const one = await call(tokens.member, 'GET', `/api/skills/${full.id}/file?path=${encodeURIComponent(full.files[0].path)}`)
      check(one.status === 200 && typeof one.body.content === 'string', '딸린 파일 한 장을 읽는다', `받은 것: ${one.status}`)
    }
  }

  // 가져오기 — 미리 보기는 **아무것도 쓰지 않는다.**
  //
  // 이름에 난수를 단다. 스킬 이름은 자리마다 하나뿐이라, 고정 이름으로 두면 **두 번째
  // 실행부터 «이미 있습니다»** 가 되어 시험이 스스로를 막는다(프로젝트 키와 같은 이유).
  const tag = Math.random().toString(36).slice(2, 8)
  const files = [
    { path: `pack/${tag}/SKILL.md`, content: `---\nname: e2e 스킬 ${tag}\ndescription: e2e 가 만든 것\n---\n본문` },
    { path: `pack/${tag}/steps/one.md`, content: '한 걸음' },
  ]
  const dry = await call(tokens.member, 'POST', '/api/skills/import', { files, source: 'e2e', dryRun: true })
  check(dry.status === 201 && dry.body.skills?.[0]?.action === 'create', '미리 보기가 무엇이 생길지 말한다', JSON.stringify(dry.body))
  const before = (await call(tokens.member, 'GET', '/api/skills')).body.length
  const real = await call(tokens.member, 'POST', '/api/skills/import', { files, source: 'e2e' })
  const after = (await call(tokens.member, 'GET', '/api/skills')).body.length
  check(real.status === 201 && after === before + 1, '가져오면 한 장이 는다', `${before} → ${after}`)
  const again = await call(tokens.member, 'POST', '/api/skills/import', { files, source: 'e2e' })
  check(again.body.skills?.[0]?.action === 'skip', '같은 것을 다시 가져오면 건너뛴다', JSON.stringify(again.body.skills))
  const escape = await call(tokens.member, 'POST', '/api/skills/import', { files: [{ path: '../밖.md', content: 'x' }] })
  check(escape.status === 400, '묶음 밖을 가리키는 경로는 거절한다', `받은 것: ${escape.status}`)
  // 시험이 만든 것은 시험이 치운다 — 다음 실행의 목록을 더럽히지 않는다.
  if (real.body.skills?.[0]?.id) await call(tokens.member, 'DELETE', `/api/skills/${real.body.skills[0].id}`)

  /*
   * 접근 통제 — **남의 개인 스킬은 없는 것이다.**
   *
   * 목록과 상세는 이 규칙을 지켰는데, 나중에 붙은 «검사»·«시험»·«지난 판» 세 길은
   * 사용자를 아예 받지 않아서 id 만 알면 열렸다. 지난 판은 판 행을 통째로 내줘서
   * 단계·프롬프트·본문·딸린 파일까지 새어 나갔다. 스킬 여는 길이 늘면 여기에 적는다.
   */
  const secret = await call(tokens.member, 'POST', '/api/skills', { name: `비밀 스킬 ${tag}`, descript: '남이 보면 안 된다' })
  if (secret.body?.id) {
    const sid = secret.body.id
    await call(tokens.member, 'POST', `/api/skills/${sid}/versions`, {
      steps: [{ title: '비밀 단계', inputs: {}, grounds: [{ kind: 'doc', refId: 'x' }], ask: '비밀 프롬프트', check: '비밀 검사' }],
      body: '남이 보면 안 되는 본문',
    })
    for (const [door, method, path] of [
      ['상세', 'GET', `/api/skills/${sid}`],
      ['딸린 파일', 'GET', `/api/skills/${sid}/file?path=SKILL.md`],
      ['검사', 'POST', `/api/skills/${sid}/validate`],
      ['시험', 'POST', `/api/skills/${sid}/test`],
      ['지난 판', 'GET', `/api/skills/${sid}/versions/1`],
    ]) {
      const r = await call(tokens.lead, method, path, method === 'POST' ? {} : undefined)
      check(r.status === 404, `남의 개인 스킬 «${door}» 은 없는 것이다 (404)`, `받은 것: ${r.status} ${r.status === 200 ? JSON.stringify(r.body).slice(0, 200) : ''}`)
    }
    // 주인은 제 스킬의 모든 길을 지난다 — 막는 것이 과해지지 않았는지 본다.
    const ownerDoors = await Promise.all([
      call(tokens.member, 'GET', `/api/skills/${sid}`),
      call(tokens.member, 'POST', `/api/skills/${sid}/validate`, {}),
      call(tokens.member, 'POST', `/api/skills/${sid}/test`, {}),
      call(tokens.member, 'GET', `/api/skills/${sid}/versions/1`),
    ])
    check(ownerDoors.every((r) => r.status < 300), '주인은 제 스킬을 전부 연다', ownerDoors.map((r) => r.status).join(' '))
    await call(tokens.member, 'DELETE', `/api/skills/${sid}`)
  }

  // 바깥 도구 — 자리마다 등록 권한이 다르다.
  const projectId = (await call(tokens.lead, 'GET', '/api/me')).body.projectId
  const mine = await call(tokens.member, 'POST', '/api/me/mcp-servers', {
    name: `e2e-${Math.random().toString(36).slice(2, 8)}`, transport: 'stdio', command: 'npx', args: ['-y', 'x'], env: { TOKEN: 'secret' },
  })
  check(mine.status === 201, '개인은 내 도구를 등록한다', `받은 것: ${mine.status}`)
  check(!JSON.stringify(mine.body).includes('secret'), '비밀 값은 돌려주지 않는다', JSON.stringify(mine.body))
  check(mine.body.envKeys?.includes('TOKEN'), '무엇이 설정됐는지는 이름으로 말한다', JSON.stringify(mine.body.envKeys))

  const byMember = await call(tokens.member, 'POST', `/api/projects/${projectId}/mcp-servers`, { name: 'x', transport: 'http', url: 'http://mcp.내부/x' })
  check(byMember.status === 403, '팀 공용 도구는 팀원이 등록하지 못한다', `받은 것: ${byMember.status}`)

  const stdioTeam = await call(tokens.lead, 'POST', `/api/projects/${projectId}/mcp-servers`, { name: 'local', transport: 'stdio', command: 'npx' })
  check(stdioTeam.status === 422, '팀 공용에 stdio 는 둘 수 없다', `받은 것: ${stdioTeam.status}`)

  const stolen = await call(tokens.lead, 'DELETE', `/api/mcp-servers/${mine.body.id}`)
  check(stolen.status === 404, '남의 개인 등록은 보이지도 않는다', `받은 것: ${stolen.status}`)
  await call(tokens.member, 'DELETE', `/api/mcp-servers/${mine.body.id}`)
}

/* ── ⑬ 첨부 펼치기 — 요약만 싣고, 모델이 말할 때만 원문을 싣는다 ─────── */

console.log('\n⑬ 첨부 펼치기')

{
  const epics = await call(tokens.member, 'GET', '/api/epics')
  let epic = (epics.body ?? [])[0]
  // **재료를 스스로 만든다** — 남이 남긴 에픽에 기대면 깨끗한 DB 에서 처음 돌리는 사람에게만 빨갛다.
  if (!epic?.id) epic = (await call(tokens.lead, 'POST', '/api/epics', { title: `첨부 펼치기 ${stamp}` })).body

  if (!epic?.id) {
    check(false, '문서 세션을 열 에픽을 만들지 못했습니다')
  } else {
    const session = await call(tokens.member, 'POST', '/api/doc-sessions', { epicId: epic.id, title: `첨부 펼치기 ${stamp}` })
    check(session.status === 200 || session.status === 201, '문서 세션을 연다', `받은 것: ${session.status}`)

    const csv = '월,매출,취소\n1,1001,3\n2,1002,1\n'
    const data = await call(tokens.member, 'POST', `/api/doc-sessions/${session.body.id}/data`, {
      filename: `표-${stamp}.csv`, mimeType: 'text/csv', contentBase64: Buffer.from(csv, 'utf8').toString('base64'),
    })
    check(data.status === 200 || data.status === 201, '데이터 파일을 올린다', `받은 것: ${data.status} ${data.text?.slice(0, 120)}`)
    check(data.body?.summaryState === 'pending', '올리면 읽기 시작한다', `받은 것: ${data.body?.summaryState}`)

    /**
     * `[[EXPAND:A1]]` — 스텁이 **첫 호출에만** 「펼치기: A1」로 답한다(규칙이 그때만 실린다).
     * 그러면 서버가 원문을 실어 한 번 더 부르고, 그 사실을 답 아래에 적어야 한다.
     */
    const turn = await call(tokens.member, 'POST', `/api/doc-sessions/${session.body.id}/turns`, {
      input: '올린 표를 정리해 줘 [[EXPAND:A1]]',
    })
    check(turn.status === 200 || turn.status === 201, '턴을 만든다', `받은 것: ${turn.status} ${turn.text?.slice(0, 120)}`)

    let state = 'running'
    let finished = null
    /**
     * 도는 동안 본 «쓰이는 중인 답» 중 펼치기 요청 모양인 것. 스텁은 답을 조각으로 흘리지만 금방 끝나서
     * 쓰이는 중인 답을 **못 볼 수도 있다** — 그래서 «보였다» 는 단언하지 않고 «펼치기 요청은 안 보였다» 만 본다.
     */
    let expandShown = null
    for (let i = 0; i < 40 && state === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 500))
      const got = await call(tokens.member, 'GET', `/api/doc-sessions/${session.body.id}`)
      finished = (got.body?.turns ?? []).find((x) => x.id === turn.body.turnId) ?? null
      state = finished?.state ?? 'running'
      if (typeof finished?.draft === 'string' && /^\s*펼치기\s*:/.test(finished.draft)) expandShown = finished.draft
    }
    check(state === 'done', '펼치기를 거친 턴이 끝난다', `받은 것: ${state}`)
    check(expandShown === null, '펼치기 요청은 쓰이는 중인 답으로 보이지 않는다', String(expandShown).slice(0, 80))
    // 쓰이는 중인 답 — 칸은 늘 있고, 턴이 끝나면 비어 있다(최종 답은 실행의 산출물이다).
    check(!!finished && 'draft' in finished, '턴에 «쓰이는 중인 답» 칸(draft)이 있다', JSON.stringify(Object.keys(finished ?? {})))
    check(finished?.draft === null, '끝난 턴의 draft 는 null 이다', `받은 것: ${JSON.stringify(finished?.draft)?.slice(0, 80)}`)

    const run = await call(tokens.member, 'GET', `/api/runs/${turn.body.runId}`)
    const artifact = (run.body?.artifacts ?? [])[0]
    const text = String(artifact?.payload?.text ?? '')
    // 답 아래의 «주석» — 사람이 「모델이 무엇을 봤나」를 알아야 답을 어디까지 믿을지 정한다.
    check(/펼쳐 읽었습니다/.test(text), '무엇을 펼쳐 읽었는지 답에 적는다', text.slice(-200))
    check(text.includes(`표-${stamp}.csv`), '펼친 파일 이름을 적는다', text.slice(-200))

    const grounds = (run.body?.artifacts ?? []).flatMap((a) => a.grounds ?? [])
    const mine = grounds.find((g) => g.kind === 'attachment')
    check(!!mine, '읽은 첨부가 근거로 남는다', JSON.stringify(grounds.map((g) => g.kind)))
    check(/원문도 함께 실렸습니다/.test(String(mine?.quote ?? '')), '펼친 뒤에는 근거가 «원문도 봤다» 로 바뀐다', String(mine?.quote ?? '').slice(0, 160))

    // 진행 판 — 팀 문서 말고도 이슈·첨부를 무엇을 실었는지 실행 단계로 남는다
    const labels = (run.body?.steps ?? []).map((x) => String(x.label))
    check(labels.some((l) => l.startsWith('이슈')), '이슈를 무엇을 실었는지 실행 단계에 남는다', JSON.stringify(labels))
    check(labels.some((l) => /^첨부 \d+건/.test(l)), '첨부를 무엇을 실었는지 실행 단계에 남는다', JSON.stringify(labels))

    // 산출물은 **만든 순서**다 — 답 다음에, 사람이 누른 격리 실행 결과가 누른 차례대로.
    // 순서를 정하지 않던 때는 DB 가 읽은 차례로 와서 격리 실행 결과가 답 위에 서곤 했다(4번 중 3번).
    // 한 번 맞는 것으로는 모자라 몇 번 다시 읽는다 — 그때그때 다른 순서가 바로 그 결함이었다.
    const sandboxed = []
    for (const n of [1, 2]) {
      const r = await call(tokens.member, 'POST', `/api/runs/${turn.body.runId}/sandbox`, { code: `print("order-${n}")` })
      sandboxed.push(r.status)
    }
    check(sandboxed.every((x) => x === 200 || x === 201), '격리 실행을 두 번 누른다', `받은 것: ${sandboxed.join(', ')}`)
    const shapes = []
    for (let i = 0; i < 3; i++) {
      const again = await call(tokens.member, 'GET', `/api/runs/${turn.body.runId}`)
      shapes.push(JSON.stringify((again.body?.artifacts ?? []).map((a) =>
        a.kind === 'sandbox_result' ? `sandbox:${String(a.payload?.stdout ?? '').trim()}` : a.kind)))
    }
    const expected = JSON.stringify(['note', 'sandbox:order-1', 'sandbox:order-2'])
    check(shapes.every((x) => x === expected), '산출물은 만든 순서다 — 답 · 격리 실행 1 · 격리 실행 2 (몇 번 읽어도 같다)', shapes.join(' / '))

    // 목록 — 어느 에픽의 세션인지 이름까지 온다(세션마다 에픽을 따로 묻지 않게)
    const list = await call(tokens.member, 'GET', '/api/doc-sessions')
    const row = (list.body ?? []).find?.((s) => s.id === session.body.id)
    check(row?.epicId === epic.id, '문서 세션 목록에 epicId 가 온다', JSON.stringify(row)?.slice(0, 200))
    check(typeof row?.epicTitle === 'string' && row.epicTitle === epic.title, '문서 세션 목록에 에픽 이름(epicTitle)이 온다', `받은 것: ${row?.epicTitle}`)

    // 이름 바꾸기 — 앞뒤 공백은 지우고, 빈 이름·너무 긴 이름·남의 세션은 막는다
    const renamed = await call(tokens.member, 'PATCH', `/api/doc-sessions/${session.body.id}`, { title: `  다시 지은 이름 ${stamp}  ` })
    check(renamed.status === 200 && renamed.body?.title === `다시 지은 이름 ${stamp}` && renamed.body?.id === session.body.id,
      '문서 세션 이름을 바꾼다 → { id, title } (앞뒤 공백 제거)', `받은 것: ${renamed.status} ${JSON.stringify(renamed.body)}`)
    const blank = await call(tokens.member, 'PATCH', `/api/doc-sessions/${session.body.id}`, { title: '   ' })
    check(blank.status === 400, '빈 이름은 400', `받은 것: ${blank.status}`)
    const tooLong = await call(tokens.member, 'PATCH', `/api/doc-sessions/${session.body.id}`, { title: 'ㄱ'.repeat(201) })
    check(tooLong.status === 400, '200자 넘는 이름은 400', `받은 것: ${tooLong.status}`)
    const byOther = await call(tokens.lead, 'PATCH', `/api/doc-sessions/${session.body.id}`, { title: '남이 바꾼 이름' })
    check(byOther.status === 403 || byOther.status === 404, '남의 문서 세션 이름은 못 바꾼다 (A-10)', `받은 것: ${byOther.status}`)
    // 닫힌 세션도 이름은 바꾼다 — 끝난 세션일수록 나중에 찾으려고 이름을 고친다.
    await call(tokens.member, 'POST', `/api/doc-sessions/${session.body.id}/close`)
    const closedRename = await call(tokens.member, 'PATCH', `/api/doc-sessions/${session.body.id}`, { title: `닫은 뒤 이름 ${stamp}` })
    check(closedRename.status === 200 && closedRename.body?.title === `닫은 뒤 이름 ${stamp}`, '닫힌 문서 세션도 이름은 바꾼다', `받은 것: ${closedRename.status}`)
  }
}

/* ── ⑭ 팀 문서 — 올릴 때 색인 · 본문으로 찾기 · 맞는 것만 싣기 ────────── */

console.log('\n⑭ 팀 문서 색인 · 검색 · 맥락 선별')

{
  const tag = Math.random().toString(36).slice(2, 7)
  const epicA = await call(tokens.lead, 'POST', '/api/epics', { title: `문서 선별 A ${tag}` })
  const epicB = await call(tokens.lead, 'POST', '/api/epics', { title: `문서 선별 B ${tag}` })
  check(!!epicA.body?.id && !!epicB.body?.id, '에픽 둘을 만든다', `받은 것: ${epicA.status} ${epicB.status}`)

  /** 팀원이 올린 팀 문서 — 올리는 순간 게시본이 서고 색인이 걸린다(승인을 기다리지 않는다). */
  const teamDoc = async (title, epicId, content) => {
    const d = await call(tokens.member, 'POST', '/api/docs', { title, epicId, content, state: 'team' })
    check(
      (d.status === 200 || d.status === 201) && d.body?.state === 'team' && !!d.body?.currentSnapshotId,
      `«${title}» 를 팀 문서로 올린다`,
      `받은 것: ${d.status} ${d.text?.slice(0, 120)}`,
    )
    return d.body?.id
  }
  const deployA = await teamDoc(`배포 절차 ${tag}`, epicA.body.id, `# 개요\n스테이징 배포를 다룬다.\n\n# 롤백 기준\n오류율이 넘으면 되돌린다. 고유표식${tag}`)
  const minutesA = await teamDoc(`주간 회의록 ${tag}`, epicA.body.id, `# 참석자\n모두\n\n# 정한 것\n다음 주에 다시 본다.`)
  const deployB = await teamDoc(`다른 에픽 배포 ${tag}`, epicB.body.id, `# 개요\n다른 에픽의 문서다.`)
  // 같은 에픽의 **개인 문서** — 요청과 딱 맞는 말을 담고 있어도 AI 맥락에 실리면 안 된다.
  const privateA = (await call(tokens.member, 'POST', '/api/docs', {
    title: `개인 메모 ${tag}`, epicId: epicA.body.id, content: `# 롤백 기준\n아직 내 생각이다. 개인표식${tag}`,
  })).body?.id
  check(!!privateA, '같은 에픽에 개인 문서를 하나 둔다')

  // ① 팀 문서로 올리면 뒤에서 한 번 읽어 요약·핵심어를 적는다
  let digest = null
  for (let i = 0; i < 30; i++) {
    digest = (await call(tokens.member, 'GET', `/api/docs/${deployA}`)).body?.digest
    if (digest?.state === 'ready') break
    await new Promise((r) => setTimeout(r, 300))
  }
  check(digest?.state === 'ready', '팀 문서로 올리면 요약·핵심어가 적힌다', JSON.stringify(digest))
  check(String(digest?.keywords ?? '').includes('롤백'), '절 제목의 말이 핵심어에 든다(모델이 빠뜨려도)', String(digest?.keywords))
  const redo = await call(tokens.member, 'POST', `/api/docs/${deployA}/digest`, {})
  check(redo.status === 200 || redo.status === 201, '«다시 읽기» 로 다시 적는다', `받은 것: ${redo.status} ${redo.text?.slice(0, 120)}`)

  // ② 제목에 없는 말 — 본문으로 찾힌다. 대소문자도 가리지 않는다.
  const found = await call(tokens.member, 'GET', `/api/search?q=${encodeURIComponent(`고유표식${tag.toUpperCase()}`)}`)
  const hit = (found.body?.groups ?? []).find((g) => g.type === 'doc')?.items?.find((i) => i.id === deployA)
  check(!!hit, '본문에만 있는 말로 팀 문서가 찾힌다 (대소문자 무시)', JSON.stringify(found.body?.groups?.find((g) => g.type === 'doc')))
  check(
    String(hit?.match?.text ?? '').toLowerCase().includes(`고유표식${tag}`) && !!hit?.match?.field,
    '어디서 맞았는지 같이 온다', JSON.stringify(hit?.match),
  )
  const listed = await call(tokens.member, 'GET', `/api/docs?q=${encodeURIComponent(`고유표식${tag}`)}`)
  check((listed.body ?? []).some?.((d) => d.id === deployA && d.match), '팀 문서 화면의 찾기도 같은 규칙이다')

  /** 턴이 끝날 때까지 기다리고 실행 상세를 돌려준다. */
  const runTurn = async (sessionId, input) => {
    const t = await call(tokens.member, 'POST', `/api/doc-sessions/${sessionId}/turns`, { input })
    let state = 'running'
    for (let i = 0; i < 40 && state === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 500))
      const got = await call(tokens.member, 'GET', `/api/doc-sessions/${sessionId}`)
      state = (got.body?.turns ?? []).find((x) => x.id === t.body?.turnId)?.state ?? 'running'
    }
    const run = await call(tokens.member, 'GET', `/api/runs/${t.body?.runId}`)
    const report = (run.body?.steps ?? []).find((x) => x.detail && Array.isArray(x.detail.loaded) && 'scope' in x.detail)?.detail
    return { state, run: run.body, report }
  }

  // ③ 문서 세션 — 요청과 맞는 문서만 본문을, 나머지는 목록 한 줄로. 다른 에픽 것은 범위 밖.
  const sess = await call(tokens.member, 'POST', '/api/doc-sessions', { epicId: epicA.body.id, title: `문서 선별 ${tag}` })
  const scope = await call(tokens.member, 'GET', `/api/doc-sessions/${sess.body?.id}/docs`)
  const ids = (scope.body?.candidates ?? []).map((c) => c.id)
  check(ids.includes(deployA) && ids.includes(minutesA), '이 에픽의 팀 문서가 고를 거리다')
  check(!ids.includes(privateA), '**개인 문서는 고를 거리에 없다** — 쓴 사람의 세션에서도')
  check(!ids.includes(deployB), '**다른 에픽의 문서는 범위 밖이다** (A-9)')

  const first = await runTurn(sess.body?.id, '롤백 기준이 뭐였지')
  check(first.state === 'done', '턴이 끝난다', `받은 것: ${first.state}`)
  check(!!first.report, '무엇을 실었는지 실행 기록에 남는다', JSON.stringify((first.run?.steps ?? []).map((x) => x.label)))
  const loaded = (first.report?.loaded ?? []).map((l) => l.docId)
  check(loaded.includes(deployA), '요청과 맞는 문서는 본문이 실린다', JSON.stringify(first.report?.loaded))
  check(!loaded.includes(minutesA), '안 맞는 문서는 본문이 실리지 않는다')
  check(!loaded.includes(privateA), '요청과 맞는 말이 있어도 **개인 문서는 실리지 않는다**', JSON.stringify(first.report?.loaded))
  check((first.report?.listed ?? 0) >= 1, '안 맞는 문서는 목록 한 줄로 실린다', `목록 ${first.report?.listed}`)
  const sectionsLoaded = (first.report?.loaded ?? []).find((l) => l.docId === deployA)?.sections ?? []
  check(sectionsLoaded.includes('롤백 기준') && !sectionsLoaded.includes('개요'), '맞는 **절만** 싣는다', JSON.stringify(sectionsLoaded))
  const kinds = (first.run?.artifacts ?? []).flatMap((a) => a.grounds ?? []).map((g) => g.kind)
  check(kinds.includes('doc_section') && !kinds.includes('doc_summary'), '근거는 본문을 실은 절이다 — 목록 줄은 근거 행이 아니다', JSON.stringify(kinds))

  // ④ 고정 — 요청과 안 맞아도 싣는다. 범위 밖 문서는 고정되지 않는다.
  const pin = await call(tokens.member, 'PUT', `/api/doc-sessions/${sess.body?.id}/docs`, { docIds: [minutesA, deployB, privateA] })
  check(JSON.stringify(pin.body?.picked) === JSON.stringify([minutesA]), '범위 밖 문서(다른 에픽 · 개인 문서)는 고정되지 않는다', JSON.stringify(pin.body))
  const second = await runTurn(sess.body?.id, '로그인 버그 이야기')
  check((second.report?.loaded ?? []).some((l) => l.docId === minutesA && l.reason === 'pinned'), '고정한 문서는 요청과 안 맞아도 실린다', JSON.stringify(second.report?.loaded))

  // ⑤ 펼치기 — 목록에만 있던 문서를 모델이 달라고 하면 그때 본문을 싣는다
  const third = await runTurn(sess.body?.id, '목록에 있는 것 좀 봐 줘 [[EXPAND:D1]]')
  check(third.state === 'done', '문서 펼치기를 거친 턴이 끝난다', `받은 것: ${third.state}`)
  check((third.run?.steps ?? []).some((x) => String(x.label).startsWith('팀 문서 펼침')), '펼친 사실이 실행 기록에 남는다', JSON.stringify((third.run?.steps ?? []).map((x) => x.label)))
  const answer = String((third.run?.artifacts ?? [])[0]?.payload?.text ?? '')
  check(/팀 문서 1건을 펼쳐 읽었습니다/.test(answer), '무엇을 펼쳤는지 답에 적는다', answer.slice(-200))

  // ⑥ 코딩 세션 — 같은 범위 · 같은 고정
  const cs = await call(tokens.member, 'POST', '/api/sessions', { epicId: epicA.body.id, title: `문서 선별 코딩 ${tag}` })
  check(cs.status === 200 || cs.status === 201, '코딩 세션을 연다', `받은 것: ${cs.status} ${cs.text?.slice(0, 120)}`)
  const csDocs = await call(tokens.member, 'GET', `/api/sessions/${cs.body?.id}/docs`)
  const csIds = (csDocs.body?.candidates ?? []).map((c) => c.id)
  check(csIds.includes(deployA) && !csIds.includes(deployB), '코딩 세션도 이 에픽 + 전체 공통만 본다')
  await call(tokens.member, 'PUT', `/api/sessions/${cs.body?.id}/docs`, { docIds: [deployA] })
  const ctx = await call(tokens.member, 'GET', `/api/sessions/${cs.body?.id}/context`)
  check((ctx.body?.docs ?? []).length === 1 && ctx.body.docs[0].id === deployA, '고정한 문서가 맥락 패널에 뜬다', JSON.stringify(ctx.body?.docs))
  check((ctx.body?.docScope ?? 0) >= 2, '범위 안 문서 수를 알려 준다', `받은 것: ${ctx.body?.docScope}`)

  // ⑦ 코딩 세션 목록 — 에픽 이름과 승인 대기 수가 한 번에 온다
  const csList = await call(tokens.member, 'GET', '/api/sessions')
  const csRow = (csList.body ?? []).find?.((s) => s.id === cs.body?.id)
  check(csRow?.epicTitle === `문서 선별 A ${tag}`, '코딩 세션 목록에 에픽 이름(epicTitle)이 온다', `받은 것: ${csRow?.epicTitle}`)
  // 이 시험에는 데스크톱 앱이 없어 턴이 카드를 세우지 못한다 — 칸이 있고 0 인 것까지만 본다.
  check(csRow?.pendingCount === 0, '코딩 세션 목록에 승인 대기 수(pendingCount)가 온다 — 카드가 없으면 0', `받은 것: ${csRow?.pendingCount}`)
  check((csList.body ?? []).every?.((s) => typeof s.pendingCount === 'number' && 'epicTitle' in s), '목록의 모든 행에 pendingCount · epicTitle 이 있다')

  // ⑧ 코딩 세션 이름 바꾸기 — 문서 세션과 같은 규칙
  const csRenamed = await call(tokens.member, 'PATCH', `/api/sessions/${cs.body?.id}`, { title: `  고친 이름 ${tag} ` })
  check(csRenamed.status === 200 && csRenamed.body?.title === `고친 이름 ${tag}`, '코딩 세션 이름을 바꾼다 (앞뒤 공백 제거)', `받은 것: ${csRenamed.status} ${JSON.stringify(csRenamed.body)?.slice(0, 160)}`)
  const csBlank = await call(tokens.member, 'PATCH', `/api/sessions/${cs.body?.id}`, { title: '' })
  check(csBlank.status === 400, '코딩 세션 — 빈 이름은 400', `받은 것: ${csBlank.status}`)
  const csOther = await call(tokens.lead, 'PATCH', `/api/sessions/${cs.body?.id}`, { title: '남이 바꾼 이름' })
  check(csOther.status === 403 || csOther.status === 404, '남의 코딩 세션 이름은 못 바꾼다 (A-10)', `받은 것: ${csOther.status}`)
  const csAfter = (await call(tokens.member, 'GET', '/api/sessions')).body?.find?.((s) => s.id === cs.body?.id)
  check(csAfter?.title === `고친 이름 ${tag}`, '바꾼 이름이 목록에 보인다', `받은 것: ${csAfter?.title}`)
}

/* ── ⑮ 바깥 도구 — MCP 로 팀 문서를 읽고 쓴다 ─────────────────────────── */

console.log('\n⑮ 바깥 도구 (MCP)')

{
  const makeToken = async (who, scope) =>
    (await call(tokens[who], 'POST', '/api/me/access-tokens', { name: `e2e ${scope} ${stamp}`, scope })).body
  const writeTok = await makeToken('member', 'write')
  const readTok = await makeToken('member', 'read')
  const leadTok = await makeToken('lead', 'read')
  check(String(writeTok?.token ?? '').startsWith('wgl_pat_'), '토큰을 만들면 원문을 **한 번** 준다', JSON.stringify(writeTok))
  const mineList = await call(tokens.member, 'GET', '/api/me/access-tokens')
  check(
    (mineList.body ?? []).some?.((t) => t.id === writeTok?.id) && !JSON.stringify(mineList.body).includes(writeTok?.token),
    '목록에는 원문이 없다',
  )
  const leadList = await call(tokens.lead, 'GET', '/api/me/access-tokens')
  check(!(leadList.body ?? []).some?.((t) => t.id === writeTok?.id), '남의 토큰은 안 보인다')

  /**
   * MCP 한 번. 2025 판(지금 대부분의 클라이언트)은 그냥 JSON-RPC 를, 2026-07-28 판은 요청마다
   * 봉투(`_meta`)와 머리(`Mcp-Method`)를 붙인다. 응답은 JSON 이거나 SSE 한 줄이다.
   */
  const mcp = async (tok, method, params = {}, { modern = false } = {}) => {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
    if (tok) headers.authorization = `Bearer ${tok}`
    const body = { jsonrpc: '2.0', id: 1, method, params }
    if (modern) {
      Object.assign(headers, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(params.name ? { 'mcp-name': params.name } : {}) })
      body.params = {
        ...params,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientInfo': { name: 'e2e', version: '0' },
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      }
    } else {
      headers['mcp-protocol-version'] = '2025-06-18'
    }
    const r = await fetch(`${API}/api/mcp`, { method: 'POST', headers, body: JSON.stringify(body) })
    const text = await r.text()
    const line = text.split('\n').find((l) => l.startsWith('data: '))
    let json = null
    try { json = JSON.parse(line ? line.slice(6) : text) } catch { /* 몸통이 JSON 이 아니면 null */ }
    return { status: r.status, json, headers: r.headers }
  }
  const textOf = (res) => (res.json?.result?.content ?? []).map((c) => c.text).join('\n')
  const toolNames = (res) => (res.json?.result?.tools ?? []).map((t) => t.name)

  // ① 열쇠 — 개인 토큰만 받는다
  const anon = await mcp(null, 'tools/list')
  check(anon.status === 401 && /Bearer/.test(anon.headers.get('www-authenticate') ?? ''), '토큰 없이는 401 + WWW-Authenticate', `받은 것: ${anon.status}`)
  const bySession = await mcp(tokens.member, 'tools/list')
  check(bySession.status === 401, '로그인 세션 토큰으로는 못 붙는다 — 개인 토큰만', `받은 것: ${bySession.status}`)

  const init = await mcp(writeTok?.token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '0' } })
  check(init.json?.result?.serverInfo?.name === 'waggle', '2025 판 클라이언트가 붙는다 (initialize)', JSON.stringify(init.json).slice(0, 200))
  // 바깥 AI 는 Waggle 의 규칙을 모른다 — 붙을 때 받는 안내가 없는 절차(검토 요청 · 승인)를 가리키면 없는 도구를 찾는다.
  const guide = String(init.json?.result?.instructions ?? '')
  check(
    /개인 문서/.test(guide) && /publish_doc/.test(guide) && /start_work/.test(guide) && /finish_work/.test(guide) && !/request_review|승인/.test(guide),
    '붙을 때 주는 안내가 지금 규칙이다 — 초안은 개인 문서 · 팀에는 publish_doc · 일은 start_work 로 시작해 finish_work 로 · 승인 이야기가 없다',
    guide.slice(0, 240),
  )

  // ② 권한 — 읽기 토큰에는 쓰는 도구가 아예 안 보인다. 도구는 열(문서 여섯 · 일 넷) — 검토 요청·승인 도구는 누구에게도 없다.
  const readTools = toolNames(await mcp(readTok?.token, 'tools/list'))
  const writeTools = toolNames(await mcp(writeTok?.token, 'tools/list'))
  check(
    JSON.stringify([...readTools].sort()) === JSON.stringify(['list_docs', 'my_work', 'read_doc', 'search_docs']),
    '읽기 토큰 — 읽는 도구만(문서 셋 · 내 일)',
    readTools.join(' '),
  )
  check(
    JSON.stringify([...writeTools].sort()) === JSON.stringify([
      'create_doc', 'finish_work', 'list_docs', 'my_work', 'publish_doc', 'read_doc', 'search_docs', 'start_work', 'update_doc', 'update_work',
    ]),
    '쓰기 토큰 — 쓰는 도구까지, 모두 **열**(문서 여섯 · 일 넷)',
    writeTools.join(' '),
  )
  check(
    !writeTools.some((n) => /review|approve|reject/.test(n)),
    '**검토 요청 · 승인 도구는 없다**',
    writeTools.join(' '),
  )

  // ③ 쓰기 — 개인 문서로 시작한다
  const made = await mcp(writeTok?.token, 'tools/call', { name: 'create_doc', arguments: { title: `MCP 로 쓴 문서 ${stamp}`, content: `# 개요\n바깥 도구가 썼다 ${stamp}` } })
  const newId = textOf(made).match(/id: (\w+)/)?.[1]
  check(!!newId && !made.json?.result?.isError, '바깥 도구가 문서를 쓴다', textOf(made))
  const mineDoc = await call(tokens.member, 'GET', `/api/docs/${newId}`)
  check(mineDoc.status === 200 && mineDoc.body?.state === 'personal', '토큰 주인의 **개인 문서**로 생긴다', `받은 것: ${mineDoc.status} ${mineDoc.body?.state}`)
  const leadSees = await mcp(leadTok?.token, 'tools/call', { name: 'read_doc', arguments: { doc: newId } })
  check(leadSees.json?.result?.isError === true, '남의 개인 문서는 바깥 도구로도 못 읽는다', textOf(leadSees))

  const writeByRead = await mcp(readTok?.token, 'tools/call', { name: 'create_doc', arguments: { title: 'x', content: 'y' } })
  check(!!writeByRead.json?.error || writeByRead.json?.result?.isError === true, '읽기 토큰으로는 쓰지 못한다', JSON.stringify(writeByRead.json).slice(0, 200))

  // ④ 고치기 — 남이 먼저 고쳤으면(version 이 다르면) 거절한다
  const stale = await mcp(writeTok?.token, 'tools/call', { name: 'update_doc', arguments: { doc: newId, version: 99, content: '덮어쓰기' } })
  check(stale.json?.result?.isError === true && /먼저 수정/.test(textOf(stale)), '낡은 version 으로는 못 고친다 — 사람 말로 이유를 준다', textOf(stale))
  const fixed = await mcp(writeTok?.token, 'tools/call', { name: 'update_doc', arguments: { doc: newId, version: 0, content: `# 개요\n고쳤다 ${stamp}\n\n# 롤백\n되돌리는 기준` } })
  check(!fixed.json?.result?.isError, '맞는 version 으로 고친다', textOf(fixed))
  const mcpDraft = await mcp(writeTok?.token, 'tools/call', { name: 'read_doc', arguments: { doc: newId } })
  check(
    /이 글은 \*\*개인 문서\*\*입니다/.test(textOf(mcpDraft)) && /팀의 결정으로 읽지 마세요/.test(textOf(mcpDraft)) && textOf(mcpDraft).includes(`고쳤다 ${stamp}`),
    '개인 문서는 «팀의 결정이 아니다»라고 적어 준다',
    textOf(mcpDraft).slice(0, 200),
  )
  const noPublished = await mcp(writeTok?.token, 'tools/call', { name: 'read_doc', arguments: { doc: newId, which: 'approved' } })
  check(noPublished.json?.result?.isError === true && /팀에 나간 판이 없습니다/.test(textOf(noPublished)), '개인 문서에는 팀에 나간 판이 없다고 말한다', textOf(noPublished))
  const gone = await mcp(writeTok?.token, 'tools/call', { name: 'request_review', arguments: { doc: newId } })
  check(
    !!gone.json?.error || gone.json?.result?.isError === true,
    '없어진 도구(request_review)는 불러도 실패한다',
    JSON.stringify(gone.json).slice(0, 200),
  )
  check(
    (await call(tokens.member, 'GET', `/api/docs/${newId}`)).body?.state === 'personal'
      && !((await call(tokens.lead, 'GET', '/api/inbox')).body ?? []).some?.((i) => i.refId === newId),
    'create_doc · update_doc 으로는 팀에 나가지 않는다 — 문서는 개인 문서 그대로이고 팀장의 「나를 기다리는 것」에도 줄이 없다',
  )

  // ⑤ 사람이 Waggle 에서 팀 문서로 올린다 → 바깥 도구에서 팀 문서로 읽히고, update_doc 으로는 못 고친다(팀 문서의 문은 publish_doc)
  const mineNow = await call(tokens.member, 'GET', `/api/docs/${newId}`)
  const published = await call(tokens.member, 'PATCH', `/api/docs/${newId}`, { state: 'team', version: mineNow.body?.version })
  check(
    published.status === 200 && published.body?.state === 'team' && !!published.body?.currentSnapshotId,
    '토큰 주인이 Waggle 화면에서 팀 문서로 올린다',
    `받은 것: ${published.status} ${published.text?.slice(0, 160)}`,
  )
  const asTeam = await mcp(leadTok?.token, 'tools/call', { name: 'read_doc', arguments: { doc: newId, section: '롤백' } }, { modern: true })
  check(
    /이 글은 \*\*팀 문서\*\*입니다\(\d{4}-\d{2}-\d{2} 저장\)/.test(textOf(asTeam)) && /## 롤백/.test(textOf(asTeam)) && !/## 개요/.test(textOf(asTeam)),
    '올린 뒤에는 남의 토큰으로도 팀 문서를 절 단위로 읽는다 (2026-07-28 판)',
    textOf(asTeam).slice(0, 240),
  )
  const listedTeam = await mcp(leadTok?.token, 'tools/call', { name: 'list_docs', arguments: { state: 'team', limit: 200 } })
  const listLine = textOf(listedTeam).split('\n').find((l) => l.includes(`(id: ${newId})`)) ?? ''
  check(/팀 문서 · .* · 저장 \d{4}-\d{2}-\d{2}/.test(listLine), '목록 줄이 «팀 문서 · … · 저장 날짜» 로 온다', listLine || textOf(listedTeam).slice(0, 200))
  const teamEdit = await mcp(writeTok?.token, 'tools/call', { name: 'update_doc', arguments: { doc: newId, version: published.body?.version, content: '바깥 도구가 팀 문서를 덮어쓴다' } })
  check(
    teamEdit.json?.result?.isError === true && /팀 문서는 publish_doc/.test(textOf(teamEdit)),
    '**update_doc 은 팀 문서를 고치지 않는다** — publish_doc 을 가리킨다',
    textOf(teamEdit),
  )
  const afterEdit = await call(tokens.lead, 'GET', `/api/docs/${newId}`)
  check(
    afterEdit.body?.currentSnapshotId === published.body?.currentSnapshotId && afterEdit.body?.version === published.body?.version,
    '거절된 고치기 뒤에도 게시본 · version 이 그대로다',
    `받은 것: v${afterEdit.body?.version}`,
  )

  // ⑤-2 팀 문서로 가는 문 — publish_doc. 준 문서를 고치면 새 게시본이 서고, 없는 제목이면 팀 문서로 새로 올라간다.
  const republished = await mcp(writeTok?.token, 'tools/call', {
    name: 'publish_doc',
    arguments: { doc: newId, title: `MCP 로 쓴 문서 ${stamp}`, content: `# 개요\n고쳤다 ${stamp}\n\n# 롤백\n되돌리는 기준\n\n# 바깥 도구\npublish_doc 으로 고쳤다` },
  })
  const afterPublish = await call(tokens.lead, 'GET', `/api/docs/${newId}`)
  check(
    !republished.json?.result?.isError && /팀에 나갔습니다/.test(textOf(republished))
      && afterPublish.body?.version === (published.body?.version ?? 0) + 1
      && afterPublish.body?.currentSnapshotId !== published.body?.currentSnapshotId,
    'publish_doc 으로 팀 문서를 고치면 새 게시본이 선다',
    `${textOf(republished)} · v${afterPublish.body?.version}`,
  )
  const freshTitle = `MCP 가 올린 팀 문서 ${stamp}`
  const lifted = await mcp(writeTok?.token, 'tools/call', { name: 'publish_doc', arguments: { title: freshTitle, content: `# 규칙\n바깥 도구가 올렸다 ${stamp}` } })
  const liftedId = textOf(lifted).match(/id: (\w+)/)?.[1]
  const liftedDoc = await call(tokens.lead, 'GET', `/api/docs/${liftedId}`)
  check(
    !lifted.json?.result?.isError && liftedDoc.body?.state === 'team' && !!liftedDoc.body?.currentSnapshotId,
    'publish_doc 으로 새 팀 문서를 올린다 — 다른 사람(팀장)이 바로 본다',
    `${textOf(lifted)} · 받은 것: ${liftedDoc.status} ${liftedDoc.body?.state}`,
  )
  const again = await mcp(writeTok?.token, 'tools/call', { name: 'publish_doc', arguments: { title: freshTitle, content: `# 규칙\n두 번째 판 ${stamp}` } })
  check(
    !again.json?.result?.isError && textOf(again).includes(`id: ${liftedId}`) && /고쳤습니다/.test(textOf(again)),
    '같은 제목으로 다시 올리면 문서가 둘이 되지 않고 그 문서를 고친다',
    textOf(again),
  )
  const publishByRead = await mcp(readTok?.token, 'tools/call', { name: 'publish_doc', arguments: { title: 'x', content: 'y' } })
  check(!!publishByRead.json?.error || publishByRead.json?.result?.isError === true, '읽기 토큰으로는 팀에 올리지 못한다', JSON.stringify(publishByRead.json).slice(0, 200))

  // ⑤-3 일 — 바깥 도구에서 코딩해도 이슈·스프린트가 움직인다(start_work → update_work → finish_work)
  const request = `MCP 작업 ${stamp} — 환불 금액 계산을 고친다`
  const started = await mcp(writeTok?.token, 'tools/call', { name: 'start_work', arguments: { request, folder: `/tmp/mcp-e2e-${stamp}` } })
  const workKey = textOf(started).match(/이슈 ([A-Z][A-Z0-9]*-\d+) 을/)?.[1]
  check(!started.json?.result?.isError && !!workKey, 'start_work — 이슈가 정해진다(세우거나 잇는다)', textOf(started).slice(0, 240))
  const workIssue = await call(tokens.member, 'GET', `/api/issues/${workKey}`)
  check(
    workIssue.status === 200 && workIssue.body?.assigneeId === memberId && !!workIssue.body?.epicId,
    '그 이슈는 토큰 주인이 맡고 에픽에 묶여 있다',
    `받은 것: ${workIssue.status} 담당 ${workIssue.body?.assigneeId} 에픽 ${workIssue.body?.epicId}`,
  )
  check(/finish_work\(issue: "/.test(textOf(started)) && /완료 조건/.test(textOf(started)), '답이 완료 조건과 다음에 부를 도구를 말한다', textOf(started).slice(-240))

  const mine = await mcp(readTok?.token, 'tools/call', { name: 'my_work', arguments: {} })
  check(!mine.json?.result?.isError && textOf(mine).includes(workKey ?? '—'), 'my_work — 읽기 토큰으로도 내 일이 보인다', textOf(mine).slice(0, 240))

  const noted = await mcp(writeTok?.token, 'tools/call', { name: 'update_work', arguments: { issue: workKey, note: `중간 기록 ${stamp}` } })
  check(!noted.json?.result?.isError && /코멘트를 남겼습니다/.test(textOf(noted)), 'update_work — 코멘트를 남긴다', textOf(noted))
  const finished = await mcp(writeTok?.token, 'tools/call', { name: 'finish_work', arguments: { issue: workKey, summary: `마무리 ${stamp}` } })
  check(
    !finished.json?.result?.isError && /코멘트를 남겼습니다/.test(textOf(finished)) && /상태/.test(textOf(finished)),
    'finish_work — 요약을 남기고 상태를 다음 단계로 옮기거나, 막혔으면 무엇이 막았는지 말한다',
    textOf(finished),
  )
  const workComments = await call(tokens.member, 'GET', `/api/issues/${workIssue.body?.id}/comments`)
  const bodies = (Array.isArray(workComments.body) ? workComments.body : workComments.body?.items ?? []).map((c) => String(c.body ?? ''))
  check(
    bodies.some((b) => b.includes(`중간 기록 ${stamp}`) && /바깥 도구\(.*토큰\)의 AI 가 남겼습니다/.test(b)) && bodies.some((b) => b.includes(`마무리 ${stamp}`)),
    '코멘트 둘이 이슈에 붙고, 끝에 «바깥 도구의 AI 가 남겼다» 가 적힌다',
    bodies.join(' | ').slice(0, 240),
  )
  const workByRead = await mcp(readTok?.token, 'tools/call', { name: 'start_work', arguments: { request: 'x' } })
  check(!!workByRead.json?.error || workByRead.json?.result?.isError === true, '읽기 토큰으로는 일을 시작하지 못한다', JSON.stringify(workByRead.json).slice(0, 200))

  const found = await mcp(readTok?.token, 'tools/call', { name: 'search_docs', arguments: { query: `고쳤다 ${stamp}` } })
  check(textOf(found).includes(newId), '찾기도 된다', textOf(found).slice(0, 200))

  // ⑥ 리소스 — @ 로 집어 붙이는 클라이언트
  const resources = await mcp(readTok?.token, 'resources/list')
  check((resources.json?.result?.resources ?? []).some((r) => r.uri === `waggle://doc/${newId}`), '문서가 리소스로도 보인다')
  const resource = await mcp(readTok?.token, 'resources/read', { uri: `waggle://doc/${newId}` })
  check(String(resource.json?.result?.contents?.[0]?.text ?? '').includes(`MCP 로 쓴 문서 ${stamp}`), '리소스를 읽는다')

  // ⑦ 끊으면 바로 못 붙는다
  await call(tokens.member, 'DELETE', `/api/me/access-tokens/${writeTok?.id}`)
  const afterRevoke = await mcp(writeTok?.token, 'tools/list')
  check(afterRevoke.status === 401, '끊은 토큰은 바로 401', `받은 것: ${afterRevoke.status}`)
  await call(tokens.member, 'DELETE', `/api/me/access-tokens/${readTok?.id}`)
  await call(tokens.lead, 'DELETE', `/api/me/access-tokens/${leadTok?.id}`)
}

/* ── ⑯ 프로젝트 설정 쓰기 — 팀원은 403 (A-13.1) ─────────────────────────── */

console.log('\n⑯ 프로젝트 설정 쓰기 권한')

{
  /*
   * 상태·워크플로·일반만 막혀 있고, 이슈 타입·컴포넌트·화면 배치·보드 설정·사용자 정의 필드는 팀원 토큰으로
   * 지나갔다(UI 시험 2026-10-24 — 팀원 토큰으로 이슈 타입이 실제로 만들어졌다). 경로마다 403 을 본다.
   * 보내는 본문은 **막히지 않아도 바뀌는 것이 없게** 고른다 — 빈 고치기 · 없는 id · 틀린 판 · 지금 배치 그대로.
   * 소스 쪽 짝은 `settings-guard.unit.ts`.
   */
  const pid = (await call(tokens.lead, 'GET', '/api/me')).body?.projectId
  const none = '01ZZZZZZZZZZZZZZZZZZZZZZZZ'
  const types = (await call(tokens.member, 'GET', `/api/projects/${pid}/issue-types`)).body ?? []
  const typeKey = types[0]?.key ?? 'task'
  const layout = (await call(tokens.member, 'GET', `/api/projects/${pid}/screens/${typeKey}`)).body?.layout ?? []
  const project = (await call(tokens.member, 'GET', `/api/projects/${pid}`)).body
  const statuses = (await call(tokens.member, 'GET', `/api/projects/${pid}/statuses`)).body ?? []
  const wf = (await call(tokens.member, 'GET', `/api/projects/${pid}/workflow`)).body
  const probes = [
    ['POST', '/api/projects', { name: '팀원 프로젝트', key: 'GNO' }],
    ['PATCH', `/api/projects/${pid}`, { name: project?.name, version: -1 }],
    ['PUT', `/api/projects/${pid}/statuses`, { statuses, version: -1 }],
    ['PUT', `/api/projects/${pid}/workflow`, { transitions: wf?.transitions ?? [] }],
    ['POST', `/api/projects/${pid}/issue-types`, { key: `e2eno${stamp}`.slice(0, 16), name: '팀원 타입' }],
    ['PATCH', `/api/projects/${pid}/issue-types/${types[0]?.id ?? none}`, {}],
    ['POST', `/api/projects/${pid}/components`, { name: `팀원 컴포넌트 ${stamp}` }],
    ['PATCH', `/api/projects/${pid}/components/${none}`, { name: '거절' }],
    ['DELETE', `/api/projects/${pid}/components/${none}`, undefined],
    ['PUT', `/api/projects/${pid}/screens/${typeKey}`, { layout }],
    ['PUT', `/api/projects/${pid}/board-config`, { swimlaneBy: 'epic', wipLimits: {}, quickFilters: [], cardFields: [], version: -1 }],
    ['POST', `/api/projects/${pid}/custom-fields`, { name: `팀원 필드 ${stamp}`, kind: 'text' }],
    ['PATCH', `/api/projects/${pid}/custom-fields/${none}`, { name: '거절' }],
    ['DELETE', `/api/projects/${pid}/custom-fields/${none}`, undefined],
  ]
  const open = []
  for (const [method, path, body] of probes) {
    const r = await call(tokens.member, method, path, body)
    if (r.status !== 403 || r.body?.detail !== '프로젝트 설정은 팀장·관리자만 바꿀 수 있습니다.') open.push(`${method} ${path.replace(pid, ':id')} → ${r.status}`)
  }
  check(open.length === 0, `팀원은 프로젝트 설정 쓰기 ${probes.length}곳 모두 403 — 같은 문구`, open.join(' · '))

  // 없는 id 를 고치거나 지우면 500 이 아니라 404 target_gone (팀장 토큰)
  const gone = []
  for (const [method, path, body] of [
    ['DELETE', `/api/projects/${pid}/components/${none}`, undefined],
    ['PATCH', `/api/projects/${pid}/components/${none}`, { name: '없음' }],
    ['DELETE', `/api/projects/${pid}/custom-fields/${none}`, undefined],
    ['PATCH', `/api/projects/${pid}/custom-fields/${none}`, { name: '없음' }],
    ['PATCH', `/api/projects/${pid}/issue-types/${none}`, {}],
  ]) {
    const r = await call(tokens.lead, method, path, body)
    if (r.status !== 404 || r.body?.code !== 'target_gone') gone.push(`${method} ${path.replace(pid, ':id')} → ${r.status} ${r.body?.code}`)
  }
  check(gone.length === 0, '없는 컴포넌트 · 필드 · 타입을 고치거나 지우면 404 target_gone', gone.join(' · '))

  // 알림 스킴 — 읽으면 contracts 의 이벤트 이름으로만 온다(옛 이름은 읽을 때 접힌다)
  const scheme = await call(tokens.lead, 'GET', `/api/projects/${pid}/notification-scheme`)
  const keys = Object.keys(scheme.body?.routes ?? {})
  check(
    scheme.status === 200 && keys.every((k) => /^(issue|doc|run)\./.test(k)),
    '알림 스킴은 «issue.assigned» 같은 지금 이름으로만 온다 — 옛 이름(assigned · comment_added) 없음',
    `받은 것: ${keys.join(' ')}`,
  )

  // 조직 설정의 배포 화면 — 관리자에게는 팀원이 만든 스킬도 후보로 온다. 관리자만.
  const mine = await call(tokens.member, 'POST', '/api/skills', { name: `팀원 후보 ${stamp}` })
  const dist = await call(tokens.admin, 'GET', '/api/skills/distribution')
  check(
    dist.status === 200 && (dist.body ?? []).some?.((s) => s.id === mine.body?.id && s.published === false && typeof s.runCount === 'number' && s.publishedAt === null),
    '관리자의 배포 목록에 팀원이 만든 스킬이 후보로 온다 (실행 수 · 배포일 칸 포함)',
    `받은 것: ${dist.status}`,
  )
  for (const who of ['lead', 'member']) {
    const r = await call(tokens[who], 'GET', '/api/skills/distribution')
    check(r.status === 403, `${who} 는 배포 목록을 못 본다`, `받은 것: ${r.status}`)
  }
  if (mine.body?.id) await call(tokens.member, 'DELETE', `/api/skills/${mine.body.id}`)
}

/* ── ⑰ 홈 · 캘린더 · 리포트 · 릴리스 (UI 시험이 잡은 결함) ───────────────────── */

console.log('\n⑰ 홈 · 캘린더 · 리포트 · 릴리스')

{
  const pid = (await call(tokens.lead, 'GET', '/api/me')).body?.projectId
  const tag = `${stamp}-${Math.random().toString(36).slice(2, 8)}`
  const ymdIn = (at, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)

  // ── 문서 승인 요청은 더 이상 생기지 않는다 — 수신함에 줄이 서지 않고, 없는 줄은 404 다
  // 예전에는 여기서 «남이 먼저 처리한 승인 요청 → 422 already_settled» 를 봤다. 그 줄을 만드는 길(팀에 올리기 요청)이
  // 없어졌으므로 전제가 사라졌다 — 남아 있는 옛 줄을 닫는 것은 서버가 하지만, API 로는 그런 줄을 만들 수 없다.
  const d = await call(tokens.member, 'POST', '/api/docs', { title: `E2E 승인 없는 팀 문서 ${tag}`, content: `본문 ${tag}`, state: 'team' })
  check((d.status === 200 || d.status === 201) && d.body?.state === 'team', '팀 문서를 올린다', `받은 것: ${d.status} ${d.text?.slice(0, 120)}`)
  const waitingOn = []
  for (const who of ['lead', 'admin']) {
    const rows = (await call(tokens[who], 'GET', '/api/inbox')).body ?? []
    if (rows.some?.((i) => i.refId === d.body?.id || (i.kind === 'promotion' && String(i.title ?? '').includes(tag)))) waitingOn.push(who)
  }
  check(waitingOn.length === 0, '팀 문서를 올려도 팀장·관리자의 「나를 기다리는 것」에 **승인 요청 줄이 생기지 않는다**', waitingOn.join(' · '))
  const noItem = await call(tokens.lead, 'POST', '/api/inbox/01ZZZZZZZZZZZZZZZZZZZZZZZZ/approve')
  check(
    noItem.status === 404 && noItem.body?.code === 'target_gone',
    '없는 수신함 줄을 승인하면 404 target_gone — «알 수 없는 오류» 가 아니다',
    `받은 것: ${noItem.status} ${JSON.stringify(noItem.body)}`,
  )
  await call(tokens.member, 'DELETE', `/api/docs/${d.body?.id}`)

  // ── 홈 «오늘» 은 보는 사람의 시간대로 자른다 (`?tz=`)
  // UTC+14 의 자정은 매일 UTC 10:00, UTC−12 의 자정은 UTC 12:00 — 둘 중 먼저 오는 자정 30분 뒤의 일정은
  // 그 시간대에는 «내일»이고 다른 시간대에는 «오늘»이다.
  const nextUtc = (h) => { const t = new Date(); t.setUTCHours(h, 0, 0, 0); if (t <= new Date()) t.setUTCDate(t.getUTCDate() + 1); return t }
  const east = { tz: 'Etc/GMT-14', at: nextUtc(10) }
  const west = { tz: 'Etc/GMT+12', at: nextUtc(12) }
  const [first, other] = east.at < west.at ? [east, west] : [west, east]
  const ev = await call(tokens.member, 'POST', '/api/calendar/events', { title: `E2E 자정 뒤 ${tag}`, startsAt: new Date(first.at.getTime() + 30 * 60_000).toISOString() })
  const inSchedule = async (tz) => ((await call(tokens.member, 'GET', `/api/home?tz=${encodeURIComponent(tz)}`)).body?.schedule ?? []).some((x) => x.id === ev.body?.id)
  check(
    !(await inSchedule(first.tz)) && (await inSchedule(other.tz)),
    `홈 «오늘 일정» 은 tz 의 하루로 자른다 — ${first.tz} 에는 내일, ${other.tz} 에는 오늘`,
  )
  const unknownTz = await call(tokens.member, 'GET', '/api/home?tz=Mars/Olympus')
  check(unknownTz.status === 200 && Array.isArray(unknownTz.body?.schedule), '모르는 시간대 이름이면 런타임 기본값으로 — 500 이 아니다', `받은 것: ${unknownTz.status}`)
  await call(tokens.member, 'DELETE', `/api/calendar/events/${ev.body?.id}`)

  // ── 마감 당일은 «마감 지남» 이 아니다 (보는 사람의 날짜끼리 견준다)
  const memberId = (await call(tokens.member, 'GET', '/api/me')).body?.user?.id
  const seoulToday = ymdIn(new Date(), 'Asia/Seoul')
  const dueToday = await call(tokens.lead, 'POST', '/api/issues', { type: 'task', title: `E2E 오늘 마감 ${tag}`, assigneeId: memberId })
  const cur = await call(tokens.lead, 'GET', `/api/issues/${dueToday.body?.id}`)
  await call(tokens.lead, 'PATCH', `/api/issues/${dueToday.body?.id}`, { dueOn: seoulToday, version: cur.body?.version })
  const row = ((await call(tokens.member, 'GET', '/api/home?tz=Asia/Seoul')).body?.myIssues ?? []).find((i) => i.id === dueToday.body?.id)
  check(row && row.dueOn === seoulToday && row.overdue === false, '마감이 오늘(그 사람의 날짜)이면 «마감 지남» 이 아니다', JSON.stringify(row))

  // ── 캘린더 — 만든 사람 · 팀장 · 관리자만 고친다 / «내 이슈 기간» 은 담당 = 나
  const day = '2033-11-17'
  const leadEv = await call(tokens.lead, 'POST', '/api/calendar/events', { title: `E2E 팀장 일정 ${tag}`, startsAt: `${day}T05:00:00.000Z` })
  const memberEv = await call(tokens.member, 'POST', '/api/calendar/events', { title: `E2E 팀원 일정 ${tag}`, startsAt: `${day}T06:00:00.000Z` })
  const denied = await call(tokens.member, 'PATCH', `/api/calendar/events/${leadEv.body?.id}`, { title: '가로채기' })
  const deniedDel = await call(tokens.member, 'DELETE', `/api/calendar/events/${leadEv.body?.id}`)
  check(
    denied.status === 403 && denied.body?.detail === '일정은 만든 사람과 팀장·관리자만 고칠 수 있습니다.' && deniedDel.status === 403,
    '팀원은 남이 만든 일정을 고치지도 지우지도 못한다 (403)',
    `받은 것: ${denied.status} ${deniedDel.status}`,
  )
  const byLead = await call(tokens.lead, 'PATCH', `/api/calendar/events/${memberEv.body?.id}`, { title: `E2E 팀장이 고침 ${tag}` })
  check(byLead.status === 200, '팀장은 팀원이 만든 일정도 고친다', `받은 것: ${byLead.status}`)
  const leadUser = (await call(tokens.lead, 'GET', '/api/me')).body?.user?.id
  const theirs = await call(tokens.lead, 'POST', '/api/issues', { type: 'task', title: `E2E 남의 기간 ${tag}`, assigneeId: leadUser })
  const tv = await call(tokens.lead, 'GET', `/api/issues/${theirs.body?.id}`)
  await call(tokens.lead, 'PATCH', `/api/issues/${theirs.body?.id}`, { startsOn: day, dueOn: day, version: tv.body?.version })
  const listOf = async (who) => (await call(tokens[who], 'GET', `/api/calendar?from=${day}&to=${day}`)).body ?? []
  const memberList = await listOf('member')
  const leadList = await listOf('lead')
  check(
    memberList.find((x) => x.id === leadEv.body?.id)?.canEdit === false && memberList.find((x) => x.id === memberEv.body?.id)?.canEdit === true,
    '캘린더 목록의 팀 일정마다 canEdit — 팀원에게 남의 일정은 false, 제 일정은 true',
  )
  check(
    !memberList.some((x) => x.id === `issue:${theirs.body?.id}`) && leadList.some((x) => x.id === `issue:${theirs.body?.id}`),
    '«내 이슈 기간» 겹은 담당 = 나 — 남에게 맡긴 이슈는 내 달력에 없다',
  )
  check((await call(tokens.member, 'DELETE', `/api/calendar/events/${memberEv.body?.id}`)).status === 200, '만든 사람은 제 일정을 지운다')
  await call(tokens.lead, 'DELETE', `/api/calendar/events/${leadEv.body?.id}`)
  for (const id of [theirs.body?.id, dueToday.body?.id]) await call(tokens.lead, 'POST', `/api/issues/${id}/archive`)

  // ── 리포트 — 내보내기는 고른 스프린트의 표(CSV), 프로젝트 범위
  const utcDay = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  const sprint = await call(tokens.lead, 'POST', '/api/sprints', { name: `E2E 내보내기 ${tag}`, startsOn: utcDay(-2), endsOn: utcDay(5) })
  const inSprint = await call(tokens.lead, 'POST', '/api/issues', { type: 'task', title: `E2E 내보내기 이슈 ${tag}`, sprintId: sprint.body?.id })
  const exported = await call(tokens.member, 'POST', '/api/reports/burndown/export', { projectId: pid, sprintId: sprint.body?.id })
  const lines = String(exported.body?.csv ?? '').split(/\r?\n/)
  check(
    exported.status === 201 || exported.status === 200
      ? lines[0] === '일차,날짜,담긴 양,남은 양' && lines.some((l) => l.startsWith(`1,${utcDay(-2)},`))
      : false,
    '내보낸 CSV 는 화면 표의 열 이름이 첫 줄이고, 고른 스프린트의 날짜가 들어 있다 — JSON 이 아니다',
    `받은 것: ${exported.status} ${lines.slice(0, 2).join(' / ')}`,
  )
  const oldShape = await call(tokens.member, 'POST', '/api/reports/burndown/export', { projectId: pid, params: { sprintId: sprint.body?.id } })
  check(oldShape.status === 422, '내보내기 본문은 contracts ReportExportInput 하나 — 옛 모양(params)은 422', `받은 것: ${oldShape.status}`)
  const noProject = await call(tokens.member, 'GET', `/api/reports/burndown?sprintId=${sprint.body?.id}`)
  const withProject = await call(tokens.member, 'GET', `/api/reports/burndown?projectId=${pid}&sprintId=${sprint.body?.id}`)
  check(
    noProject.status === 200 && JSON.stringify(noProject.body?.points) === JSON.stringify(withProject.body?.points),
    '지표 요청에 projectId 가 없으면 «지금 프로젝트» 로 센다 — 프로젝트 구분 없이 세지 않는다',
  )
  await call(tokens.lead, 'POST', `/api/issues/${inSprint.body?.id}/archive`)
  await call(tokens.lead, 'DELETE', `/api/sprints/${sprint.body?.id}`)

  // ── 릴리스 — 권한 스킴 release_manage (기본 팀장·관리자)
  const relName = `E2E 릴리스 ${tag}`
  const byMember = await call(tokens.member, 'POST', `/api/projects/${pid}/releases`, { name: relName })
  check(
    byMember.status === 403 && byMember.body?.detail === '릴리스는 팀장·관리자만 관리할 수 있습니다.',
    '팀원은 릴리스를 만들지 못한다 (403 — release_manage)',
    `받은 것: ${byMember.status} ${JSON.stringify(byMember.body)}`,
  )
  const rel = await call(tokens.lead, 'POST', `/api/projects/${pid}/releases`, { name: relName })
  check(rel.status === 201 || rel.status === 200, '팀장은 릴리스를 만든다', `받은 것: ${rel.status}`)
  const dup = await call(tokens.lead, 'POST', `/api/projects/${pid}/releases`, { name: relName })
  check(dup.status === 409 && dup.body?.detail === '같은 이름의 릴리스가 있습니다.', '같은 이름이면 409 — 사유는 detail «같은 이름의 릴리스가 있습니다.»', `받은 것: ${dup.status} ${JSON.stringify(dup.body)}`)
  const memberPatch = await call(tokens.member, 'PATCH', `/api/releases/${rel.body?.id}`, { notes: '가로채기' })
  const memberRelease = await call(tokens.member, 'POST', `/api/releases/${rel.body?.id}/release`, {})
  check(memberPatch.status === 403 && memberRelease.status === 403, '팀원은 릴리스를 고치지도 내보내지도 못한다 (403)', `받은 것: ${memberPatch.status} ${memberRelease.status}`)
  const memberRead = await call(tokens.member, 'GET', `/api/projects/${pid}/releases`)
  check(memberRead.status === 200 && (memberRead.body ?? []).some?.((r) => r.id === rel.body?.id), '팀원도 릴리스 목록은 읽는다')
}

/* ── ⑰ 이슈 쓰기 — 권한 스킴을 지난다 (A-13.1) ──────────────────────────── */

console.log('\n⑰ 이슈 쓰기 권한 스킴')

{
  /*
   * 권한 탭에서 «이슈 삭제»를 팀장·관리자로 좁혀도 팀원 토큰의 삭제가 지나갔다 — 이슈 경로가 스킴을 읽지 않았다.
   * 표를 잠깐 좁히고(팀장 이상), 팀원의 삭제·일괄 삭제·보관이 403 인지, 팀장은 지워지는지 본다. 끝나면 기본(전원)으로 돌린다.
   * 소스 쪽 짝은 `issue-permission.unit.ts`.
   */
  const pid = (await call(tokens.lead, 'GET', '/api/me')).body?.projectId
  const DENIED = '이 프로젝트에서 이슈를 지울 권한이 없습니다.'
  const narrowed = await call(tokens.lead, 'POST', `/api/projects/${pid}/permission-scheme`, { rules: { issue_delete: ['admin', 'lead'] } })
  check(narrowed.status === 200 || narrowed.status === 201, '팀장이 «이슈 삭제»를 팀장·관리자로 좁힌다', `받은 것: ${narrowed.status}`)
  try {
    const it = (await call(tokens.member, 'POST', '/api/issues', { type: 'task', title: `권한 삭제 ${stamp}` })).body
    const del = await call(tokens.member, 'DELETE', `/api/issues/${it?.id}`, { subtaskAction: 'detach', confirmKey: 'DELETE' })
    check(del.status === 403 && del.body?.detail === DENIED, '팀원은 이슈를 못 지운다 — 403 · 사유', `받은 것: ${del.status} ${JSON.stringify(del.body)}`)
    const bulk = await call(tokens.member, 'POST', '/api/issues/bulk-update', { ids: [it?.id], patch: { deleted: true } })
    check(bulk.status === 403 && bulk.body?.detail === DENIED, '팀원은 일괄 삭제도 못 한다 — 403', `받은 것: ${bulk.status}`)
    const arch = await call(tokens.member, 'POST', `/api/issues/${it?.id}/archive`)
    check(arch.status === 403, '팀원은 보관으로 비켜 가지 못한다 — 403', `받은 것: ${arch.status}`)
    const still = await call(tokens.member, 'GET', `/api/issues/${it?.key}`)
    check(still.status === 200, '거절된 이슈는 그대로 있다', `받은 것: ${still.status}`)
    const meNow = await call(tokens.member, 'GET', '/api/me')
    check(!(meNow.body?.permissions ?? []).includes('issue_delete'), '팀원의 /me 권한에서 «이슈 삭제»가 빠진다 — 화면과 같은 표', `받은 것: ${meNow.body?.permissions}`)
    const edit = await call(tokens.member, 'PATCH', `/api/issues/${it?.id}`, { title: `권한 고침 ${stamp}`, version: still.body?.version })
    check(edit.status === 200, '좁히지 않은 «이슈 편집»은 그대로 된다', `받은 것: ${edit.status}`)
    const byLead = await call(tokens.lead, 'DELETE', `/api/issues/${it?.id}`, { subtaskAction: 'detach', confirmKey: 'DELETE' })
    check(byLead.status === 200, '팀장은 지운다', `받은 것: ${byLead.status}`)
    const sprint = await call(tokens.member, 'POST', '/api/sprints', { name: `팀원 스프린트 ${stamp}`, goal: '', startsOn: '2026-01-05', endsOn: '2026-01-16' })
    check(sprint.status === 403 && sprint.body?.detail === '스프린트는 팀장·관리자만 관리할 수 있습니다.', '팀원은 스프린트를 못 만든다 — 스킴의 «스프린트 관리»', `받은 것: ${sprint.status}`)
  } finally {
    await call(tokens.lead, 'POST', `/api/projects/${pid}/permission-scheme`, { rules: { issue_delete: ['admin', 'lead', 'member'] } })
  }
}

{
  /*
   * 에픽 — 기간 순서 · 이 에픽의 문서 · 쪼개기 중복(키 · 만들 때 거절).
   * 예전에는 종료일이 시작일보다 앞서도 200 이었고, 중복 판정은 ULID 를 실었고, 겹치는 후보도 그대로 만들어졌다.
   * 소스 쪽 짝은 `epic-rules.unit.ts`.
   */
  const epic = (await call(tokens.member, 'POST', '/api/epics', { title: `E2E 에픽 규칙 ${stamp}` })).body
  const list = async () => (await call(tokens.member, 'GET', '/api/epics')).body?.find((e) => e.id === epic?.id)
  const v0 = (await list())?.version
  const ok = await call(tokens.member, 'PATCH', `/api/epics/${epic?.id}`, { startsOn: '2026-03-02', endsOn: '2026-03-20', version: v0 })
  check(ok.status === 200, '에픽 기간을 순서대로 주면 저장된다', `받은 것: ${ok.status}`)
  const back = await call(tokens.member, 'PATCH', `/api/epics/${epic?.id}`, { endsOn: '2026-02-27', version: ok.body?.version })
  check(back.status === 422 && back.body?.detail === '종료일이 시작일보다 앞설 수 없습니다.', '종료일만 시작일 앞으로 보내도 422 · 사유', `받은 것: ${back.status} ${JSON.stringify(back.body)}`)
  check((await list())?.endsOn === '2026-03-20', '거절된 종료일은 저장되지 않는다')
  const bad = await call(tokens.member, 'PATCH', `/api/epics/${epic?.id}`, { startsOn: '2026-13-40', version: ok.body?.version })
  check(bad.status === 422, '날짜 꼴이 아닌 값은 500 이 아니라 422', `받은 것: ${bad.status}`)

  const docs = await call(tokens.member, 'GET', `/api/epics/${epic?.id}/docs`)
  check(docs.status === 200 && Array.isArray(docs.body) && docs.body.every((d) => d.scope === 'epic' || d.scope === 'common'), '«이 에픽의 문서» — 이 에픽 · 전체 공통의 팀 문서 목록', `받은 것: ${docs.status}`)

  const child = (await call(tokens.member, 'POST', '/api/issues', { type: 'task', title: `E2E 겹침 ${stamp}`, epicId: epic?.id })).body
  const dd = await call(tokens.member, 'POST', `/api/epics/${epic?.id}/split/dedupe`, { candidates: [{ title: ` E2E 겹침 ${stamp} ` }, { title: `E2E 새것 ${stamp}` }] })
  check(dd.body?.candidates?.[0]?.duplicateOf === child?.key && !dd.body?.candidates?.[1]?.duplicateOf, '중복 재판정은 ULID 가 아니라 이슈 키를 싣는다', `받은 것: ${JSON.stringify(dd.body)}`)
  const twice = await call(tokens.member, 'POST', '/api/issues/bulk', {
    epicId: epic?.id, runId: '', items: [{ title: `E2E 새것 ${stamp}`, dod: [], size: null, type: 'task' }, { title: `E2E 겹침 ${stamp}`, dod: [], size: null, type: 'task' }],
  })
  check(twice.status === 422 && String(twice.body?.detail ?? '').includes(child?.key), '이미 있는 제목을 고른 일괄 만들기는 422 — 겹친 키를 말한다', `받은 것: ${twice.status} ${JSON.stringify(twice.body)}`)
  const none = (await call(tokens.member, 'POST', '/api/issues/query', { q: { kind: 'group', join: 'and', nodes: [{ kind: 'cond', field: 'text', op: '~', values: [`E2E 새것 ${stamp}`] }] }, limit: 100 })).body?.items ?? []
  check(!none.some((i) => i.title === `E2E 새것 ${stamp}`), '거절되면 한 건도 만들지 않는다 — 일부만 서지 않는다')

  // 에픽 쓰기도 권한 스킴을 지난다 — «이슈 편집»·«이슈 만들기»를 팀장 이상으로 좁히면 팀원의 에픽 고치기·일괄 만들기가 403
  const pid = (await call(tokens.lead, 'GET', '/api/me')).body?.projectId
  const narrowed = await call(tokens.lead, 'POST', `/api/projects/${pid}/permission-scheme`, { rules: { issue_edit: ['admin', 'lead'], issue_create: ['admin', 'lead'] } })
  check(narrowed.status === 200 || narrowed.status === 201, '팀장이 «이슈 편집»·«이슈 만들기»를 좁힌다', `받은 것: ${narrowed.status}`)
  try {
    const cur = await list()
    const edit = await call(tokens.member, 'PATCH', `/api/epics/${epic?.id}`, { goal: '좁힌 뒤', version: cur?.version })
    check(edit.status === 403, '팀원은 에픽을 못 고친다 — 403', `받은 것: ${edit.status}`)
    const made = await call(tokens.member, 'POST', '/api/epics', { title: `좁힌 뒤 에픽 ${stamp}` })
    check(made.status === 403, '팀원은 에픽을 못 만든다 — 403', `받은 것: ${made.status}`)
    const bulk = await call(tokens.member, 'POST', '/api/issues/bulk', { epicId: epic?.id, runId: '', items: [{ title: `좁힌 뒤 ${stamp}`, dod: [], size: null, type: 'task' }] })
    check(bulk.status === 403, '팀원은 쪼개기 일괄 만들기도 못 한다 — 403', `받은 것: ${bulk.status}`)
  } finally {
    await call(tokens.lead, 'POST', `/api/projects/${pid}/permission-scheme`, { rules: { issue_edit: ['admin', 'lead', 'member'], issue_create: ['admin', 'lead', 'member'] } })
  }
}

done('v2-core')
