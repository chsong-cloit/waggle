import { BadRequestException, type PipeTransform } from '@nestjs/common'
import type { ZodType } from 'zod'

/**
 * 입력 검증은 `@waggle/contracts` 의 zod 스키마로만 한다 — 서버와 클라이언트가 **같은 스키마**를
 * 쓰는 것이 계약 단일 출처의 실질이다. 별도 DTO 클래스를 두지 않는다.
 */
export class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const parsed = this.schema.safeParse(value)
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
        .join(', ')
      throw new BadRequestException(detail)
    }
    return parsed.data
  }
}
