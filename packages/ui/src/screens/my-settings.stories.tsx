import type { Meta, StoryObj } from '@storybook/react-vite'
import { MySettings } from './my-settings'

/**
 * 내 설정 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 내 AI 키 — 기본값 / 내 키를 넣은 뒤 · 알림을 전부 끈 모습 · 테마
 * - 내 MCP 서버 — 없음 · stdio 등록 · 꺼 둔 것 · 서버 설정에서 온 것(고칠 수 없음)
 * - 외부 도구 연결 — 토큰 없음 · 방금 만든 토큰(한 번만 보임) · 끊은 토큰
 */
const meta = {
  title: '화면/내 설정',
  component: MySettings,
} satisfies Meta<typeof MySettings>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기와 같은 상태 — 알림 · 내 AI 키 · 내 MCP 서버 · 외부 도구 연결. */
export const Default: Story = {
  name: '기본',
}
