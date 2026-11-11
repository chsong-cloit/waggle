import type { Meta, StoryObj } from '@storybook/react-vite'
import { Skills } from './skills'

/**
 * 스킬 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 스킬 0건 · 스킬 한 장이 열린 채(`initialSkillId`) · 단계 없음 · 본문 없음 · 옛 버전 보기
 * - 묶음 가져오기 창(`skill-import.tsx`) — 검사 통과 / 거절 사유 · 산출물에서 초안 만들기
 * - 배포된 것 / 초안 · 가져온 묶음의 출처 표시 · 팀원에게 안 보이는 단추
 */
const meta = {
  title: '화면/스킬',
  component: Skills,
} satisfies Meta<typeof Skills>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기와 같은 상태 — 스킬 목록. */
export const Default: Story = {
  name: '기본',
}
