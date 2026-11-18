'use client'

import { useState } from 'react'
import { Text } from '@mantine/core'
import { IconLayoutGrid, IconPlus } from '@tabler/icons-react'
import { AddInstanceModal } from '../dashboard/AddInstanceModal'
import { useMe } from '@/lib/queries'
import { Tile } from './Tile'

/** Barra de quadrantes (ao lado da principal): só o atalho para nova conexão de WhatsApp */
export function DashboardNav() {
  const { data: me } = useMe()
  const [addOpen, setAddOpen] = useState(false)

  return (
    <nav aria-label="Quadrantes" className="flex h-full w-full flex-col p-2">
      <div className="mb-3 flex flex-col items-center gap-1 p-1">
        <IconLayoutGrid size={44} stroke={1.2} className="flex-none text-[var(--mantine-color-dimmed)]" />
        <Text fw={700} lh={1.1} size="calc(10px + 0.1rem)" ta="center">
          Quadrantes
        </Text>
      </div>
      {me?.admin && (
        <div className="grid grid-cols-1 gap-1 border-t border-[var(--mantine-color-dark-5)] pt-2">
          <Tile label="Adicionar conexão de WhatsApp" caption="Nova conexão" tip="right" on={addOpen} onClick={() => setAddOpen(true)}>
            <IconPlus size={22} stroke={1.7} />
          </Tile>
        </div>
      )}
      <AddInstanceModal opened={addOpen} onClose={() => setAddOpen(false)} />
    </nav>
  )
}
