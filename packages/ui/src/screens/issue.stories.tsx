import type { Meta, StoryObj } from '@storybook/react-vite'
import { IssueDetail } from './issue'

/**
 * 이슈 상세 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 이슈를 찾을 수 없음 · 코멘트 없음 · 완료 조건 없음 · 이어 놓은 이슈 없음
 * - AI 초안 · 추정 불가(비교할 과거 이슈 없음) · 근거 없음(에픽에 들어 있지 않음) · AI 미연결
 * - 하위 이슈 쪼개기 후보와 만든 뒤 되돌리기 · 상태 전이가 막힘(예외 사유) · 남이 먼저 고쳐 막힌 저장
 * - 첨부 — 그림은 원본, 그 밖은 요약 · 읽는 중 · 못 읽음
 */
const meta = {
  title: '화면/이슈 상세',
  component: IssueDetail,
} satisfies Meta<typeof IssueDetail>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기와 같은 상태 — WGL-118 한 건(코멘트 · 활동 · 첨부 · 완료 조건). */
export const Default: Story = {
  name: '기본',
  args: { issueKey: 'WGL-118' },
}
