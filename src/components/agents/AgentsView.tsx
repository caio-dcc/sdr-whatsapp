'use client'

import { useMemo, useState } from 'react'
import { ActionIcon, Alert, Badge, Button, Card, Group, Modal, Pagination, Progress, SegmentedControl, Select, Stack, Table, Text, TextInput, Title, Tooltip } from '@mantine/core'
import { modals } from '@mantine/modals'
import { notifications } from '@mantine/notifications'
import { useQueryClient } from '@tanstack/react-query'
import { IconBrain, IconBrandWhatsapp, IconChartBar, IconFlask, IconIdBadge2, IconPencil, IconPlus, IconSearch, IconSend, IconTrash, IconX } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { AddInstanceModal } from '@/components/dashboard/AddInstanceModal'
import { NewAgentWizard } from './NewAgentWizard'
import type { AgentRow } from '@shared/types'
import { humanSeconds } from '@shared/score'
import { Loading } from '@/components/Loading'
import { AgentDrawer } from '@/components/dashboard/AgentDrawer'
import { qk, useAgentsOverview, useDossier, useMe } from '@/lib/queries'
import { BehaviorTab } from './BehaviorTab'
import { DossierTab } from './DossierTab'
import { PerformanceTab } from './PerformanceTab'
import { PlaygroundTab } from './PlaygroundTab'
import { QueueTab } from './QueueTab'

type View = 'desempenho' | 'dossie' | 'comportamento' | 'fila' | 'playground'
const PAGE_SIZE = 10
const pct = (n: number) => `${Math.round(n * 100)}%`
const tab = (icon: React.ReactNode, label: string) => (
  <span className="inline-flex items-center justify-center gap-2 px-2">
    {icon}
    {label}
  </span>
)

const SORTS = [
  { value: 'label', label: 'Nome' },
  { value: 'conversations', label: 'Mais conversas' },
  { value: 'successRate', label: 'Maior sucesso' },
  { value: 'meetings', label: 'Mais reuniões' },
  { value: 'replyRate', label: 'Maior taxa de resposta' },
] as const
type SortKey = (typeof SORTS)[number]['value']

const sortValue = (a: AgentRow, k: SortKey) => (k === 'label' ? a.label.toLowerCase() : k === 'conversations' ? a.stats.conversations : k === 'successRate' ? a.stats.successRate : k === 'meetings' ? a.stats.meetings : a.stats.replyRate)

/**
 * Rota /agentes: tabela de agentes (com busca, filtros, ordenação e paginação). Clicar numa linha — ou em qualquer coluna —
 * abre o modal do agente com o desempenho (e o dossiê, o comportamento, a fila de disparos e o playground em abas).
 */
export function AgentsView() {
  const { data: rows = [], isLoading, error } = useAgentsOverview()
  const { data: me } = useMe()
  const [q, setQ] = useState('')
  const [company, setCompany] = useState<string | null>(null)
  const [state, setState] = useState<string | null>(null)
  const [sort, setSort] = useState<SortKey>('label')
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState<{ id: string; view: View } | null>(null)
  const [editing, setEditing] = useState<string | null | undefined>(undefined) // undefined = fechado · null = novo agente
  const canEdit = !!me && (me.admin || me.canUploadDocs)
  const admin = !!me?.admin
  const [creating, setCreating] = useState(false)
  const [connectFor, setConnectFor] = useState<string | null>(null) // agente que vai ganhar um número
  const qc = useQueryClient()
  const remove = (r: AgentRow) =>
    modals.openConfirmModal({
      title: 'Excluir agente',
      children: (
        <Stack gap="xs">
          <Text size="sm">
            Excluir o agente <b>{r.label}</b> e seus documentos de treinamento? Leads e webhooks ligados a ele passam a “qualquer agente”. Os disparos pendentes dele saem da fila. Não dá para desfazer.
          </Text>
          {r.numbers.total > 0 && (
            <Alert color="red" py={6}>
              Exclusão em cascata: os <b>{r.numbers.total} número(s)</b> deste agente também serão desconectados e excluídos. As conversas já feitas continuam no histórico.
            </Alert>
          )}
        </Stack>
      ),
      labels: { confirm: r.numbers.total ? 'Excluir agente e números' : 'Excluir', cancel: 'Cancelar' },
      confirmProps: { color: 'red' },
      onConfirm: async () => {
        try {
          await api(`/agents/${r.id}?cascade=1`, { method: 'DELETE' })
          await qc.invalidateQueries({ queryKey: qk.dashboard })
          await Promise.all([qc.invalidateQueries({ queryKey: ['agents-overview'] }), qc.invalidateQueries({ queryKey: qk.agents })])
          notifications.show({ color: 'teal', message: `Agente “${r.label}” excluído.` })
        } catch (e) {
          notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })
        }
      },
    })

  const companies = useMemo(() => [...new Set(rows.map((r) => r.company.trim()).filter(Boolean))].sort(), [rows])
  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase()
    return rows
      .filter((r) => (!t || `${r.label} ${r.name} ${r.company}`.toLowerCase().includes(t)) && (!company || r.company.trim() === company) && (!state || (state === 'online' ? r.numbers.connected > 0 : state === 'offline' ? r.numbers.total > 0 && !r.numbers.connected : r.numbers.total === 0)))
      .sort((a, b) => {
        const x = sortValue(a, sort)
        const y = sortValue(b, sort)
        return sort === 'label' ? String(x).localeCompare(String(y)) : Number(y) - Number(x)
      })
  }, [rows, q, company, state, sort])
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const cur = Math.min(page, pages)
  const shown = filtered.slice((cur - 1) * PAGE_SIZE, cur * PAGE_SIZE)
  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v)
    setPage(1)
  }

  // clicar numa coluna abre o modal já na aba daquela característica; clicar na linha abre o desempenho
  const cell = (r: AgentRow, view: View) => ({
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation()
      setOpen({ id: r.id, view })
    },
    style: { cursor: 'pointer' },
  })

  return (
    <div className="scroll-thin h-full overflow-auto p-4">
      <Stack maw={1280} mx="auto" gap="md">
        <Group justify="space-between" align="flex-end" wrap="wrap">
          <div>
            <Title order={3}>Agentes</Title>
            <Text size="xs" c="dimmed">
              Clique em um agente (ou em qualquer coluna) para ver o desempenho, o dossiê, o comportamento, a fila de disparos e o playground.
            </Text>
          </div>
          {admin && (
            <Button data-tour="agents-edit" leftSection={<IconPlus size={14} />} variant="light" onClick={() => setCreating(true)}>
              Novo agente
            </Button>
          )}
        </Group>

        <Group data-tour="agents-picker" gap="xs" align="flex-end" wrap="wrap">
          <TextInput
            label="Buscar"
            placeholder="Nome, apresentação ou empresa"
            leftSection={<IconSearch size={14} />}
            rightSection={q ? <ActionIcon size="xs" variant="subtle" color="gray" aria-label="Limpar busca" onClick={() => reset(setQ)('')}><IconX size={12} /></ActionIcon> : null}
            value={q}
            onChange={(e) => reset(setQ)(e.currentTarget.value)}
            w={260}
          />
          <Select label="Empresa" placeholder="Todas" data={companies} value={company} onChange={reset(setCompany)} clearable disabled={!companies.length} w={200} />
          <Select
            label="Números"
            placeholder="Todos"
            data={[
              { value: 'online', label: 'Com número conectado' },
              { value: 'offline', label: 'Números desconectados' },
              { value: 'none', label: 'Sem número' },
            ]}
            value={state}
            onChange={reset(setState)}
            clearable
            w={210}
          />
          <Select label="Ordenar por" data={SORTS.map((s) => ({ value: s.value, label: s.label }))} value={sort} onChange={(v) => reset(setSort)((v as SortKey) ?? 'label')} allowDeselect={false} w={200} />
        </Group>

        {error && <Alert color="red">{(error as Error).message}</Alert>}
        {isLoading && <Loading />}
        {!isLoading && !rows.length && !error && <Alert color="blue">Nenhum agente criado. {canEdit ? 'Use “Novo agente”.' : 'Peça a um administrador para criar o primeiro.'}</Alert>}

        {!!rows.length && (
          <Card withBorder padding={0}>
            <Table.ScrollContainer minWidth={980}>
              <Table highlightOnHover verticalSpacing="sm" fz="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Agente</Table.Th>
                    <Table.Th>Empresa</Table.Th>
                    <Table.Th>Números</Table.Th>
                    <Table.Th>Docs</Table.Th>
                    <Table.Th>Conversas</Table.Th>
                    <Table.Th>Sucesso</Table.Th>
                    <Table.Th>Respondem</Table.Th>
                    <Table.Th>Reuniões</Table.Th>
                    <Table.Th>Tom do cliente</Table.Th>
                    <Table.Th>Demora</Table.Th>
                    {admin && <Table.Th w={140} />}
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {shown.map((r) => {
                    const s = r.stats
                    const tone = s.avgHostility == null ? null : Math.round((10 - s.avgHostility) * 10) / 10
                    return (
                      <Table.Tr key={r.id} onClick={() => setOpen({ id: r.id, view: 'desempenho' })} style={{ cursor: 'pointer' }}>
                        <Table.Td {...cell(r, 'desempenho')}>
                          <Text fw={600} size="sm">
                            {r.label}
                          </Text>
                          <Text size="xs" c="dimmed">
                            Apresenta-se como {r.name}
                          </Text>
                        </Table.Td>
                        <Table.Td {...cell(r, 'dossie')}>{r.company || '—'}</Table.Td>
                        <Table.Td {...cell(r, 'dossie')}>
                          <Badge variant="light" color={r.numbers.connected ? 'teal' : r.numbers.total ? 'yellow' : 'gray'}>
                            {r.numbers.connected}/{r.numbers.total} conectado{r.numbers.connected === 1 ? '' : 's'}
                          </Badge>
                        </Table.Td>
                        <Table.Td {...cell(r, 'dossie')}>{r.docs}</Table.Td>
                        <Table.Td {...cell(r, 'desempenho')}>
                          {s.conversations}
                          {!!s.active && (
                            <Text span size="xs" c="dimmed">
                              {' '}
                              · {s.active} ativa{s.active === 1 ? '' : 's'}
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td {...cell(r, 'desempenho')} miw={110}>
                          <Text size="sm">{s.success + s.failed ? pct(s.successRate) : '—'}</Text>
                          <Progress size={4} value={s.successRate * 100} color="teal" aria-label="Taxa de sucesso" />
                        </Table.Td>
                        <Table.Td {...cell(r, 'desempenho')}>{s.conversations ? pct(s.replyRate) : '—'}</Table.Td>
                        <Table.Td {...cell(r, 'desempenho')}>{s.meetings}</Table.Td>
                        <Table.Td {...cell(r, 'desempenho')}>{tone == null ? '—' : `${tone}/10`}</Table.Td>
                        <Table.Td {...cell(r, 'desempenho')}>{s.avgReplySeconds == null ? '—' : humanSeconds(s.avgReplySeconds)}</Table.Td>
                        {admin && (
                          <Table.Td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: 'nowrap' }}>
                            <Tooltip label="Criar uma conexão de WhatsApp para este agente e vincular pelo QR code">
                              <Button size="compact-xs" variant="light" color="teal" mr={6} leftSection={<IconBrandWhatsapp size={14} />} onClick={() => setConnectFor(r.id)}>
                                Conectar
                              </Button>
                            </Tooltip>
                            <Tooltip label={r.numbers.total ? 'Excluir agente e seus números (cascata)' : 'Excluir agente'}>
                              <ActionIcon variant="subtle" color="red" aria-label="Excluir agente" onClick={() => remove(r)}>
                                <IconTrash size={16} />
                              </ActionIcon>
                            </Tooltip>
                          </Table.Td>
                        )}
                      </Table.Tr>
                    )
                  })}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
            {!shown.length && (
              <Text size="sm" c="dimmed" ta="center" py="md">
                Nenhum agente com esses filtros.
              </Text>
            )}
          </Card>
        )}
        {filtered.length > PAGE_SIZE && (
          <Group justify="space-between">
            <Text size="xs" c="dimmed">
              {filtered.length} agentes · página {cur} de {pages}
            </Text>
            <Pagination total={pages} value={cur} onChange={setPage} size="sm" />
          </Group>
        )}
      </Stack>

      <AgentModal target={open} onClose={() => setOpen(null)} onEdit={(id) => setEditing(id)} canEdit={canEdit} canTest={!!me && (me.admin || me.canTakeover)} />
      <AgentDrawer open={editing !== undefined} initialAgentId={editing ?? null} onClose={() => setEditing(undefined)} />
      <AddInstanceModal opened={!!connectFor} agentId={connectFor ?? undefined} onClose={() => setConnectFor(null)} />
      <NewAgentWizard opened={creating} onClose={() => setCreating(false)} onCreated={(a) => setEditing(a.id)} />
    </div>
  )
}

/** modal do agente: desempenho (padrão), dossiê, comportamento, fila de disparos e playground */
function AgentModal({ target, onClose, onEdit, canEdit, canTest }: { target: { id: string; view: View } | null; onClose: () => void; onEdit: (id: string) => void; canEdit: boolean; canTest: boolean }) {
  const id = target?.id ?? null
  const [picked, setPicked] = useState<{ key: string; view: View } | null>(null)
  // a aba escolhida vale só para esta abertura (o clique na coluna define a inicial)
  const key = target ? `${target.id}:${target.view}` : ''
  const view: View = picked?.key === key ? picked.view : (target?.view ?? 'desempenho')
  const { data: d, error, isLoading } = useDossier(id)
  // "Editar" na aba Desempenho libera os valores dos critérios; vale só para esta abertura
  const [editKey, setEditKey] = useState('')
  const editingCriteria = editKey === key && view === 'desempenho'

  return (
    <Modal
      opened={!!target}
      onClose={onClose}
      size="min(1200px, 95vw)"
      title={
        <Group gap="xs">
          <Text fw={700}>{d?.agent.label ?? 'Agente'}</Text>
          {d && (
            <Text size="sm" c="dimmed">
              {d.agent.name}
              {d.agent.company ? ` · ${d.agent.company}` : ''}
            </Text>
          )}
          {canEdit && id && (
            <Button
              size="compact-xs"
              variant={editingCriteria ? 'filled' : 'light'}
              leftSection={<IconPencil size={12} />}
              onClick={() => (view === 'desempenho' ? setEditKey(editingCriteria ? '' : key) : onEdit(id))}
            >
              {editingCriteria ? 'Editando critérios' : 'Editar'}
            </Button>
          )}
          {canEdit && id && view === 'desempenho' && (
            <Button size="compact-xs" variant="subtle" color="gray" onClick={() => onEdit(id)}>
              Dados do agente
            </Button>
          )}
        </Group>
      }
      keepMounted={false}
    >
      <Stack gap="md">
        <SegmentedControl
          fullWidth
          value={view}
          onChange={(v) => setPicked({ key, view: v as View })}
          data={[
            { value: 'desempenho', label: tab(<IconChartBar size={16} />, 'Desempenho') },
            { value: 'dossie', label: tab(<IconIdBadge2 size={16} />, 'Dossiê') },
            { value: 'comportamento', label: tab(<IconBrain size={16} />, 'Comportamento') },
            { value: 'fila', label: tab(<IconSend size={16} />, 'Fila de disparos') },
            { value: 'playground', label: tab(<IconFlask size={16} />, 'Playground') },
          ]}
        />
        {error && <Alert color="red">{(error as Error).message}</Alert>}
        {isLoading && !d && <Loading />}
        {d && (
          <>
            {view === 'desempenho' && <PerformanceTab d={d} editing={editingCriteria} onDoneEditing={() => setEditKey('')} />}
            {view === 'dossie' && <DossierTab d={d} />}
            {view === 'comportamento' && <BehaviorTab d={d} />}
            {view === 'fila' && <QueueTab agentId={d.agent.id} canStart={canTest} />}
            {view === 'playground' && (canTest ? <PlaygroundTab key={d.agent.id} agent={d.agent} /> : <Alert color="yellow">Você não tem permissão para conversar com os agentes (precisa da permissão de assumir conversas).</Alert>)}
          </>
        )}
      </Stack>
    </Modal>
  )
}
