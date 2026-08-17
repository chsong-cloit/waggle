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

export const icons = {
  board: ['M3 4h18v16H3z', 'M9 4v16', 'M15 4v16'],
  detail: ['M5 3h9l5 5v13H5z', 'M14 3v5h5'],
  docs: ['M4 4h10l4 4v12H4z', 'M8 12h7', 'M8 16h7'],
  workspace: ['M4 5h16v11H4z', 'M8 20h8', 'M12 16v4'],
  calendar: ['M4 5h16v16H4z', 'M4 10h16', 'M9 3v4', 'M15 3v4'],
  inbox: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
  jobs: ['M12 6v6l4 2', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z'],
  admin: ['M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z'],
  search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'm20 20-3.5-3.5'],
  lock: ['M3 11h18v11H3z', 'M7 11V7a5 5 0 0 1 10 0v4'],
  link: [
    'M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1',
    'M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1',
  ],
  mcp: ['M9 17H7a5 5 0 0 1 0-10h2', 'M15 7h2a5 5 0 0 1 0 10h-2', 'M8 12h8'],
  blocked: ['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z', 'm5 5 14 14'],
  decompose: ['M12 3v5', 'M5 21v-5a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v5'],
  chevronRight: ['m9 5 7 7-7 7'],
  code: ['m9 8-4 4 4 4', 'm15 8 4 4-4 4'],
  index: ['M4 5h16', 'M4 12h16', 'M4 19h10'],
  bundle: ['M4 8 12 4l8 4-8 4z', 'm4 12 8 4 8-4', 'm4 16 8 4 8-4'],
} as const satisfies Record<string, IconPaths>

export type IconName = keyof typeof icons
