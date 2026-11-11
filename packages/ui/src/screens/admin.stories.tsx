import type { Meta, StoryObj } from '@storybook/react-vite'
import { Admin } from './admin'

/**
 * 조직 설정 — 지금은 기본 스토리 하나다(미리보기 `preview.html` 과 같은 고정 데이터).
 *
 * 상태별 스토리는 아직 없다 — 더할 것:
 * - 배포된 것도 후보도 없음(한 줄) · 관리자가 아닌 사람이 주소로 들어옴(두 줄만)
 * - 불러오지 못함 · 오프라인(배포 · 내리기 잠김) · AI 진단 — 응답 / 그림 읽기 / 실패
 * - 팀원 추가 창과 초대 링크 · 팀원 정보 바꾸기
 */
const meta = {
  title: '화면/조직 설정',
  component: Admin,
} satisfies Meta<typeof Admin>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기와 같은 상태 — 스킬 배포 · 팀원 · AI 진단. */
export const Default: Story = {
  name: '기본',
}
