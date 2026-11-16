'use client'

import { humanSeconds } from '@shared/score'
import { useMemo, useState } from 'react'
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  CopyButton,
  Divider,
  Group,
  Modal,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  ThemeIcon,
  Tooltip,
} from '@mantine/core'
import { notifications } from '@mantine/notifications'
import {
  IconCalendarCheck,
  IconCalendarTime,
  IconCheck,
  IconClock,
  IconCopy,
  IconDatabaseExport,
  IconFileText,
  IconMessageCheck,
  IconPhone,
  IconRefresh,
  IconScale,
  IconSend,
  IconSparkles,
  IconUser,
} from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import type { ConversationDetail } from '@shared/types'
import { api } from '@/lib/api'
import { ago, dm, fullDay, hm, phoneFmt } from '@/lib/format'
import { qk } from '@/lib/queries'
import { Rich } from '../Rich'
import { OutcomeBadge, ScoreBadge } from './common'

export interface ConversationTimelineModalProps {
  opened: boolean
  onClose: () => void
  conv: ConversationDetail
}

interface TimelineStep {
  id: string
  title: string
  status: 'done' | 'active' | 'pending'
  time?: string
  description: string
  icon: typeof IconSend
}

export function ConversationTimelineModal({ opened, onClose, conv }: ConversationTimelineModalProps) {
  const qc = useQueryClient()
  const [summarizing, setSummarizing] = useState(false)

  // 1. Calcular etapas da linha do tempo
  const steps: TimelineStep[] = useMemo(() => {
    const msgs = conv.messages || []
    const firstOut = msgs.find((m) => m.direction === 'out')
    const firstIn = msgs.find((m) => m.direction === 'in')

    // Proposta de reunião: mensagem de saída mencionando reunião, horários, agenda ou chamada
    const proposalMsg = msgs.find(
      (m) =>
        m.direction === 'out' &&
        /reuni[ãa]o|hor[áa]rio|agenda|ligação|conversar|atendimento|vendedor/i.test(m.text),
    )

    const hasMeeting = !!conv.meeting || conv.outcomeKind === 'meeting'
    const hasContract = conv.outcomeKind === 'contract'
    const hasCrm = !!conv.lead.bitrixId || !!conv.meeting?.bitrixEventId || !!conv.outcome

    // Step 1: Primeiro Contato
    const step1: TimelineStep = {
      id: 'step-1',
      title: 'Primeiro Contato',
      status: 'done',
      time: firstOut ? `${dm(firstOut.ts)} (${ago(firstOut.ts)})` : dm(conv.createdAt),
      description: firstOut?.text
        ? `Abordagem inicial enviada pelo WhatsApp (${conv.instanceLabel || 'número conectado'}): “${firstOut.text.slice(0, 110)}${firstOut.text.length > 110 ? '…' : ''}”`
        : 'Mensagem de abertura e verificação de identidade enviada ao lead.',
      icon: IconSend,
    }

    // Step 2: Contato Recebido
    const step2: TimelineStep = {
      id: 'step-2',
      title: 'Contato Recebido',
      status: firstIn ? 'done' : conv.mode === 'closed' ? 'pending' : 'active',
      time: firstIn ? `${dm(firstIn.ts)} (${ago(firstIn.ts)})` : undefined,
      description: firstIn
        ? `Lead respondeu à solicitação: “${firstIn.text.slice(0, 110)}${firstIn.text.length > 110 ? '…' : ''}”`
        : conv.unanswered >= 2
          ? 'Lead não respondeu após 2 tentativas de contato.'
          : 'Aguardando a primeira resposta do lead no WhatsApp.',
      icon: IconMessageCheck,
    }

    // Step 3: Proposta de Reunião
    const step3Done = !!proposalMsg || hasMeeting || conv.stage === 'closing'
    const step3: TimelineStep = {
      id: 'step-3',
      title: 'Proposta de Reunião',
      status: step3Done ? 'done' : firstIn ? 'active' : 'pending',
      time: proposalMsg ? `${dm(proposalMsg.ts)} (${ago(proposalMsg.ts)})` : conv.meeting ? dm(conv.meeting.createdAt) : undefined,
      description: proposalMsg
        ? `Apresentada proposta de alinhamento com especialista: “${proposalMsg.text.slice(0, 110)}${proposalMsg.text.length > 110 ? '…' : ''}”`
        : hasMeeting
          ? 'Opções de agenda oferecidas e aceitas pelo cliente.'
          : firstIn
            ? 'Em negociação de assunto e disponibilidade para agendamento.'
            : 'Pendente de resposta inicial do lead.',
      icon: IconCalendarTime,
    }

    // Step 4: Marcação
    const step4Done = hasMeeting || hasContract || conv.outcome === 'success'
    const step4: TimelineStep = {
      id: 'step-4',
      title: 'Marcação',
      status: step4Done ? 'done' : step3Done ? 'active' : 'pending',
      time: conv.meeting ? `${dm(conv.meeting.startTs)} (${fullDay(conv.meeting.startTs)})` : conv.closedAt ? dm(conv.closedAt) : undefined,
      description: conv.meeting
        ? `Reunião agendada com ${conv.meeting.assigneeName || 'especialista'} para ${dm(conv.meeting.startTs)}${conv.meeting.notes ? ` · Notas: ${conv.meeting.notes}` : ''}.`
        : hasContract
          ? 'Cliente confirmou interesse prioritário em fechar contrato com o escritório.'
          : step3Done
            ? 'Horários propostos; aguardando confirmação final do cliente.'
            : 'Pendente de agendamento.',
      icon: IconCalendarCheck,
    }

    // Step 5: Envio ao CRM
    const step5Done = hasCrm
    const step5: TimelineStep = {
      id: 'step-5',
      title: 'Envio ao CRM',
      status: step5Done ? 'done' : step4Done ? 'active' : 'pending',
      time: conv.closedAt ? dm(conv.closedAt) : conv.meeting ? dm(conv.meeting.createdAt) : undefined,
      description: conv.lead.bitrixId
        ? `Card vinculado e atualizado no Bitrix24 (ID #${conv.lead.bitrixId})${conv.meeting?.bitrixEventId ? ` · Evento na agenda #${conv.meeting.bitrixEventId}` : ''}.`
        : conv.meeting?.bitrixEventId
          ? `Compromisso sincronizado na agenda do vendedor no Bitrix24 (#${conv.meeting.bitrixEventId}).`
          : conv.outcome === 'success'
            ? 'Conclusão registrada com sucesso e qualificada para a equipe comercial.'
            : conv.outcome === 'failed'
              ? `Encerramento registrado no histórico (${conv.outcomeNote || 'sem retorno'}).`
              : 'Aguardando qualificação da conversa para sincronização final no CRM.',
      icon: IconDatabaseExport,
    }

    return [step1, step2, step3, step4, step5]
  }, [conv])

  // 2. Análise minuciosa e estruturada da conversa
  const detailedAnalysis = useMemo(() => {
    const msgs = conv.messages || []
    const inMsgs = msgs.filter((m) => m.direction === 'in')
    const outMsgs = msgs.filter((m) => m.direction === 'out')
    const firstIn = inMsgs[0]
    const firstOut = outMsgs[0]

    // Tempo de resposta
    const firstReplyTime =
      firstIn && firstOut ? Math.max(1, Math.round((firstIn.ts - firstOut.ts) / 60000)) : null

    // Tempo até a 1ª mensagem enviada (da criação da conversa até o primeiro envio), em segundos
    const firstMsgSec = firstOut ? Math.max(0, Math.round((firstOut.ts - conv.createdAt) / 1000)) : null

    // Duração total
    const durationMin =
      msgs.length > 1
        ? Math.max(1, Math.round((msgs[msgs.length - 1].ts - msgs[0].ts) / 60000))
        : 0

    // Extração de dados da conversa
    const fullText = msgs.map((m) => m.text).join(' ')
    const cpfMatch = fullText.match(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/)
    const cpfFound = conv.lead.cpf || (cpfMatch ? cpfMatch[0] : null)

    // Dúvidas / objeções identificadas
    const objections: string[] = []
    if (/golpe|fraude|trote|como conseguiram|de onde/i.test(fullText)) objections.push('Verificação de procedência e segurança')
    if (/quanto|custa|valor|honor[áa]rio|pagar|cobram/i.test(fullText)) objections.push('Dúvida sobre honorários e custos')
    if (/documento|rg|cpf|certid[ãa]o|procura[çc][ãa]o/i.test(fullText)) objections.push('Solicitação e envio de documentação')
    if (/não posso|sem tempo|ocupado|depois|semana que vem/i.test(fullText)) objections.push('Ajuste de agenda e disponibilidade')

    return {
      inCount: inMsgs.length,
      outCount: outMsgs.length,
      totalCount: msgs.length,
      firstReplyTime,
      firstMsgSec,
      durationMin,
      cpfFound,
      objections,
      firstInText: firstIn?.text,
      lastInText: inMsgs[inMsgs.length - 1]?.text,
    }
  }, [conv])

  // Gerar novo resumo com IA
  const refreshAiSummary = async () => {
    setSummarizing(true)
    try {
      const res = await api<{ summary: string }>(`/conversations/${conv.id}/summarize`, {
        method: 'POST',
        body: {
          minHeight: "min(600px, 75dvh)",},
      })
      await qc.invalidateQueries({ queryKey: qk.conversation(conv.id) })
      await qc.invalidateQueries({ queryKey: qk.dashboard })
      notifications.show({
        color: 'brand',
        message: 'Resumo minucioso atualizado com sucesso.',
      })
      if (res.summary) conv.summary = res.summary
    } catch (e) {
      notifications.show({
        color: 'red',
        message: e instanceof Error ? e.message : 'Falha ao gerar resumo com IA.',
      })
    } finally {
      setSummarizing(false)
    }
  }

  // Texto completo para copiar
  const copyableReport = useMemo(() => {
    return [
      `📌 RELATÓRIO MINUCIOSO DE ATENDIMENTO · SDR`,
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
      `👤 Cliente: ${conv.leadName || 'Não identificado'}`,
      `📞 Telefone: ${phoneFmt(conv.leadPhone)}`,
      detailedAnalysis.cpfFound ? `🪪 CPF: ${detailedAnalysis.cpfFound}` : null,
      conv.lead.bitrixId ? `🔗 Bitrix ID: #${conv.lead.bitrixId}` : null,
      `⭐ Score: ${conv.score}/10 · Status: ${conv.mode === 'closed' ? 'Encerrada' : conv.mode === 'human' ? 'Humano' : 'Agente SDR'}`,
      conv.meeting ? `📅 Reunião: ${dm(conv.meeting.startTs)} com ${conv.meeting.assigneeName || 'Vendedor'}` : null,
      ``,
      `📍 LINHA DO TEMPO:`,
      ...steps.map((s, idx) => `${idx + 1}. [${s.status.toUpperCase()}] ${s.title}${s.time ? ` (${s.time})` : ''}: ${s.description}`),
      ``,
      `📝 RESUMO DO CASO:`,
      conv.summary || 'Resumo pendente ou em elaboração.',
      ``,
      `📊 MÉTRICAS:`,
      `• Total de mensagens: ${detailedAnalysis.totalCount} (${detailedAnalysis.outCount} enviadas, ${detailedAnalysis.inCount} recebidas)`,
      detailedAnalysis.firstMsgSec != null ? `• 1ª mensagem enviada após: ${humanSeconds(detailedAnalysis.firstMsgSec)}` : null,
      detailedAnalysis.firstReplyTime ? `• 1ª resposta do lead em: ${detailedAnalysis.firstReplyTime} min` : null,
      detailedAnalysis.objections.length ? `• Pontos abordados: ${detailedAnalysis.objections.join(', ')}` : null,
      `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
    ]
      .filter(Boolean)
      .join('\n')
  }, [conv, steps, detailedAnalysis])

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Group gap={10}>
          <ThemeIcon size={28} radius="sm" color="brand">
            <IconFileText size={16} />
          </ThemeIcon>
          <div>
            <Text fw={700} size="md" lh={1.2}>
              Linha do Tempo & Resumo do Atendimento
            </Text>
            <Text size="xs" c="dimmed">
              {conv.leadName ?? phoneFmt(conv.leadPhone)} · {phoneFmt(conv.leadPhone)}
            </Text>
          </div>
        </Group>
      }
      size="min(1200px, 95vw)"
      radius="md"
      centered
      padding="lg"
      styles={{
        header: {
          borderBottom: '1px solid var(--mantine-color-dark-5)',
          paddingBottom: '12px',
        },
        body: {
          minHeight: "min(600px, 75dvh)",
          paddingTop: '16px',
        },
      }}
    >
      <div className="grid grid-cols-1 gap-[10px] md:gap-6 md:grid-cols-12">
        {/* COLUNA ESQUERDA: LINHA DO TEMPO VERTICAL */}
        <div className="md:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <Text fw={600} size="sm" c="gray.3">
              Etapas do Atendimento
            </Text>
            <Badge size="xs" color="brand" variant="light">
              5 Etapas
            </Badge>
          </div>

          <div className="relative pl-2">
            {steps.map((step, idx) => {
              const Icon = step.icon
              const isLast = idx === steps.length - 1
              const isDone = step.status === 'done'
              const isActive = step.status === 'active'

              return (
                <div key={step.id} className="relative pb-7 last:pb-2">
                  {/* Linha vertical conectora */}
                  {!isLast && (
                    <div
                      className="absolute left-[15px] top-[30px] bottom-0 w-[2px]"
                      style={{
                        backgroundColor: isDone
                          ? 'rgba(10, 143, 99, 0.85)'
                          : 'var(--mantine-color-dark-5)',
                        borderLeft: isDone ? undefined : '2px dashed var(--mantine-color-dark-4)',
                      }}
                    />
                  )}

                  <div className="flex items-start gap-[10px]">
                    {/* Nó circular */}
                    <div
                      className="relative z-10 flex h-8 w-8 flex-none items-center justify-center rounded-full transition-transform"
                      style={{
                        backgroundColor: isDone
                          ? '#0A8F63'
                          : isActive
                            ? 'var(--mantine-color-dark-6)'
                            : 'var(--mantine-color-dark-7)',
                        border: isDone
                          ? '2px solid #0A8F63'
                          : isActive
                            ? '2px solid #0A8F63'
                            : '2px solid var(--mantine-color-dark-5)',
                        boxShadow: isActive
                          ? '0 0 10px rgba(10, 143, 99, 0.45)'
                          : isDone
                            ? '0 1px 3px rgba(0,0,0,0.3)'
                            : undefined,
                      }}
                    >
                      <Icon
                        size={15}
                        stroke={2}
                        color={isDone ? '#ffffff' : isActive ? '#0A8F63' : 'var(--mantine-color-dark-3)'}
                      />
                    </div>

                    {/* Conteúdo textual da etapa */}
                    <div className="min-w-0 flex-1 pt-0.5">
                      <div className="flex items-center justify-between gap-[10px]">
                        <Text
                          fw={600}
                          size="sm"
                          c={isDone ? 'gray.1' : isActive ? '#0A8F63' : 'dimmed'}
                        >
                          {step.title}
                        </Text>
                        <Badge
                          size="xs"
                          color={isDone ? 'brand' : isActive ? 'yellow' : 'gray'}
                          variant={isDone ? 'filled' : 'light'}
                        >
                          {isDone ? 'Concluído' : isActive ? 'Atual' : 'Pendente'}
                        </Badge>
                      </div>

                      <Text size="xs" c="gray.4" mt={3} lh={1.35}>
                        {step.description}
                      </Text>

                      {step.time && (
                        <div className="mt-1 flex items-center gap-1 text-[11px] text-gray-400">
                          <IconClock size={11} />
                          <span>{step.time}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* COLUNA DIREITA: RESUMO MINUCIOSO DA CONVERSA */}
        <div className="flex flex-col border-t border-[var(--mantine-color-dark-5)] pt-4 md:col-span-7 md:border-l md:border-t-0 md:pl-5 md:pt-0">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-[10px]">
              <Text fw={600} size="sm" c="gray.3">
                Resumo Minucioso da Conversa
              </Text>
              <ScoreBadge score={conv.score} wide />
            </div>

            <Group gap={10}>
              <Tooltip label="Gerar novo resumo inteligente com IA">
                <Button
                  size="compact-xs"
                  variant="light"
                  color="brand"
                  leftSection={<IconSparkles size={12} />}
                  loading={summarizing}
                  onClick={refreshAiSummary}
                >
                  Recalcular IA
                </Button>
              </Tooltip>

              <CopyButton value={copyableReport}>
                {({ copied, copy }) => (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color={copied ? 'teal' : 'gray'}
                    leftSection={copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
                    onClick={copy}
                  >
                    {copied ? 'Copiado!' : 'Copiar'}
                  </Button>
                )}
              </CopyButton>
            </Group>
          </div>

          <ScrollArea.Autosize mah={600} offsetScrollbars>
            <Stack gap={10}>
              {/* Card de Identificação e Status */}
              <Card withBorder padding="xs" radius="sm" bg="var(--mantine-color-dark-7)">
                <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="xs">
                  <div>
                    <Text size="calc(10px + 0.1rem)" c="dimmed">
                      Nome / Contato
                    </Text>
                    <Text size="xs" fw={600} truncate>
                      {conv.leadName ?? phoneFmt(conv.leadPhone)}
                    </Text>
                  </div>
                  <div>
                    <Text size="calc(10px + 0.1rem)" c="dimmed">
                      WhatsApp
                    </Text>
                    <Text size="xs" fw={600}>
                      {phoneFmt(conv.leadPhone)}
                    </Text>
                  </div>
                  <div>
                    <Text size="calc(10px + 0.1rem)" c="dimmed">
                      Bitrix ID
                    </Text>
                    <Text size="xs" fw={600}>
                      {conv.lead.bitrixId ? `#${conv.lead.bitrixId}` : 'Não integrado'}
                    </Text>
                  </div>
                  <div>
                    <Text size="calc(10px + 0.1rem)" c="dimmed">
                      Modo / Responsável
                    </Text>
                    <Text size="xs" fw={600} truncate>
                      {conv.mode === 'human'
                        ? `Humano (${conv.assignedTo || 'Atendente'})`
                        : conv.mode === 'closed'
                          ? 'Encerrada'
                          : 'SDR Autônomo'}
                    </Text>
                  </div>
                  <div>
                    <Text size="calc(10px + 0.1rem)" c="dimmed">
                      Canal Emissor
                    </Text>
                    <Text size="xs" fw={600} truncate>
                      {conv.instanceLabel || phoneFmt(conv.fromPhone) || '—'}
                    </Text>
                  </div>
                  <div>
                    <Text size="calc(10px + 0.1rem)" c="dimmed">
                      Resultado
                    </Text>
                    <OutcomeBadge c={conv} />
                  </div>
                </SimpleGrid>
              </Card>

              {/* Resumo Narrativo Principal */}
              <Card withBorder padding="sm" radius="sm">
                <Group justify="space-between" mb={4}>
                  <Text size="xs" fw={700} c="brand.3" tt="uppercase">
                    Síntese Executiva do Atendimento
                  </Text>
                  {conv.closedAt && (
                    <Text size="11px" c="dimmed">
                      Encerrada em {dm(conv.closedAt)}
                    </Text>
                  )}
                </Group>

                {conv.summary?.trim() ? (
                  <Rich text={conv.summary.trim()} c="gray.2" />
                ) : (
                <Text size="sm" c="gray.2" lh={1.45} style={{ whiteSpace: 'pre-line' }}>
                  {`O contato foi abordado pelo agente SDR via WhatsApp com a mensagem inicial de verificação. ${
                      detailedAnalysis.firstInText
                        ? `O lead respondeu confirmando a identidade e expressando interesse. Ao longo do diálogo, foram trocadas ${detailedAnalysis.totalCount} mensagens.`
                        : 'O contato ainda não emitiu resposta no canal.'
                    } ${
                      conv.meeting
                        ? `Foi agendada reunião com o especialista ${conv.meeting.assigneeName || 'designado'} para ${dm(conv.meeting.startTs)}.`
                        : 'Permanece em andamento na esteira de qualificação.'
                    }`}
                </Text>
                )}
              </Card>

              {/* Dados Jurídicos ou Informações do Lead */}
              {(detailedAnalysis.cpfFound || conv.meeting) && (
                <Card withBorder padding="xs" radius="sm" bg="var(--mantine-color-dark-8)">
                  <Text size="xs" fw={600} c="gray.3" mb={6}>
                    Dados Extraídos & Agendamento
                  </Text>
                  <Stack gap={10}>
                    {detailedAnalysis.cpfFound && (
                      <Group gap={10}>
                        <IconScale size={14} color="var(--mantine-primary-color-filled)" />
                        <Text size="xs">
                          <strong className="text-gray-300">Documento CPF:</strong>{' '}
                          {detailedAnalysis.cpfFound}
                        </Text>
                      </Group>
                    )}
                    {conv.meeting && (
                      <Group gap={10}>
                        <IconCalendarCheck size={14} color="var(--mantine-primary-color-filled)" />
                        <Text size="xs">
                          <strong className="text-gray-300">Reunião Marcada:</strong>{' '}
                          {fullDay(conv.meeting.startTs)} às {hm(conv.meeting.startTs)} com{' '}
                          <span className="font-semibold text-white">
                            {conv.meeting.assigneeName || 'Vendedor Comercial'}
                          </span>
                        </Text>
                      </Group>
                    )}
                    {conv.meeting?.notes && (
                      <Text size="xs" c="dimmed" pl={20}>
                        Obs: {conv.meeting.notes}
                      </Text>
                    )}
                  </Stack>
                </Card>
              )}

              {/* Métricas e Objeções */}
              <Card withBorder padding="xs" radius="sm">
                <Text size="xs" fw={600} c="gray.3" mb={6}>
                  Métricas de Conversação
                </Text>
                <SimpleGrid cols={2} spacing="xs">
                  <div className="rounded bg-[var(--mantine-color-dark-6)] p-2 text-center">
                    <Text size="11px" c="dimmed">
                      Total Mensagens
                    </Text>
                    <Text size="sm" fw={700}>
                      {detailedAnalysis.totalCount}{' '}
                      <span className="text-[10px] font-normal text-gray-400">
                        ({detailedAnalysis.outCount} env / {detailedAnalysis.inCount} rec)
                      </span>
                    </Text>
                  </div>
                  <div className="rounded bg-[var(--mantine-color-dark-6)] p-2 text-center">
                    <Text size="11px" c="dimmed">
                      Tempo até a 1ª mensagem
                    </Text>
                    <Text size="sm" fw={700}>
                      {detailedAnalysis.firstMsgSec != null ? humanSeconds(detailedAnalysis.firstMsgSec) : '—'}
                    </Text>
                  </div>
                  <div className="rounded bg-[var(--mantine-color-dark-6)] p-2 text-center">
                    <Text size="11px" c="dimmed">
                      Tempo de 1ª Resposta
                    </Text>
                    <Text size="sm" fw={700}>
                      {detailedAnalysis.firstReplyTime != null
                        ? `${detailedAnalysis.firstReplyTime} min`
                        : '—'}
                    </Text>
                  </div>
                  <div className="rounded bg-[var(--mantine-color-dark-6)] p-2 text-center">
                    <Text size="11px" c="dimmed">
                      Duração Total
                    </Text>
                    <Text size="sm" fw={700}>
                      {detailedAnalysis.durationMin > 0 ? `${detailedAnalysis.durationMin} min` : 'Recente'}
                    </Text>
                  </div>
                </SimpleGrid>

                {detailedAnalysis.objections.length > 0 && (
                  <div className="mt-2.5">
                    <Text size="11px" c="dimmed" mb={4}>
                      Pontos abordados na conversa:
                    </Text>
                    <Group gap={10}>
                      {detailedAnalysis.objections.map((obj, i) => (
                        <Badge key={i} size="xs" variant="light" color="gray">
                          {obj}
                        </Badge>
                      ))}
                    </Group>
                  </div>
                )}
              </Card>
            </Stack>
          </ScrollArea.Autosize>
        </div>
      </div>
    </Modal>
  )
}

