import { Module } from '@nestjs/common'
import { SkillService } from './skill.service.js'
import { SkillController } from './skill.controller.js'

/** 스킬 모듈 — T-73~T-74 */
@Module({
  controllers: [SkillController],
  providers: [SkillService],
  exports: [SkillService],
})
export class SkillModule {}
