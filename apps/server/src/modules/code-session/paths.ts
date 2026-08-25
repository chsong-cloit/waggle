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
