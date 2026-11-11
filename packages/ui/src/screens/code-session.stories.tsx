import type { Meta, StoryObj } from '@storybook/react-vite'
import { userEvent, within } from 'storybook/test'
import * as f from '@/preview/fixtures'
import { route } from '@/preview/mock-api'
import { asDesktop, mock } from '@/preview/story'
import { openRunningSession, openSession } from '@/preview/code-session-story'
import { CodeSession } from './code-session'

/**
 * 코딩 세션 — 화면 상태별. 승인 카드는 `code-session.cards.stories.tsx` 에 따로 있다.
 *
 * 기본은 **웹으로 연 모습**이다(앱 브리지 없음 — 작업 폴더는 경로를 적는다). 앱에서만 다른 자리는
 * «앱에서» 스토리가 브리지를 세워 띄운다.
 *
 * 아직 스토리가 없는 상태 — 필요할 때 더한다:
 * - 닫힌 세션(입력 잠김) · 세션을 찾을 수 없음(남의 세션 id) · 서버에 닿지 못함(오프라인 띠)
 * - 계획 모드 띠 · 자동 승인 모드 · 격리 트리 브랜치 칩의 메뉴(가져오기 · 버리기 · 남겨두기)
 * - 앞 세션 폴더를 이어받았다는 안내 줄 · 이전 진행 상황 «이어가기» 띠
 * - 실패한 턴(사유 문구) · 멈춘 턴 · 끼어들기 안내
 * - 오른쪽 판 — 변경(복원 지점 · git) · 파일 · 브라우저(앱 전용) · 터미널(도는 명령과 출력) · 정보의 «로컬 접근»
 * - 완료 조건 대조 · 이슈 코멘트 · 상태 이동 카드의 반영 뒤 모습, 검증 카드(실패 출력 · 재시도)
 * - 앱은 붙었는데 폴더를 못 연 경우(머리줄 폴더 칩의 경고)
 */
const meta = {
  title: '화면/코딩 세션',
  component: CodeSession,
} satisfies Meta<typeof CodeSession>

export default meta
type Story = StoryObj<typeof meta>

/** 미리보기(`preview.html`)와 같은 상태 — 세션 셋, 첫 세션이 열려 있고 답 · 편집 · 완료 조건 · 코멘트 · 상태 이동이 선다. */
export const Default: Story = { name: '기본' }

export const StartNoFolder: Story = {
  name: '시작 화면 — 작업 폴더 없음',
  // 세션이 하나도 없으면 시작 화면이 바로 선다. 폴더를 고르기 전에는 «보내기» 가 꺼져 있다.
  beforeEach: () => mock(route('GET /api/sessions', [])),
}

export const StartFolderPrefilled: Story = {
  name: '시작 화면 — 앞 세션 폴더가 미리 채워짐',
  // 같은 에픽의 앞 세션(닫힌 것)에 걸려 있던 폴더를 제안으로 채운다 — 열린 세션이 없어 «새 세션» 을 눌러 들어간다
  beforeEach: () => mock(route('GET /api/sessions', [f.sessions[2]])),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: /새 세션/ }))
  },
}

export const StartInApp: Story = {
  name: '시작 화면 — 앱에서 (폴더 선택 단추)',
  // 앱에서는 경로를 적지 않는다 — «폴더 선택» 이 OS 의 폴더 고르기 창을 띄운다(여기서는 정해 둔 경로가 온다)
  beforeEach: () => { asDesktop(); mock(route('GET /api/sessions', [])) },
}

export const SessionWithoutFolder: Story = {
  name: '폴더 없는 세션 — 띠와 «작업 폴더 없음» 칩',
  // 머리줄에 경고 칩, 입력 위에 고르는 띠. 고르기 전에는 «보내기» 가 꺼져 있다.
  beforeEach: () => openSession({ empty: true, grants: [] }),
}

export const SessionWithoutFolderInApp: Story = {
  name: '폴더 없는 세션 — 앱에서',
  beforeEach: () => { asDesktop(); openSession({ empty: true, grants: [] }) },
}

export const RunningTurn: Story = {
  name: '도는 중인 턴',
  // 생각 · 할 일 · 쓰는 중인 답. 입력 자리는 «지시 추가» · «멈춤» — 누르면 턴이 멈춘 모습으로 바뀐다.
  beforeEach: () => openRunningSession(),
  play: async ({ canvasElement }) => {
    // 접혀 있는 «살펴본 것» 을 펴 둔다 — 자라는 생각과 단계별 걸린 시간이 보이게
    await userEvent.click(await within(canvasElement).findByRole('button', { name: /살펴본 것/ }))
  },
}
