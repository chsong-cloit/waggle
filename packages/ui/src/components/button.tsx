import type { ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive'
export type ButtonSize = 'sm' | 'md'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
}

const base =
  'inline-flex items-center justify-center gap-1.5 rounded-md font-[inherit] text-label ' +
  'cursor-pointer transition-colors whitespace-nowrap ' +
  'aria-disabled:opacity-60 aria-disabled:cursor-default aria-disabled:pointer-events-none ' +
  'disabled:opacity-60 disabled:cursor-default'

const variants: Record<ButtonVariant, string> = {
  // DESIGN.md: 서피스당 주 버튼 1개 원칙. accent 배경 + accent-foreground 텍스트(대비 6.97:1).
  primary: 'border border-transparent bg-accent text-accent-fg font-semibold hover:bg-accent-hover',
  // 반려·취소 등 비파괴 보조.
  secondary: 'border border-line-mid bg-transparent text-ink-secondary hover:bg-inset',
  // 보조와 같은 계열이되 한 단계 강한 테두리 — 초안 카드의 "승인"처럼 무게가 필요한 자리.
  outline: 'border border-line-strong bg-transparent text-ink hover:bg-inset',
  // 행 내 3차 액션. 호버 전용 어포던스 금지 — 키보드 포커스로도 도달 가능해야 한다.
  ghost: 'border border-transparent bg-transparent text-ink-secondary hover:bg-inset',
  // 파괴 액션 전용 — 항상 확인 다이얼로그 + 우회 불가 승인 플로우와 결합된다.
  destructive: 'border border-transparent bg-danger text-danger-fg font-semibold hover:opacity-90',
}

const sizes: Record<ButtonSize, string> = {
  sm: 'px-2.5 py-1',
  md: 'px-3.5 py-2',
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  type = 'button',
  ...rest
}: ButtonProps) {
  return <button type={type} className={cn(base, variants[variant], sizes[size], className)} {...rest} />
}
