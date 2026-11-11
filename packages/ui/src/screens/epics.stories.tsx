import type { Meta, StoryObj } from '@storybook/react-vite'
import { Epics } from './epics'

/**
 * 에픽 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 에픽 0개(화면 가운데 큰 단추 하나) · 불러오지 못함 · 오프라인 · AI 미연결(AI 단추 비활성과 사유)
 * - 상세 패널이 열린 채(`initialEpicId`) · 팀 문서 0건(근거 칸 경고 테두리)
 * - AI 초안(근거 칩 · 되풀이라 버린 칸) · 이슈로 쪼개기 후보 · 새 에픽 만들기
 */
const meta = {
  title: '화면/에픽',
  component: Epics,
} satisfies Meta<typeof Epics>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기와 같은 상태 — 에픽 셋(진행 · 지연 · 예정)과 의존 · 릴리스 표시. */
export const Default: Story = {
  name: '기본',
}
