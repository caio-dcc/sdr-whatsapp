'use client'

import type { ReactNode } from 'react'
import { RightNav } from './RightNav'

/** Moldura: sidebar vertical à esquerda (largura fixa de 118px = 88px + 30px) e conteúdo à direita. */
export function AppFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-dvh w-full overflow-hidden">
      <aside className="h-full w-[118px] flex-none overflow-hidden border-r border-[var(--mantine-color-dark-5)] bg-[var(--mantine-color-dark-8)]">
        <RightNav />
      </aside>
      <main className="relative min-w-0 flex-1 overflow-hidden">{children}</main>
    </div>
  )
}
