'use client'

import { useEffect, useState } from 'react'
import { Text } from '@mantine/core'
import { IconLayoutGrid, IconPlus, IconRobot } from '@tabler/icons-react'
import { AddInstanceModal } from '../dashboard/AddInstanceModal'
import { AgentDrawer } from '../dashboard/AgentDrawer'
import { DASH_PANELS } from '../dashboard/panels'
import { useMe } from '@/lib/queries'
import { useUi } from '@/lib/store'
import { Tile } from './Tile'

/** Sidebar da direita (mesmo estilo da esquerda): um bloco por quadrante do dashboard fechado; clicar reabre */
export function DashboardNav() {
  const hidden = useUi((s) => s.hiddenPanels)
  const showPanel = useUi((s) => s.showPanel)
  const { data: me } = useMe()
  const [agentsOpen, setAgentsOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  useEffect(() => {
    void useUi.persist.rehydrate()
  }, [])
  const items = DASH_PANELS.filter((p) => hidden.includes(p.id))

  return (
    <nav aria-label="Quadrantes fechados" className="flex h-full w-full flex-col p-2">
      <div className="mb-3 flex flex-col items-center gap-1 p-1">
        <IconLayoutGrid size={44} stroke={1.2} className="flex-none text-[var(--mantine-color-dimmed)]" />
        <Text fw={700} lh={1.1} size="calc(10px + 0.1rem)" ta="center">
          Quadrantes
        </Text>
      </div>
      <div className="grid grid-cols-1 content-start gap-1">
        {items.map((p) => (
          <Tile key={p.id} label={`Abrir ${p.label}`} caption={p.caption} tip="left" onClick={() => showPanel(p.id)}>
            {p.icon}
          </Tile>
        ))}
      </div>
      <div className="mt-2 grid grid-cols-1 gap-1 border-t border-[var(--mantine-color-dark-5)] pt-2">
        <Tile label="Agentes" caption="Agentes" tip="left" on={agentsOpen} onClick={() => setAgentsOpen(true)}>
          <IconRobot size={22} stroke={1.7} />
        </Tile>
        {me?.admin && (
          <Tile label="Adicionar conexão de WhatsApp" caption="Adicionar" tip="left" on={addOpen} onClick={() => setAddOpen(true)}>
            <IconPlus size={22} stroke={1.7} />
          </Tile>
        )}
      </div>
      <AgentDrawer open={agentsOpen} initialAgentId={null} onClose={() => setAgentsOpen(false)} />
      <AddInstanceModal opened={addOpen} onClose={() => setAddOpen(false)} />
      {!items.length && (
        <Text size="xs" c="dimmed" ta="center" px={4}>
          Feche um quadrante no X e ele aparece aqui.
        </Text>
      )}
    </nav>
  )
}
