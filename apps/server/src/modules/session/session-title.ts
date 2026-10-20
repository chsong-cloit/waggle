import { BadRequestException } from '@nestjs/common'

/** 세션 이름의 상한 — 이슈 제목(`contracts/issue.ts` 의 200자)과 같다. 이슈에서 연 세션은 이슈 제목이 곧 이름이다. */
export const SESSION_TITLE_MAX = 200

/**
 * 「이름 바꾸기」로 받은 세션 이름 — **앞뒤 공백을 지운 것**을 돌려주고, 못 쓰는 값이면 400.
 *
 * 코딩 세션(`PATCH /api/sessions/:id`)과 문서 세션(`PATCH /api/doc-sessions/:id`)이 같은 규칙을 쓴다 —
 * 두 화면의 이름 칸이 같은 조작이라, 한쪽에서만 빈 이름이 저장되면 사람은 둘을 따로 외워야 한다.
 * 빈 이름은 받지 않는다: 목록에서 그 세션을 가리킬 말이 사라진다.
 */
export function sessionTitle(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new BadRequestException({ code: 'validation_failed', message: '세션 이름은 글자여야 합니다.' })
  }
  const title = raw.trim()
  if (!title) throw new BadRequestException({ code: 'validation_failed', message: '세션 이름을 적어 주세요.' })
  if (title.length > SESSION_TITLE_MAX) {
    throw new BadRequestException({
      code: 'validation_failed',
      message: `세션 이름은 ${SESSION_TITLE_MAX}자까지입니다.`,
    })
  }
  return title
}
