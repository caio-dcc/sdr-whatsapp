'use client'

import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { Group, Panel, useDefaultLayout } from 'react-resizable-panels'
import { Text } from '@mantine/core'
import { Handle, panelStorage as storage } from '@/lib/panelStorage'
import { Loading } from '@/components/Loading'
import { useUi } from '@/lib/store'
import { ChatPanel } from './ChatPanel'
import { FinishedPanel, RunningPanel } from './ConversationLists'
import { InstancesPanel } from './InstancesPanel'
import { DispatchPanel } from '../dispatch/DispatchPanel'

/*
 * Cinco quadrantes redimensionáveis (arraste as alças; os tamanhos ficam salvos):
 *   ┌ Conexões de WhatsApp ┬ Conversas concluídas ┐ Lista de
 *   └ Conversas rodando    ┴ Conversa ativa       ┘ disparos (coluna inteira)
 * Cada quadrante pode ser fechado (X) e reaberto pela sidebar da direita; os demais ocupam o espaço.
 */
interface Cell {
  id: string
  size: string
  min: string
  node: ReactNode
}

/** linha (ou coluna) de células abertas; com uma só, ela ocupa tudo. O id do layout inclui quais células estão abertas. */
function Strip({ id, orientation, cells }: { id: string; orientation: 'horizontal' | 'vertical'; cells: Cell[] }) {
  const layoutId = `${id}-${cells.map((c) => c.id).join('+')}`
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({ id: layoutId, storage })
  if (cells.length === 1) {
    return <div className="h-full w-full min-h-0 min-w-0">{cells[0].node}</div>
  }
  const dir = orientation === 'horizontal' ? 'row' : 'col'
  return (
    <Group key={layoutId} orientation={orientation} id={layoutId} defaultLayout={defaultLayout} onLayoutChanged={onLayoutChanged} className={orientation === 'vertical' ? 'h-full w-full' : undefined}>
      {cells.map((c, i) => (
        <Fragment key={c.id}>
          {i > 0 && <Handle dir={dir} />}
          <Panel id={c.id} defaultSize={c.size} minSize={c.min}>
            {c.node}
          </Panel>
        </Fragment>
      ))}
    </Group>
  )
}

function Quadrants() {
  const hidden = useUi((s) => s.hiddenPanels)
  const open = (id: string) => !hidden.includes(id)

  // as duas linhas dividem as colunas na mesma posição (50/50), então as alças verticais ficam alinhadas
  const topCells: Cell[] = [
    { id: 'connections', size: '50%', min: '22%', node: <InstancesPanel /> },
    { id: 'finished', size: '50%', min: '22%', node: <FinishedPanel /> },
  ].filter((c) => open(c.id))
  const bottomCells: Cell[] = [
    { id: 'running', size: '50%', min: '22%', node: <RunningPanel /> },
    { id: 'chat', size: '50%', min: '26%', node: <ChatPanel /> },
  ].filter((c) => open(c.id))

  const rows: Cell[] = []
  if (topCells.length) rows.push({ id: 'top', size: '46%', min: '18%', node: <Strip id="op-top" orientation="horizontal" cells={topCells} /> })
  if (bottomCells.length) rows.push({ id: 'bottom', size: '54%', min: '22%', node: <Strip id="op-bottom" orientation="horizontal" cells={bottomCells} /> })

  // a lista de disparos ocupa a coluna da direita inteira, ao lado das duas linhas
  const cols: Cell[] = []
  if (rows.length) cols.push({ id: 'main', size: '68%', min: '40%', node: <Strip id="op-rows" orientation="vertical" cells={rows} /> })
  if (open('dispatch')) cols.push({ id: 'dispatch', size: '32%', min: '20%', node: <DispatchPanel /> })

  if (!cols.length) {
    return (
      <div className="flex h-full items-center justify-center p-4">
        <Text size="sm" c="dimmed" ta="center">
          Todos os quadrantes estão fechados. Reabra pela barra à direita.
        </Text>
      </div>
    )
  }
  return (
    <div className="h-full w-full p-2">
      <Strip id="op-cols" orientation="horizontal" cells={cols} />
    </div>
  )
}

export function Dashboard() {
  // o layout salvo vem do navegador: monta só no cliente (evita divergência de hidratação)
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    void Promise.resolve(useUi.persist.rehydrate()).finally(() => setMounted(true))
  }, [])
  if (!mounted) {
    return <Loading fill />
  }
  return <Quadrants />
}
