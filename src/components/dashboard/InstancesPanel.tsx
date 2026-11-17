'use client'

import { memo, useState } from 'react'
import { ActionIcon, Button, Group, Modal, Stack, Switch, Text, TextInput, Tooltip } from '@mantine/core'
import { OptionPicker } from '@/components/OptionPicker'
import { modals } from '@mantine/modals'
import { notifications } from '@mantine/notifications'
import { IconBrandWhatsapp, IconPlug, IconPlus, IconQrcode, IconRefresh, IconRobot, IconTrash } from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import type { Instance } from '@shared/types'
import { api } from '@/lib/api'
import { phoneFmt } from '@/lib/format'
import { qk, useAgents, useDashboard, useMe } from '@/lib/queries'
import { AgentDrawer } from './AgentDrawer'
import { QrModal } from './QrModal'
import { Empty, PanelShell, StatusBadge } from './common'

const toast = (e: unknown) => notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })

/** botões do cabeçalho: 25% maiores e com +5px de padding interno */
const HEADER_BTN = { zoom: 1.25, height: 'auto', minHeight: 'var(--button-height)', paddingBlock: 5, paddingInline: 'calc(var(--button-padding-x) + 5px)' } as const

const InstanceRow = memo(function InstanceRow({ i, admin, agents, onQr, onRemove }: { i: Instance; admin: boolean; agents: { value: string; label: string }[]; onQr: () => void; onRemove: () => void }) {
  const qc = useQueryClient()
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
      await qc.invalidateQueries({ queryKey: qk.dashboard })
    } catch (e) {
      toast(e)
    }
  }
  const needsLink = i.status === 'qr' || i.status === 'logged_out' || (i.status === 'disconnected' && !i.phone)
  return (
    <div className="rounded-md border border-[var(--mantine-color-dark-5)] bg-[var(--mantine-color-dark-6)] p-2">
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <Stack gap={2} miw={0} p={7} flex={1}>
          <Group gap={6} wrap="nowrap">
            <IconBrandWhatsapp size={16} color="var(--mantine-primary-color-filled)" style={{ flex: 'none' }} />
            <Text size="sm" fw={600} truncate>
              {i.label}
            </Text>
            <StatusBadge status={i.status} />
          </Group>
          <Text size="xs" c="dimmed">
            {phoneFmt(i.phone)} · {i.activeConversations} conversa{i.activeConversations === 1 ? '' : 's'} · {i.sentToday} envio{i.sentToday === 1 ? '' : 's'} hoje
          </Text>
          {i.lastError && i.status !== 'open' && (
            <Text size="xs" c="orange.4" lineClamp={2}>
              {i.lastError}
            </Text>
          )}
          <Group gap="md" mt={6} wrap="nowrap" w="100%">
            <OptionPicker
              forceSelect
              size="xs"
              flex={1}
              miw={170}
              aria-label="Agente que atende este número"
              placeholder="Escolha o agente"
              data={agents}
              value={i.agentId}
              disabled={!admin}
              allowDeselect={false}
              onChange={(v) => v && run(() => api(`/instances/${i.id}`, { method: 'PATCH', body: { agentId: v } }))}
            />
            <Switch size="xs" checked={i.agent.enabled} disabled={!admin} onChange={(e) => run(() => api(`/instances/${i.id}`, { method: 'PATCH', body: { agent: { enabled: e.currentTarget.checked } } }))} label="Ligado" />
            <Text size="xs" c="dimmed" ml="auto" style={{ whiteSpace: 'nowrap' }}>
              docs {i.docCounts.join('/')}
            </Text>
          </Group>
        </Stack>
        <Group gap={2} wrap="nowrap">
          {needsLink && admin && (
            <Tooltip label="Vincular (QR / código)">
              <ActionIcon variant="light" size={38} onClick={onQr} aria-label="Vincular">
                <IconQrcode size={26} />
              </ActionIcon>
            </Tooltip>
          )}
          {admin && (
            <>
              <Tooltip label={i.status === 'open' ? 'Reconectar' : 'Conectar'}>
                <ActionIcon variant="subtle" size={38} onClick={() => run(async () => { await api(`/instances/${i.id}/disconnect`, { body: {} }); await api(`/instances/${i.id}/connect`, { body: {} }) })} aria-label="Reconectar">
                  {i.status === 'open' ? <IconRefresh size={26} /> : <IconPlug size={26} />}
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Remover conexão">
                <ActionIcon variant="subtle" color="red" size={38} onClick={onRemove} aria-label="Remover">
                  <IconTrash size={26} />
                </ActionIcon>
              </Tooltip>
            </>
          )}
        </Group>
      </Group>
    </div>
  )
})

export function InstancesPanel() {
  const { data: instances = [] } = useDashboard((d) => d.instances)
  const { data: me } = useMe()
  const qc = useQueryClient()
  const [adding, setAdding] = useState(false)
  const [newAgent, setNewAgent] = useState<string | null>(null)
  const [label, setLabel] = useState('')
  const [qrId, setQrId] = useState<string | null>(null)
  const { data: agents = [] } = useAgents()
  const agentOptions = agents.map((a) => ({ value: a.id, label: a.label }))
  const [agentOpen, setAgentOpen] = useState(false)
  const [agentId, setAgentId] = useState<string | null>(null)
  const admin = !!me?.admin

  const create = async () => {
    try {
      const inst = await api<Instance>('/instances', { body: { label, agentId: newAgent ?? agents[0]?.id } })
      await qc.invalidateQueries({ queryKey: qk.dashboard })
      setAdding(false)
      setLabel('')
      setQrId(inst.id)
    } catch (e) {
      toast(e)
    }
  }
  const remove = (i: Instance) =>
    modals.openConfirmModal({
      title: 'Remover conexão',
      children: (
        <Text size="sm">
          Remover <b>{i.label}</b>? A sessão do WhatsApp será apagada (o agente e seus documentos continuam). {i.activeConversations ? `As ${i.activeConversations} conversa(s) abertas serão passadas a outro número, se houver.` : ''}
        </Text>
      ),
      labels: { confirm: 'Remover', cancel: 'Cancelar' },
      confirmProps: { color: 'red' },
      onConfirm: async () => {
        try {
          await api(`/instances/${i.id}`, { method: 'DELETE' })
          await qc.invalidateQueries({ queryKey: qk.dashboard })
        } catch (e) {
          toast(e)
        }
      },
    })

  return (
    <>
      <PanelShell
        tour="connections"
        title="Conexões de WhatsApp"
        icon={<IconBrandWhatsapp size={16} />}
        count={instances.length}
        right={
          <Group gap={6} wrap="nowrap">
            <Button data-tour="btn-agents" size="compact-xs" style={HEADER_BTN} variant="light" leftSection={<IconRobot size={13} />} onClick={() => { setAgentId(null); setAgentOpen(true) }}>
              Agentes
            </Button>
            {admin && (
              <Button data-tour="btn-add-instance" size="compact-xs" style={HEADER_BTN} leftSection={<IconPlus size={13} />} onClick={() => { setNewAgent(agents[0]?.id ?? null); setAdding(true) }}>
                Adicionar
              </Button>
            )}
          </Group>
        }
      >
        {instances.length ? (
          <div className="flex flex-col gap-1.5 p-2">
            {instances.map((i) => (
              <InstanceRow key={i.id} i={i} admin={admin} agents={agentOptions} onQr={() => setQrId(i.id)} onRemove={() => remove(i)} />
            ))}
          </div>
        ) : (
          <Empty>Nenhum número conectado. {admin ? 'Clique em “Adicionar” para vincular o primeiro número por QR code.' : 'Peça a um administrador para adicionar um número.'}</Empty>
        )}
      </PanelShell>

      <Modal opened={adding} onClose={() => setAdding(false)} title="Nova conexão de WhatsApp" centered size="sm">
        <Stack>
          <TextInput label="Nome da conexão" placeholder="Ex.: Comercial 01" value={label} onChange={(e) => setLabel(e.currentTarget.value)} data-autofocus onKeyDown={(e) => e.key === 'Enter' && label.trim() && create()} />
          <OptionPicker forceSelect label="Agente que atende este número" description="Todo número tem um agente; um agente pode atender vários números." data={agentOptions} value={newAgent} onChange={setNewAgent} allowDeselect={false} placeholder={agents.length ? 'Escolha o agente' : 'Crie um agente primeiro (botão Agentes)'} nothingFoundMessage="Nenhum agente criado" />
          <Text size="xs" c="dimmed">
            Depois de criar, vincule o número pelo QR code (WhatsApp → Aparelhos conectados) ou por código de pareamento.
          </Text>
          <Button onClick={create} disabled={!label.trim() || !(newAgent ?? agents[0]?.id)}>
            Criar e vincular
          </Button>
        </Stack>
      </Modal>
      <QrModal instanceId={qrId} onClose={() => setQrId(null)} />
      <AgentDrawer open={agentOpen} initialAgentId={agentId} onClose={() => setAgentOpen(false)} />
    </>
  )
}
