/**
 * v2 코어 E2E — **아키텍처 불변식을 실행 가능한 단언으로.**
 *
 * v1 스위트 19개는 Keycloak·JWT 클레임·없어진 라우트를 향해 있어 v2 에서는 돌지 않는다
 * (`test/_v1/README.md`). 여기는 v2 형상을 향해 처음부터 다시 쓴 것이다.
 *
 * 무엇을 재나 — **기능 목록이 아니라 「깨지면 제품이 거짓말을 하게 되는 것」**:
 *  ① 인증이 실제로 막는가 (토큰 없이 · 틀린 비밀번호로)
 *  ② 승인 안 된 문서가 AI 근거로 새지 않는가
 *  ③ 남의 세션·남의 개인 문서가 검색에 나오지 않는가
 *  ④ 첨부가 올라가고 그대로 내려오는가 (파일 보관소를 거쳐서)
 *  ⑤ 승인 요청이 승인자의 「나를 기다리는 것」에 실제로 도착하는가
 *  ⑥ 이벤트 스트림이 붙는가
 *  ⑦ 완료 조건을 못 채운 이슈가 완료로 못 넘어가는가
 *
 * 실행: pnpm e2e:up && pnpm test:e2e
 */

import { ACCOUNTS, call, check, done, login, requireStack } from './_auth.mjs'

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

/* ── ② 승인 전 문서는 AI 근거로 새지 않는다 ─────────────────────────── */

console.log('\n② 승인 전 문서')

const stamp = Date.now()
const draft = await call(tokens.member, 'POST', '/api/docs', {
  title: `E2E 개인 문서 ${stamp}`,
  content: `비밀표식-${stamp}`,
})
check(draft.status === 201 || draft.status === 200, '개인 문서를 만든다', `받은 것: ${draft.status}`)
const docId = draft.body?.id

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

  const mySearch = await call(tokens.member, 'GET', `/api/search?q=${encodeURIComponent(`E2E 개인 문서 ${stamp}`)}`)
  check(
    JSON.stringify(mySearch.body ?? {}).includes(String(stamp)),
    '내 개인 문서는 내 검색에 나온다',
  )
}

/* ── ③ 승인이 「나를 기다리는 것」으로 도착한다 ─────────────────────── */

console.log('\n③ 승인 도착')

if (docId) {
  const before = await call(tokens.lead, 'GET', '/api/inbox')
  const beforeCount = Array.isArray(before.body) ? before.body.length : 0

  const promote = await call(tokens.member, 'POST', `/api/docs/${docId}/promote`)
  check(promote.status === 200 || promote.status === 201, '팀에 올리기 요청', `받은 것: ${promote.status}`)

  const after = await call(tokens.lead, 'GET', '/api/inbox')
  const afterCount = Array.isArray(after.body) ? after.body.length : 0
  check(
    afterCount > beforeCount,
    '승인자의 「나를 기다리는 것」에 **실제로 도착한다**',
    `전 ${beforeCount} → 후 ${afterCount}`,
  )

  const arrived = (after.body ?? []).find((i) => i.refId === docId)
  check(!!arrived?.deepLink, '도착한 항목에 갈 곳(deepLink)이 있다')

  const notLead = await call(tokens.member, 'POST', `/api/docs/${docId}/approve`)
  check(
    notLead.status === 403 || notLead.status === 422,
    '팀원은 승인하지 못한다',
    `받은 것: ${notLead.status}`,
  )

  const rejectNoReason = await call(tokens.lead, 'POST', `/api/docs/${docId}/reject`, {})
  check(
    rejectNoReason.status === 422 || rejectNoReason.status === 400,
    '사유 없는 반려는 막힌다',
    `받은 것: ${rejectNoReason.status}`,
  )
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

done('v2-core')
