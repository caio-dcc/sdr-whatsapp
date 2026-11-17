'use client'

import { useMemo, useState } from 'react'
import { Alert, Badge, Card, Group, Input, Loader, Progress, SegmentedControl, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core'
import { OptionPicker } from '@/components/OptionPicker'
import { BarChart } from '@mantine/charts'
import { DatePickerInput, type DatesRangeValue } from '@mantine/dates'
import { IconCalendar } from '@tabler/icons-react'
import { dayjs } from '@/lib/format'
import { phoneFmt } from '@/lib/format'
import { useDashboard, useMe, useReport } from '@/lib/queries'

const pct = (n: number) => `${Math.round(n * 100)}%`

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
  const from = range[0] ? dayjs(range[0]).startOf('day').valueOf() : 0
  const to = range[1] ? dayjs(range[1]).endOf('day').valueOf() : 0
  const ready = !!range[0] && !!range[1]
  const { data: r, isFetching, error } = useReport(from, to, instanceId ?? undefined, ready && !!me?.canViewReports)

  const chart = useMemo(() => (r?.daily ?? []).map((d) => ({ dia: dayjs(d.day).format('DD/MM'), Prospectadas: d.contacted, Concluídas: d.success, Falhas: d.failed })), [r])
  const maxFail = Math.max(1, ...(r?.failures ?? []).map((f) => f.count))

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

            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
              <Card withBorder padding="md" radius="md">
                <Text fw={600} mb="xs">
                  Por que falharam
                </Text>
                <Stack gap={8}>
                  {r.failures.length ? (
                    r.failures.map((f) => (
                      <div key={f.kind}>
                        <Group justify="space-between">
                          <Text size="sm">{f.label}</Text>
                          <Text size="sm" fw={600}>
                            {f.count}
                          </Text>
                        </Group>
                        <Progress value={(f.count / maxFail) * 100} color="red" size="sm" />
                      </div>
                    ))
                  ) : (
                    <Text size="sm" c="dimmed">
                      Nenhuma falha no período.
                    </Text>
                  )}
                </Stack>
              </Card>

              <Card withBorder padding="md" radius="md">
                <Text fw={600} mb="xs">
                  Por número (instância)
                </Text>
                <Table.ScrollContainer minWidth={420}>
                  <Table verticalSpacing={4} fz="sm">
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Número</Table.Th>
                        <Table.Th ta="right">Prosp.</Table.Th>
                        <Table.Th ta="right">Resp.</Table.Th>
                        <Table.Th ta="right">Concl.</Table.Th>
                        <Table.Th ta="right">Falhas</Table.Th>
                        <Table.Th ta="right">Msgs</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {r.byInstance.map((i) => (
                        <Table.Tr key={i.instanceId}>
                          <Table.Td>
                            <Group gap={6} wrap="nowrap">
                              <div>
                                <Text size="sm" fw={600}>
                                  {i.label}
                                </Text>
                                <Text size="xs" c="dimmed">
                                  {phoneFmt(i.phone)}
                                </Text>
                              </div>
                              {i.banned && <Badge size="xs" color="red">caiu</Badge>}
                            </Group>
                          </Table.Td>
                          <Table.Td ta="right">{i.contacted}</Table.Td>
                          <Table.Td ta="right">{i.replied}</Table.Td>
                          <Table.Td ta="right" c="teal.4">{i.success}</Table.Td>
                          <Table.Td ta="right" c="red.4">{i.failed}</Table.Td>
                          <Table.Td ta="right">{i.messagesOut}</Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              </Card>
            </SimpleGrid>
          </>
        )}
      </Stack>
    </div>
  )
}
