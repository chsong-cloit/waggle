import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '@/App'
import { Entry } from '@/screens/entry'
import { SCREENS, type ScreenId } from '@/lib/screens'
import { bootstrap } from '@/lib/auth'
import { installMockApi } from './mock-api'
import '@/styles/tokens.css'

/**
 * 디자인 프리뷰 — 17표면을 서버 없이 전부 띄운다.
 *
 * `pnpm --filter @waggle/ui dev` 후 http://localhost:5273/preview.html
 * 하단 바에서 표면을 고르고 라이트/다크를 바꾼다. 실제 앱 코드를 그대로 렌더한다.
 */
installMockApi()

const ALL: Array<{ id: ScreenId; label: string }> = [
  { id: 'entry', label: '로그인' },
  ...SCREENS.map((s) => ({ id: s.id, label: s.label })),
  { id: 'issue', label: '이슈 상세' },
]

function Preview() {
  const [screen, setScreen] = useState<ScreenId>(() => {
    const q = new URLSearchParams(window.location.search).get('screen')
    return (ALL.find((s) => s.id === q)?.id ?? 'today') as ScreenId
  })
  const [dark, setDark] = useState(() => !new URLSearchParams(window.location.search).has('light'))
  // `?bare` — 캡처용. 프리뷰 바를 숨겨 표면만 남긴다.
  const bare = new URLSearchParams(window.location.search).has('bare')

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])

  useEffect(() => {
    // 이슈 상세는 해시 쿼리로 대상 이슈를 받는다
    if (screen === 'issue') window.location.hash = '#/issue?key=WGL-118'
    sessionStorage.setItem('waggle-token', 'preview')
    void bootstrap()
  }, [screen])

  return (
    <div className="flex h-screen flex-col">
      <div className="min-h-0 flex-1">
        {screen === 'entry' ? <Entry /> : <App key={screen} initialScreen={screen} />}
      </div>

      {/* 프리뷰 전용 하단 바 — 제품 화면이 아니다 */}
      <div hidden={bare} className="flex flex-none flex-wrap items-center gap-1 border-t-2 border-accent bg-panel px-3 py-2">
        <span className="mr-2 text-label font-semibold uppercase tracking-wider text-accent">시안 프리뷰</span>
        {ALL.map((s) => (
          <button
            key={s.id}
            onClick={() => setScreen(s.id)}
            className={
              'rounded-md px-2.5 py-1 text-label transition-colors ' +
              (screen === s.id ? 'bg-accent text-accent-fg font-semibold' : 'text-ink-secondary hover:bg-inset')
            }
          >
            {s.label}
          </button>
        ))}
        <span className="flex-1" />
        <button
          onClick={() => setDark((v) => !v)}
          className="rounded-md border border-line-strong px-2.5 py-1 text-label text-ink"
        >
          {dark ? '다크' : '라이트'}
        </button>
      </div>
    </div>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('#root 엘리먼트를 찾을 수 없습니다')
createRoot(root).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
)
