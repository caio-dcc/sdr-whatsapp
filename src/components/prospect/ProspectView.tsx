'use client'

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { ActionIcon, Alert, Badge, Button, Card, Divider, Group, Select, SegmentedControl, Stack, Text, TextInput, Textarea, Title, Tooltip } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { IconDownload, IconInfoCircle, IconPlus, IconRefresh, IconSend, IconSparkles, IconX } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { MANUAL_KINDS, MANUAL_TONES, type ManualKind, type ManualTone } from '@shared/types'
import { api } from '@/lib/api'
import { useAgents, useConversation, useMe } from '@/lib/queries'
import { useUi } from '@/lib/store'
import { ChatPanel } from '../dashboard/ChatPanel'

const fail = (e: unknown) => notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })

/** mini-ícone (i) com tooltip que explica o campo */
function Hint({ text }: { text: string }) {
  return (
    <Tooltip label={text} multiline w={260} withArrow openDelay={150}>
      <span className="inline-flex cursor-help align-middle text-[var(--mantine-color-dimmed)]" aria-label={text} tabIndex={0}>
        <IconInfoCircle size={14} />
      </span>
    </Tooltip>
  )
}
const L = (label: string, hint: string): ReactNode => (
  <span className="inline-flex items-center gap-1">
    {label}
    <Hint text={hint} />
  </span>
)

/** **negrito** → <b> (a análise da IA vem nesse formato) */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split('\n').map((line, i) => (
        <Text key={i} size="sm" lh={1.45}>
          {line.split(/\*\*(.+?)\*\*/g).map((p, k) => (k % 2 ? <b key={k}>{p}</b> : <Fragment key={k}>{p}</Fragment>))}
        </Text>
      ))}
    </>
  )
}

interface ImportedCard {
  ref: string
  entity: 'deal' | 'lead'
  title: string | null
  name: string | null
  phone: string | null
  company: string | null
  fields: Record<string, string>
}
interface ArgumentBtn {
  id: string
  label: string
  hint: string
}

/** Painel de acompanhamento (lado direito): chat + análise da IA + orientação ao agente */
function LivePanel({ conversationId, tone }: { conversationId: string | null; tone: ManualTone }) {
  const { data: conv } = useConversation(conversationId)
  const [analysis, setAnalysis] = useState('')
  const [analyzing, setAnalyzing] = useState(false)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const { data: args = [] } = useQuery({ queryKey: ['guide-args'], queryFn: () => api<ArgumentBtn[]>('/guide/arguments'), staleTime: Infinity })
  const msgCount = conv?.messages.length ?? 0

  const analyze = async () => {
    if (!conversationId) return
    setAnalyzing(true)
    try {
      const r = await api<{ summary: string }>(`/conversations/${conversationId}/analysis`, { body: {} })
      setAnalysis(r.summary)
      setSavedAt(Date.now())
    } catch (e) {
      fail(e)
    } finally {
      setAnalyzing(false)
    }
  }
  // reanalisa (e salva o resumo) quando chegam mensagens novas, esperando a conversa "assentar"
  const analyzeRef = useRef(analyze)
  analyzeRef.current = analyze
  useEffect(() => {
    if (!conversationId || msgCount === 0) return
    const t = setTimeout(() => void analyzeRef.current(), 6000)
    return () => clearTimeout(t)
  }, [conversationId, msgCount])
  useEffect(() => {
    if (conv?.summary && !analysis) setAnalysis(conv.summary)
  }, [conv?.summary]) // eslint-disable-line react-hooks/exhaustive-deps

  const guide = async (body: { text?: string; argument?: string }) => {
    if (!conversationId) return
    setSending(true)
    try {
      await api(`/conversations/${conversationId}/guide`, { body: { ...body, tone } })
      notifications.show({ color: 'teal', message: 'Orientação enviada ao agente. Ele escreve ao cliente com as próprias palavras.' })
      if (body.text) setText('')
    } catch (e) {
      fail(e)
    } finally {
      setSending(false)
    }
  }
  const toneLabel = MANUAL_TONES.find((t) => t.value === tone)?.label

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="min-h-0 flex-[7] overflow-hidden rounded-md border border-[var(--mantine-color-dark-5)]">
        {conversationId ? (
          <ChatPanel />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
            <Text fw={600}>Prospecção na fila</Text>
            <Text size="sm" c="dimmed" maw={420}>
              O contato sai em instantes pelo número do agente. Se estiver fora do horário comercial ou sem número conectado, a conversa começa assim que possível; esta tela abre sozinha.
            </Text>
          </div>
        )}
      </div>

      <Card withBorder padding={0} radius="md" className="flex min-h-0 flex-[3] flex-col">
        <div className="scroll-thin min-h-0 flex-1 overflow-auto p-3">
          <Group justify="space-between" mb={4} wrap="nowrap">
            <Group gap={6}>
              <IconSparkles size={15} />
              <Text fw={600} size="sm">
                Análise da IA
              </Text>
              <Hint text="A IA lê a conversa e resume a situação, as objeções e o próximo passo. O resultado é salvo como resumo da conversa e atualizado a cada resposta do cliente." />
              {savedAt && (
                <Badge size="xs" variant="light" color="teal">
                  resumo salvo
                </Badge>
              )}
            </Group>
            <Tooltip label="Reanalisar agora">
              <ActionIcon variant="subtle" size="sm" onClick={analyze} loading={analyzing} disabled={!conversationId} aria-label="Reanalisar">
                <IconRefresh size={14} />
              </ActionIcon>
            </Tooltip>
          </Group>
          {analysis ? <Rich text={analysis} /> : <Text size="sm" c="dimmed">{conversationId ? 'A análise aparece depois das primeiras mensagens.' : 'Aguardando o início da conversa.'}</Text>}
        </div>

        <Divider
          label={
            <Group gap={6} wrap="wrap">
              <Text size="xs" c="dimmed" className="inline-flex items-center gap-1">
                Argumentos para a IA usar <Hint text="Cada botão manda uma orientação pronta ao agente, que a usa com as próprias palavras, no tom escolhido. Nada é enviado ao cliente literalmente." />
              </Text>
              {args.map((a) => (
                <Tooltip key={a.id} label={a.hint} multiline w={240} openDelay={150}>
                  <Button size="compact-xs" variant="light" color="gray" onClick={() => guide({ argument: a.id })} disabled={!conversationId || sending}>
                    {a.label}
                  </Button>
                </Tooltip>
              ))}
            </Group>
          }
          labelPosition="center"
        />

        <Group gap={8} align="flex-end" wrap="nowrap" p="xs">
          <Textarea
            flex={1}
            autosize
            minRows={1}
            maxRows={3}
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
            label={L('Orientar a IA', `Escreva o que a IA deve comunicar. Isto NÃO é enviado ao cliente: a IA reescreve com as palavras dela, no tom “${toneLabel}”. Funciona com a conversa em modo agente.`)}
            placeholder={`Ex.: avise que o desconto vale até sexta (tom: ${toneLabel})`}
            disabled={!conversationId}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && text.trim()) {
                e.preventDefault()
                void guide({ text })
              }
            }}
          />
          <Tooltip label="Instruir a IA (Enter)">
            <ActionIcon size={36} onClick={() => guide({ text })} loading={sending} disabled={!conversationId || !text.trim()} aria-label="Instruir a IA">
              <IconSend size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Card>
    </div>
  )
}

/** Prospecção manual: formulário que, ao iniciar, desliza para uma coluna (4/12) e abre o acompanhamento (8/12) */
export function ProspectView() {
  const { data: me } = useMe()
  const { data: agents = [] } = useAgents()
  const select = useUi((s) => s.select)
  const [phone, setPhone] = useState('')
  const [name, setName] = useState('')
  const [agentId, setAgentId] = useState<string | null>(null)
  const [company, setCompany] = useState('')
  const [kind, setKind] = useState<ManualKind>('sdr')
  const [tone, setTone] = useState<ManualTone>('cordial')
  const [instruction, setInstruction] = useState<string>(MANUAL_KINDS[0].instruction)
  const [sending, setSending] = useState(false)
  const [leadId, setLeadId] = useState<string | null>(null)
  const [cardEntity, setCardEntity] = useState<'deal' | 'lead'>('deal')
  const [cardId, setCardId] = useState('')
  const [card, setCard] = useState<ImportedCard | null>(null)
  const [importing, setImporting] = useState(false)

  const live = leadId !== null
  const agent = agents.find((a) => a.id === agentId)

  useEffect(() => {
    if (agent && !card?.company) setCompany(agent.company)
  }, [agent?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // a conversa só existe depois que o contato sai: acompanha até aparecer e abre no chat
  const { data: track } = useQuery({
    queryKey: ['prospect-track', leadId],
    queryFn: () => api<{ status: string; conversationId: string | null }>(`/prospect/${leadId}`),
    enabled: live,
    refetchInterval: (q) => (q.state.data?.conversationId ? false : 1500),
  })
  const conversationId = track?.conversationId ?? null
  useEffect(() => {
    if (conversationId) select(conversationId)
  }, [conversationId, select])

  const pickKind = (k: ManualKind) => {
    setKind(k)
    setInstruction(MANUAL_KINDS.find((x) => x.value === k)!.instruction)
  }

  if (me && !me.admin && !me.canTakeover) return <Alert m="md" color="yellow">Você não tem permissão para iniciar prospecções.</Alert>

  const importCard = async () => {
    setImporting(true)
    try {
      const c = await api<ImportedCard>('/bitrix/card', { body: { entity: cardEntity, id: cardId.trim() } })
      setCard(c)
      if (c.phone) setPhone(c.phone)
      if (c.name) setName(c.name)
      if (c.company) setCompany(c.company)
      notifications.show({ color: 'teal', message: `Card importado: ${Object.keys(c.fields).length} informações${c.phone ? '' : ' (sem telefone: digite o número)'}.` })
    } catch (e) {
      fail(e)
    } finally {
      setImporting(false)
    }
  }

  const start = async () => {
    if (!agentId) return fail(new Error('Escolha o agente.'))
    setSending(true)
    try {
      const r = await api<{ leadId: string }>('/prospect', { body: { phone, name, agentId, company, kind, tone, instruction, ...(card ? { card: card.fields, bitrixRef: card.ref } : {}) } })
      setLeadId(r.leadId)
    } catch (e) {
      fail(e)
    } finally {
      setSending(false)
    }
  }
  const reset = () => {
    setLeadId(null)
    select(null)
    setPhone('')
    setName('')
    setCard(null)
    setCardId('')
  }

  const lock = live
  const cols = live ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'

  return (
    <div className={`flex h-full gap-4 overflow-hidden p-6 ${live ? 'items-stretch' : 'items-center justify-center overflow-auto'}`}>
      <motion.div layout transition={{ type: 'spring', stiffness: 220, damping: 28 }} className={`min-h-0 ${live ? 'w-4/12 flex-none' : 'w-full max-w-[1100px]'}`}>
        <Card withBorder padding={live ? 'md' : 'xl'} radius="md" className={live ? 'scroll-thin h-full overflow-auto' : ''}>
          <Stack gap="sm">
            <Group justify="space-between" wrap="nowrap">
              <div>
                <Title order={live ? 4 : 3}>Prospecção manual</Title>
                <Text size="xs" c="dimmed">
                  {live ? 'Contato em andamento. O tom ainda pode ser trocado.' : 'Dispare um contato avulso. Tudo é preenchido a partir do agente e pode ser editado.'}
                </Text>
              </div>
              {live && (
                <Button size="compact-sm" variant="light" leftSection={<IconPlus size={14} />} onClick={reset}>
                  Nova
                </Button>
              )}
            </Group>

            <Card withBorder padding="xs" radius="sm" bg="var(--mantine-color-dark-6)">
              <Stack gap={6}>
                <Group gap={6}>
                  <IconDownload size={15} />
                  <Text size="sm" fw={600} className="inline-flex items-center gap-1">
                    Importar card do Bitrix <Hint text="Traz do Bitrix o telefone, o nome, a empresa e todas as informações preenchidas de um card (negócio ou lead). A IA as recebe e você pode citá-las na instrução com {{campo}}." />
                  </Text>
                </Group>
                <Group gap={6} wrap="nowrap" align="flex-end">
                  <SegmentedControl size="xs" value={cardEntity} onChange={(v) => setCardEntity(v as 'deal' | 'lead')} data={[{ value: 'deal', label: 'Negócio' }, { value: 'lead', label: 'Lead' }]} disabled={lock} />
                  <TextInput flex={1} size="xs" placeholder="ID do card (ex.: 1234)" value={cardId} onChange={(e) => setCardId(e.currentTarget.value.replace(/\D/g, ''))} disabled={lock} aria-label="ID do card" />
                  <Button size="xs" onClick={importCard} loading={importing} disabled={lock || !cardId}>
                    Importar
                  </Button>
                </Group>
                {card && (
                  <Group gap={6} wrap="nowrap" justify="space-between">
                    <Text size="xs" c="teal.4" truncate>
                      {card.title ?? card.ref} · {Object.keys(card.fields).length} informações importadas
                    </Text>
                    {!lock && (
                      <ActionIcon size="xs" variant="subtle" onClick={() => setCard(null)} aria-label="Remover card">
                        <IconX size={12} />
                      </ActionIcon>
                    )}
                  </Group>
                )}
              </Stack>
            </Card>

            <div className={`grid items-start gap-4 ${cols}`}>
              <TextInput label={L('Número (WhatsApp)', 'Telefone do cliente com DDD. O contato sai pelo número do agente escolhido.')} placeholder="(41) 99999-0000" value={phone} onChange={(e) => setPhone(e.currentTarget.value)} required disabled={lock} />
              <TextInput label={L('Nome do cliente', 'Como a IA vai tratar o cliente. Opcional.')} placeholder="Opcional" value={name} onChange={(e) => setName(e.currentTarget.value)} disabled={lock} />
            </div>
            <div className={`grid items-start gap-4 ${cols}`}>
              <Select label={L('Agente', 'Quem conduz a conversa: identidade, documentos de treinamento e número de envio vêm do agente.')} placeholder="Escolha o agente" data={agents.map((a) => ({ value: a.id, label: a.label }))} value={agentId} onChange={setAgentId} searchable required disabled={lock} />
              <TextInput label={L('Empresa', 'Empresa citada nesta conversa. Vem do agente, mas você pode trocar só para este contato.')} placeholder="Vem do agente (editável)" value={company} onChange={(e) => setCompany(e.currentTarget.value)} disabled={lock} />
            </div>
            <div>
              <Text size="sm" fw={500} className="mb-[5px]">
                {L('Finalidade', 'Objetivo do contato. Ao trocar, a instrução abaixo é preenchida com um texto pronto.')}
              </Text>
              <SegmentedControl fullWidth orientation={live ? 'vertical' : 'horizontal'} value={kind} onChange={(v) => pickKind(v as ManualKind)} data={MANUAL_KINDS.map((k) => ({ value: k.value, label: k.label }))} disabled={lock} />
            </div>
            <Select label={L('Tom', 'Jeito de falar da IA. Vale para a conversa e para as orientações que você der durante ela.')} data={MANUAL_TONES.map((t) => ({ value: t.value, label: t.label }))} value={tone} onChange={(v) => v && setTone(v as ManualTone)} allowDeselect={false} />
            <Textarea label={L('Instrução', 'O que a IA deve fazer neste contato. Use {{campo}} para citar informações do card importado.')} description="Pré-definida pela finalidade; edite à vontade. Use {{campo}} para citar dados do card." autosize minRows={live ? 3 : 4} maxRows={10} value={instruction} onChange={(e) => setInstruction(e.currentTarget.value)} disabled={lock} />
            {!live && (
              <Group justify="flex-end">
                <Button leftSection={<IconSend size={16} />} onClick={start} loading={sending} disabled={!phone.trim() || !agentId}>
                  Iniciar prospecção
                </Button>
              </Group>
            )}
          </Stack>
        </Card>
      </motion.div>

      {live && (
        <motion.div initial={{ opacity: 0, x: 90 }} animate={{ opacity: 1, x: 0 }} transition={{ type: 'spring', stiffness: 200, damping: 26, delay: 0.1 }} className="min-h-0 w-8/12 min-w-0 flex-none">
          <LivePanel conversationId={conversationId} tone={tone} />
        </motion.div>
      )}
    </div>
  )
}
