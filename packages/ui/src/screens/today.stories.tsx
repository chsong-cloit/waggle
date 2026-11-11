import type { Meta, StoryObj } from '@storybook/react-vite'
import { Today } from './today'

/**
 * 홈 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 세 절이 모두 빈 날 · 내 이슈만 빔 · 일정만 빔 · 진행 중인 스프린트 없음(시작 링크는 권한이 있는 사람에게만)
 * - 절 하나만 실패(그 절에서 다시 시도 — 나머지는 보인다) · 오프라인(마지막으로 받은 내용 · 인라인 처리 잠김)
 * - AI 미연결 배너 · 대기 항목을 인라인으로 처리한 뒤 · 절 차례를 바꾼 배치(`homeLayout`)
 */
const meta = {
  title: '화면/홈',
  component: Today,
} satisfies Meta<typeof Today>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기와 같은 상태 — 나를 기다리는 것 · 내 이슈 · 오늘 일정 · 스프린트. */
export const Default: Story = {
  name: '기본',
}
