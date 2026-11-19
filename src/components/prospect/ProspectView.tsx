'use client'

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { Group as PanelGroup, Panel, useDefaultLayout } from 'react-resizable-panels'
import { Handle, panelStorage } from '@/lib/panelStorage'
import { Rich } from '../Rich'
import { ActionIcon, Alert, Badge, Button, Card, Divider, Group, Input, Modal, ScrollArea, SegmentedControl, Stack, Text, TextInput, Textarea, Title, Tooltip } from '@mantine/core'
import { OptionPicker } from '@/components/OptionPicker'
import { notifications } from '@mantine/notifications'
import { IconDownload, IconInfoCircle, IconPlus, IconRefresh, IconSend, IconSparkles, IconX } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { MANUAL_KINDS, MANUAL_TONES, type ManualKind, type ManualTone } from '@shared/types'
import { pickField } from '@shared/opening'
import { api } from '@/lib/api'
import { useAgents, useConversation, useDashboard, useMe } from '@/lib/queries'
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

interface BulkStatus {
  phone: string
  state: 'waiting' | 'sent' | 'error'
  error?: string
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
function LivePanel({ conversationId, tone, started, progress = [] }: { conversationId: string | null; tone: ManualTone; started: boolean; progress?: { ts: number; level: string; text: string }[] }) {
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
  const liveLayout = useDefaultLayout({ id: 'prospect-live', storage: panelStorage })
  const toneLabel = MANUAL_TONES.find((t) => t.value === tone)?.label

  return (
    <PanelGroup orientation="horizontal" id="prospect-live" defaultLayout={liveLayout.defaultLayout} onLayoutChanged={liveLayout.onLayoutChanged} className="h-full min-h-0">
      <Panel id="analysis" defaultSize="42%" minSize="22%">
      <Card withBorder padding={0} radius="md" className="flex h-full min-h-0 w-full flex-col">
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

        <Divider />
        <div className="min-w-0 flex-none px-3 pt-3.5 pb-5">
          <Group gap="xs" style={{ rowGap: 18 }} wrap="wrap">
            <Text size="xs" c="dimmed" className="inline-flex items-center gap-1">
              Argumentos para a IA usar <Hint text="Cada botão manda uma orientação pronta ao agente, que a usa com as próprias palavras, no tom escolhido. Nada é enviado ao cliente literalmente." />
            </Text>
            {args.map((a) => (
              <Tooltip key={a.id} label={a.hint} multiline w={240} openDelay={150}>
                <Button
                  size="compact-xs"
                  variant="light"
                  color="gray"
                  onClick={() => guide({ argument: a.id })}
                  disabled={!conversationId || sending}
                  style={{
                    paddingLeft: 17,
                    paddingRight: 17,
                    paddingTop: 6,
                    paddingBottom: 6,
                    height: 'auto',
                  }}
                >
                  {a.label}
                </Button>
              </Tooltip>
            ))}
          </Group>
        </div>

        <Group gap={8} align="flex-end" wrap="nowrap" px="sm" pb="md" pt={8}>
          <Textarea
            flex={1}
            miw={0}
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
      </Panel>
      <Handle dir="row" />
      <Panel id="chat" defaultSize="58%" minSize="26%">
      <div className="h-full min-h-0 min-w-0 overflow-hidden rounded-md border border-[var(--mantine-color-dark-5)]">
        {conversationId ? (
          <ChatPanel />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
            <Text fw={600}>{started ? 'Prospecção na fila' : 'Pronto para iniciar'}</Text>
            <Text size="sm" c="dimmed" maw={420}>
              {!started
                ? 'Revise os dados importados ao lado e clique em “Iniciar prospecção”. A conversa, a análise da IA e as orientações aparecem aqui.'
                : 'O contato sai em instantes pelo número do agente. Se estiver fora do horário comercial ou sem número conectado, a conversa começa assim que possível; esta tela abre sozinha.'}
            </Text>
            {started && (
              <Stack gap={4} mt="xs" maw={460} w="100%" aria-live="polite">
                <Text size="xs" c="dimmed">
                  Andamento
                </Text>
                {progress.length ? (
                  progress.map((p, i) => (
                    <Text key={i} size="xs" c={p.level === 'error' ? 'red.4' : p.level === 'warn' ? 'yellow.4' : 'dimmed'} ta="left">
                      {new Date(p.ts).toLocaleTimeString('pt-BR')} · {p.text}
                    </Text>
                  ))
                ) : (
                  <Text size="xs" c="dimmed">
                    Na fila, aguardando a vez. Se o servidor reiniciou agora, o contato sai em até 30 s.
                  </Text>
                )}
              </Stack>
            )}
          </div>
        )}
      </div>
      </Panel>
    </PanelGroup>
  )
}

/** acompanhamento do disparo para vários números: lista simples de status (sem abrir o chat ao vivo de cada um) */
function BulkPanel({ items }: { items: BulkStatus[] }) {
  const done = items.filter((i) => i.state !== 'waiting').length
  return (
    <Card withBorder padding="md" radius="md" className="flex h-full min-h-0 w-full flex-col">
      <Group justify="space-between" mb={8} wrap="nowrap">
        <Text fw={600} size="sm">
          Disparo para {items.length} números
        </Text>
        <Badge size="sm" variant="light" color={done === items.length ? 'teal' : 'gray'}>
          {done}/{items.length}
        </Badge>
      </Group>
      <ScrollArea.Autosize mah="100%" type="auto" offsetScrollbars className="min-h-0 flex-1">
        <Stack gap={6}>
          {items.map((it, i) => (
            <Group key={i} justify="space-between" wrap="nowrap" className="rounded-md border border-[var(--mantine-color-dark-5)] px-3 py-2">
              <Text size="sm" truncate>
                {it.phone}
              </Text>
              {it.state === 'waiting' && <Badge size="xs" variant="light" color="gray">enviando…</Badge>}
              {it.state === 'sent' && <Badge size="xs" variant="light" color="teal">enviado</Badge>}
              {it.state === 'error' && (
                <Tooltip label={it.error} multiline w={260}>
                  <Badge size="xs" variant="light" color="red" style={{ cursor: 'help' }}>
                    erro
                  </Badge>
                </Tooltip>
              )}
            </Group>
          ))}
        </Stack>
      </ScrollArea.Autosize>
      <Text size="xs" c="dimmed" mt={8}>
        Cada número vira um contato avulso independente. Acompanhe as conversas no Dashboard.
      </Text>
    </Card>
  )
}

/**
 * formulário + painel ao vivo. O grupo de painéis é sempre o mesmo: sem card o formulário ocupa tudo e fica centralizado;
 * com o card importado (ou prospecção iniciada) o formulário encolhe com transição suave e o painel ao vivo desliza para dentro.
 * As duas partes continuam redimensionáveis (a transição é desligada enquanto se arrasta a alça).
 */
function Wrap({ compact, layout, live, children }: { compact: boolean; layout: ReturnType<typeof useDefaultLayout>; live: ReactNode; children: ReactNode }) {
  // o layout salvo vem do navegador: o grupo de painéis só monta no cliente (evita divergência de hidratação)
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  if (!mounted) return <div className="h-full w-full" />
  return (
    <PanelGroup orientation="horizontal" id="prospect-main" defaultLayout={layout.defaultLayout} onLayoutChanged={layout.onLayoutChanged} className="prospect-anim h-full w-full">
      <Panel id="form" defaultSize={compact ? '33%' : '100%'} minSize={compact ? '20%' : '0%'}>
        <div className={compact ? 'h-full min-h-0' : 'scroll-thin flex h-full items-center justify-center overflow-auto'}>
          <motion.div layout="position" transition={{ type: 'spring', stiffness: 220, damping: 28 }} className={compact ? 'h-full w-full' : 'w-full max-w-[1100px]'}>
            {children}
          </motion.div>
        </div>
      </Panel>
      {compact && (
        <>
          <Handle dir="row" />
          <Panel id="live" defaultSize="67%" minSize="30%">
            <motion.div initial={{ opacity: 0, x: 90 }} animate={{ opacity: 1, x: 0 }} transition={{ type: 'spring', stiffness: 200, damping: 26, delay: 0.1 }} className="h-full min-h-0">
              {live}
            </motion.div>
          </Panel>
        </>
      )}
    </PanelGroup>
  )
}

/** máscara de telefone BR enquanto digita: (41) 99999-0000; com DDI 55 (13 dígitos): +55 (41) 99999-0000 */
const maskPhone = (v: string) => {
  let d = v.replace(/\D/g, '')
  const ddi = d.length > 11 && d.startsWith('55')
  if (ddi) d = d.slice(2)
  d = d.slice(0, 11)
  if (!d) return ''
  const body = d.length <= 2 ? `(${d}` : `(${d.slice(0, 2)}) ${d.slice(2, d.length > 10 ? 7 : 6)}${d.length > (d.length > 10 ? 7 : 6) ? `-${d.slice(d.length > 10 ? 7 : 6)}` : ''}`
  return ddi ? `+55 ${body}` : body
}

/** um ou vários números: aceita quebra de linha, vírgula ou ponto e vírgula como separador */
const splitPhones = (v: string) =>
  v
    .split(/[\n,;]+/)
    .map((p) => p.trim())
    .filter(Boolean)

/** Prospecção manual: formulário que, ao iniciar, desliza para uma coluna (4/12) e abre o acompanhamento (8/12) */
export function ProspectView() {
  const { data: me } = useMe()
  const { data: agents = [] } = useAgents()
  const { data: instances = [] } = useDashboard((d) => d.instances)
  const select = useUi((s) => s.select)
  const [phone, setPhone] = useState('')
  const [bulk, setBulk] = useState<BulkStatus[] | null>(null)
  const [name, setName] = useState('')
  const [agentId, setAgentId] = useState<string | null>(null)
  const [company, setCompany] = useState('')
  // finalidade, tom, instrução, abertura e confirmação de identidade vêm do agente: aqui vão só os padrões
  const kind: ManualKind = 'sdr'
  const tone: ManualTone = 'conversacional'
  const instruction = MANUAL_KINDS[0].instruction
  const opening = ''
  const confirmId = false
  // dados da abertura padrão: vêm do card importado ou são digitados aqui
  const [vars, setVars] = useState({ empresa: '', audiencia: '', responsavel: '' })
  const [sending, setSending] = useState(false)
  const [leadId, setLeadId] = useState<string | null>(null)
  const [since, setSince] = useState(0)
  const [cardEntity, setCardEntity] = useState<'deal' | 'lead'>('deal')
  const [cardId, setCardId] = useState('')
  const [card, setCard] = useState<ImportedCard | null>(null)
  const [importing, setImporting] = useState(false)
  const [cardOpen, setCardOpen] = useState(false)
  const [cardQ, setCardQ] = useState('')

  const phones = splitPhones(phone)
  const live = leadId !== null || bulk !== null
  const agent = agents.find((a) => a.id === agentId)
  /** números de cada agente: quantos existem e quantos estão conectados agora */
  const agentNumbers = (id: string) => {
    const mine = instances.filter((i) => i.agentId === id)
    return { total: mine.length, online: mine.filter((i) => i.status === 'open' && i.enabled && i.agent.enabled).length }
  }
  const agentInfo = agent ? agentNumbers(agent.id) : null

  // já vem com um agente escolhido: o primeiro que tem número conectado (senão o primeiro da lista)
  useEffect(() => {
    if (agentId || !agents.length) return
    const online = agents.find((a) => instances.some((i) => i.agentId === a.id && i.status === 'open' && i.enabled && i.agent.enabled))
    setAgentId((online ?? agents[0]).id)
  }, [agents, instances, agentId])

  useEffect(() => {
    if (agent) setCompany(agent.company)
  }, [agent?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // a conversa só existe depois que o contato sai: acompanha até aparecer e abre no chat
  const { data: track } = useQuery({
    queryKey: ['prospect-track', leadId, since],
    queryFn: () => api<{ status: string; conversationId: string | null; progress: { ts: number; level: string; text: string }[] }>(`/prospect/${leadId}?since=${since}`),
    enabled: leadId !== null,
    refetchInterval: (q) => (q.state.data?.conversationId ? false : 600),
  })
  const conversationId = track?.conversationId ?? null
  useEffect(() => {
    if (conversationId) select(conversationId)
  }, [conversationId, select])

  if (me && !me.admin && !me.canTakeover) return <Alert m="md" color="yellow">Você não tem permissão para iniciar prospecções.</Alert>

  const importCard = async () => {
    setImporting(true)
    try {
      const c = await api<ImportedCard>('/bitrix/card', { body: { entity: cardEntity, id: cardId.trim() } })
      setCard(c)
      if (c.phone) setPhone(maskPhone(c.phone))
      if (c.name) setName(c.name)
      setVars({ empresa: pickField(c.fields, 'empresa'), audiencia: pickField(c.fields, 'audiencia'), responsavel: '' })
      notifications.show({ color: 'teal', message: `Card importado: ${Object.keys(c.fields).length} informações${c.phone ? '' : ' (sem telefone: digite o número)'}.` })
    } catch (e) {
      fail(e)
    } finally {
      setImporting(false)
    }
  }

  const start = async () => {
    if (!agentId) return fail(new Error('Escolha o agente.'))
    if (phones.length > 1) return startBulk()
    setSending(true)
    try {
      const r = await api<{ leadId: string; startedAt: number }>('/prospect', { body: { phone, name, agentId, company, kind, tone, instruction, opening, vars, confirm: confirmId, ...(card ? { card: card.fields, bitrixRef: card.ref } : {}) } })
      setSince(r.startedAt)
      select(null)
      setLeadId(r.leadId)
    } catch (e) {
      fail(e)
    } finally {
      setSending(false)
    }
  }
  // mesmo agente/tom/instrução para todos: dispara um contato avulso por número, um de cada vez (sem nome individual nem card)
  const startBulk = async () => {
    setSending(true)
    setBulk(phones.map((p) => ({ phone: p, state: 'waiting' })))
    for (let i = 0; i < phones.length; i++) {
      try {
        await api('/prospect', { body: { phone: phones[i], agentId, company, kind, tone, instruction, opening, vars, confirm: confirmId } })
        setBulk((cur) => cur?.map((it, j) => (j === i ? { ...it, state: 'sent' } : it)) ?? cur)
      } catch (e) {
        setBulk((cur) => cur?.map((it, j) => (j === i ? { ...it, state: 'error', error: e instanceof Error ? e.message : String(e) } : it)) ?? cur)
      }
    }
    setSending(false)
  }
  const reset = () => {
    setLeadId(null)
    setBulk(null)
    select(null)
    setPhone('')
    setName('')
    setCard(null)
    setCardId('')
    setVars({ empresa: '', audiencia: '', responsavel: '' })
  }

  const lock = live
  const multi = phones.length > 1
  // ao importar o card (ou iniciar) o formulário vira coluna e abre o painel ao lado
  const compact = live || card !== null
  const mainLayout = useDefaultLayout({ id: 'prospect-main', storage: panelStorage, panelIds: compact ? ['form', 'live'] : ['form'] })
  const cols = compact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'

  return (
    <div className="flex h-full overflow-hidden p-6">
      <Wrap compact={compact} layout={mainLayout} live={bulk ? <BulkPanel items={bulk} /> : <LivePanel conversationId={conversationId} tone={tone} started={live} progress={track?.progress} />}>
        <Card data-tour="prospect-form" withBorder padding={compact ? 'md' : 'xl'} radius="md" className={compact ? 'scroll-thin h-full overflow-auto' : ''}>
          <Stack gap="sm">
            <Group justify="space-between" wrap="nowrap">
              <div>
                <Title order={compact ? 4 : 3}>Prospecção manual</Title>
                <Text size="xs" c="dimmed">
                  {bulk ? 'Disparando para vários números.' : live ? 'Contato em andamento. O tom ainda pode ser trocado.' : compact ? 'Card importado. Revise os campos e inicie.' : 'Dispare um contato avulso (ou vários de uma vez). Tudo é preenchido a partir do agente e pode ser editado.'}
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
                    Importar card do Bitrix <Text span size="xs" c="dimmed" fw={400}>(opcional)</Text> <Hint text="Opcional. Traz do Bitrix o telefone, o nome, a empresa e todas as informações preenchidas de um card (negócio ou lead). A IA as recebe e você pode citá-las na instrução com {{campo}}. Disponível só com um número por vez." />
                  </Text>
                </Group>
                <Group gap={6} wrap="nowrap" align="flex-end">
                  <SegmentedControl size="xs" value={cardEntity} onChange={(v) => setCardEntity(v as 'deal' | 'lead')} data={[{ value: 'deal', label: 'Negócio' }, { value: 'lead', label: 'Lead' }]} disabled={lock || multi} />
                  <TextInput flex={1} size="xs" placeholder="Opcional · ID ou link do card (ex.: 1234)" value={cardId} onChange={(e) => {
                      // aceita o link do card colado (…/crm/deal/details/123/) e já escolhe Negócio/Lead
                      const m = /\/crm\/(deal|lead)\/details\/(\d+)/.exec(e.currentTarget.value)
                      if (m) setCardEntity(m[1] as 'deal' | 'lead')
                      setCardId(m ? m[2] : e.currentTarget.value.replace(/\D/g, ''))
                    }} disabled={lock || multi} aria-label="ID do card" />
                  <Button size="xs" onClick={importCard} loading={importing} disabled={lock || multi || !cardId}>
                    Importar
                  </Button>
                </Group>
                {card && (
                  <Group gap={6} wrap="nowrap" justify="space-between">
                    <Tooltip label="Ver as informações importadas">
                      <Text component="button" type="button" size="xs" c="teal.4" truncate onClick={() => setCardOpen(true)} style={{ cursor: 'pointer', textDecoration: 'underline', background: 'none', border: 0, padding: 0, textAlign: 'left' }}>
                        {card.title ?? card.ref} · {Object.keys(card.fields).length} informações importadas
                      </Text>
                    </Tooltip>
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
              <Textarea
                label={L('Número(s) (WhatsApp)', 'Telefone do cliente com DDD. Para disparar para vários de uma vez, cole um por linha (ou separados por vírgula): mesmo agente, tom e instrução para todos. O contato sai pelo número do agente escolhido.')}
                placeholder={'(41) 99999-0000\n(41) 98888-0000'}
                autosize
                minRows={1}
                maxRows={6}
                value={phone}
                onChange={(e) => {
                  const v = e.currentTarget.value
                  setPhone(/[\n,;]/.test(v) ? v : maskPhone(v))
                }}
                required
                disabled={lock}
              />
              <TextInput label={L('Nome do cliente', 'Como a IA vai tratar o cliente. Opcional; só vale com um número por vez.')} placeholder={multi ? 'Vários números: sem nome individual' : 'Opcional'} value={name} onChange={(e) => setName(e.currentTarget.value)} disabled={lock || multi || !!card?.name} />
            </div>
            <div className={`grid items-start gap-4 ${cols}`}>
              <OptionPicker forceSelect label={L('Agente', 'Quem conduz a conversa: identidade, documentos de treinamento e número de envio vêm do agente.')} placeholder="Escolha o agente" data={agents.map((a) => { const n = agentNumbers(a.id); return { value: a.id, label: `${a.label} · ${n.total ? `${n.online}/${n.total} conectado${n.total === 1 ? '' : 's'}` : 'sem número'}`, disabled: n.total === 0 } })} value={agentId} onChange={setAgentId} required allowDeselect={false} disabled={lock} error={agentInfo && agentInfo.total > 0 && agentInfo.online === 0 ? 'Nenhum número deste agente está conectado agora: o contato espera na fila até um conectar.' : undefined} nothingFoundMessage="Nenhum agente criado" />
              <TextInput label={L('Empresa', 'Empresa citada nesta conversa. Sempre a empresa do agente escolhido.')} placeholder="Vem do agente" value={company} readOnly disabled />
            </div>
            {!live && (
              <Group justify="flex-end">
                <Button leftSection={<IconSend size={16} />} onClick={start} loading={sending} disabled={!phones.length || !agentId}>
                  {multi ? `Iniciar prospecção (${phones.length} números)` : 'Iniciar prospecção'}
                </Button>
              </Group>
            )}
          </Stack>
        </Card>
      </Wrap>
      <Modal opened={cardOpen && !!card} onClose={() => setCardOpen(false)} title={card ? `Card ${card.ref} — ${card.title ?? ''}` : ''} size="lg" centered>
        {card && (
          <Stack gap={10}>
            <Text size="xs" c="dimmed">
              Estas informações vão para a IA. Cite qualquer uma na instrução com <b>{'{{nome do campo}}'}</b>.
            </Text>
            <TextInput size="xs" placeholder="Buscar campo ou valor" value={cardQ} onChange={(e) => setCardQ(e.currentTarget.value)} />
            <ScrollArea.Autosize mah="60vh" type="auto" offsetScrollbars>
              <Stack gap={8}>
                {Object.entries(card.fields)
                  .filter(([k, v]) => !cardQ.trim() || `${k} ${v}`.toLowerCase().includes(cardQ.trim().toLowerCase()))
                  .map(([k, v]) => (
                    <div key={k} className="rounded-md border border-[var(--mantine-color-dark-5)] px-3 py-2">
                      <Text size="xs" c="dimmed">
                        {k}
                      </Text>
                      <Text size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                        {v}
                      </Text>
                    </div>
                  ))}
              </Stack>
            </ScrollArea.Autosize>
          </Stack>
        )}
      </Modal>
    </div>
  )
}
