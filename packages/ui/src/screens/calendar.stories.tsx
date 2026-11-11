import type { Meta, StoryObj } from '@storybook/react-vite'
import { Calendar } from './calendar'

/**
 * 캘린더 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 일정 없는 달 · 종일 일정 · 여러 날에 걸친 일정 · 달을 옮긴 모습
 * - 일정 만들기 창(제목 없음) · 이슈에 이어 놓은 일정 · 저절로 선 일정(고칠 수 없음) · 오프라인
 */
const meta = {
  title: '화면/캘린더',
  component: Calendar,
} satisfies Meta<typeof Calendar>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기와 같은 상태 — 팀 일정과, 스프린트 · 이슈 마감에서 저절로 선 일정. */
export const Default: Story = {
  name: '기본',
}
