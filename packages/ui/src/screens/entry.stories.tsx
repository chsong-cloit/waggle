import type { Meta, StoryObj } from '@storybook/react-vite'
import { signOut } from '@/preview/story'
import { Entry } from './entry'

/**
 * 로그인 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 로그인하는 중(단추 진행 표시) · 자격 증명 오류 · 세션 만료 안내 · 서버 무응답(입력은 그대로)
 * - 초대 링크로 들어와 비밀번호를 정하는 모드(`#/entry?invite=`)
 * - 로그아웃 확인 창(`LogoutButton`) · 세션 확인 중 한 줄(셸 `App.tsx` 쪽)
 */
const meta = {
  title: '화면/로그인',
  component: Entry,
} satisfies Meta<typeof Entry>

export default meta
type Story = StoryObj<typeof meta>

/** 로그인 전 — 아이디와 비밀번호를 받는 기본 모습. */
export const Default: Story = {
  name: '기본',
  beforeEach: () => signOut(),
}
