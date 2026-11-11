import type { Meta, StoryObj } from '@storybook/react-vite'
import { Backlog } from './backlog'

/**
 * 백로그 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 백로그가 빔 · 스프린트에 담긴 것 없음 · 끝난 스프린트가 없어 용량을 견줄 값이 없음
 * - 스프린트 만들기 창(이름 없음 · 종료일이 시작일보다 앞섬) · 진행 중인 스프린트가 있어 시작할 수 없음
 * - 스프린트 삭제 뒤(담긴 이슈가 백로그로) · 순서를 바꾼 뒤 · 팀원에게 안 보이는 단추
 */
const meta = {
  title: '화면/백로그',
  component: Backlog,
} satisfies Meta<typeof Backlog>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기와 같은 상태 — 계획 중 · 진행 중 스프린트와 백로그. */
export const Default: Story = {
  name: '기본',
}
