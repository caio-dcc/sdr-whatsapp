'use client'

import { memo, useMemo, useState } from 'react'
import { ActionIcon, Avatar, Group, Loader, SegmentedControl, Stack, Text, TextInput, Tooltip } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { modals } from '@mantine/modals'
import { notifications } from '@mantine/notifications'
import { IconArrowRight, IconCircleCheck, IconMessages, IconSearch, IconTrash, IconX } from '@tabler/icons-react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Conversation } from '@shared/types'
import { api } from '@/lib/api'
import { ago, phoneFmt } from '@/lib/format'
import { qk, useDashboard } from '@/lib/queries'
import { useUi } from '@/lib/store'
import { ConvBadges, Empty, OutcomeBadge, PanelShell, ScoreBadge } from './common'

/** exclui a conversa (com confirmação); se estava aberta no chat, fecha o chat */
export function useDeleteConversation() {
  const qc = useQueryClient()
  return (c: { id: string; leadName: string | null; leadPhone: string }) =>
    modals.openConfirmModal({
      title: 'Excluir conversa',
      children: (
        <Text size="sm">
          Excluir a conversa com <b>{c.leadName ?? phoneFmt(c.leadPhone)}</b>? O histórico de mensagens será apagado e não pode ser recuperado.
        </Text>
      ),
      labels: { confirm: 'Excluir', cancel: 'Cancelar' },
      confirmProps: { color: 'red' },
      onConfirm: async () => {
        try {
          await api(`/conversations/${c.id}`, { method: 'DELETE' })
          if (useUi.getState().selectedConversationId === c.id) useUi.getState().select(null)
          await qc.invalidateQueries({ queryKey: qk.dashboard })
        } catch (e) {
          notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })
        }
      },
    })
}

const initials = (c: Conversation) => (c.leadName ?? c.leadPhone).trim().slice(0, 2).toUpperCase()

/** linha de conversa: memoizada, só renderiza se a conversa (ou a seleção) mudou */
const RunningRow = memo(function RunningRow({ c, selected }: { c: Conversation; selected: boolean }) {
  const select = useUi((s) => s.select)
  const del = useDeleteConversation()
  return (
    <div className="row-item px-2 py-2" data-selected={selected} onClick={() => select(c.id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && select(c.id)}>
      <Group gap="sm" wrap="nowrap" align="flex-start">
        <Avatar size={34} color={c.needsHuman ? 'orange' : 'teal'} variant="light">
          {initials(c)}
        </Avatar>
        <Stack gap={2} miw={0} flex={1}>
          <Group justify="space-between" wrap="nowrap" gap={6}>
            <Text size="sm" fw={600} truncate>
              {c.leadName ?? phoneFmt(c.leadPhone)}
            </Text>
            <Group gap={2} wrap="nowrap" style={{ flex: 'none' }}>
              <Text size="xs" c="dimmed">
                {ago(c.lastMessageAt)}
              </Text>
              <Tooltip label="Excluir conversa">
                <ActionIcon
                  size="sm"
                  variant="subtle"
                  color="red"
                  aria-label="Excluir conversa"
                  onClick={(e) => {
                    e.stopPropagation()
                    del(c)
                  }}
                >
                  <IconTrash size={14} />
                </ActionIcon>
              </Tooltip>
            </Group>
          </Group>
          {/* qual número está prospectando e para qual outro número */}
          <Group gap={4} wrap="nowrap">
            <Text size="xs" c="teal.4" truncate title={c.instanceLabel ?? ''}>
              {phoneFmt(c.fromPhone)}
            </Text>
            <IconArrowRight size={12} style={{ flex: 'none' }} />
            <Text size="xs" c="dimmed" truncate>
              {phoneFmt(c.leadPhone)}
            </Text>
            {c.bitrixId && (
              <Text size="xs" c="blue.4" fw={600} style={{ flex: 'none' }} title="ID do card no Bitrix">
                · Card #{c.bitrixId}
              </Text>
            )}
          </Group>
          <Text size="xs" c="dimmed" lineClamp={1}>
            {c.lastMessagePreview || 'Sem mensagens ainda'}
          </Text>
          <Group gap={6} justify="space-between" wrap="nowrap">
            <ConvBadges c={c} />
            <Group gap={8} wrap="nowrap" style={{ flex: 'none' }}>
              {c.unread > 0 && (
                <Text size="xs" fw={700} c="orange">
                  {c.unread} nova{c.unread > 1 ? 's' : ''}
                </Text>
              )}
              <ScoreBadge score={c.score} />
            </Group>
          </Group>
        </Stack>
      </Group>
    </div>
  )
})

export function RunningPanel() {
  const { data: running = [] } = useDashboard((d) => d.running)
  const { data: total = running.length } = useDashboard((d) => d.runningTotal)
  const selected = useUi((s) => s.selectedConversationId)
  const [q, setQ] = useState('')
  const [term] = useDebouncedValue(q.trim(), 300)
  const searching = term.length > 0
  // a busca roda no servidor: acha em TODAS as conversas (inclusive as importadas), não só nas 150 mais recentes da lista
  const found = useQuery({
    queryKey: ['conv-search', term],
    queryFn: () => api<Conversation[]>(`/conversations?q=${encodeURIComponent(term)}`),
    enabled: searching,
    placeholderData: keepPreviousData,
  })
  const list = searching ? (found.data ?? []) : running
  const pending = searching && (found.isFetching || q.trim() !== term)

  return (
    <PanelShell
      title="Conversas rodando"
      icon={<IconMessages size={16} />}
      count={searching ? list.length : total}
      right={
        <TextInput
          size="xs"
          w={230}
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
          placeholder="Palavra-chave, valor ou ID do card"
          aria-label="Buscar conversas por palavra-chave, valor ou ID do card Bitrix"
          leftSection={pending ? <Loader size={12} /> : <IconSearch size={14} />}
          rightSection={q ? <ActionIcon size="xs" variant="subtle" color="gray" aria-label="Limpar busca" onClick={() => setQ('')}><IconX size={12} /></ActionIcon> : null}
        />
      }
    >
      {list.length ? (
        <div className="flex flex-col gap-0.5 p-1.5">
          {list.map((c) => (
            <RunningRow key={c.id} c={c} selected={c.id === selected} />
          ))}
          {!searching && total > list.length && (
            <Text size="xs" c="dimmed" ta="center" py={8}>
              Mostrando as {list.length} mais recentes de {total}. Use a busca para achar as demais.
            </Text>
          )}
        </div>
      ) : searching ? (
        <Empty>{pending ? 'Buscando…' : 'Nenhuma conversa encontrada para essa busca.'}</Empty>
      ) : (
        <Empty>Nenhuma conversa em andamento. Cadastre leads e conecte um número para iniciar a prospecção.</Empty>
      )}
    </PanelShell>
  )
}

const FinishedRow = memo(function FinishedRow({ c, selected }: { c: Conversation; selected: boolean }) {
  const select = useUi((s) => s.select)
  return (
    <div className="row-item px-2 py-2" data-selected={selected} onClick={() => select(c.id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && select(c.id)}>
      <Stack gap={3}>
        <Group justify="space-between" wrap="nowrap" gap={6}>
          <Text size="sm" fw={600} truncate>
            {c.leadName ?? phoneFmt(c.leadPhone)}
          </Text>
          <Text size="xs" c="dimmed" style={{ flex: 'none' }}>
            {ago(c.closedAt ?? c.lastMessageAt)}
          </Text>
        </Group>
        <OutcomeBadge c={c} />
        <Text size="xs" c="dimmed" lineClamp={2}>
          {c.outcomeNote || c.lastMessagePreview}
        </Text>
        <Text size="xs" c="dimmed" truncate>
          {phoneFmt(c.fromPhone)} → {phoneFmt(c.leadPhone)}
        </Text>
      </Stack>
    </div>
  )
})

export function FinishedPanel() {
  const { data: finished = [] } = useDashboard((d) => d.finished)
  const selected = useUi((s) => s.selectedConversationId)
  const [filter, setFilter] = useState<'all' | 'success' | 'failed'>('all')
  const list = useMemo(() => (filter === 'all' ? finished : finished.filter((c) => c.outcome === filter)), [finished, filter])
  return (
    <PanelShell
      title="Conversas concluídas"
      icon={<IconCircleCheck size={16} />}
      count={list.length}
      right={
        <SegmentedControl
          size="xs"
          value={filter}
          onChange={(v) => setFilter(v as typeof filter)}
          data={[
            { value: 'all', label: 'Todas' },
            { value: 'success', label: 'Concluídas' },
            { value: 'failed', label: 'Falhas' },
          ]}
        />
      }
    >
      {list.length ? (
        <div className="flex flex-col gap-0.5 p-1.5">
          {list.map((c) => (
            <FinishedRow key={c.id} c={c} selected={c.id === selected} />
          ))}
        </div>
      ) : (
        <Empty>Quando o cliente aceitar uma reunião ou quiser fechar contrato, a conversa aparece aqui como concluída. Recusas e falta de resposta aparecem como falha.</Empty>
      )}
    </PanelShell>
  )
}
