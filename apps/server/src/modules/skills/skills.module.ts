import { Global, Module } from '@nestjs/common'
import { SkillService } from './skill.service.js'

/** 스킬 해석·인덱스·컴파일은 `skills` 단독 소유다 — 상태가 없다(AD-17). */
@Global()
@Module({ providers: [SkillService], exports: [SkillService] })
export class SkillsModule {}
