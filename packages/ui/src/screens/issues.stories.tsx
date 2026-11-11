import type { Meta, StoryObj } from '@storybook/react-vite'
import { Issues } from './issues'

/**
 * 이슈 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 이슈 0건 · 조건에 맞는 이슈 없음 · 에픽으로 걸러 들어옴(`#/issues?epic=`)
 * - 자연어로 조건 만들기(성공 · 실패 · AI 미연결 · 오프라인)
 * - 여러 건을 한꺼번에 고친 뒤(되돌리기 줄) · 열 고르기 · 조건 저장
 */
const meta = {
  title: '화면/이슈',
  component: Issues,
} satisfies Meta<typeof Issues>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기와 같은 상태 — 이슈 목록과 저장된 조건. */
export const Default: Story = {
  name: '기본',
}
