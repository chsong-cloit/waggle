import type { Meta, StoryObj } from '@storybook/react-vite'
import { DocSession } from './doc-session'

/**
 * 문서 세션 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 시작 화면(세션 없음) · 빈 대화 · 올린 데이터 없음 · 닫힌 세션
 * - 도는 턴 · 실패한 턴(상태 줄의 이유) · 남의 세션 id(세션을 찾을 수 없음) · 오프라인 · AI 미연결
 * - 팀 문서를 실은 보고(실린 것 · 일부 · 뺀 것) · 문서 고정 · 격리 실행 결과 · 산출물을 문서로 내보내기
 */
const meta = {
  title: '화면/문서 세션',
  component: DocSession,
} satisfies Meta<typeof DocSession>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기와 같은 상태 — 세션 하나가 열려 있고 산출물과 올린 데이터가 선다. */
export const Default: Story = {
  name: '기본',
}
