'use client'

import { useRouter } from 'next/navigation'
import { Badge, Group, SimpleGrid, Stack, Text, UnstyledButton } from '@mantine/core'
import { OUTCOME_KIND_LABEL, type AgentDossier } from '@shared/types'
import { humanSeconds } from '@shared/score'
import { CriteriaPanel } from './CriteriaPanel'
import { dm } from '@/lib/format'
import { useUi } from '@/lib/store'
import { Section } from '@/components/settings/shared'
import { Tile, Trait } from './DossierTab'

const pct = (n: number) => `${Math.round(n * 100)}%`

/** Desempenho do agente: números, médias da triagem, desfechos, conversas recentes e os critérios usados para avaliar cada lead */
export function PerformanceTab({ d, editing, onDoneEditing }: { d: AgentDossier; editing: boolean; onDoneEditing: () => void }) {
  const s = d.stats
  const router = useRouter()
  const select = useUi((x) => x.select)
  return (
    <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md" style={{ alignItems: 'start' }}>
      <Stack gap="md">
        <Section title="Desempenho" desc="Conversas conduzidas pelos números deste agente (sem as importadas do histórico).">
          <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="sm">
            <Tile label="Conversas" value={String(s.conversations)} hint={`${s.active} em andamento`} />
            <Tile label="Sucesso" value={pct(s.successRate)} hint={`${s.success} ok · ${s.failed} falhas`} />
            <Tile label="Respondem" value={pct(s.replyRate)} hint="responderam à 1ª msg" />
            <Tile label="Reuniões" value={String(s.meetings)} />
            <Tile label="Msgs enviadas" value={String(s.messagesOut)} />
            <Tile label="Transferências" value={String(s.handoffs)} hint="precisam de humano" />
          </SimpleGrid>
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
            <Trait label="Tom de voz do cliente" value={s.avgHostility == null ? null : Math.round((10 - s.avgHostility) * 10) / 10} goodHigh hint="Média da triagem: 10 = cordial, 0 = agressivo" />
            <Trait label="Compreensão" value={s.avgUnderstanding} goodHigh hint="Média: quanto o cliente entendeu da explicação" />
            <div title="Tempo médio que o cliente leva para responder">
              <Text size="xs" c="dimmed">
                Demora p/ responder
              </Text>
              <Text size="sm" fw={600}>
                {s.avgReplySeconds == null ? '—' : humanSeconds(s.avgReplySeconds)}
              </Text>
            </div>
          </SimpleGrid>
          {!!s.outcomes.length && (
            <div>
              <Text size="xs" c="dimmed" mb={4}>
                Desfechos
              </Text>
              <Group gap={6}>
                {s.outcomes.map((o) => (
                  <Badge key={o.kind} variant="light" color={['meeting', 'contract', 'payment'].includes(o.kind) ? 'teal' : 'gray'}>
                    {OUTCOME_KIND_LABEL[o.kind] ?? o.label}: {o.count}
                  </Badge>
                ))}
              </Group>
            </div>
          )}
          {!!s.triage.length && (
            <div>
              <Text size="xs" c="dimmed" mb={4}>
                Triagem da IA
              </Text>
              <Group gap={6}>
                {s.triage.map((t) => (
                  <Badge key={t.triage} variant="light" color={t.triage === 'scheduled' ? 'teal' : t.triage === 'declined' ? 'red' : t.triage === 'interested' ? 'blue' : 'gray'}>
                    {t.label}: {t.count}
                  </Badge>
                ))}
              </Group>
            </div>
          )}
          {!s.conversations && <Text size="sm" c="dimmed">Ainda sem conversas: os números aparecem depois das primeiras prospecções.</Text>}
        </Section>

        <Section title="Conversas recentes" desc="Clique para abrir no Dashboard.">
          {!s.recent.length && <Text size="sm" c="dimmed">Nenhuma conversa.</Text>}
          {s.recent.map((c) => (
            <UnstyledButton
              key={c.id}
              onClick={() => {
                select(c.id)
                router.push('/')
              }}
              className="rounded-md border border-[var(--mantine-color-dark-5)] px-3 py-2 transition-colors hover:bg-[var(--mantine-color-dark-6)]"
            >
              <Group justify="space-between" wrap="nowrap" gap="xs">
                <Text size="sm" fw={600} truncate>
                  {c.leadName ?? 'Sem nome'}
                </Text>
                <Group gap={6} wrap="nowrap" className="flex-none">
                  {c.outcome && (
                    <Badge size="xs" color={c.outcome === 'success' ? 'teal' : 'red'} variant="light">
                      {c.outcomeKind ? OUTCOME_KIND_LABEL[c.outcomeKind] : c.outcome === 'success' ? 'Sucesso' : 'Falha'}
                    </Badge>
                  )}
                  <Text size="xs" c="dimmed">
                    {dm(c.lastMessageAt)}
                  </Text>
                </Group>
              </Group>
              <Text size="xs" c="dimmed" lineClamp={1}>
                {c.preview || '—'}
              </Text>
            </UnstyledButton>
          ))}
        </Section>
      </Stack>

      <CriteriaPanel editing={editing} onDone={onDoneEditing} />
    </SimpleGrid>
  )
}
