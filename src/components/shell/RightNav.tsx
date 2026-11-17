'use client'

import { memo, useRef, type ComponentType } from 'react'
import { usePathname } from 'next/navigation'
import { Indicator, Text } from '@mantine/core'
import { IconBook2, IconCalendarEvent, IconChartBar, IconLayoutDashboard, IconLogout, IconRobot, IconSend, IconServer, IconSettings, type IconProps } from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useDashboard, useMe } from '@/lib/queries'
import { NavPill } from './NavPill'
import { SaoPauloClock } from './SaoPauloClock'
import { Tile } from './Tile'

interface NavItem {
  to: string
  label: string
  icon: ComponentType<IconProps>
  /** quem vê a rota */
  need?: 'admin' | 'reports' | 'takeover'
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: IconLayoutDashboard },
  { to: '/prospeccao', label: 'Prospecção', icon: IconSend, need: 'takeover' },
  { to: '/agentes', label: 'Agentes', icon: IconRobot },
  { to: '/calendario', label: 'Calendário', icon: IconCalendarEvent },
  { to: '/relatorio', label: 'Relatório', icon: IconChartBar, need: 'reports' },
  { to: '/configuracoes', label: 'Configurações', icon: IconSettings, need: 'admin' },
  { to: '/documentacao', label: 'Documentação', icon: IconBook2 },
]

const NavTile = memo(function NavTile({ item, active, badge }: { item: NavItem; active: boolean; badge: number }) {
  const Icon = item.icon
  return (
    <Tile label={item.label} to={item.to} active={active}>
      <Indicator disabled={!badge} label={badge > 99 ? '99+' : badge} size={14} offset={2} color="orange">
        <Icon size={22} stroke={1.7} />
      </Indicator>
    </Tile>
  )
})

const useOnline = () => {
  const q = useDashboard((d) => d.instances.some((i) => i.status === 'open'))
  return { server: !q.isError && q.data !== undefined, wa: !!q.data }
}

/** Sidebar vertical (uma linha por ícone), mesmo estilo e pílula elástica do allmine_2 */
export function RightNav() {
  const pathname = usePathname()
  const qc = useQueryClient()
  const wrap = useRef<HTMLDivElement>(null)
  const { data: me } = useMe()
  const online = useOnline()

  const isActive = (to: string) => (to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`))
  const items = NAV_ITEMS.filter((i) => !i.need || me?.admin || (i.need === 'reports' && me?.canViewReports) || (i.need === 'takeover' && me?.canTakeover))
  const activeKey = items.find((i) => isActive(i.to))?.to ?? null

  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined)
    qc.clear()
    window.location.href = '/'
  }

  return (
    <nav aria-label="Navegação principal" className="flex h-full w-full flex-col p-2">
      <div className="mb-3 flex flex-col items-center gap-1 p-1">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/simbolo-escuro.svg" alt="Operação SDR" width={44} height={44} className="flex-none" />
        <Text fw={700} lh={1.1} size="calc(10px + 0.1rem)" ta="center">
          Operação SDR
        </Text>
      </div>

      <div className="mb-3">
        <SaoPauloClock />
      </div>

      <div ref={wrap} className="relative grid grid-cols-1 content-start gap-1">
        <NavPill wrap={wrap} activeKey={activeKey} />
        {items.map((item) => (
          <NavTile key={item.to} item={item} active={isActive(item.to)} badge={0} />
        ))}
      </div>

      <div className="mt-auto grid grid-cols-1 gap-1 border-t border-[var(--mantine-color-dark-5)] pt-2">
        <Tile label={online.server ? (online.wa ? 'Servidor e WhatsApp ok' : 'Servidor ok, sem número conectado') : 'Servidor fora do ar'} caption={online.server ? (online.wa ? 'Online' : 'Sem número') : 'Offline'} on={false}>
          <Indicator color={online.server ? (online.wa ? 'brand' : 'yellow') : 'red'} size={8} offset={2} processing={!online.server}>
            <IconServer size={22} stroke={1.7} />
          </Indicator>
        </Tile>
        <Tile label={`Sair${me ? ` (${me.name})` : ''}`} caption="Sair" onClick={logout}>
          <IconLogout size={22} stroke={1.7} />
        </Tile>
      </div>
    </nav>
  )
}
