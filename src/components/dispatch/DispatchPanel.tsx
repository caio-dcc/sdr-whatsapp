'use client'

import { useMemo, useState } from 'react'
import { Alert, Badge, Button, Divider, Group, NumberInput, Select, Stack, Table, Text } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { IconFlask, IconPlayerPlay, IconPlayerStop, IconRefresh, IconSend, IconTrash } from '@tabler/icons-react'
import type { BitrixPipeline, DispatchList, LeadStatus } from '@shared/types'
import { Loading } from '@/components/Loading'
import { PanelShell } from '@/components/dashboard/common'
import { useStopDispatch } from '@/components/dashboard/ConversationLists'
import { api } from '@/lib/api'
import { phoneFmt } from '@/lib/format'
import { qk, useAgentQueue, useAgents, useMe } from '@/lib/queries'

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
// quem ainda pode receber o disparo (sem status = nunca entrou no sistema)
const FREE = (s: LeadStatus | null) => s === null || s === 'new'

type Entity = 'deal' | 'lead'
const toastErr = (e: unknown) => notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })

/** Quadrante redimensionável "Disparos": escolha funil + etapa do Bitrix e o agente; os cards da etapa são prospectados em ordem (do mais antigo ao mais novo) */
export function DispatchPanel() {
  const opened = true
  const { data: me } = useMe()
  const canRun = !!me && (me.admin || me.canTakeover)
  const qc = useQueryClient()
  const agents = useAgents()
  const [pipeline, setPipeline] = useState<string | null>(null)
  const [stage, setStage] = useState<string | null>(null)
  const [agentId, setAgentId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [testCount, setTestCount] = useState<number | string>(5)
  const [testBusy, setTestBusy] = useState(false)

  const pipes = useQuery({ queryKey: ['dispatch-pipelines'], queryFn: () => api<{ deal: BitrixPipeline[]; lead: BitrixPipeline[] }>('/dispatch/pipelines'), enabled: opened && canRun, retry: false, staleTime: 5 * 60_000 })
  // um só seletor de funil: os de negócios e o único de leads do Bitrix (a entidade vem junto da escolha)
  const funnels = [...(pipes.data?.deal ?? []).map((p) => ({ ...p, key: `deal:${p.id}`, entity: 'deal' as Entity })), ...(pipes.data?.lead ?? []).map((p) => ({ ...p, key: `lead:${p.id}`, entity: 'lead' as Entity }))]
  const picked = funnels.find((p) => p.key === pipeline)
  const entity: Entity = picked?.entity ?? 'deal'
  const pipelineId = picked?.id ?? null
  const stages = picked?.stages ?? []

  const cardsKey = ['dispatch-cards', entity, pipelineId, stage]
  const cards = useQuery({
    queryKey: cardsKey,
    queryFn: () => api<DispatchList>(`/dispatch/cards?entity=${entity}&pipeline=${encodeURIComponent(pipelineId ?? '0')}&stage=${encodeURIComponent(stage ?? '')}`),
    enabled: opened && canRun && !!pipelineId && !!stage,
    retry: false,
    refetchInterval: 8000,
  })

  const queue = useAgentQueue(agentId, opened && canRun)
  const q = queue.data
  const list = cards.data?.cards ?? []
  const free = useMemo(() => list.filter((c) => c.phone && FREE(c.status)), [list])
  const stop = useStopDispatch()
  // há disparo em andamento: contatos na fila, envio rodando ou cards sendo lidos no Bitrix
  const running = !!q && (q.counts.queued > 0 || q.worker.running) ? true : (cards.data?.importing ?? 0) > 0 || list.some((c) => c.status === 'queued')
  const agentOptions = (agents.data ?? []).map((a) => ({ value: a.id, label: a.instanceIds.length ? a.label : `${a.label} (sem número)`, disabled: !a.instanceIds.length }))

  const start = async () => {
    if (!agentId || !free.length) return
    setBusy(true)
    try {
      const r = await api<{ accepted: number }>('/dispatch/start', { body: { agentId, refs: free.map((c) => c.ref) } })
      notifications.show({ color: 'teal', message: `${r.accepted} card(s) entrando na fila. Cada contato aparece em “Conversas rodando” assim que o disparo sai.` })
      // o 1º disparo sai em segundos: atualiza já a lista de conversas rodando, a fila e os cards
      await Promise.all([qc.invalidateQueries({ queryKey: cardsKey }), qc.invalidateQueries({ queryKey: ['agent-queue'] }), qc.invalidateQueries({ queryKey: qk.dashboard })])
      for (const ms of [3000, 8000, 15000]) setTimeout(() => void qc.invalidateQueries({ queryKey: qk.dashboard }), ms)
    } catch (e) {
      toastErr(e)
    } finally {
      setBusy(false)
    }
  }

  const refreshAll = () => Promise.all([qc.invalidateQueries({ queryKey: ['agent-queue'] }), qc.invalidateQueries({ queryKey: qk.dashboard })])
  // lista fictícia: passa pela fila de verdade (parar, "Na fila", conversas), mas nada vai ao WhatsApp nem ao Bitrix
  const startTest = async () => {
    if (!agentId) return
    setTestBusy(true)
    try {
      const r = await api<{ created: number }>('/dispatch/test', { body: { agentId, count: Number(testCount) || 5 } })
      notifications.show({ color: 'teal', message: `${r.created} contato(s) fictícios na fila. Eles viram conversas “[TESTE]” a cada 2–4 s; nada é enviado ao WhatsApp.` })
      await refreshAll()
      for (const ms of [3000, 8000]) setTimeout(() => void qc.invalidateQueries({ queryKey: qk.dashboard }), ms)
    } catch (e) {
      toastErr(e)
    } finally {
      setTestBusy(false)
    }
  }
  const clearTest = async () => {
    setTestBusy(true)
    try {
      const r = await api<{ removed: number }>('/dispatch/test', { method: 'DELETE' })
      notifications.show({ color: 'teal', message: `Lista fictícia apagada (${r.removed} contato(s) e suas conversas).` })
      await refreshAll()
    } catch (e) {
      toastErr(e)
    } finally {
      setTestBusy(false)
    }
  }

  return (
    <PanelShell title="Lista de disparos" icon={<IconSend size={16} />} tour="dispatch" count={list.length || undefined}>
      <div className="p-3">
      {!canRun ? (
        <Alert color="yellow">Você não tem permissão para iniciar disparos (precisa da permissão de assumir conversas).</Alert>
      ) : (
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            Escolha o funil e a etapa do Bitrix. Os cards dela entram na fila do agente e são prospectados um a um, do mais antigo ao mais novo, respeitando o intervalo e o horário comercial.
          </Text>
          <Stack gap="xs">
            <Select
              label="Funil"
              placeholder={pipes.isLoading ? 'Carregando…' : 'Escolha o funil'}
              data={funnels.map((p) => ({ value: p.key, label: p.entity === 'lead' ? 'Leads (Bitrix)' : p.name }))}
              value={pipeline}
              onChange={(v) => {
                setPipeline(v)
                setStage(null)
              }}
              searchable
              allowDeselect={false}
            />
            <Select label="Etapa" placeholder="Escolha a etapa" data={stages.map((s) => ({ value: s.id, label: s.name }))} value={stage} onChange={setStage} disabled={!pipelineId} searchable allowDeselect={false} />
          </Stack>
          {pipes.error && <Alert color="red">{(pipes.error as Error).message}</Alert>}
          <Select label="Agente que vai prospectar" placeholder="Escolha o agente" data={agentOptions} value={agentId} onChange={setAgentId} allowDeselect={false} />
          <Group gap="xs">
            <Group gap="xs">
              <Button variant="default" leftSection={<IconRefresh size={16} />} onClick={() => cards.refetch()} loading={cards.isFetching && !cards.isLoading} disabled={!stage}>
                Atualizar
              </Button>
              <Button leftSection={<IconPlayerPlay size={16} />} onClick={start} loading={busy} disabled={!agentId || !free.length}>
                Iniciar disparos{free.length ? ` (${free.length})` : ''}
              </Button>
              {running && (
                <Button color="red" variant="light" leftSection={<IconPlayerStop size={16} />} onClick={() => stop(agentId ?? undefined)}>
                  Parar disparos
                </Button>
              )}
            </Group>
          </Group>

          <Divider label="Teste (lista fictícia)" labelPosition="left" />
          <Group gap="xs" align="flex-end" wrap="wrap">
            <NumberInput label="Contatos fictícios" w={150} min={1} max={30} value={testCount} onChange={setTestCount} allowDecimal={false} />
            <Button variant="light" color="grape" leftSection={<IconFlask size={16} />} onClick={startTest} loading={testBusy} disabled={!agentId}>
              Disparar lista fictícia
            </Button>
            <Button variant="subtle" color="red" leftSection={<IconTrash size={16} />} onClick={clearTest} disabled={testBusy}>
              Apagar testes
            </Button>
          </Group>
          <Text size="xs" c="dimmed">
            Cria contatos “[TESTE]” com telefones inexistentes e os põe na fila do agente escolhido. Servem para ver a fila, o botão de parar e as conversas funcionando; nada é enviado ao WhatsApp nem ao Bitrix.
          </Text>

          {q && (q.counts.new + q.counts.queued > 0 || q.worker.running) && (
            <Alert color={!q.numbersReady || !q.inBusinessHours ? 'yellow' : 'blue'} py={6}>
              {q.worker.running ? `Disparando: ${q.worker.waiting} na fila · ` : ''}
              {q.counts.new + q.counts.queued} aguardando · {q.counts.contacted} contatado(s) (em “Conversas rodando”).
              {!q.numbersReady && ' Nenhum número deste agente está conectado/livre: a fila espera.'}
              {q.numbersReady > 0 && !q.inBusinessHours && ' Fora do horário comercial: os disparos começam quando abrir.'}
            </Alert>
          )}
          {cards.isLoading && stage && <Loading />}
          {cards.error && <Alert color="red">{(cards.error as Error).message}</Alert>}
          {!stage && <Text size="sm" c="dimmed">Selecione funil e etapa para ver os cards.</Text>}
          {cards.data && (
            <>
              <Group gap={6}>
                <Badge variant="light">{list.length} card(s)</Badge>
                <Badge variant="light" color="yellow">{free.length} a disparar</Badge>
                {cards.data.importing > 0 && <Badge variant="light" color="blue">lendo {cards.data.importing} no Bitrix…</Badge>}
                {cards.data.truncated && <Badge variant="light" color="orange">mostrando só os primeiros {list.length}</Badge>}
              </Group>
              <div>
                <Table verticalSpacing={4} fz="sm" stickyHeader>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th w={40}>#</Table.Th>
                      <Table.Th>Contato</Table.Th>
                      <Table.Th>Telefone</Table.Th>
                      <Table.Th>Situação</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {list.map((c, i) => (
                      <Table.Tr key={c.ref}>
                        <Table.Td c="dimmed">{i + 1}</Table.Td>
                        <Table.Td>
                          {c.name || c.title || '—'}
                          <Text span size="xs" c="dimmed"> · #{c.ref.split(':')[1]}</Text>
                        </Table.Td>
                        <Table.Td>{c.phone ? phoneFmt(c.phone) : <Text span c="red" size="sm">sem telefone</Text>}</Table.Td>
                        <Table.Td>
                          <Badge variant="light" size="sm" color={c.status ? STATUS[c.status].color : 'gray'}>
                            {c.status ? STATUS[c.status].label : 'Não disparado'}
                          </Badge>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
                {!list.length && <Text size="sm" c="dimmed" ta="center" py="md">Nenhum card nesta etapa.</Text>}
              </div>
            </>
          )}
        </Stack>
      )}
      </div>
    </PanelShell>
  )
}
