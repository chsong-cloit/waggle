import { Module } from '@nestjs/common'
import { SkillService } from './skill.service.js'
import { SkillController } from './skill.controller.js'
import { SeedSkillService } from './seed-skill.service.js'

/** 스킬 모듈 — T-73~T-74 */
@Module({
  controllers: [SkillController],
  // 함께 실려 오는 스킬을 부팅 때 DB 로 올린다 — 이미지에만 있고 아무도 안 읽던 것(AD-17).
  providers: [SkillService, SeedSkillService],
  exports: [SkillService],
})
export class SkillModule {}
