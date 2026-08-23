import { SetMetadata } from '@nestjs/common'

/** 이 데코레이터가 붙은 엔드포인트는 인증 가드를 통과한다 — 로그인 등 */
export const IS_PUBLIC = 'isPublic'
export const Public = () => SetMetadata(IS_PUBLIC, true)
