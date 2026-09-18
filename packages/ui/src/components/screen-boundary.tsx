import { Component, type ErrorInfo, type ReactNode } from 'react'

/**
 * 표면 하나가 터졌을 때 **창 전체를 데려가지 않게.**
 *
 * React 19 는 잡아 주는 경계가 없으면 뿌리째 내린다. 그래서 화면 하나의 렌더 오류가
 * **빈 창**으로 끝났다 — 사람이 보는 증상은 「스킬 들어가면 멈춘다」이고, 이유는
 * 개발자 도구를 열기 전까지 어디에도 없다. 실제로 그 상태를 진단하는 데
 * 프로세스 CPU 와 서버 로그를 뒤져야 했다.
 *
 * main 프로세스에는 이미 같은 원칙이 있다 — 렌더러 로드가 실패해도 창은 반드시 뜨고,
 * 그 자리에 코드와 주소를 적는다(`apps/desktop/src/main/index.ts` 의 `failurePage`).
 * 화면 쪽에만 그게 없었다.
 *
 * **진단을 화면에 적는다.** 「문제가 발생했습니다」는 아무것도 말하지 않는다 —
 * 무엇이 어디서 터졌는지 그대로 보여 주고, 사람이 그걸 그대로 옮길 수 있게 한다.
 */

interface Props {
  children: ReactNode
  /** 표면 이름 — 무엇이 터졌는지 제목에 적는다. */
  label: string
}

interface State {
  error: Error | null
  stack: string | null
}

export class ScreenBoundary extends Component<Props, State> {
  state: State = { error: null, stack: null }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // 콘솔에도 남긴다 — 화면의 글은 사람이 읽고, 이건 개발자 도구가 읽는다.
    console.error('[waggle] 화면이 터졌습니다', error, info.componentStack)
    this.setState({ stack: info.componentStack ?? null })
  }

  /**
   * 다른 표면으로 가면 **스스로 풀린다.**
   *
   * 안 풀면 한 번 터진 뒤로 그 자리가 영영 오류 화면이다 — 다른 화면으로 갔다가
   * 돌아와도 그대로라, 사람은 앱을 껐다 켜는 수밖에 없다고 배운다.
   */
  componentDidUpdate(prev: Props): void {
    if (prev.label !== this.props.label && this.state.error) this.setState({ error: null, stack: null })
  }

  render(): ReactNode {
    const { error, stack } = this.state
    if (!error) return this.props.children

    return (
      <div className="min-h-0 flex-1 overflow-auto px-4 py-4">
        <div className="mx-auto mt-10 max-w-2xl rounded-xl border border-danger bg-danger-surface p-5">
          <h1 className="m-0 text-heading text-foreground">«{this.props.label}» 화면을 그리지 못했습니다</h1>
          <p className="m-0 mt-1.5 text-body-sm text-ink-secondary">
            이 화면만 멈췄습니다 — 레일에서 다른 화면으로 갈 수 있습니다. 아래 내용을 그대로 전달하면 고칠 수 있습니다.
          </p>
          <pre className="mt-3 max-h-64 overflow-auto rounded-md border border-line bg-canvas p-3 font-mono text-mono-sm text-foreground">
{error.name}: {error.message}{stack ? `\n${stack.trim()}` : ''}
          </pre>
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => this.setState({ error: null, stack: null })}
              className="rounded-md border border-line bg-panel px-2.5 py-1 text-label text-foreground hover:bg-inset"
            >
              다시 그려 보기
            </button>
            <button
              onClick={() => void navigator.clipboard?.writeText(`${error.name}: ${error.message}\n${stack ?? ''}`)}
              className="rounded-md border border-line bg-panel px-2.5 py-1 text-label text-foreground hover:bg-inset"
            >
              복사
            </button>
          </div>
        </div>
      </div>
    )
  }
}
