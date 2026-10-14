import { ForbiddenException, UnprocessableEntityException } from '@nestjs/common'
import type { PrismaService } from '../../prisma.service.js'
import { InvalidInput } from './work-rules.js'

/**
 * **설정성 쓰기는 팀장·관리자만 한다** — 프로젝트 생성·수정, 상태·워크플로 저장,
 * 스프린트 생성·시작·종료·수정·삭제.
 *
 * 화면이 버튼을 감추는 것은 규칙이 아니다. 주소를 아는 사람은 버튼 없이도 부르고,
 * 그러면 팀원 한 명이 팀 전체의 보드 열·전이 규칙·진행 중인 스프린트를 바꾼다.
 *
 * 역할은 **요청마다 DB 의 `User.role`** 에서 읽는다. 세션에 실어 두면 관리자가 역할을
 * 내려도 그 사람이 다시 로그인할 때까지 옛 역할로 설정을 바꾼다(`mcp.controller` 와 같은 방식).
 */
export async function assertLeadOrAdmin(prisma: PrismaService, userId: string | undefined, message: string): Promise<void> {
  const user = userId
    ? await prisma.user.findUnique({ where: { id: userId }, select: { role: true, active: true } })
    : null
  if (user?.active && (user.role === 'lead' || user.role === 'admin')) return
  throw new ForbiddenException({ code: 'forbidden', message })
}

/**
 * 순수 판정(`work-rules.ts`)이 거절한 입력을 **422 validation_failed** 로 옮긴다.
 * 판정 쪽은 HTTP 를 모르고, 여기서 한 번만 옮긴다.
 */
export function rejectInvalid<T>(judge: () => T): T {
  try {
    return judge()
  } catch (e) {
    if (e instanceof InvalidInput) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: e.message })
    }
    throw e
  }
}
