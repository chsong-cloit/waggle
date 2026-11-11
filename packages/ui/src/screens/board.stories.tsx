import type { Meta, StoryObj } from '@storybook/react-vite'
import { Board } from './board'

/**
 * 보드 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 진행 중인 스프린트 없음 · 스프린트에 담긴 이슈 없음 · 조건에 맞는 카드 없음
 * - 스프린트 종료 창(`openClose`) — 미완료 이슈 있음 / 없음 · 다음 스프린트가 아직 없음
 * - 카드를 옮기다 전이가 막힘 · AI 쪼개기 후보 · 분류(가로 묶음)를 바꾼 모습
 */
const meta = {
  title: '화면/보드',
  component: Board,
} satisfies Meta<typeof Board>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기와 같은 상태 — 진행 중인 스프린트의 카드가 상태 열에 선다. */
export const Default: Story = {
  name: '기본',
}
