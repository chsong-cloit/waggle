import type { Meta, StoryObj } from '@storybook/react-vite'
import { Trace } from './trace'

/**
 * 실행 이력 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 실행 기록 없음 · 실행 한 건이 열린 채(`#/trace?run=`) — 단계 · 산출물 · 입력값 · 기록된 호출
 * - 근거의 «그때 원문» — 지금은 게시본이 없음 · 지금 판에는 그 절이 없음
 * - 감사 기록 탭(기록된 행위 없음 · 옛 문서 승인 행위 이름) · 거르개 · 팀원이 볼 때(자기 것만)
 */
const meta = {
  title: '화면/실행 이력',
  component: Trace,
} satisfies Meta<typeof Trace>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기와 같은 상태 — 실행 목록. */
export const Default: Story = {
  name: '기본',
}
