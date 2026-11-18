'use client'

import type { ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { Button, Text } from '@mantine/core'
import { IconArrowLeft } from '@tabler/icons-react'
import { GuidedTour } from '../tour/GuidedTour'
import { DashboardNav } from './DashboardNav'
import { NAV_ITEMS, RightNav } from './RightNav'

const EXTRA_TITLES: Record<string, string> = { '/permissoes': 'Permissões' }

/** Barra superior de todas as rotas: "← Voltar" (página anterior) + nome da rota */
function TopBar() {
  const router = useRouter()
  const pathname = usePathname()
  const item = NAV_ITEMS.find((i) => (i.to === '/' ? pathname === '/' : pathname === i.to || pathname.startsWith(`${i.to}/`)))
  const title = item?.label ?? EXTRA_TITLES[pathname] ?? ''
  return (
    <div className="flex h-10 flex-none items-center gap-2 border-b border-[var(--mantine-color-dark-5)] px-3">
      <Button variant="subtle" color="gray" size="compact-sm" leftSection={<IconArrowLeft size={16} />} onClick={() => router.back()}>
        Voltar
      </Button>
      {title && (
        <Text fw={600} size="sm">
          {title}
        </Text>
      )}
    </div>
  )
}

/** Moldura: sidebar principal à esquerda (largura fixa de 118px = 88px + 30px) e conteúdo à direita. */
export function AppFrame({ children }: { children: ReactNode }) {
  const onDashboard = usePathname() === '/'
  return (
    <div className="flex h-dvh w-full overflow-hidden">
      <aside className="h-full w-[118px] flex-none overflow-hidden border-r border-[var(--mantine-color-dark-5)] bg-[var(--mantine-color-dark-8)]">
        <RightNav />
      </aside>
      {/* barra de quadrantes, ao lado da principal e mais estreita: só no dashboard; desliza para dentro/fora ao trocar de rota */}
      <aside
        aria-hidden={!onDashboard}
        inert={!onDashboard}
        className={`h-full flex-none overflow-hidden bg-[var(--mantine-color-dark-8)] transition-[width,border-color] duration-300 ease-out ${onDashboard ? 'w-[80px] border-r border-[var(--mantine-color-dark-5)]' : 'w-0 border-r border-transparent'}`}
      >
        <div className={`h-full w-[80px] transition-transform duration-300 ease-out ${onDashboard ? 'translate-x-0' : '-translate-x-full'}`}>
          <DashboardNav />
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar />
        <div className="relative min-h-0 flex-1 overflow-hidden">{children}</div>
      </main>
      <GuidedTour />
    </div>
  )
}
