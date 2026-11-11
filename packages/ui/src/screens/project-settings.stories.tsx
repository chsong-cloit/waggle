import type { Meta, StoryObj } from '@storybook/react-vite'
import { ProjectSettings } from './project-settings'

/**
 * 프로젝트 설정 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 탭마다 하나씩 — 일반 · 상태 · 워크플로 · 이슈 타입 · 필드 · 화면 배치 · 보드 · 컴포넌트 · 권한 · 알림 · 자동화 · MCP
 * - 팀원이 주소로 들어옴(한 줄만) · 저장 실패(값 되돌림) · 오프라인(편집 잠김)
 * - 상태 교체 영향 미리보기(고립 이슈) · 워크플로 편집기 · 자동화 규칙 시험 실행과 실행 기록
 */
const meta = {
  title: '화면/프로젝트 설정',
  component: ProjectSettings,
} satisfies Meta<typeof ProjectSettings>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기와 같은 상태 — 첫 탭. */
export const Default: Story = {
  name: '기본',
}
