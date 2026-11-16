'use client'

import { useEffect, useState } from 'react'
import { Group, Panel, Separator, useDefaultLayout, type LayoutStorage } from 'react-resizable-panels'
import { Center, Loader } from '@mantine/core'
import { ChatPanel } from './ChatPanel'
import { FinishedPanel, RunningPanel } from './ConversationLists'
import { InstancesPanel } from './InstancesPanel'

/** guardado no navegador; falha em silêncio (modo privado / SSR) */
const storage: LayoutStorage = {
  getItem: (k) => {
    try {
      return localStorage.getItem(k)
    } catch {
      return null
    }
  },
  setItem: (k, v) => {
    try {
      localStorage.setItem(k, v)
    } catch {
      /* sem armazenamento */
    }
  },
}

const Handle = ({ dir }: { dir: 'row' | 'col' }) => <Separator className={`resize-handle resize-handle--${dir}`} />

/*
 * Quatro quadrantes redimensionáveis (arraste as alças; os tamanhos ficam salvos):
 *   ┌ Conexões de WhatsApp ┬ Conversas concluídas ┐
 *   └ Conversas rodando    ┴ Conversa ativa       ┘
 */
function Quadrants() {
  const rows = useDefaultLayout({ id: 'op-rows', storage })
  const top = useDefaultLayout({ id: 'op-top', storage })
  const bottom = useDefaultLayout({ id: 'op-bottom', storage })
  return (
    <Group orientation="vertical" id="op-rows" defaultLayout={rows.defaultLayout} onLayoutChanged={rows.onLayoutChanged} className="h-full w-full p-2">
      <Panel id="top" defaultSize="46%" minSize="18%">
        <Group orientation="horizontal" id="op-top" defaultLayout={top.defaultLayout} onLayoutChanged={top.onLayoutChanged}>
          <Panel id="connections" defaultSize="50%" minSize="22%">
            <InstancesPanel />
          </Panel>
          <Handle dir="row" />
          <Panel id="finished" defaultSize="50%" minSize="22%">
            <FinishedPanel />
          </Panel>
        </Group>
      </Panel>
      <Handle dir="col" />
      <Panel id="bottom" defaultSize="54%" minSize="22%">
        <Group orientation="horizontal" id="op-bottom" defaultLayout={bottom.defaultLayout} onLayoutChanged={bottom.onLayoutChanged}>
          <Panel id="running" defaultSize="42%" minSize="22%">
            <RunningPanel />
          </Panel>
          <Handle dir="row" />
          <Panel id="chat" defaultSize="58%" minSize="26%">
            <ChatPanel />
          </Panel>
        </Group>
      </Panel>
    </Group>
  )
}

export function Dashboard() {
  // o layout salvo vem do navegador: monta só no cliente (evita divergência de hidratação)
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  if (!mounted) {
    return (
      <Center h="100%">
        <Loader size="sm" />
      </Center>
    )
  }
  return <Quadrants />
}
