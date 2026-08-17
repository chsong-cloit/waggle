/**
 * 디자인 토큰 참조 헬퍼.
 *
 * 픽스처와 컴포넌트는 raw hex를 들고 다니지 않고 토큰 변수 이름만 주고받는다.
 * 실제 값은 styles/tokens.css 가 단일 출처이며 라이트/다크가 여기서 갈린다.
 */
export type TokenVar = `--w-${string}`

/** 토큰 이름을 CSS `var()` 참조로 바꾼다. */
export const tok = (name: TokenVar): string => `var(${name})`

/** 토큰이거나 `transparent` 같은 CSS 키워드를 받아 style 값으로 만든다. */
export const color = (name: TokenVar | 'transparent' | 'currentColor'): string =>
  name.startsWith('--w-') ? `var(${name})` : name

export type ColorRef = TokenVar | 'transparent' | 'currentColor'

/** 표면 + 전경 한 쌍 — 배지·칩이 항상 짝으로 쓰는 조합. */
export interface TonePair {
  surface: ColorRef
  fg: ColorRef
  border?: ColorRef
}

export const tonePair = (p: TonePair) => ({
  background: color(p.surface),
  color: color(p.fg),
  ...(p.border ? { border: `1px solid ${color(p.border)}` } : {}),
})
