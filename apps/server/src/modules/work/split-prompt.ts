/**
 * 쪼개기 후보 한 건의 **모양** — 에픽 → 스토리와 이슈 → 하위태스크가 같은 규칙을 쓴다.
 *
 * 예전 쪼개기는 제목 한 줄과 완료 조건 몇 개만 받았다. 그래서 나온 후보는
 * 「로그인 기능」·「API 구현」처럼 **제목을 다시 쓴 것**에 가까웠고, 만들고 나면
 * 담당자가 이슈를 열어 무엇을 하는 일인지부터 다시 적어야 했다. 쪼개기가 한 일은
 * 이슈 껍데기를 N개 찍어 낸 것뿐이다.
 *
 * 그래서 요구하는 칸을 넓히고(설명·완료 조건·크기), **못 쓰는 문장이 무엇인지**를
 * 프롬프트에 박아 둔다. 「구현한다」는 완료 조건이 아니다 — 끝났는지 아닌지를
 * 아무도 판정할 수 없기 때문이다.
 */

import { ulid } from 'ulid'
import { SIZES } from '@waggle/contracts'

/** 정규화된 후보 한 건. 모델 응답을 그대로 쓰지 않고 **항상 이 모양으로** 접는다. */
export interface SplitItem {
  title: string
  description: string
  dod: Array<{ id: string; text: string; checked: boolean }>
  size: number | null
}

/**
 * 후보 한 건에 요구하는 것. `unit` 은 «이슈»·«하위태스크» 처럼 부르는 이름이다.
 *
 * `extra` 로 그 자리에만 해당하는 규칙(타입 선택 등)을 덧붙인다.
 */
export function splitItemRule(unit: string, extra = ''): string {
  return `각 ${unit}마다 아래를 모두 채우세요. 빈 칸이나 자리만 채우는 문장은 후보를 못 쓰게 만듭니다.
- title: 무엇을 되게 하는지 한 줄(40자 안팎). 「~ 기능」·「~ 개선」 같은 명사 나열 말고 **동작**으로 쓰세요.
- description: 3~6문장. ① 무엇을 만드는가 ② 왜 필요한가 — 근거에 적힌 문제·요청을 그대로 짚어서 ③ 손대는 범위와 **범위 밖**은 무엇인가.
- dod: 검증 가능한 완료 조건 2~5개. 「~하면 ~가 보인다」처럼 **관찰 가능한 결과**로 쓰세요. 「구현한다」·「테스트한다」·「확인한다」는 완료 조건이 아닙니다 — 끝났는지 판정할 수 없습니다.
- size: ${SIZES.join('/')} 중 하나. 하루 안팎이면 1~2, 며칠이면 3~5로 잡으세요.
- cites: 근거로 삼은 번호.${extra ? `\n${extra}` : ''}

같은 일을 둘로 쪼개지 마세요. 기존 목록과 겹치는 것은 내지 마세요.
설명과 완료 조건은 **근거에 적힌 말**로 쓰고, 근거에 없는 기술 스택·일정·담당자를 지어내지 마세요.`
}

/** 모델이 낸 한 건 → 저장 가능한 모양. 규격 밖은 조용히 버리지 말고 **비운다**. */
export function normalizeSplitItem(raw: any): SplitItem {
  const size = typeof raw?.size === 'number' && (SIZES as readonly number[]).includes(raw.size) ? raw.size : null
  return {
    title: String(raw?.title ?? '').trim(),
    description: typeof raw?.description === 'string' ? raw.description.trim() : '',
    dod: normalizeDod(raw?.dod),
    size,
  }
}

/**
 * 완료 조건 정규화 — 문자열 배열이든 `{text}` 배열이든 같은 모양으로 접는다.
 *
 * 빈 항목은 버린다. 체크박스만 있고 글이 없는 줄은 전이 검증에서 «영원히 안 끝나는 조건»이 된다.
 */
export function normalizeDod(raw: unknown): Array<{ id: string; text: string; checked: boolean }> {
  if (!Array.isArray(raw)) return []
  return raw
    .map((d) => (typeof d === 'string' ? d : typeof d?.text === 'string' ? d.text : ''))
    .map((t) => t.trim())
    .filter((t) => t !== '')
    .map((text) => ({ id: ulid(), text, checked: false }))
}
