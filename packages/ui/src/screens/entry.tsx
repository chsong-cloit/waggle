import { useState, useEffect, type FormEvent } from 'react'
import { useAuth, login as doLogin } from '@/lib/auth'
import { ApiError } from '@/lib/api'
import { Icon, icons } from '@/components/icon'

/**
 * `entry` — 관문(R-1 · R-9).
 *
 * 컨트롤 4개: 아이디 · 비밀번호 · «로그인» · «로그아웃».
 * 오류 3문구: 잘못된 비밀번호 · 서버 정지 · 계정 비활성.
 * 세션 확인 중 깜빡임 없음 — 부팅 시 세션이 유효하면 이 화면을 렌더하지 않는다.
 */
export function Entry() {
  const auth = useAuth()
  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (auth.error) {
      setError(auth.error.message)
    }
  }, [auth.error])

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setError(null)
    try {
      await doLogin(loginId, password)
    } catch (e) {
      const err = e as ApiError
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex h-full items-center justify-center bg-canvas">
      <div className="w-80 space-y-6">
        <div className="text-center">
          <div className="mb-2 flex justify-center">
            <Icon paths={icons.code} size={32} className="text-accent" />
          </div>
          <h1 className="text-lg font-semibold text-foreground">Waggle</h1>
          <p className="text-sm text-muted-foreground">개발팀용 AI 통합 플랫폼</p>
        </div>

        <form onSubmit={onSubmit} className="space-y-3">
          <input
            type="text"
            placeholder="아이디"
            value={loginId}
            onChange={(e) => setLoginId(e.target.value)}
            autoComplete="username"
            className="w-full rounded-lg border border-border bg-inset px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none"
            disabled={submitting}
          />
          <input
            type="password"
            placeholder="비밀번호"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            className="w-full rounded-lg border border-border bg-inset px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none"
            disabled={submitting}
          />
          <button
            type="submit"
            disabled={submitting || !loginId || !password}
            className="w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-accent-foreground transition-colors hover:opacity-90 disabled:opacity-50"
          >
            {submitting ? '로그인 중…' : '로그인'}
          </button>
        </form>

        {error && (
          <p className="rounded-md bg-danger-surface px-3 py-2 text-center text-body-sm text-danger">{error}</p>
        )}
      </div>
    </div>
  )
}
