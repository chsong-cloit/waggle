import { useState, type ReactNode } from 'react'
import { blobUrl, errorText } from '@/lib/api'

/**
 * 첨부 파일로 가는 링크 — **토큰을 실어 받아서** 연다.
 *
 * 서버는 `Authorization` 머리만 본다. `<a href="/api/attachments/…">` 를 그대로 누르면 브라우저는 머리를 못 실어
 * 「세션이 만료되어…」 JSON 한 장이 새 탭에 뜬다 — 첨부가 있는데 열 수가 없었다. 누르면 여기서 한 번 받아
 * `blob:` 주소로 내려 준다(`blobUrl`). 링크의 모양(`href` · 역할)은 그대로 둔다 — 주소 복사·낭독이 전과 같다.
 */
export function AttachmentLink({
  id, filename, className, children,
}: {
  id: string
  /** 내려받을 때 붙일 이름. 모르면 새 탭에 연다. */
  filename?: string
  className?: string
  children: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const href = `/api/attachments/${id}`

  const open = async () => {
    if (busy) return
    setBusy(true); setErr(null)
    try {
      const url = await blobUrl(href)
      if (filename) {
        const a = document.createElement('a')
        a.href = url; a.download = filename
        a.click()
      } else {
        window.open(url, '_blank', 'noopener')
      }
      // 받아 갈 틈을 주고 놓는다 — 안 놓으면 탭을 닫을 때까지 메모리에 남는다.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        title={filename}
        aria-busy={busy || undefined}
        onClick={(e) => { e.preventDefault(); void open() }}
        className={className}
      >
        {children}
      </a>
      {err && <span role="alert" className="flex-none text-label text-danger">{err}</span>}
    </>
  )
}
