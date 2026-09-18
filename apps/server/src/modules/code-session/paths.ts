/**
 * 경로를 견주는 일.
 *
 * 승인한 폴더와 브로커가 실제로 연 폴더가 같은지 확인하려면 글자 비교로는
 * 부족하다. 느슨하면 엉뚱한 폴더를 읽고, 빡빡하면 멀쩡한 승인이 거절당한다.
 */

/**
 * 두 경로가 같은 곳을 가리키는가.
 *
 * 글자로만 견주면 안 된다 — macOS 에서 `/tmp` 는 `/private/tmp` 의 심링크라
 * 같은 폴더가 두 이름으로 온다. 끝의 빗금과 `~` 도 마찬가지다.
 */
export function samePath(a: string, b: string): boolean {
  const norm = (p: string) =>
    p.trim()
      .replace(/^~(?=\/|$)/, process.env.HOME ?? '~')   // ~ 는 홈으로
      .replace(/^\/private\/(tmp|var)\b/, '/$1')        // macOS 심링크
      .replace(/\/+$/, '')                              // 끝 빗금
  return norm(a) === norm(b)
}


/* ── 열어 둔 폴더 목록 ──────────────────────────────────
 *
 * 앱은 폴더를 **여럿** 연다 — 사람이 에픽마다 세션을 열고, 에픽마다 저장소가
 * 다르기 때문이다. 아래 셋이 지키려는 것은 한 가지다:
 * **폴더가 늘어나는 것은 폴더가 닫히는 것과 다르다.**
 *
 * 예전에는 연결이 폴더를 하나만 알았다. 그래서 세션을 하나 더 여는 일이
 * 「폴더가 바뀌었다」가 되어 앞 세션에서 돌던 명령이 전부 버려졌고, 사람에게
 * 보이는 것은 「승인 폴더가 … 로 바뀌었습니다」 한 줄뿐이었다.
 *
 * (교환대 `broker.hub.ts` 는 Nest 가 들고 있어 단위 시험으로 못 부른다 —
 *  데코레이터가 붙어 있다. 그래서 «판단» 은 여기, 잎에 둔다.)
 */

/**
 * 앱이 알린 목록을 **열린 폴더 집합**으로.
 *
 * 순서가 뜻을 갖는다 — 맨 앞이 가장 최근에 연 것이고, 폴더를 지정하지 않은
 * 명령이 거기서 돈다. 같은 곳을 가리키는 두 이름(`/tmp` 와 `/private/tmp`)은
 * 하나로 친다: 두 벌로 들고 있으면 「열고 있는데 안 열고 있다」가 된다.
 */
export function openSet(list: string[]): string[] {
  const out: string[] = []
  for (const raw of list) {
    // 끝 빗금만 턴다. 그 이상은 손대지 않는다 — 이 문자열은 **앱과 화면에 그대로
    // 돌아간다**(오류 문구·「지금 열린 폴더」). 서버가 자기 집 경로(`~`)로 펴 버리면
    // 사람이 모르는 경로가 사람에게 보인다.
    const clean = (typeof raw === 'string' ? raw.trim() : '').replace(/(.)\/+$/, '$1')
    if (!clean || out.some((o) => samePath(o, clean))) continue
    out.push(clean)
  }
  return out
}

/** 이 폴더를 열고 있는가. */
export function isOpen(open: string[], path: string): boolean {
  return open.some((o) => samePath(o, path))
}

/**
 * 새 목록에서 **사라진** 폴더들 — 그러니까 진짜로 닫힌 것들.
 *
 * 더해진 폴더는 여기 안 나온다. 그게 요점이다: 세션을 하나 더 열었다고 해서
 * 먼저 열려 있던 세션의 일이 끊기면 안 된다.
 */
export function closedSince(before: string[], after: string[]): string[] {
  return before.filter((b) => !isOpen(after, b))
}
