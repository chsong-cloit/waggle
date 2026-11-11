import type { StorybookConfig } from '@storybook/react-vite'

/**
 * 화면(표면) 단위 스토리북 — `pnpm storybook`.
 *
 * 미리보기(`preview.html`)는 표면마다 한 가지 상태만 띄운다. 여기서는 같은 화면 코드를 **상태별로** 띄운다 —
 * 서버도 데스크탑 앱도 없이. 가짜 서버는 미리보기의 것(`src/preview/mock-api.ts`)을 그대로 쓰고,
 * 스토리는 그 경로의 답만 갈아 끼운다.
 *
 * 빌드 설정은 `vite.config.ts` 를 그대로 따른다(React · Tailwind · `@` 별칭) — 스토리북이 알아서 읽는다.
 */
const config: StorybookConfig = {
  framework: {
    name: '@storybook/react-vite',
    // 앱·미리보기와 같이 StrictMode 로 그린다 — 화면의 «첫 읽기 두 번» 대비가 여기서도 돈다
    options: { strictMode: true },
  },
  // 스토리는 화면 옆에 둔다 — `src/screens/<화면>.stories.tsx`
  stories: ['../src/**/*.stories.tsx'],
  // 글꼴(`/fonts/…`)은 앱과 같은 것을 쓴다
  staticDirs: ['../public'],
  core: { disableTelemetry: true },
  // 화면은 props 문서가 필요한 부품이 아니다 — 소스 분석을 꺼서 뜨는 시간을 줄인다
  typescript: { reactDocgen: false },
}

export default config
