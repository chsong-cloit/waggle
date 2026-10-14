import { z } from 'zod'
import { SKILL_FILE_BYTES } from './skill-package.js'

/**
 * 스킬 만들기·고치기·새 판 — 화면 편집기가 보내는 것.
 *
 * 묶음 가져오기(`skill-package.ts`)는 폴더를 받고, 여기는 **칸 하나하나**를 받는다.
 * 예전에는 이 셋이 아무 모양이나 받았다 — `steps` 에 객체를 보내면 저장은 되고,
 * 그 판을 «검사»하는 순간 `steps.forEach is not a function` 으로 500 이 났다.
 * 받는 자리에서 막으면 읽는 자리마다 따로 막을 것이 없다.
 */

/**
 * 스킬 이름 — `/이름` 으로 부른다.
 *
 * 줄바꿈·빗금이 있으면 부를 수 없고, 앞이 공백이면 `/ 이름` 이 된다.
 * 가져오기 해석기(서버 `skill-package.ts`)와 **같은 규칙**이다 — 화면에서 만든 이름과
 * 폴더에서 온 이름이 다른 규칙을 따르면 한쪽만 `/` 로 불린다.
 */
export const SKILL_NAME_PATTERN = /^[^\s/][^\n/]{0,63}$/

export const SkillName = z
  .string()
  .trim()
  .regex(SKILL_NAME_PATTERN, '이름은 64자 이하로, 줄바꿈·빗금 없이 적습니다.')

/** 설명 — 가져오기도 같은 길이에서 자른다. */
const Descript = z.string().max(1_024)

export const SkillCreateRequest = z
  .object({ name: SkillName, descript: Descript.optional() })
  .strict()
export type SkillCreateRequest = z.infer<typeof SkillCreateRequest>

export const SkillUpdateRequest = z
  .object({ name: SkillName.optional(), descript: Descript.optional() })
  .strict()
export type SkillUpdateRequest = z.infer<typeof SkillUpdateRequest>

/**
 * 단계 칸 하나 — `SkillVersion.steps` 의 원소.
 *
 * 세 곳이 이 모양을 낳는다 — 화면 편집기(`{ title, grounds: [], ask, check }`),
 * 가져오기 해석기(`grounds`·`inputs` 는 문자열 목록, `note` 는 지시문), 예전 편집기
 * (`inputs`·`grounds` 를 객체로). 그래서 `inputs`·`grounds` 는 **목록이든 객체든** 받는다
 * (`expandSkillCommand` 의 `asList` 가 둘 다 읽는다). 그 밖의 키는 받지 않는다.
 */
export const SkillStepInput = z
  .object({
    title: z.string().max(500),
    inputs: z.union([z.array(z.string()), z.record(z.string(), z.unknown())]).optional(),
    grounds: z
      .union([z.array(z.union([z.string(), z.record(z.string(), z.unknown())])), z.record(z.string(), z.unknown())])
      .optional(),
    ask: z.string().optional(),
    check: z.string().optional(),
    /** 단계의 지시문 — 가져온 스킬은 실제 절차가 여기 있다. 화면은 안 그리고 그대로 돌려보낸다. */
    note: z.string().max(SKILL_FILE_BYTES).optional(),
  })
  .strict()
export type SkillStepInput = z.infer<typeof SkillStepInput>

/**
 * 새 판. `body` 를 안 보내면 **지난 판의 본문을 이어받는다** — 단계 편집기는 단계만
 * 보낼 수 있고, 그때 본문이 통째로 사라지면 안 된다.
 */
export const SkillVersionRequest = z
  .object({
    steps: z.array(SkillStepInput).max(200),
    body: z.string().max(SKILL_FILE_BYTES).optional(),
  })
  .strict()
export type SkillVersionRequest = z.infer<typeof SkillVersionRequest>

/** 산출물 몇 개에서 스킬 단계 초안을 뽑는다 — **내가 만든 실행의 산출물만** 쓰인다. */
export const SkillDraftRequest = z
  .object({ artifactIds: z.array(z.string().min(1).max(64)).min(1).max(50) })
  .strict()
export type SkillDraftRequest = z.infer<typeof SkillDraftRequest>
