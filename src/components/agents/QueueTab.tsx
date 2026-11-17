'use client'

import { useState } from 'react'
import { Alert, Badge, Button, Card, Group, Progress, SimpleGrid, Stack, Table, Text } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useQueryClient } from '@tanstack/react-query'
import { IconPlayerPlay } from '@tabler/icons-react'
import type { AgentQueue, LeadStatus } from '@shared/types'
import { api } from '@/lib/api'
import { dm, phoneFmt } from '@/lib/format'
import { useAgentQueue } from '@/lib/queries'
import { Loading } from '@/components/Loading'

const STATUS: Record<LeadStatus, { label: string; color: string }> = {
  new: { label: 'Aguardando', color: 'yellow' },
  queued: { label: 'Na fila', color: 'blue' },
  contacted: { label: 'Contatado', color: 'teal' },
  replied: { label: 'Respondeu', color: 'green' },
  won: { label: 'Ganho', color: 'green' },
  lost: { label: 'Perdido', color: 'gray' },
  opted_out: { label: 'Pediu para sair', color: 'orange' },
  invalid: { label: 'Sem WhatsApp', color: 'red' },
}

const Tile = ({ label, value, hint }: { label: string; value: string | number; hint?: string }) => (
  <div className="rounded-md border border-[var(--mantine-color-dark-5)] px-3 py-2">
    <Text size="xs" c="dimmed">
      {label}
    </Text>
    <Text fw={600} size="lg">
      {value}
    </Text>
    {hint && (
      <Text size="xs" c="dimmed">
        {hint}
      </Text>
    )}
  </div>
)

/** aba "Fila de disparos": quem espera contato, andamento e o botão para disparar a fila deste agente agora */
export function QueueTab({ agentId, canStart }: { agentId: string; canStart: boolean }) {
  const { data: q, error, isLoading } = useAgentQueue(agentId)
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)

  const start = async () => {
    setBusy(true)
    try {
      const r = await api<{ started: number; queue: AgentQueue }>(`/agents/${agentId}/queue/start`, { method: 'POST', body: {} })
      qc.setQueryData(['agent-queue', agentId], r.queue)
      notifications.show({ color: r.started ? 'teal' : 'blue', message: r.started ? `${r.started} lead(s) colocado(s) na fila de disparos.` : 'Não há leads novos aguardando para este agente.' })
    } catch (e) {
      notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  if (isLoading) return <Loading />
  if (error) return <Alert color="red">{(error as Error).message}</Alert>
  if (!q) return null

  const waiting = q.counts.new + q.counts.queued
  const done = q.counts.total - waiting
  const blocker = !q.numbersReady ? 'Nenhum número deste agente está conectado e com agente ligado (ou todos atingiram o limite diário): a fila espera.' : !q.inBusinessHours ? 'Fora do horário comercial configurado: a fila retoma sozinha quando abrir.' : null

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="wrap">
        <Group gap={6}>
          <Badge variant="light" color={q.worker.running ? 'teal' : 'gray'}>
            {q.worker.running ? `Disparando · ${q.worker.waiting} na fila` : 'Parado'}
          </Badge>
          <Badge variant="light" color={q.numbersReady ? 'teal' : 'red'}>
            {q.numbersReady} número{q.numbersReady === 1 ? '' : 's'} pronto{q.numbersReady === 1 ? '' : 's'}
          </Badge>
          <Badge variant="light" color="gray">
            intervalo {q.gapSeconds.min}–{q.gapSeconds.max}s
          </Badge>
        </Group>
        {canStart && (
          <Button leftSection={<IconPlayerPlay size={16} />} onClick={start} loading={busy} disabled={!q.counts.new}>
            Disparar fila{q.counts.new ? ` (${q.counts.new})` : ''}
          </Button>
        )}
      </Group>

      {blocker && waiting > 0 && <Alert color="yellow">{blocker}</Alert>}

      <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }} spacing="xs">
        <Tile label="Aguardando" value={q.counts.new} hint="ainda não entrou na fila" />
        <Tile label="Na fila" value={q.counts.queued} hint={q.etaMinutes ? `≈ ${q.etaMinutes} min p/ concluir` : undefined} />
        <Tile label="Contatados" value={q.counts.contacted} />
        <Tile label="Responderam / encerrados" value={q.counts.replied} />
        <Tile label="Sem WhatsApp" value={q.counts.invalid} />
        <Tile label="Disparos hoje" value={q.counts.contactedToday} />
      </SimpleGrid>

      <div>
        <Group justify="space-between">
          <Text size="xs" c="dimmed">
            Andamento
          </Text>
          <Text size="xs" c="dimmed">
            {done} de {q.counts.total} processados
          </Text>
        </Group>
        <Progress value={q.counts.total ? (done / q.counts.total) * 100 : 0} />
      </div>

      <Card withBorder padding="sm">
        <Text fw={600} size="sm" mb={6}>
          Leads do agente
        </Text>
        {q.items.length ? (
          <Table.ScrollContainer minWidth={420}>
            <Table verticalSpacing={4} fz="sm">
              <Table.Tbody>
                {q.items.map((l) => (
                  <Table.Tr key={l.id}>
                    <Table.Td>{l.name || '—'}</Table.Td>
                    <Table.Td>{phoneFmt(l.phone)}</Table.Td>
                    <Table.Td>
                      <Badge variant="light" size="sm" color={STATUS[l.status]?.color ?? 'gray'}>
                        {STATUS[l.status]?.label ?? l.status}
                      </Badge>
                    </Table.Td>
                    <Table.Td c="dimmed">{dm(l.updatedAt)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        ) : (
          <Text size="sm" c="dimmed">
            Nenhum lead para este agente ainda.
          </Text>
        )}
      </Card>

      <Card withBorder padding="sm">
        <Text fw={600} size="sm" mb={6}>
          Últimos eventos de disparo
        </Text>
        <Stack gap={2}>
          {q.events.length ? (
            q.events.map((e, i) => (
              <Text key={i} size="xs" c={e.level === 'error' ? 'red' : e.level === 'warn' ? 'yellow' : 'dimmed'}>
                {dm(e.ts)} · {e.text}
              </Text>
            ))
          ) : (
            <Text size="xs" c="dimmed">
              Sem eventos.
            </Text>
          )}
        </Stack>
      </Card>
    </Stack>
  )
}
