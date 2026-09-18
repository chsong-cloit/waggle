/**
 * 스킬을 **볼 수 있는가** — 판정은 여기 한 곳이다.
 *
 * 전에는 이 한 줄이 `skill.service.ts` 안에 손으로 두 번 적혀 있었고, 나중에 붙은
 * «검사»·«시험»·«지난 판» 세 길은 아예 적지 않았다. 그래서 id 만 알면 남의 개인
 * 스킬이 열렸고, 지난 판은 판 행을 통째로 내줘서 단계·프롬프트·본문·딸린 파일까지
 * 새어 나갔다. 규칙이 여러 벌이면 길이 늘 때 한 벌씩 빠진다 — 그래서 한 벌만 둔다.
 */

/** 판정에 필요한 것 전부. 스킬 행의 나머지는 여기 오지 않는다. */
export interface SkillVisibility {
  ownerId: string | null
  published: boolean
}

/**
 * 공통 스킬(`published`)은 누구나 본다. 개인 스킬은 **주인만** 본다.
 *
 * 주인 없는 비공개 스킬(`ownerId: null` + `published: false`)은 아무도 못 본다 —
 * 함께 실려 오는 스킬을 내렸을 때의 상태다. 「주인이 없으니 누구나」로 읽으면
 * 내리는 행위가 오히려 문을 여는 셈이 된다.
 */
export function canSee(skill: SkillVisibility | null | undefined, userId: string): boolean {
  if (!skill) return false
  return skill.published || (skill.ownerId !== null && skill.ownerId === userId)
}
