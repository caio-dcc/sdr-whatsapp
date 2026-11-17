'use client'

import { Fragment, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { Group as PanelGroup, Panel, useDefaultLayout } from 'react-resizable-panels'
import { Handle, panelStorage } from '@/lib/panelStorage'
import { Rich } from '../Rich'
import { ActionIcon, Alert, Badge, Button, Card, Divider, Group, Input, Modal, ScrollArea, SegmentedControl, Stack, Switch, Text, TextInput, Textarea, Title, Tooltip } from '@mantine/core'
import { OptionPicker } from '@/components/OptionPicker'
import { notifications } from '@mantine/notifications'
import { IconDownload, IconScale, IconInfoCircle, IconPlus, IconReceipt2, IconRefresh, IconSend, IconShoppingCart, IconSparkles, IconTargetArrow, IconX, type IconProps } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { MANUAL_KINDS, MANUAL_TONES, type ManualKind, type ManualTone } from '@shared/types'
import { pickField } from '@shared/opening'
import { api } from '@/lib/api'
import { useAgents, useConversation, useDashboard, useMe } from '@/lib/queries'
import { useUi } from '@/lib/store'
import { ChatPanel } from '../dashboard/ChatPanel'
import { NavPill } from '../shell/NavPill'
import { Tile } from '../shell/Tile'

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

const KIND_ICON: Record<ManualKind, ComponentType<IconProps>> = { sdr: IconTargetArrow, cobranca: IconReceipt2, negociacao: IconScale, venda: IconShoppingCart }
const KIND_CAPTION: Record<ManualKind, string> = { sdr: 'SDR', cobranca: 'Cobrança', negociacao: 'Negociação', venda: 'Venda' }

/** Finalidade em blocos (mesma peça e pílula elástica da sidebar) */
function KindPicker({ value, onChange, disabled }: { value: ManualKind; onChange: (k: ManualKind) => void; disabled?: boolean }) {
  const wrap = useRef<HTMLDivElement>(null)
  return (
    <div ref={wrap} role="radiogroup" aria-label="Finalidade" className="relative grid grid-cols-4 gap-1 rounded-md border border-[var(--mantine-color-dark-5)] p-1">
      <NavPill wrap={wrap} activeKey={value} />
      {MANUAL_KINDS.map((k) => {
        const Icon = KIND_ICON[k.value]
        return (
          <Tile key={k.value} navKey={k.value} label={k.label} caption={KIND_CAPTION[k.value]} active={value === k.value} onClick={() => onChange(k.value)} disabled={disabled} tip="top">
            <Icon size={22} stroke={1.7} />
          </Tile>
        )
      })}
    </div>
  )
}

/** Prospecção manual: formulário que, ao iniciar, desliza para uma coluna (4/12) e abre o acompanhamento (8/12) */
export function ProspectView() {
  const { data: me } = useMe()
  const { data: agents = [] } = useAgents()
  const { data: instances = [] } = useDashboard((d) => d.instances)
  const select = useUi((s) => s.select)
  const [phone, setPhone] = useState('')
  const [name, setName] = useState('')
  const [agentId, setAgentId] = useState<string | null>(null)
  const [company, setCompany] = useState('')
  const [kind, setKind] = useState<ManualKind>('sdr')
  const [tone, setTone] = useState<ManualTone>('conversacional')
  const [instruction, setInstruction] = useState<string>(MANUAL_KINDS[0].instruction)
  const [opening, setOpening] = useState('')
  const [confirmId, setConfirmId] = useState(false)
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

  const live = leadId !== null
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
    if (agent && !card?.company) setCompany(agent.company)
  }, [agent?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // a conversa só existe depois que o contato sai: acompanha até aparecer e abre no chat
  const { data: track } = useQuery({
    queryKey: ['prospect-track', leadId, since],
    queryFn: () => api<{ status: string; conversationId: string | null; progress: { ts: number; level: string; text: string }[] }>(`/prospect/${leadId}?since=${since}`),
    enabled: live,
    refetchInterval: (q) => (q.state.data?.conversationId ? false : 600),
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
      setVars({ empresa: pickField(c.fields, 'empresa'), audiencia: pickField(c.fields, 'audiencia'), responsavel: pickField(c.fields, 'responsavel') })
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
  const reset = () => {
    setLeadId(null)
    select(null)
    setPhone('')
    setName('')
    setCard(null)
    setCardId('')
    setVars({ empresa: '', audiencia: '', responsavel: '' })
  }

  const lock = live
  // ao importar o card (ou iniciar) o formulário vira coluna e abre o painel ao lado
  const compact = live || card !== null
  const mainLayout = useDefaultLayout({ id: 'prospect-main', storage: panelStorage, panelIds: compact ? ['form', 'live'] : ['form'] })
  const cols = compact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'

  return (
    <div className="flex h-full overflow-hidden p-6">
      <Wrap compact={compact} layout={mainLayout} live={<LivePanel conversationId={conversationId} tone={tone} started={live} progress={track?.progress} />}>
        <Card data-tour="prospect-form" withBorder padding={compact ? 'md' : 'xl'} radius="md" className={compact ? 'scroll-thin h-full overflow-auto' : ''}>
          <Stack gap="sm">
            <Group justify="space-between" wrap="nowrap">
              <div>
                <Title order={compact ? 4 : 3}>Prospecção manual</Title>
                <Text size="xs" c="dimmed">
                  {live ? 'Contato em andamento. O tom ainda pode ser trocado.' : compact ? 'Card importado. Revise os campos e inicie.' : 'Dispare um contato avulso. Tudo é preenchido a partir do agente e pode ser editado.'}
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
                    Importar card do Bitrix <Text span size="xs" c="dimmed" fw={400}>(opcional)</Text> <Hint text="Opcional. Traz do Bitrix o telefone, o nome, a empresa e todas as informações preenchidas de um card (negócio ou lead). A IA as recebe e você pode citá-las na instrução com {{campo}}." />
                  </Text>
                </Group>
                <Group gap={6} wrap="nowrap" align="flex-end">
                  <SegmentedControl size="xs" value={cardEntity} onChange={(v) => setCardEntity(v as 'deal' | 'lead')} data={[{ value: 'deal', label: 'Negócio' }, { value: 'lead', label: 'Lead' }]} disabled={lock} />
                  <TextInput flex={1} size="xs" placeholder="Opcional · ID ou link do card (ex.: 1234)" value={cardId} onChange={(e) => {
                      // aceita o link do card colado (…/crm/deal/details/123/) e já escolhe Negócio/Lead
                      const m = /\/crm\/(deal|lead)\/details\/(\d+)/.exec(e.currentTarget.value)
                      if (m) setCardEntity(m[1] as 'deal' | 'lead')
                      setCardId(m ? m[2] : e.currentTarget.value.replace(/\D/g, ''))
                    }} disabled={lock} aria-label="ID do card" />
                  <Button size="xs" onClick={importCard} loading={importing} disabled={lock || !cardId}>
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
              <TextInput label={L('Número (WhatsApp)', 'Telefone do cliente com DDD. O contato sai pelo número do agente escolhido.')} placeholder="(41) 99999-0000" value={phone} onChange={(e) => setPhone(e.currentTarget.value)} required disabled={lock} />
              <TextInput label={L('Nome do cliente', 'Como a IA vai tratar o cliente. Opcional.')} placeholder="Opcional" value={name} onChange={(e) => setName(e.currentTarget.value)} disabled={lock} />
            </div>
            <div className={`grid items-start gap-4 ${cols}`}>
              <OptionPicker forceSelect label={L('Agente', 'Quem conduz a conversa: identidade, documentos de treinamento e número de envio vêm do agente.')} placeholder="Escolha o agente" data={agents.map((a) => { const n = agentNumbers(a.id); return { value: a.id, label: `${a.label} · ${n.total ? `${n.online}/${n.total} conectado${n.total === 1 ? '' : 's'}` : 'sem número'}`, disabled: n.total === 0 } })} value={agentId} onChange={setAgentId} required allowDeselect={false} disabled={lock} error={agentInfo && agentInfo.total > 0 && agentInfo.online === 0 ? 'Nenhum número deste agente está conectado agora: o contato espera na fila até um conectar.' : undefined} nothingFoundMessage="Nenhum agente criado" />
              <TextInput label={L('Empresa', 'Empresa citada nesta conversa. Vem do agente, mas você pode trocar só para este contato.')} placeholder="Vem do agente (editável)" value={company} onChange={(e) => setCompany(e.currentTarget.value)} disabled={lock} />
            </div>
            <div className={`grid items-start gap-4 ${cols}`}>
              <TextInput label={L('Advogado(a) responsável', 'Aparece depois do escritório na abertura padrão: “Sou advogada do escritório X (Dr. Fulano)”.')} placeholder="Ex.: Dr. Bruno Durão" value={vars.responsavel} onChange={(e) => { const v = e.currentTarget.value; setVars((p) => ({ ...p, responsavel: v })) }} disabled={lock} />
            </div>
            <div>
              <Text size="sm" fw={500} className="mb-[5px]">
                {L('Finalidade', 'Objetivo do contato. Ao trocar, a instrução abaixo é preenchida com um texto pronto.')}
              </Text>
              <KindPicker value={kind} onChange={pickKind} disabled={lock} />
            </div>
            <OptionPicker forceSelect label={L('Tom', 'Jeito de falar da IA. Vale para a conversa e para as orientações que você der durante ela.')} data={MANUAL_TONES.map((t) => ({ value: t.value, label: t.label }))} value={tone} onChange={(v) => v && setTone(v as ManualTone)} />
            <Textarea label={L('Instrução', 'O que a IA deve fazer neste contato. Use {{campo}} para citar informações do card importado.')} description="Pré-definida pela finalidade; edite à vontade. Use {{campo}} para citar dados do card." autosize minRows={compact ? 3 : 4} maxRows={10} value={instruction} onChange={(e) => setInstruction(e.currentTarget.value)} disabled={lock} />
            <Switch
              checked={confirmId}
              onChange={(e) => setConfirmId(e.currentTarget.checked)}
              disabled={lock}
              label={L('Confirmar identidade antes (Sim/Não)', 'A 1ª mensagem pergunta “Estou falando com [nome]? Responda Sim ou Não” (texto do agente, em Agentes → Mensagens). Só depois do “Sim” o agente entra no assunto. Desligado: a IA já abre direto no assunto.')}
            />
            <Textarea
              label={L('Como abrir a conversa (opcional)', 'Orientação para a IA sobre a 1ª mensagem (ex.: “apresente-se como especialista do caso e cite o prazo”). Isto NÃO é o texto enviado: a IA escreve a mensagem com as próprias palavras, no tom escolhido. O pedido de confirmação vem do texto configurado no agente.')}
              placeholder="Ex.: apresente-se como o advogado responsável e mencione a audiência"
              autosize
              minRows={2}
              maxRows={5}
              value={opening}
              onChange={(e) => setOpening(e.currentTarget.value)}
              disabled={lock || confirmId}
            />
            {!live && (
              <Group justify="flex-end">
                <Button leftSection={<IconSend size={16} />} onClick={start} loading={sending} disabled={!phone.trim() || !agentId}>
                  Iniciar prospecção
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
