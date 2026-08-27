import { BROKER_READ_MANY_CAP } from '@waggle/contracts'

/**
 * 파일 여러 개를 **몇 묶음으로 나눠 물을 것인가.**
 *
 * `BrokerSession` 에서 떼어 낸 이유는 둘이다. 하나는 이 판단이 왕복 수를 정하고,
 * 왕복 수가 곧 «그동안 다른 세션이 얼마나 굶는가» 이기 때문이다. 다른 하나는
 * 이 파일이 아무것도 안 물고 아무 상태도 없어서 **그냥 시험해 볼 수 있기** 때문이다.
 */

/**
 * 한 묶음의 상한 — 개수와 용량 둘 다. 둘 중 **먼저 닿는 쪽**에서 끊는다.
 *
 * 개수만으로 자르면 큰 파일이 몰린 묶음이 수십 MB 짜리 응답이 된다. 용량만으로
 * 자르면 크기를 모르는 호출부가 상한을 못 쓴다. 그래서 둘 다 본다.
 *
 * 개수 상한은 **앱이 받는 상한과 같아야 한다** — 앱은 넘치는 만큼을 말없이
 * 잘라 내므로, 여기가 더 크면 증상은 「어떤 파일이 색인에서 계속 빠진다」로 나온다.
 */
const BATCH_COUNT = BROKER_READ_MANY_CAP
const BATCH_BYTES = 2 * 1024 * 1024
/** 크기를 모를 때 한 파일을 이만큼으로 친다 — 그러면 묶음이 16개로 잘린다. */
const ASSUMED_BYTES = 128 * 1024

/**
 * @param sizes 알고 있으면 준다(`tree()` 가 준다). 그러면 묶음이 용량에 맞게 커진다.
 */
export function chunkReads(paths: string[], sizes?: Map<string, number>): string[][] {
  const out: string[][] = []
  let batch: string[] = []
  let bytes = 0

  for (const path of paths) {
    const size = sizes?.get(path) ?? ASSUMED_BYTES
    // 한 파일이 혼자서 상한을 넘어도 **묶음은 만든다** — 안 그러면 그 파일은
    // 영영 안 보내지고, 부르는 쪽에는 「없는 파일」로 보인다.
    if (batch.length > 0 && (batch.length >= BATCH_COUNT || bytes + size > BATCH_BYTES)) {
      out.push(batch)
      batch = []
      bytes = 0
    }
    batch.push(path)
    bytes += size
  }
  if (batch.length > 0) out.push(batch)

  return out
}

/**
 * 묶음 응답에서 **읽힌 것만** 거둔다.
 *
 * 못 읽은 것을 빈 문자열로 채우지 않는다 — 그러면 「빈 파일」과 구별되지 않고,
 * 색인은 심볼 0개짜리 파일을 정상으로 세고, 체크포인트는 빈 내용을 되돌린다.
 */
export function collectReads(
  files: Array<{ path: string; content: string | null }>,
  into = new Map<string, string>(),
): Map<string, string> {
  for (const f of files) {
    if (typeof f.content === 'string') into.set(f.path, f.content)
  }
  return into
}
