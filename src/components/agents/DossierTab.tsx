'use client'

import { useRouter } from 'next/navigation'
import { Badge, Card, Group, Progress, SimpleGrid, Spoiler, Stack, Text, UnstyledButton } from '@mantine/core'
import { IconCheck, IconX } from '@tabler/icons-react'
import { DOC_SLOTS, OUTCOME_KIND_LABEL, PROVIDERS, TTS_VOICES, type AgentDossier } from '@shared/types'
import { humanSeconds } from '@shared/score'
import { dm, phoneFmt } from '@/lib/format'
import { useUi } from '@/lib/store'
import { StatusBadge } from '@/components/dashboard/common'
import { Section } from '@/components/settings/shared'

const pct = (n: number) => `${Math.round(n * 100)}%`
const providerLabel = (id: string) => PROVIDERS.find((p) => p.id === id)?.label ?? id

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
        {children || '—'}
      </Text>
    </div>
  )
}

/** texto longo do agente, preservando as quebras de linha */
const Block = ({ children }: { children: string }) => (
  <Text size="sm" className="rounded-md border border-[var(--mantine-color-dark-5)] bg-[var(--mantine-color-dark-6)] px-3 py-2" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
    {children}
  </Text>
)

export function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-md border border-[var(--mantine-color-dark-5)] px-3 py-2">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} size="lg" lh={1.2}>
        {value}
      </Text>
      {hint && (
        <Text size="xs" c="dimmed">
          {hint}
        </Text>
      )}
    </div>
  )
}

/** média 0–10 da triagem como barra (tom de voz do cliente: alto = cordial) */
export function Trait({ label, value, goodHigh, hint }: { label: string; value: number | null; goodHigh: boolean; hint: string }) {
  const bad = value == null ? 0 : goodHigh ? 10 - value : value
  return (
    <div title={hint}>
      <Group justify="space-between" gap={4}>
        <Text size="xs" c="dimmed">
          {label}
        </Text>
        <Text size="xs" fw={600}>
          {value == null ? '—' : `${value}/10`}
        </Text>
      </Group>
      <Progress mt={4} size={6} radius="xl" value={value == null ? 0 : value * 10} color={bad >= 7 ? 'red.6' : bad >= 4 ? 'yellow.6' : 'teal.6'} aria-label={label} />
    </div>
  )
}

/** Dossiê: quem é o agente, onde atua, o que sabe e como tem se saído */
export function DossierTab({ d }: { d: AgentDossier }) {
  const a = d.agent
  const router = useRouter()
  const select = useUi((s) => s.select)
  const s = d.stats
  const voice = TTS_VOICES.find((v) => v.value === a.ttsVoice)?.label ?? a.ttsVoice
  const hello = `Aqui é ${a.name}${a.company ? `, da ${a.company}` : ''}.`

  return (
    <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md" verticalSpacing="md" style={{ alignItems: 'start' }}>
      <Stack gap="md">
        <Section title="Identidade" desc="Como o agente existe no sistema e como se apresenta ao cliente.">
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Fact label="Nome de gestão (lista e webhook ?agent=)">{a.label}</Fact>
            <Fact label="Nome de apresentação">{a.name}</Fact>
            <Fact label="Empresa">{a.company}</Fact>
            <Fact label="Criado em">{dm(a.createdAt)}</Fact>
            <Fact label="Resposta por áudio">{a.tts ? `Ligada · ${voice}` : 'Desligada (só texto)'}</Fact>
            <Fact label="Reconfirmação (Sim/Não)">{a.reaskEnabled ? 'Ligada' : 'Desligada'}</Fact>
          </SimpleGrid>
          <Fact label="Apresentação em 1ª pessoa (exemplo)">{hello}</Fact>
          <div>
            <Text size="xs" c="dimmed" mb={4}>
              Instruções extras
            </Text>
            {a.extra.trim() ? <Block>{a.extra}</Block> : <Text size="sm" c="dimmed">Nenhuma instrução extra: vale o comportamento padrão (aba Comportamento).</Text>}
          </div>
        </Section>

        <Section title="Mensagens fixas" desc="Textos enviados em momentos fixos da conversa (editáveis em Editar). {{agente}}, {{empresa}} e {{nome}} são preenchidos.">
          {(
            [
              ['1ª mensagem (confirmação de identidade)', a.messages.confirm],
              ['Reconfirmação', a.reaskEnabled ? a.messages.reask : '(desligada)'],
              ['2ª mensagem (cliente não respondeu)', a.messages.nudge],
              ['Orientação interna após o “Sim”', a.messages.afterConfirm],
            ] as const
          ).map(([k, v]) => (
            <div key={k}>
              <Text size="xs" c="dimmed" mb={4}>
                {k}
              </Text>
              <Block>{v}</Block>
            </div>
          ))}
        </Section>

        <Section title={`Documentos de treinamento (${d.docs.length})`} desc="O agente lê o início de cada documento e, a cada mensagem, os trechos mais relevantes para o que o cliente disse.">
          {DOC_SLOTS.map((slot) => {
            const mine = d.docs.filter((x) => x.slot === slot.slot)
            return (
              <div key={slot.slot}>
                <Group gap={6} mb={4}>
                  <Badge size="sm" circle>
                    {slot.slot}
                  </Badge>
                  <Text size="sm" fw={600}>
                    {slot.title}
                  </Text>
                </Group>
                {!mine.length && (
                  <Text size="xs" c="dimmed" pl={28}>
                    Nenhum documento.
                  </Text>
                )}
                <Stack gap={6} pl={28}>
                  {mine.map((doc) => (
                    <div key={doc.id}>
                      <Text size="sm">
                        {doc.name}{' '}
                        <Text span size="xs" c="dimmed">
                          · {(doc.chars / 1000).toFixed(1)}k caracteres · {doc.uploadedBy || '—'} · {dm(doc.createdAt)}
                        </Text>
                      </Text>
                      <Spoiler maxHeight={40} showLabel="ver mais" hideLabel="ver menos">
                        <Text size="xs" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>
                          {doc.preview}
                          {doc.chars > doc.preview.length ? '…' : ''}
                        </Text>
                      </Spoiler>
                    </div>
                  ))}
                </Stack>
              </div>
            )
          })}
        </Section>
      </Stack>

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

        <Section title={`Números (${d.numbers.length})`} desc="Os WhatsApps que este agente atende. Troque o agente de um número no painel de conexões do Dashboard.">
          {!d.numbers.length && <Text size="sm" c="dimmed">Nenhum número: o agente não atende ninguém.</Text>}
          {d.numbers.map((n) => (
            <Group key={n.id} justify="space-between" wrap="nowrap" gap="xs">
              <div className="min-w-0">
                <Text size="sm" fw={600} truncate>
                  {n.label}
                </Text>
                <Text size="xs" c="dimmed">
                  {phoneFmt(n.phone)} · {n.sentToday} envio{n.sentToday === 1 ? '' : 's'} hoje · {n.activeConversations} conversa{n.activeConversations === 1 ? '' : 's'} ativa{n.activeConversations === 1 ? '' : 's'}
                </Text>
              </div>
              <Group gap={6} wrap="nowrap" className="flex-none">
                {!n.enabled && (
                  <Badge size="sm" color="gray" variant="light">
                    Desligado
                  </Badge>
                )}
                <StatusBadge status={n.status} />
              </Group>
            </Group>
          ))}
        </Section>

        <Section title="Webhooks do Bitrix" desc="Funis/etapas que disparam a prospecção por este agente (configurado em Configurações → Bitrix24).">
          {!d.hooks.length && <Text size="sm" c="dimmed">Nenhum webhook cadastrado.</Text>}
          {d.hooks.map((h) => {
            const on = h.instanceIds.length > 0
            return (
              <div key={h.hookId} className="rounded-md border border-[var(--mantine-color-dark-5)] px-3 py-2">
                <Group justify="space-between" wrap="nowrap" gap="xs">
                  <Group gap={6} wrap="nowrap" miw={0}>
                    {on && h.enabled ? <IconCheck size={14} color="var(--mantine-color-teal-5)" /> : <IconX size={14} color="var(--mantine-color-dimmed)" />}
                    <Text size="sm" fw={600} truncate>
                      {h.name}
                    </Text>
                  </Group>
                  <Badge size="sm" variant="light" color={on && h.enabled ? 'teal' : 'gray'}>
                    {!h.enabled ? 'Webhook desligado' : on ? `${h.instanceIds.length} de ${h.totalInstances || 'todos'} número(s)` : 'Não atende'}
                  </Badge>
                </Group>
                <Text size="xs" c="dimmed">
                  Etapa: {h.prospectStageId || 'não dispara'}
                </Text>
                {!!h.cardFields.length && (
                  <Group gap={4} mt={4}>
                    {h.cardFields.map((f) => (
                      <Badge key={`${f.source}:${f.code}`} size="xs" variant="outline" color="gray">
                        {f.label}
                      </Badge>
                    ))}
                  </Group>
                )}
              </div>
            )
          })}
        </Section>

        <Section title="Modelo de IA" desc="Definido em Configurações → Modelos de IA (vale para todos os agentes).">
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Fact label="Provedor principal">
              {providerLabel(d.llm.provider)} · {d.llm.model}
            </Fact>
            <Fact label="Chave">{d.llm.hasKey ? 'Cadastrada' : 'Sem chave: o agente não responde'}</Fact>
          </SimpleGrid>
          <Fact label="Provedores reserva (usados se o principal falhar)">{d.llm.fallbacks.length ? d.llm.fallbacks.map((f) => `${providerLabel(f.provider)} · ${f.model}`).join(' → ') : 'Nenhum com chave cadastrada'}</Fact>
        </Section>
      </Stack>
    </SimpleGrid>
  )
}
