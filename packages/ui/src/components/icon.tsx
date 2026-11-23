export type IconPaths = readonly string[]

interface IconProps {
  paths: IconPaths
  size?: number
  strokeWidth?: number
  className?: string
}

/**
 * 24×24 스트로크 아이콘. 시안이 쓰는 형태 그대로 — fill 없음, currentColor 스트로크.
 * 장식이므로 항상 aria-hidden: 의미는 동반 텍스트 라벨이 전달한다(색·아이콘 단독 전달 금지).
 */
export function Icon({ paths, size = 15, strokeWidth = 2, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}

/**
 * 레일 아이콘은 `ScreenId` 와 키가 1:1이다.
 *
 * 예전에는 14개 표면 중 3개만 키가 맞아 나머지 11개가 전부 `board` 글리프로 떨어졌다.
 * 레일 전체가 같은 모양이면 아이콘이 아무것도 구분해 주지 못한다 — 표면마다 다른 형태를 준다.
 * (아이콘 단독으로 의미를 전달하지는 않는다. `title` 라벨이 항상 동반한다.)
 */
export const icons = {
  // ── 표면 레일 (ScreenId 와 같은 키) ──
  today: ['M3 11 12 4l9 7', 'M5 10v10h14V10'],
  epics: ['M4 5h9v4H4z', 'M8 10h12v4H8z', 'M4 15h11v4H4z'],
  issues: ['M8 6h12', 'M8 12h12', 'M8 18h12', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01'],
  issue: ['M5 3h9l5 5v13H5z', 'M14 3v5h5', 'M9 13h6', 'M9 17h4'],
  'code-session': ['M3 5h18v14H3z', 'm7 10 2.5 2L7 14', 'M12.5 14H17'],
  'doc-session': ['m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z', 'M18 16v4', 'M16 18h4'],
  knowledge: ['M5 4h14v16H7a2 2 0 0 1-2-2z', 'M5 17h14', 'M9 8h6'],
  skills: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'm17 13 3 3-3 3-3-3z'],
  flow: ['M4 19V5', 'M4 19h16', 'm7 15 4-5 3 3 5-7'],
  releases: ['m12 3 8 4.5v9L12 21l-8-4.5v-9z', 'M12 12 4 7.5', 'm12 12 8-4.5', 'M12 12v9'],
  trace: ['M12 7v5l3 2', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z'],
  'project-settings': [
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    'M12 2.5 13 5l2.6-.7 1.4 2.4-1.7 2 1.7 2-1.4 2.4L13 15l-1 2.5h-2L9 15l-2.6.7L5 13.3l1.7-2L5 9.3l1.4-2.4L9 5l1-2.5z',
  ],

  // ── 공용 ──
  board: ['M3 4h18v16H3z', 'M9 4v16', 'M15 4v16'],
  // 백로그 — 쌓아 둔 더미에서 위 칸으로 올린다
  backlog: ['M4 5h16v5H4z', 'M4 14h16v5H4z', 'M12 11.5v1'],
  detail: ['M5 3h9l5 5v13H5z', 'M14 3v5h5'],
  docs: ['M4 4h10l4 4v12H4z', 'M8 12h7', 'M8 16h7'],
  workspace: ['M4 5h16v11H4z', 'M8 20h8', 'M12 16v4'],
  calendar: ['M4 5h16v16H4z', 'M4 10h16', 'M9 3v4', 'M15 3v4'],
  inbox: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
  jobs: ['M12 6v6l4 2', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z'],
  admin: ['M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z'],
  'my-settings': ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4 21a8 8 0 0 1 16 0'],
  search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'm20 20-3.5-3.5'],
  lock: ['M3 11h18v11H3z', 'M7 11V7a5 5 0 0 1 10 0v4'],
  link: [
    'M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1',
    'M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1',
  ],
  mcp: ['M9 17H7a5 5 0 0 1 0-10h2', 'M15 7h2a5 5 0 0 1 0 10h-2', 'M8 12h8'],
  blocked: ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z', 'm5 5 14 14'],
  // 검사·검증 결과 — 색 단독으로 말하지 않으려면 형태가 함께 있어야 한다.
  warning: ['M12 3 2 20h20z', 'M12 9v5', 'M12 17h.01'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 11v5', 'M12 8h.01'],
  check: ['m4 12 5 5L20 6'],
  decompose: ['M12 3v5', 'M5 21v-5a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v5'],
  chevronRight: ['m9 5 7 7-7 7'],
  // 행 메뉴 — 점 셋. 라벨(aria-label)이 늘 함께 간다.
  more: ['M12 5h.01', 'M12 12h.01', 'M12 19h.01'],
  code: ['m9 8-4 4 4 4', 'm15 8 4 4-4 4'],
  index: ['M4 5h16', 'M4 12h16', 'M4 19h10'],
  bundle: ['M4 8 12 4l8 4-8 4z', 'm4 12 8 4 8-4', 'm4 16 8 4 8-4'],
  close: ['m6 6 12 12', 'm18 6-12 12'],
  // 글자 기호(← → ▾ +)를 대신한다 — 글자는 글꼴마다 굵기·높이가 달라 아이콘 사이에서 튄다.
  chevronLeft: ['m15 5-7 7 7 7'],
  chevronDown: ['m6 9 6 6 6-6'],
  arrowLeft: ['M19 12H5', 'm11 6-6 6 6 6'],
  arrowRight: ['M5 12h14', 'm13 6 6 6-6 6'],
  refresh: ['M20 11a8 8 0 1 0-2.3 5.7', 'M20 4v7h-7'],
  plus: ['M12 5v14', 'M5 12h14'],
  copy: ['M9 9h11v11H9z', 'M5 15H4V4h11v1'],

  // ── 테마 스위치 ── 세 글리프가 한 자리에 나란히 서므로 실루엣이 확실히 갈려야 한다.
  //    (아이콘 단독 전달 금지 — 각 세그먼트에 스크린리더용 라벨이 동반한다.)
  themeSystem: ['M3 5h18v11H3z', 'M9 20h6', 'M12 16v4'],
  themeLight: [
    'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z',
    'M12 2v2', 'M12 20v2', 'M2 12h2', 'M20 12h2',
    'm4.9 4.9 1.5 1.5', 'm17.6 17.6 1.5 1.5', 'm4.9 19.1 1.5-1.5', 'm17.6 6.4 1.5-1.5',
  ],
  themeDark: ['M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10z'],
} as const satisfies Record<string, IconPaths>

export type IconName = keyof typeof icons
