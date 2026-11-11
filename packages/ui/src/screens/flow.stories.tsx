import type { Meta, StoryObj } from '@storybook/react-vite'
import { Flow } from './flow'

/**
 * 리포트 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 지표마다 데이터 없음 — 집계할 날 없음 · 비교할 스프린트 없음 · 그릴 점 없음 · 기록된 사건 없음 · 에픽 없음
 * - 기간 · 스프린트를 바꾼 모습 · 회고 초안(받은 뒤 · AI 미연결) · 불러오지 못함
 */
const meta = {
  title: '화면/리포트',
  component: Flow,
} satisfies Meta<typeof Flow>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기와 같은 상태 — 리포트 지표와 사건. */
export const Default: Story = {
  name: '기본',
}
