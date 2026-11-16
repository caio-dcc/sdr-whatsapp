'use client'

import { useEffect, useState } from 'react'
import { Group, Panel, useDefaultLayout } from 'react-resizable-panels'
import { Handle, panelStorage as storage } from '@/lib/panelStorage'
import { Loading } from '@/components/Loading'
import { ChatPanel } from './ChatPanel'
import { FinishedPanel, RunningPanel } from './ConversationLists'
import { InstancesPanel } from './InstancesPanel'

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
    return <Loading fill />
  }
  return <Quadrants />
}
