'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Text, Tooltip, UnstyledButton } from '@mantine/core'

const TILE = 'relative z-10 flex cursor-pointer h-[60px] w-full flex-col items-center justify-center gap-1 rounded-md transition-colors hover:bg-[var(--mantine-color-dark-6)] disabled:cursor-not-allowed disabled:opacity-60'

export interface TileProps {
  label: string
  /** texto curto exibido no bloco (o rótulo completo fica no tooltip) */
  caption?: string
  active?: boolean
  on?: boolean
  children: ReactNode
  onClick?: () => void
  to?: string
  /** lado do rótulo flutuante (a sidebar fica à esquerda, então o padrão é 'right') */
  tip?: 'left' | 'right' | 'top'
  /** chave para a pílula elástica (NavPill) achar o bloco, quando não é link */
  navKey?: string
  disabled?: boolean
}

/** bloco da sidebar (mesma peça do allmine_2): ícone com o nome embaixo; vira link quando recebe `to` */
export function Tile({ label, caption, active, on, children, onClick, to, tip = 'right', navKey, disabled }: TileProps) {
  const lit = active || on
  return (
    <Tooltip label={label} position={tip} withArrow openDelay={400}>
      <UnstyledButton
        {...(to ? { renderRoot: (props: object) => <Link href={to} prefetch {...props} />, 'data-nav': to } : { onClick, 'data-nav': navKey })}
        disabled={disabled}
        aria-label={label}
        aria-current={active ? 'page' : undefined}
        aria-pressed={to ? undefined : !!on}
        className={TILE}
        c={lit ? 'var(--mantine-primary-color-light-color)' : 'dimmed'}
        style={on ? { background: 'color-mix(in srgb, var(--mantine-primary-color-filled) 35%, transparent)' } : undefined}
      >
        {children}
        <Text size="calc(10px + 0.1rem)" fw={lit ? 600 : 500} lh="14px" c="inherit" truncate maw="100%" px={2}>
          {caption ?? label}
        </Text>
      </UnstyledButton>
    </Tooltip>
  )
}
