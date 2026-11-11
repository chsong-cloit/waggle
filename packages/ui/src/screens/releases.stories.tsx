import type { Meta, StoryObj } from '@storybook/react-vite'
import { Releases } from './releases'

/**
 * 릴리스 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 릴리스 0건 · 담긴 이슈 없음 · 담을 수 있는 이슈 없음 · 이 릴리스를 불러오지 못함
 * - 릴리스 노트 초안(받은 뒤 · 담긴 완료 이슈가 없어 못 만듦) · 내보낸 릴리스(잠김) · 새 릴리스 만들기
 */
const meta = {
  title: '화면/릴리스',
  component: Releases,
} satisfies Meta<typeof Releases>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기와 같은 상태 — 릴리스 목록과 담긴 이슈. */
export const Default: Story = {
  name: '기본',
}
