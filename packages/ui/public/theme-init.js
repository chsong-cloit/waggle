/*
 * 첫 페인트 «전에» 테마 클래스를 붙인다. 이게 없으면 다크를 쓰는 사람이
 * 실행할 때마다 흰 화면을 한 번 보고 들어온다.
 *
 * 인라인 <script> 가 아니라 외부 파일인 이유 — 패키징된 데스크톱의 CSP 가
 * `script-src 'self'` 라(apps/desktop/src/main/index.ts) 인라인은 실행되지 않는다.
 * 경로가 상대(`./`)인 이유 — 프로덕션은 file:// 로 뜬다.
 *
 * 키·규칙은 src/lib/theme.ts 와 **같아야 한다**. 한쪽만 바꾸면 첫 페인트가 어긋난다.
 */
;(function () {
  var choice = null
  try {
    choice = window.localStorage.getItem('waggle-theme')
  } catch (_) {
    /* 저장소가 막힌 환경(사생활 보호 모드 등) — 시스템 설정만 본다 */
  }

  var systemDark = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
  var dark = choice === 'dark' || (choice !== 'light' && systemDark)

  document.documentElement.classList.toggle('dark', dark)
})()
