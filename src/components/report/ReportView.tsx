'use client'

import { useMemo, useState } from 'react'
import { ActionIcon, Alert, Badge, Card, Drawer, Group, Input, Loader, SegmentedControl, SimpleGrid, Stack, Table, Text, Title, Tooltip } from '@mantine/core'
import { OptionPicker } from '@/components/OptionPicker'
import { BarChart } from '@mantine/charts'
import { DatePickerInput, type DatesRangeValue } from '@mantine/dates'
import { IconCalendar, IconMessageCircle } from '@tabler/icons-react'
import type { ReportProspectRow } from '@shared/types'
import { OUTCOME_KIND_LABEL } from '@shared/types'
import { dayjs } from '@/lib/format'
import { phoneFmt } from '@/lib/format'
import { useDashboard, useMe, useReport } from '@/lib/queries'
import { useUi } from '@/lib/store'
import { ChatPanel } from '@/components/dashboard/ChatPanel'

const pct = (n: number) => `${Math.round(n * 100)}%`

/** verde (bom) → amarelo → vermelho (ruim); `v` já na escala "quanto maior, melhor" */
const toneColor = (v: number) => (v >= 7 ? 'teal' : v >= 4 ? 'yellow' : 'red')

function ToneBadge({ label, value, hint }: { label: string; value: number | null; hint: string }) {
  if (value == null) return <Text size="xs" c="dimmed">—</Text>
  return (
    <Tooltip label={hint} openDelay={300}>
      <Badge size="xs" variant="light" color={toneColor(value)}>
        {label} {value}/10
      </Badge>
    </Tooltip>
  )
}

function OutcomeCell({ row }: { row: ReportProspectRow }) {
  if (!row.outcome) return <Badge size="xs" color="blue" variant="light">Em andamento</Badge>
  const ok = row.outcome === 'success'
  return (
    <Badge size="xs" color={ok ? 'teal' : 'red'}>
      {ok ? 'Concluída' : 'Falha'}
      {row.outcomeKind ? ` · ${OUTCOME_KIND_LABEL[row.outcomeKind]}` : ''}
    </Badge>
  )
}

function Kpi({ label, value, hint, color }: { label: string; value: string | number; hint?: string; color?: string }) {
  return (
    <Card withBorder padding="sm" radius="md">
      <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
        {label}
      </Text>
      <Text fz={26} fw={700} c={color} lh={1.2}>
        {value}
      </Text>
      {hint && (
        <Text size="xs" c="dimmed">
          {hint}
        </Text>
      )}
    </Card>
  )
}

const PRESETS: { value: string; label: string; range: () => [Date, Date] }[] = [
  { value: 'today', label: 'Hoje', range: () => [dayjs().startOf('day').toDate(), dayjs().endOf('day').toDate()] },
  { value: '7', label: 'Últimos 7 dias', range: () => [dayjs().subtract(6, 'day').startOf('day').toDate(), dayjs().endOf('day').toDate()] },
  { value: '30', label: 'Últimos 30 dias', range: () => [dayjs().subtract(29, 'day').startOf('day').toDate(), dayjs().endOf('day').toDate()] },
  { value: 'month', label: 'Este mês', range: () => [dayjs().startOf('month').toDate(), dayjs().endOf('day').toDate()] },
]

export function ReportView() {
  const { data: me } = useMe()
  const [range, setRange] = useState<DatesRangeValue<string>>(() => {
    const [a, b] = PRESETS[1].range()
    return [dayjs(a).format('YYYY-MM-DD'), dayjs(b).format('YYYY-MM-DD')]
  })
  // atalho "aceso" quando o período escolhido coincide com um deles (senão nenhum fica marcado)
  const activePreset =
    PRESETS.find((p) => {
      const [a, b] = p.range()
      return range[0] === dayjs(a).format('YYYY-MM-DD') && range[1] === dayjs(b).format('YYYY-MM-DD')
    })?.value ?? ''
  const [instanceId, setInstanceId] = useState<string | null>(null)
  const { data: instances = [] } = useDashboard((d) => d.instances)
  const select = useUi((s) => s.select)
  const [chatOpen, setChatOpen] = useState(false)
  const openConv = (id: string) => {
    select(id)
    setChatOpen(true)
  }
  const from = range[0] ? dayjs(range[0]).startOf('day').valueOf() : 0
  const to = range[1] ? dayjs(range[1]).endOf('day').valueOf() : 0
  const ready = !!range[0] && !!range[1]
  const { data: r, isFetching, error } = useReport(from, to, instanceId ?? undefined, ready && !!me?.canViewReports)

  const chart = useMemo(() => (r?.daily ?? []).map((d) => ({ dia: dayjs(d.day).format('DD/MM'), Prospectadas: d.contacted, Concluídas: d.success, Falhas: d.failed })), [r])

  if (me && !me.canViewReports) return <Alert m="md" color="yellow">Você não tem permissão para ver relatórios.</Alert>

  return (
    <div className="scroll-thin h-full overflow-auto p-4">
      <Stack maw={1200} mx="auto" gap="md">
        <Group justify="space-between" align="flex-end">
          <div>
            <Group gap="xs">
              <Title order={3}>Relatório dos SDRs</Title>
              {isFetching && <Loader size="xs" />}
            </Group>
            <Text size="sm" c="dimmed">
              Conversas iniciadas no período e desfechos registrados nele.
            </Text>
          </div>
          <Group align="flex-end" gap="xs">
            <Input.Wrapper label="Atalho">
              <SegmentedControl
                data={PRESETS.map((p) => ({ value: p.value, label: p.label }))}
                value={activePreset}
                onChange={(v) => {
                  const p = PRESETS.find((x) => x.value === v)
                  if (p) {
                    const [a, b] = p.range()
                    setRange([dayjs(a).format('YYYY-MM-DD'), dayjs(b).format('YYYY-MM-DD')])
                  }
                }}
              />
            </Input.Wrapper>
            <DatePickerInput type="range" label="Período" leftSection={<IconCalendar size={16} />} value={range} onChange={setRange} valueFormat="DD/MM/YYYY" maxDate={new Date()} w={250} locale="pt-br" />
            <OptionPicker label="Número" w={200} placeholder="Todos" data={instances.map((i) => ({ value: i.id, label: i.label }))} value={instanceId} onChange={setInstanceId} clearable />
          </Group>
        </Group>

        {error && <Alert color="red">{(error as Error).message}</Alert>}
        {r && (
          <>
            <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }} spacing="sm">
              <Kpi label="Prospectadas" value={r.totals.contacted} hint={`${r.totals.leads} leads novos`} />
              <Kpi label="Responderam" value={r.totals.replied} hint={`${pct(r.totals.replyRate)} das prospectadas`} />
              <Kpi label="Confirmaram" value={r.totals.confirmed} hint="Disseram “Sim” à identidade" />
              <Kpi label="Concluídas" value={r.totals.success} color="brand" hint={`${pct(r.totals.successRate)} das encerradas`} />
              <Kpi label="Reuniões" value={r.totals.meetings} color="brand" hint={`${r.totals.contracts} quiseram fechar contrato`} />
              <Kpi label="Falhas" value={r.totals.failed} color="red" hint={`${r.totals.handoffs} passaram para humano`} />
            </SimpleGrid>
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <Kpi label="Mensagens enviadas" value={r.totals.messagesOut} />
              <Kpi label="Mensagens recebidas" value={r.totals.messagesIn} />
              <Kpi label="1ª resposta (média)" value={r.totals.avgFirstReplyMinutes == null ? '—' : `${r.totals.avgFirstReplyMinutes} min`} />
            </SimpleGrid>

            <Card withBorder padding="md" radius="md">
              <Text fw={600} mb="xs">
                Evolução por dia
              </Text>
              {chart.length ? (
                <BarChart h={260} data={chart} dataKey="dia" series={[{ name: 'Prospectadas', color: 'gray.6' }, { name: 'Concluídas', color: 'brand.6' }, { name: 'Falhas', color: 'red.6' }]} withLegend tickLine="y" />
              ) : (
                <Text size="sm" c="dimmed">
                  Sem atividade no período.
                </Text>
              )}
            </Card>

            <Card withBorder padding="md" radius="md">
              <Text fw={600} mb="xs">
                Números prospectados
              </Text>
              <Table.ScrollContainer minWidth={760}>
                <Table verticalSpacing={6} fz="sm">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Agente</Table.Th>
                      <Table.Th>Número do agente</Table.Th>
                      <Table.Th>Número prospectado</Table.Th>
                      <Table.Th>Desfecho</Table.Th>
                      <Table.Th>Tom da conversa</Table.Th>
                      <Table.Th>Tom do cliente</Table.Th>
                      <Table.Th ta="center">Conversa</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {r.prospects.map((row) => (
                      <Table.Tr key={row.conversationId}>
                        <Table.Td>{row.agentLabel ?? '—'}</Table.Td>
                        <Table.Td>
                          <Text size="sm">{row.instanceLabel ?? '—'}</Text>
                          <Text size="xs" c="dimmed">
                            {phoneFmt(row.fromPhone)}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm">{row.leadName ?? 'Sem nome'}</Text>
                          <Text size="xs" c="dimmed">
                            {phoneFmt(row.leadPhone)}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <OutcomeCell row={row} />
                        </Table.Td>
                        <Table.Td>
                          <ToneBadge label="Temp." value={row.traits?.temperature ?? null} hint="Temperatura: 0 = frio (sem interesse) a 10 = quente (pronto para avançar)." />
                        </Table.Td>
                        <Table.Td>
                          <ToneBadge label="Tom" value={row.traits ? 10 - row.traits.hostility : null} hint="Tom de voz do cliente: 0 = agressivo a 10 = cordial." />
                        </Table.Td>
                        <Table.Td ta="center">
                          <Tooltip label="Ver a conversa" openDelay={300}>
                            <ActionIcon variant="subtle" color="gray" onClick={() => openConv(row.conversationId)} aria-label="Ver a conversa">
                              <IconMessageCircle size={16} />
                            </ActionIcon>
                          </Tooltip>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
              {r.prospects.length === 0 && (
                <Text size="sm" c="dimmed" ta="center" py="md">
                  Nenhum número prospectado no período.
                </Text>
              )}
            </Card>
          </>
        )}
      </Stack>

      <Drawer opened={chatOpen} onClose={() => setChatOpen(false)} position="right" size="lg" padding={0} withCloseButton title="Conversa" styles={{ body: { height: 'calc(100% - 60px)' } }}>
        <ChatPanel />
      </Drawer>
    </div>
  )
}
