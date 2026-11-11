import { useEffect } from 'react'
import type { Preview } from '@storybook/react-vite'
import { setTheme } from '@/lib/theme'
import { installMockApi } from '@/preview/mock-api'
import { resetStory } from '@/preview/story'
import '@/styles/tokens.css'

// 미리보기와 같은 가짜 서버 — 스토리는 여기에 경로별 답만 덧댄다
installMockApi()

const preview: Preview = {
  parameters: {
    // 화면은 창을 다 쓴다 — 스토리북의 기본 여백을 두지 않는다
    layout: 'fullscreen',
    options: {
      storySort: { order: ['화면', ['로그인', '홈', '에픽', '이슈', '이슈 상세', '보드', '백로그', '리포트', '릴리스', '팀 문서', '스킬', '코딩 세션', '문서 세션', '실행 이력', '캘린더', '내 설정', '프로젝트 설정', '조직 설정']] },
    },
  },

  // 도구 막대의 라이트/다크 — 앱의 테마 스위치와 같은 스토어(`lib/theme.ts`)를 바꾼다
  globalTypes: {
    theme: {
      description: '테마',
      toolbar: {
        title: '테마',
        icon: 'circlehollow',
        items: [
          { value: 'light', title: '라이트', icon: 'sun' },
          { value: 'dark', title: '다크', icon: 'moon' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: 'light' },

  // 스토리마다 처음 상태에서 시작한다 — 그 뒤에 묶음·스토리의 `beforeEach` 가 자기 상태를 얹는다
  beforeEach: async () => { await resetStory() },

  decorators: [
    (Story, { globals }) => {
      const theme = globals.theme === 'dark' ? 'dark' : 'light'
      // 부팅(`bootstrap`)이 서버 취향(«시스템»)으로 한 번 칠한 뒤다 — 도구 막대가 고른 쪽으로 다시 칠한다
      useEffect(() => { setTheme(theme, false) }, [theme])
      // 셸(`App.tsx`)의 본문 칸과 같은 틀 — 화면은 이 칸을 채우게 지어져 있다
      return (
        <div className="flex h-screen w-full overflow-hidden bg-canvas text-foreground">
          <main className="flex min-h-0 min-w-0 flex-1 flex-col">
            <Story />
          </main>
        </div>
      )
    },
  ],
}

export default preview
