import { Icon, icons, type IconPaths } from '@/components/icon'
import { cn } from '@/lib/cn'
import { useTheme, type ThemeChoice } from '@/lib/theme'

/**
 * 테마 세 칸과 그 이름 — **상단 스위치와 내 설정이 같은 목록을 쓴다.**
 * 예전에는 내 설정이 «시스템/밝게/어둡게», 상단이 «시스템 설정 따름/라이트/다크» 로 같은 값을
 * 다른 이름으로 불렀다 — 화면 낭독기로는 «테마» 묶음 둘이 서로 다른 것을 고르는 것처럼 들렸다.
 */
export const THEME_OPTIONS: ReadonlyArray<{ id: ThemeChoice; label: string; paths: IconPaths }> = [
  { id: 'system', label: '시스템 설정 따름', paths: icons.themeSystem },
  { id: 'light', label: '라이트', paths: icons.themeLight },
  { id: 'dark', label: '다크', paths: icons.themeDark },
]

/**
 * 테마 스위치 — 3단 세그먼트.
 *
 * 순환 버튼(누를 때마다 다음 값) 대신 세 칸을 다 내놓는다. 순환은 «지금 무엇인지»를
 * 감추고, 특히 「시스템」과 「지금 시스템이 풀린 값」이 겉보기에 같아서 구분이 안 된다.
 *
 * 아이콘만으로 뜻을 전하지 않는다 — 각 칸에 라벨이 붙어 있고(`sr-only`),
 * 고른 칸은 색이 아니라 «떠 있는 면»(card)으로 표시된다.
 */
export function ThemeSwitch({ className }: { className?: string }) {
  const [choice, setChoice] = useTheme()

  return (
    <div
      role="group"
      aria-label="테마"
      className={cn('flex items-center gap-0.5 rounded-md bg-inset p-0.5', className)}
    >
      {THEME_OPTIONS.map((o) => {
        const on = choice === o.id
        return (
          <button
            key={o.id}
            type="button"
            onClick={() => setChoice(o.id)}
            aria-pressed={on}
            title={o.label}
            /* `relative` — 안의 `sr-only` 가 페이지를 기준으로 삼지 않게 한다. */
            className={cn(
              'relative rounded-sm p-1 transition-colors',
              on ? 'bg-card text-foreground' : 'text-ink-secondary hover:text-foreground',
            )}
          >
            <Icon paths={o.paths} size={14} />
            <span className="sr-only">{o.label}</span>
          </button>
        )
      })}
    </div>
  )
}
