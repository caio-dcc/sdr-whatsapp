'use client'

import { memo, useMemo, useState } from 'react'
import { Accordion, ActionIcon, Badge, Button, Group, Loader, SegmentedControl, Stack, Table, Text, TextInput, Tooltip } from '@mantine/core'
import { useDebouncedValue, useLocalStorage } from '@mantine/hooks'
import { modals } from '@mantine/modals'
import { notifications } from '@mantine/notifications'
import { IconCheck, IconCircleCheck, IconFilter, IconFilterOff, IconMessages, IconPlayerStop, IconSearch, IconTrash, IconX } from '@tabler/icons-react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Conversation, QueuedLead } from '@shared/types'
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

/** conversas agrupadas por número (instância) que está prospectando; o grupo mais recente fica em cima */
interface InstanceGroup {
  key: string
  label: string
  phone: string | null
  items: Conversation[]
  lastAt: number
  unread: number
  needsHuman: number
}

function groupByInstance(list: Conversation[]): InstanceGroup[] {
  const map = new Map<string, InstanceGroup>()
  for (const c of list) {
    const key = c.instanceId ?? c.fromPhone ?? 'sem-numero'
    let g = map.get(key)
    if (!g) {
      g = { key, label: c.instanceLabel ?? 'Sem instância', phone: c.fromPhone, items: [], lastAt: 0, unread: 0, needsHuman: 0 }
      map.set(key, g)
    }
    g.items.push(c)
    g.lastAt = Math.max(g.lastAt, c.lastMessageAt)
    g.unread += c.unread
    if (c.needsHuman) g.needsHuman++
  }
  return [...map.values()].sort((x, y) => y.lastAt - x.lastAt)
}

/** linha da grade: memoizada, só renderiza se a conversa (ou a seleção) mudou */
const RunningTr = memo(function RunningTr({ c, selected }: { c: Conversation; selected: boolean }) {
  const select = useUi((s) => s.select)
  const del = useDeleteConversation()
  return (
    <Table.Tr className="row-item" data-selected={selected} onClick={() => select(c.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && select(c.id)} style={{ cursor: 'pointer' }}>
      <Table.Td maw={150}>
        <Text size="xs" fw={600} truncate>
          {c.leadName ?? '—'}
        </Text>
      </Table.Td>
      <Table.Td>
        <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
          {phoneFmt(c.leadPhone)}
        </Text>
      </Table.Td>
      <Table.Td>
        <Text size="xs" c="blue.4" style={{ whiteSpace: 'nowrap' }}>
          {c.bitrixId ? `#${c.bitrixId}` : '—'}
        </Text>
      </Table.Td>
      <Table.Td>
        <Group gap={4} wrap="nowrap">
          <ConvBadges c={c} />
          {c.unread > 0 && (
            <Text size="xs" fw={700} c="orange" style={{ whiteSpace: 'nowrap' }}>
              {c.unread} nova{c.unread > 1 ? 's' : ''}
            </Text>
          )}
        </Group>
      </Table.Td>
      <Table.Td maw={200}>
        <Text size="xs" c="dimmed" truncate title={c.lastMessagePreview}>
          {c.lastMessagePreview || 'Sem mensagens ainda'}
        </Text>
      </Table.Td>
      <Table.Td>
        <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
          {ago(c.lastMessageAt)}
        </Text>
      </Table.Td>
      <Table.Td>
        <ScoreBadge score={c.score} />
      </Table.Td>
      <Table.Td>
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
      </Table.Td>
    </Table.Tr>
  )
})

/** um accordion por instância; ao abrir, grade com as conversas daquele número */
function InstanceAccordion({ list, selected, forceOpen }: { list: Conversation[]; selected: string | null; forceOpen: boolean }) {
  const groups = useMemo(() => groupByInstance(list), [list])
  const [open, setOpen] = useState<string[]>([])
  // com busca ativa, abre tudo para mostrar o que foi achado
  const value = forceOpen ? groups.map((g) => g.key) : open
  return (
    <Accordion multiple variant="separated" radius="sm" value={value} onChange={setOpen} chevronPosition="left" className="p-1.5" styles={{ item: { borderColor: 'transparent' } }}>
      {groups.map((g) => (
        <Accordion.Item key={g.key} value={g.key}>
          <Accordion.Control>
            <Group justify="space-between" wrap="nowrap" gap={8}>
              <Stack gap={0} miw={0}>
                <Text size="sm" fw={600} truncate>
                  {g.label}
                </Text>
                <Text size="xs" c="teal.4">
                  {phoneFmt(g.phone)}
                </Text>
              </Stack>
              <Group gap={6} wrap="nowrap" style={{ flex: 'none' }}>
                {g.needsHuman > 0 && (
                  <Badge size="xs" color="orange">
                    {g.needsHuman} precisa{g.needsHuman > 1 ? 'm' : ''} de humano
                  </Badge>
                )}
                {g.unread > 0 && (
                  <Text size="xs" fw={700} c="orange">
                    {g.unread} nova{g.unread > 1 ? 's' : ''}
                  </Text>
                )}
                <Badge size="sm">
                  {g.items.length} conversa{g.items.length > 1 ? 's' : ''}
                </Badge>
                <Text size="xs" c="dimmed">
                  {ago(g.lastAt)}
                </Text>
              </Group>
            </Group>
          </Accordion.Control>
          <Accordion.Panel>
            <Table.ScrollContainer minWidth={760}>
              <Table verticalSpacing={6} horizontalSpacing="xs" highlightOnHover={false}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Lead</Table.Th>
                    <Table.Th>Número</Table.Th>
                    <Table.Th>Card</Table.Th>
                    <Table.Th>Situação</Table.Th>
                    <Table.Th>Última mensagem</Table.Th>
                    <Table.Th>Quando</Table.Th>
                    <Table.Th>Nota</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {g.items.map((c) => (
                    <RunningTr key={c.id} c={c} selected={c.id === selected} />
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Accordion.Panel>
        </Accordion.Item>
      ))}
    </Accordion>
  )
}

/** para os disparos (de todos os agentes): esvazia a fila; quem já recebeu a 1ª mensagem segue como conversa normal */
export function useStopDispatch() {
  const qc = useQueryClient()
  return (agentId?: string) =>
    modals.openConfirmModal({
      title: 'Parar disparos',
      children: <Text size="sm">Tirar da fila os contatos que ainda não receberam a 1ª mensagem? Eles ficam como “Aguardando” e só saem de novo quando você clicar em “Iniciar disparos”.</Text>,
      labels: { confirm: 'Parar disparos', cancel: 'Cancelar' },
      confirmProps: { color: 'red' },
      onConfirm: async () => {
        try {
          const r = await api<{ stopped: number }>('/dispatch/stop', { body: agentId ? { agentId } : {} })
          notifications.show({ color: 'teal', message: `Disparos parados: ${r.stopped} contato(s) saíram da fila.` })
          await Promise.all([qc.invalidateQueries({ queryKey: qk.dashboard }), qc.invalidateQueries({ queryKey: ['agent-queue'] }), qc.invalidateQueries({ queryKey: ['dispatch-cards'] })])
        } catch (e) {
          notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })
        }
      },
    })
}

/** contatos que ainda não receberam a 1ª mensagem, na ordem de saída, com a situação "Na fila" */
function QueueAccordion({ queue }: { queue: QueuedLead[] }) {
  const [open, setOpen] = useState<string[]>(['queue'])
  const waiting = queue.filter((l) => l.status === 'queued').length
  return (
    <Accordion multiple variant="separated" radius="sm" value={open} onChange={setOpen} chevronPosition="left" className="px-1.5 pt-1.5">
      <Accordion.Item value="queue">
        <Accordion.Control>
          <Group justify="space-between" wrap="nowrap" gap={8}>
            <Text size="sm" fw={600}>
              Fila de disparo
            </Text>
            <Group gap={6} wrap="nowrap">
              {waiting > 0 && <Badge size="sm" color="blue">{waiting} na fila</Badge>}
              {queue.length - waiting > 0 && <Badge size="sm" color="yellow" variant="light">{queue.length - waiting} aguardando</Badge>}
            </Group>
          </Group>
        </Accordion.Control>
        <Accordion.Panel>
          <Table.ScrollContainer minWidth={560} mah={320}>
            <Table verticalSpacing={6} horizontalSpacing="xs" highlightOnHover={false}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={36}>#</Table.Th>
                  <Table.Th>Lead</Table.Th>
                  <Table.Th>Número</Table.Th>
                  <Table.Th>Card</Table.Th>
                  <Table.Th>Agente</Table.Th>
                  <Table.Th>Situação</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {queue.map((l, i) => (
                  <Table.Tr key={l.id}>
                    <Table.Td><Text size="xs" c="dimmed">{i + 1}</Text></Table.Td>
                    <Table.Td maw={150}><Text size="xs" fw={600} truncate>{l.name ?? '—'}</Text></Table.Td>
                    <Table.Td><Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>{phoneFmt(l.phone)}</Text></Table.Td>
                    <Table.Td><Text size="xs" c="blue.4" style={{ whiteSpace: 'nowrap' }}>{l.bitrixId ? `#${l.bitrixId.split(':').pop()}` : '—'}</Text></Table.Td>
                    <Table.Td><Text size="xs" c="dimmed" truncate maw={120}>{l.agentLabel ?? '—'}</Text></Table.Td>
                    <Table.Td>
                      {l.status === 'queued' ? <Badge size="xs" color="blue">Na fila</Badge> : l.paused ? <Badge size="xs" color="gray">Parado</Badge> : <Badge size="xs" color="yellow" variant="light">Aguardando</Badge>}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  )
}

export function RunningPanel() {
  const { data: running = [] } = useDashboard((d) => d.running)
  const { data: queue = [] } = useDashboard((d) => d.queue)
  const stop = useStopDispatch()
  const { data: allTotal = running.length } = useDashboard((d) => d.runningTotal)
  const { data: bitrixTotal = allTotal } = useDashboard((d) => d.runningBitrixTotal)
  const selected = useUi((s) => s.selectedConversationId)
  const [q, setQ] = useState('')
  const [term] = useDebouncedValue(q.trim(), 300)
  const searching = term.length > 0
  // esconde as conversas de números que não vieram do Bitrix (este celular também tem conversas corporativas); lembra a escolha
  const [onlyBitrix, setOnlyBitrix] = useLocalStorage({ key: 'running-only-bitrix', defaultValue: false, getInitialValueInEffect: true })
  // a busca e o filtro rodam no servidor: acham em TODAS as conversas (inclusive as importadas), não só nas 150 mais recentes da lista
  const remote = searching || onlyBitrix
  const found = useQuery({
    queryKey: ['conv-search', term, onlyBitrix],
    queryFn: () => api<Conversation[]>(`/conversations?q=${encodeURIComponent(term)}${onlyBitrix ? '&bitrix=1' : ''}`),
    enabled: remote,
    placeholderData: keepPreviousData,
  })
  const list = remote ? (found.data ?? []) : running
  const total = onlyBitrix ? bitrixTotal : allTotal
  const pending = remote && (found.isFetching || q.trim() !== term)

  return (
    <PanelShell
      tour="running"
      title="Conversas rodando"
      icon={<IconMessages size={16} />}
      count={searching ? list.length : total}
      right={
        <Group gap={6} wrap="nowrap">
        {queue.some((l) => !l.paused) && (
          <Button size="xs" h={30} px={12} color="red" variant="light" leftSection={<IconPlayerStop size={14} />} onClick={() => stop()} style={{ flex: 'none' }}>
            Parar disparos
          </Button>
        )}
        <Tooltip label={onlyBitrix ? 'Filtro ligado: só prospecções e contatos com card no Bitrix. Clique para ver todas.' : 'Esconde as conversas importadas do WhatsApp que não têm card no Bitrix'} openDelay={300} multiline w={260}>
          <Button
            size="xs"
            h={30}
            px={12}
            variant={onlyBitrix ? 'outline' : 'light'}
            aria-pressed={onlyBitrix}
            leftSection={onlyBitrix ? <IconFilter size={14} /> : <IconFilterOff size={14} />}
            rightSection={onlyBitrix ? <IconCheck size={13} /> : undefined}
            onClick={() => setOnlyBitrix((v) => !v)}
            style={{ flex: 'none' }}
          >
            Ignorar números não vindos do Bitrix
          </Button>
        </Tooltip>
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
        </Group>
      }
    >
      {!searching && queue.length > 0 && <QueueAccordion queue={queue} />}
      {list.length ? (
        <>
          <InstanceAccordion list={list} selected={selected} forceOpen={searching} />
          {!searching && total > list.length && (
            <Text size="xs" c="dimmed" ta="center" py={8}>
              Mostrando as {list.length} mais recentes de {total}. Use a busca para achar as demais.
            </Text>
          )}
        </>
      ) : queue.length > 0 && !searching ? null : remote ? (
        <Empty>{pending ? 'Buscando…' : searching ? 'Nenhuma conversa encontrada para essa busca.' : 'Nenhuma prospecção do Bitrix em andamento. Desligue o filtro para ver as demais conversas.'}</Empty>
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
      tour="finished"
      title="Conversas concluídas"
      icon={<IconCircleCheck size={16} />}
      count={list.length}
      right={
        <SegmentedControl
          size="sm"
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
