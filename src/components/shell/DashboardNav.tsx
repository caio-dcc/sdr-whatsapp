'use client'

import { useEffect } from 'react'
import { Text } from '@mantine/core'
import { IconLayoutGrid } from '@tabler/icons-react'
import { DASH_PANELS } from '../dashboard/panels'
import { useUi } from '@/lib/store'
import { Tile } from './Tile'

/** Sidebar da direita (mesmo estilo da esquerda): um bloco por quadrante do dashboard fechado; clicar reabre */
export function DashboardNav() {
  const hidden = useUi((s) => s.hiddenPanels)
  const showPanel = useUi((s) => s.showPanel)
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
      {!items.length && (
        <Text size="xs" c="dimmed" ta="center" px={4}>
          Feche um quadrante no X e ele aparece aqui.
        </Text>
      )}
    </nav>
  )
}
