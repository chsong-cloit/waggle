import { Button } from '@/components/button'
import { Icon, icons } from '@/components/icon'
import { cn } from '@/lib/cn'
import { desktop as getDesktopBridge, isDesktop } from '@waggle/contracts/desktop'

/**
 * 로그인 — 인가 서버로 향하는 **리다이렉트 진입점**.
 *
 * AD-12: 발급 주체는 번들된 Keycloak 하나이고 플랫폼은 리소스 서버다. 그래서 이 화면에는
 * 아이디·비밀번호 입력란이 **없다** — 자격 증명은 Keycloak 자신의 화면이 받는다.
 * 사내 SSO 도입은 Keycloak IdP 페더레이션으로 흡수되므로 제품 코드는 바뀌지 않는다.
 *
 * 데스크톱에서는 임베디드 웹뷰가 아니라 시스템 브라우저로 나간 뒤 `waggle://` 딥링크로
 * 돌아온다(네이티브 앱의 OAuth 2.1 권장 경로).
 */
export function Login({
  onSignIn,
  pending,
  error,
}: {
  onSignIn: () => void
  pending: boolean
  error?: string | null
}) {
  const desktop = isDesktop()
  const isMac = getDesktopBridge()?.platform === 'darwin'

  return (
    <main
      aria-label="로그인"
      className={cn(
        'flex min-h-screen flex-col items-center justify-center gap-8 bg-canvas px-6 py-12',
        isMac && 'drag-region pt-[40px]',
      )}
    >
      <div className="flex w-full max-w-[420px] flex-col gap-6">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-lg bg-accent text-body font-bold text-accent-fg">
            W
          </span>
          <span className="text-heading tracking-[-0.01em]">Waggle</span>
        </div>

        <div className="no-drag flex flex-col gap-7 rounded-lg border border-line bg-panel p-7">
          <div className="flex flex-col gap-2.5">
            <h1 className="m-0 text-display">팀 컨텍스트에 연결합니다</h1>
            <p className="m-0 text-body-sm leading-relaxed text-ink-secondary">
              팀이 승인한 문서만 팀원의 AI에 유통됩니다. 로그인하면 구독 중인 팀 문서와 담당 스토리를
              그대로 이어서 볼 수 있습니다.
            </p>
          </div>

          <Button variant="primary" onClick={onSignIn} aria-disabled={pending} className="w-full py-2.5">
            {pending ? '인가 서버로 이동 중입니다' : '사내 계정으로 로그인'}
          </Button>

          {/* 실패 메시지는 원인 + 다음 행동을 준다(Voice and Tone). */}
          {error && (
            <div
              role="alert"
              className="rounded-md border border-line bg-danger-surface px-3 py-2.5 text-mono-sm leading-relaxed text-danger"
            >
              로그인하지 못했습니다 — {error}. 잠시 후 다시 시도해 주세요.
            </div>
          )}

          {/* 자체 크리덴셜 저장소를 만들지 않는다는 사실을 사용자에게도 드러낸다. */}
          <div className="flex items-start gap-2.5 rounded-md bg-card px-3 py-2.5">
            <span className="mt-px flex-none text-ink-muted">
              <Icon paths={icons.lock} size={13} />
            </span>
            <p className="m-0 text-mono-sm leading-relaxed text-ink-secondary">
              비밀번호는 사내 인가 서버(Keycloak)가 받습니다. Waggle은 자체 자격 증명 저장소를 두지
              않으며, 로그인한 사람과 그 사람의 MCP 클라이언트는 같은 계정으로 취급됩니다.
              {desktop && ' 로그인 창은 시스템 브라우저에서 열립니다.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-1">
          <span className="flex items-center gap-2 text-label text-ink-muted">
            <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
            사내 vLLM 전용 — 외부 LLM API 경로 없음
          </span>
          <span className="flex items-center gap-2 text-label text-ink-muted">
            <span className="size-1.5 rounded-full bg-doc-team" aria-hidden="true" />
            사내망 단일 호스트 배포
          </span>
          {desktop && (
            <span className="flex items-center gap-2 text-label text-ink-muted">
              <span className="size-1.5 rounded-full bg-ink-muted" aria-hidden="true" />
              데스크톱 앱
            </span>
          )}
        </div>
      </div>
    </main>
  )
}
