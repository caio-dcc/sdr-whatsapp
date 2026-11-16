'use client'

import { memo, useMemo, useState } from 'react'
import { Alert, Badge, Drawer, Group, Modal, Progress, SegmentedControl, SimpleGrid, Stack, Tabs, Text, Title, Tooltip, UnstyledButton } from '@mantine/core'
import { IconMessageCircle, IconRobot, IconTargetArrow } from '@tabler/icons-react'
import type { InsightExample, InsightsData } from '@shared/types'
import { OBJECTION_LABEL } from '@shared/types'
import { Loading } from '@/components/Loading'
import { dayjs, dm, phoneFmt } from '@/lib/format'
import { useInsights, useMe } from '@/lib/queries'
import { useUi } from '@/lib/store'
import { ChatPanel } from '../dashboard/ChatPanel'

type Inst = InsightsData['byInstance'][number]
type Topic = InsightsData['objections']['byTopic'][number]

const pct = (n: number) => `${Math.round(n * 100)}%`
const RESULT: Record<InsightExample['result'], { label: string; color: string }> = {
  success: { label: 'Concluída', color: 'brand' },
  failed: { label: 'Fracassou', color: 'red' },
  open: { label: 'Em andamento', color: 'gray' },
}

const Box = ({ children }: { children: React.ReactNode }) => <div className="rounded-md border border-[var(--mantine-color-dark-5)] bg-[var(--mantine-color-dark-7)] p-3">{children}</div>

function Kpi({ label, value, hint, color }: { label: string; value: string | number; hint?: string; color?: string }) {
  return (
    <Box>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fz={22} fw={800} c={color} lh={1.2}>
        {value}
      </Text>
      {hint && (
        <Text size="xs" c="dimmed">
          {hint}
        </Text>
      )}
    </Box>
  )
}

/* ------------------------------ conversa de exemplo ------------------------------ */

function Excerpt({ ex, onOpen }: { ex: InsightExample; onOpen: (id: string) => void }) {
  const r = RESULT[ex.result]
  return (
    <div className="rounded-md border border-[var(--mantine-color-dark-5)] p-2.5">
      <Group justify="space-between" mb={6} wrap="nowrap">
        <Text size="sm" fw={600} truncate>
          {ex.leadName ?? 'Sem nome'}
          <Text span size="xs" c="dimmed">
            {' '}
            · {ex.instanceLabel ?? 'sem número'} · {dm(ex.ts)}
          </Text>
        </Text>
        <Group gap={4} wrap="nowrap">
          {ex.topic && (
            <Badge size="xs" variant="outline" color="orange">
              {OBJECTION_LABEL[ex.topic]}
            </Badge>
          )}
          <Badge size="xs" color={r.color}>
            {r.label}
          </Badge>
        </Group>
      </Group>
      <Stack gap={4}>
        {ex.excerpt.map((m, i) => (
          <div key={i} className={`flex ${m.who === 'agent' ? 'justify-end' : 'justify-start'}`}>
            <div
              className="max-w-[88%] rounded-lg px-2.5 py-1.5"
              style={{
                background: m.who === 'agent' ? 'color-mix(in srgb, var(--mantine-primary-color-filled) 22%, transparent)' : 'var(--mantine-color-dark-6)',
                outline: m.hit ? '1px solid var(--mantine-color-orange-6)' : undefined,
              }}
            >
              <Text size="xs" c="dimmed">
                {m.who === 'agent' ? 'IA' : 'Cliente'}
                {m.hit ? ' · objeção' : ''}
              </Text>
              <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                {m.text}
              </Text>
            </div>
          </div>
        ))}
      </Stack>
      <UnstyledButton mt={6} onClick={() => onOpen(ex.conversationId)} c="teal.4" fz="xs">
        Abrir a conversa completa
      </UnstyledButton>
    </div>
  )
}

function ExamplesModal({ title, opened, onClose, children }: { title: string; opened: boolean; onClose: () => void; children: React.ReactNode }) {
  return (
    <Modal opened={opened} onClose={onClose} title={title} size="lg" centered styles={{ body: { maxHeight: '70vh', overflow: 'auto' } }}>
      {children}
    </Modal>
  )
}

/* ------------------------------ números ------------------------------ */

const InstanceRow = memo(function InstanceRow({ i, onOpen }: { i: Inst; onOpen: (i: Inst) => void }) {
  const total = i.contacted || 1
  return (
    <UnstyledButton onClick={() => onOpen(i)} className="row-item w-full rounded-md px-1 py-1" title="Ver detalhes do número">
      <Group justify="space-between" gap={6} wrap="nowrap">
        <Text size="sm" fw={600} truncate>
          {i.label}
          {i.banned && (
            <Badge ml={6} size="xs" color="red">
              caiu
            </Badge>
          )}
        </Text>
        <Text size="xs" c="dimmed" className="flex-none">
          {i.contacted ? `${i.success} de ${i.contacted} · ${pct(i.successRate)}` : 'sem prospecção'}
        </Text>
      </Group>
      <Progress.Root size={14} mt={4} radius="sm">
        <Tooltip label={`Concluídas: ${i.success}`}>
          <Progress.Section value={(i.success / total) * 100} color="brand.6" />
        </Tooltip>
        <Tooltip label={`Em andamento: ${i.open}`}>
          <Progress.Section value={(i.open / total) * 100} color="gray.6" />
        </Tooltip>
        <Tooltip label={`Fracassadas: ${i.failed}`}>
          <Progress.Section value={(i.failed / total) * 100} color="red.6" />
        </Tooltip>
      </Progress.Root>
    </UnstyledButton>
  )
})

function Funnel({ steps }: { steps: { label: string; n: number; color: string }[] }) {
  const max = Math.max(1, steps[0]?.n ?? 1)
  return (
    <Stack gap={6}>
      {steps.map((s) => (
        <div key={s.label}>
          <Group justify="space-between" gap={4}>
            <Text size="xs">{s.label}</Text>
            <Text size="xs" c="dimmed">
              {s.n} · {pct(s.n / max)}
            </Text>
          </Group>
          <Progress value={(s.n / max) * 100} color={s.color} size="sm" />
        </div>
      ))}
    </Stack>
  )
}

/* ------------------------------ painel ------------------------------ */

const PERIODS = [
  { value: '7', label: '7 dias' },
  { value: '30', label: '30 dias' },
  { value: '90', label: '90 dias' },
]

/** Calendário → desempenho dos números, abordagem da IA e contra-argumentação (clique abre exemplos num modal) */
export function PerformancePanel() {
  const { data: me } = useMe()
  const [days, setDays] = useState('30')
  const { from, to } = useMemo(() => {
    const end = dayjs().endOf('day')
    return { from: end.subtract(Number(days), 'day').valueOf() + 1, to: end.valueOf() }
  }, [days])
  const { data, isLoading, isError, error } = useInsights(from, to, !!me?.canViewReports)

  const [inst, setInst] = useState<Inst | null>(null)
  const [approach, setApproach] = useState(false)
  const [topic, setTopic] = useState<Topic | 'all' | null>(null)

  const [chat, setChat] = useState(false)
  const select = useUi((s) => s.select)

  const exTopic = useMemo(() => {
    if (!data || !topic) return []
    return topic === 'all' ? data.objections.examples : data.objections.examples.filter((e) => e.topic === topic.topic)
  }, [data, topic])

  if (!me?.canViewReports) return null

  /** fecha os modais e abre a conversa numa gaveta, como na lista de clientes */
  const openChat = (id: string) => {
    setApproach(false)
    setTopic(null)
    select(id)
    setChat(true)
  }

  return (
    <Stack gap="sm" className="mt-2">
      <Group justify="space-between">
        <Group gap={6}>
          <IconTargetArrow size={20} />
          <Title order={4}>Desempenho da operação</Title>
        </Group>
        <SegmentedControl size="xs" value={days} onChange={setDays} data={PERIODS} />
      </Group>

      {isLoading && <Loading label="Calculando desempenho…" />}
      {isError && <Alert color="red">{(error as Error).message}</Alert>}

      {data && (
        <>
          <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
            <Kpi label="Prospectadas" value={data.funnel.contacted} hint={`${data.funnel.replied} responderam`} />
            <Kpi label="Concluídas" value={data.funnel.success} color="brand" hint={`${pct(data.funnel.contacted ? data.funnel.success / data.funnel.contacted : 0)} das prospectadas`} />
            <Kpi label="Fracassadas" value={data.funnel.failed} color="red" hint={`${pct(data.funnel.contacted ? data.funnel.failed / data.funnel.contacted : 0)} das prospectadas`} />
            <Kpi label="Em andamento" value={data.funnel.open} hint="ainda sem desfecho" />
          </SimpleGrid>

          <Box>
            <Group justify="space-between" mb={6}>
              <Text fw={600} size="sm">
                Conclusão e fracasso por número
              </Text>
              <Group gap={8}>
                {[
                  ['brand.6', 'Concluídas'],
                  ['gray.6', 'Em andamento'],
                  ['red.6', 'Fracassadas'],
                ].map(([c, l]) => (
                  <Group key={l} gap={4}>
                    <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: `var(--mantine-color-${c.replace('.', '-')})` }} />
                    <Text size="xs" c="dimmed">
                      {l}
                    </Text>
                  </Group>
                ))}
              </Group>
            </Group>
            {data.byInstance.length ? (
              <Stack gap={4}>
                {data.byInstance.map((i) => (
                  <InstanceRow key={i.instanceId} i={i} onOpen={setInst} />
                ))}
              </Stack>
            ) : (
              <Text size="sm" c="dimmed">
                Nenhum número cadastrado.
              </Text>
            )}
          </Box>

          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
            <Box>
              <Group justify="space-between" mb={6}>
                <Group gap={6}>
                  <IconMessageCircle size={16} />
                  <Text fw={600} size="sm">
                    Abordagem da IA
                  </Text>
                </Group>
                <UnstyledButton c="teal.4" fz="xs" onClick={() => setApproach(true)}>
                  Ver exemplos
                </UnstyledButton>
              </Group>
              <Funnel
                steps={[
                  { label: 'Mensagem enviada', n: data.funnel.contacted, color: 'gray.6' },
                  { label: 'Cliente respondeu', n: data.funnel.replied, color: 'blue.6' },
                  { label: 'Conversa avançou', n: data.funnel.engaged, color: 'teal.6' },
                  { label: 'Concluída', n: data.funnel.success, color: 'brand.6' },
                ]}
              />
              <Text size="xs" c="dimmed" mt={8}>
                Resposta à 1ª mensagem: {pct(data.approach.replyRate)}
                {data.approach.medianFirstReplyMinutes != null ? ` · 1ª resposta em ~${data.approach.medianFirstReplyMinutes} min` : ''}
                {data.approach.avgAgentMsgsToSuccess != null ? ` · ${data.approach.avgAgentMsgsToSuccess} msgs da IA até concluir` : ''}
              </Text>
            </Box>

            <Box>
              <Group justify="space-between" mb={6}>
                <Group gap={6}>
                  <IconRobot size={16} />
                  <Text fw={600} size="sm">
                    Contra-argumentação da IA
                  </Text>
                </Group>
                <UnstyledButton c="teal.4" fz="xs" onClick={() => setTopic('all')}>
                  Ver exemplos
                </UnstyledButton>
              </Group>
              {data.objections.total ? (
                <>
                  <Text size="xs" c="dimmed" mb={6}>
                    {data.objections.total} objeções · IA respondeu {pct(data.objections.countered / data.objections.total)} · cliente seguiu a conversa {pct(data.objections.continued / data.objections.total)} · convertidas {pct(data.objections.won / data.objections.total)}
                  </Text>
                  <Stack gap={2}>
                    {data.objections.byTopic.map((t) => (
                      <UnstyledButton key={t.topic} onClick={() => setTopic(t)} className="row-item w-full rounded-md px-1 py-1" title="Ver exemplos deste tema">
                        <Group justify="space-between" gap={4} wrap="nowrap">
                          <Text size="xs" truncate>
                            {t.label}
                          </Text>
                          <Text size="xs" c="dimmed" className="flex-none">
                            {t.total} · seguiram {pct(t.continued / t.total)} · convertidas {t.won}
                          </Text>
                        </Group>
                        <Progress.Root size={10} mt={3} radius="sm">
                          <Tooltip label={`Convertidas: ${t.won}`}>
                            <Progress.Section value={(t.won / t.total) * 100} color="brand.6" />
                          </Tooltip>
                          <Tooltip label={`Cliente seguiu, sem desfecho final: ${Math.max(0, t.continued - t.won)}`}>
                            <Progress.Section value={(Math.max(0, t.continued - t.won) / t.total) * 100} color="blue.6" />
                          </Tooltip>
                          <Tooltip label={`Perdidas: ${t.lost}`}>
                            <Progress.Section value={(t.lost / t.total) * 100} color="red.6" />
                          </Tooltip>
                        </Progress.Root>
                      </UnstyledButton>
                    ))}
                  </Stack>
                </>
              ) : (
                <Text size="sm" c="dimmed">
                  Nenhuma objeção do cliente no período.
                </Text>
              )}
            </Box>
          </SimpleGrid>
        </>
      )}

      {/* detalhe do número */}
      <Modal opened={!!inst} onClose={() => setInst(null)} title={inst ? `${inst.label}${inst.phone ? ` · ${phoneFmt(inst.phone)}` : ''}` : ''} centered>
        {inst && (
          <Stack gap="sm">
            <Funnel
              steps={[
                { label: 'Prospectadas', n: inst.contacted, color: 'gray.6' },
                { label: 'Responderam', n: inst.replied, color: 'blue.6' },
                { label: 'Conversa avançou', n: inst.engaged, color: 'teal.6' },
                { label: 'Concluídas', n: inst.success, color: 'brand.6' },
                { label: 'Fracassadas', n: inst.failed, color: 'red.6' },
              ]}
            />
            <Text size="sm" c="dimmed">
              Taxa de conclusão {pct(inst.successRate)} · taxa de fracasso {pct(inst.failRate)} · {inst.open} em andamento.
            </Text>
          </Stack>
        )}
      </Modal>

      {/* abordagem */}
      <ExamplesModal title="Abordagem da IA — exemplos" opened={approach} onClose={() => setApproach(false)}>
        {data && (
          <Stack gap="sm">
            {data.approach.openingText && (
              <Box>
                <Text size="xs" c="dimmed">
                  1ª mensagem enviada
                </Text>
                <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                  {data.approach.openingText}
                </Text>
              </Box>
            )}
            <Tabs defaultValue="success">
              <Tabs.List>
                <Tabs.Tab value="success">Converteram</Tabs.Tab>
                <Tabs.Tab value="failed">Não funcionaram</Tabs.Tab>
              </Tabs.List>
              {(['success', 'failed'] as const).map((k) => (
                <Tabs.Panel key={k} value={k} pt="sm">
                  <Stack gap="sm">
                    {data.approach.examples.filter((e) => e.result === k).map((e) => <Excerpt key={e.conversationId} ex={e} onOpen={openChat} />)}
                    {!data.approach.examples.some((e) => e.result === k) && (
                      <Text size="sm" c="dimmed">
                        Sem exemplos no período.
                      </Text>
                    )}
                  </Stack>
                </Tabs.Panel>
              ))}
            </Tabs>
          </Stack>
        )}
      </ExamplesModal>

      {/* contra-argumentação */}
      <ExamplesModal title={`Contra-argumentação — ${topic && topic !== 'all' ? topic.label : 'exemplos'}`} opened={!!topic} onClose={() => setTopic(null)}>
        <Stack gap="sm">
          {exTopic.map((e, i) => (
            <Excerpt key={`${e.conversationId}-${e.topic}-${i}`} ex={e} onOpen={openChat} />
          ))}
          {!exTopic.length && (
            <Text size="sm" c="dimmed">
              Sem exemplos no período.
            </Text>
          )}
        </Stack>
      </ExamplesModal>

      <Drawer opened={chat} onClose={() => setChat(false)} position="right" size="lg" padding={0} withCloseButton title="Conversa" styles={{ body: { height: 'calc(100% - 60px)' } }}>
        <ChatPanel />
      </Drawer>
    </Stack>
  )
}
