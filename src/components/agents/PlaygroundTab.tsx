'use client'

import { useEffect, useRef, useState } from 'react'
import { ActionIcon, Alert, Badge, Button, Card, Code, CopyButton, Group, Modal, ScrollArea, SegmentedControl, Stack, Switch, Text, TextInput, Textarea, Tooltip } from '@mantine/core'
import { IconCopy, IconFileText, IconPlayerPlay, IconPlus, IconRefresh, IconSend, IconTool, IconTrash } from '@tabler/icons-react'
import { MANUAL_KINDS, MANUAL_TONES, type Agent, type ManualKind, type ManualTone, type PlaygroundResult, type PlaygroundScenario, type PlaygroundState } from '@shared/types'
import { OptionPicker } from '@/components/OptionPicker'
import { api } from '@/lib/api'

const EMPTY_STATE: PlaygroundState = { stage: 'engaged', closingSince: null, name: null, cpf: null, data: {} }
const kindInstruction = (k: ManualKind): string => MANUAL_KINDS.find((x) => x.value === k)!.instruction

interface Bubble {
  id: number
  who: 'lead' | 'agent' | 'equipe'
  text: string
  /** o que o servidor devolveu (só no último balão de cada resposta do agente) */
  meta?: PlaygroundResult
}

type Row = { k: string; v: string }
interface Preset {
  id: string
  label: string
  name: string
  kind: ManualKind
  tone: ManualTone
  instruction: string
  opening: string
  card: Row[]
}

/** exemplos prontos; o primeiro reproduz o caso que gerou “pendência de R$ 1,00” e “Você está falando com…?” */
const PRESETS: Preset[] = [
  {
    id: 'marketing',
    label: 'Cobrança com card de marketing (caso do R$ 1,00)',
    name: 'Chomps',
    kind: 'cobranca',
    tone: 'conversacional',
    instruction: kindInstruction('cobranca'),
    opening: '',
    card: [
      { k: 'Nome', v: 'LP da Marlene - Caio da Costa' },
      { k: 'Total', v: '1.00' },
      { k: '[+] INFORMAÇÕES EXTRAS', v: '• Status: Em qualificação (4 de 5 critérios de MQL)\n• Protocolo do Atendimento: XEHS8QPW' },
      { k: '[+] Estado', v: 'RJ - Rio de Janeiro' },
    ],
  },
  {
    id: 'divida',
    label: 'Cobrança com a dívida no card',
    name: 'Cabriel Souza',
    kind: 'cobranca',
    tone: 'cordial',
    instruction: kindInstruction('cobranca'),
    opening: '',
    card: [
      { k: 'Valor da dívida', v: '250,00' },
      { k: 'Vencimento da dívida', v: '10/11/2026' },
      { k: 'Total', v: '1.00' },
    ],
  },
  {
    id: 'cobra-total',
    label: 'Cobrança autorizando o {{Total}} na instrução',
    name: 'Ana Lima',
    kind: 'cobranca',
    tone: 'conversacional',
    instruction: 'Cobre o valor de R$ {{Total}} de forma amigável e ofereça regularizar hoje.',
    opening: '',
    card: [{ k: 'Total', v: '480.00' }],
  },
  {
    id: 'sdr',
    label: 'SDR de precatório (marcar reunião)',
    name: 'Marlene Santos',
    kind: 'sdr',
    tone: 'amigavel',
    instruction: kindInstruction('sdr'),
    opening: '',
    card: [
      { k: '[+] Estado', v: 'RJ - Rio de Janeiro' },
      { k: 'Relação com o precatório', v: 'Herdeira' },
    ],
  },
]

const VIA: Record<NonNullable<PlaygroundResult['via']>, string> = {
  confirmacao: 'Abertura: texto fixo de confirmação (Sim/Não), sem IA',
  padrao: 'Abertura: padrão em 2 mensagens, sem IA',
  'ia-prospeccao': 'Abertura: a IA escreveu seguindo a orientação/instrução',
  'ia-agente': 'Abertura: a IA deduziu a função pelo agente',
  'texto-agente': 'Abertura: texto “1ª mensagem” do agente',
}
const STAGE: Record<PlaygroundState['stage'], string> = { confirming: 'confirmando identidade', engaged: 'em conversa', closing: 'confirmando fechamento' }
const OUTCOME: Record<string, string> = { meeting: 'Reunião marcada', contract: 'Quer fechar contrato', payment: 'Link de pagamento enviado', declined: 'Recusou', opt_out: 'Pediu para parar', wrong_contact: 'Contato errado', no_response: 'Sem resposta', banned: 'Número indisponível', other: 'Outro' }

/** o que aconteceu por trás de uma resposta: ferramentas, desfecho, avisos do sistema, custo */
function Meta({ r }: { r: PlaygroundResult }) {
  return (
    <Stack gap={4} mt={6}>
      <Group gap={4}>
        {r.via && (
          <Badge size="xs" variant="light" color="gray">
            {VIA[r.via]}
          </Badge>
        )}
        {r.toolCalls.map((c, i) => (
          <Tooltip
            key={i}
            multiline
            w={420}
            withArrow
            label={
              <Stack gap={4}>
                <Text size="xs" fw={600}>
                  {c.name}({JSON.stringify(c.args)})
                </Text>
                <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
                  {c.result}
                </Text>
              </Stack>
            }
          >
            <Badge size="xs" variant="outline" color="grape" leftSection={<IconTool size={10} />} className="cursor-help">
              {c.name}
            </Badge>
          </Tooltip>
        ))}
        {r.outcome && (
          <Badge size="xs" color={r.outcome.outcome === 'success' ? 'teal' : 'red'}>
            {OUTCOME[r.outcome.kind] ?? r.outcome.kind}
          </Badge>
        )}
        {r.handoff && (
          <Badge size="xs" color="orange">
            Passa para humano
          </Badge>
        )}
      </Group>
      {r.outcome && (
        <Text size="xs" c="dimmed">
          Desfecho: {r.outcome.note}
        </Text>
      )}
      {r.handoff && (
        <Text size="xs" c="orange.4">
          Motivo: {r.handoff}
        </Text>
      )}
      {r.notes.map((n, i) => (
        <Text key={i} size="xs" c="yellow.4">
          ⚠ {n}
        </Text>
      ))}
      <Text size="xs" c="dimmed">
        {(r.ms / 1000).toFixed(1)} s{r.usage.input + r.usage.output ? ` · ${r.usage.input} tokens lidos, ${r.usage.output} escritos` : ''}
      </Text>
    </Stack>
  )
}

/**
 * Playground: conversa de teste com o agente, sem WhatsApp. Usa o MESMO código do envio real (abertura, prompt, ferramentas, revisor e
 * conferências), mas o cliente é fictício e nada é gravado: consulta paga, Bitrix e link de pagamento são simulados.
 */
export function PlaygroundTab({ agent }: { agent: Agent }) {
  const [name, setName] = useState('Chomps')
  const [kind, setKind] = useState<ManualKind>(/cobran/i.test(`${agent.label} ${agent.extra}`) ? 'cobranca' : 'sdr')
  const [tone, setTone] = useState<ManualTone>('conversacional')
  const [company, setCompany] = useState(agent.company)
  const [instruction, setInstruction] = useState(kindInstruction(kind))
  const [opening, setOpening] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [responsavel, setResponsavel] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [ovName, setOvName] = useState('')
  const [ovCompany, setOvCompany] = useState('')
  const [ovExtra, setOvExtra] = useState('')

  const [bubbles, setBubbles] = useState<Bubble[]>([])
  const [state, setState] = useState<PlaygroundState>(EMPTY_STATE)
  const [busy, setBusy] = useState<'opening' | 'reply' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [as, setAs] = useState<'lead' | 'equipe'>('lead')
  const [prompt, setPrompt] = useState<{ prompt: string; chars: number } | null>(null)
  const seq = useRef(0)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => end.current?.scrollIntoView({ block: 'end' }), [bubbles, busy])

  const scenario = (): PlaygroundScenario => ({
    name,
    kind,
    tone,
    company,
    instruction,
    opening,
    confirm,
    vars: { empresa: '', audiencia: '', responsavel },
    card: Object.fromEntries(rows.filter((r) => r.k.trim() && r.v.trim()).map((r) => [r.k.trim(), r.v])),
    ...(ovName.trim() ? { agentName: ovName.trim() } : {}),
    ...(ovCompany.trim() ? { agentCompany: ovCompany.trim() } : {}),
    ...(ovExtra.trim() ? { agentExtra: ovExtra } : {}),
  })
  const history = (list: Bubble[]) => list.filter((b) => b.who !== 'equipe').map((b) => ({ who: b.who as 'lead' | 'agent', text: b.text }))
  const post = <T,>(path: string, body: object) => api<T>(`/agents/${agent.id}/playground/${path}`, { body })

  const pushAgent = (r: PlaygroundResult, base: Bubble[]) => {
    const made = (r.messages.length ? r.messages : ['']).map((text, i, all) => ({ id: ++seq.current, who: 'agent' as const, text, meta: i === all.length - 1 ? r : undefined }))
    // sem texto (recusa, transferência, encerramento): só mostra o que o sistema faria
    setBubbles([...base, ...made.filter((m) => m.text || m.meta)])
    setState(r.state)
  }

  const run = async (kindOfCall: 'opening' | 'reply', fn: () => Promise<void>) => {
    setBusy(kindOfCall)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const open = () =>
    run('opening', async () => {
      const r = await post<PlaygroundResult>('opening', { scenario: scenario() })
      pushAgent(r, [])
    })

  const send = () => {
    const text = draft.trim()
    if (!text || busy) return
    setDraft('')
    const next: Bubble[] = [...bubbles, { id: ++seq.current, who: as, text }]
    setBubbles(next)
    void run('reply', async () => {
      const r = await post<PlaygroundResult>('reply', { scenario: scenario(), history: history(next), state, ...(as === 'equipe' ? { instruction: text } : {}) })
      pushAgent(r, next)
    })
  }

  const reset = () => {
    setBubbles([])
    setState(EMPTY_STATE)
    setError(null)
  }

  const showPrompt = () =>
    run('reply', async () => {
      setPrompt(await post<{ prompt: string; chars: number }>('prompt', { scenario: scenario(), history: history(bubbles), state }))
    })

  const load = (id: string | null) => {
    const p = PRESETS.find((x) => x.id === id)
    if (!p) return
    setName(p.name)
    setKind(p.kind)
    setTone(p.tone)
    setInstruction(p.instruction)
    setOpening(p.opening)
    setRows(p.card)
    setConfirm(false)
    reset()
  }

  const pickKind = (k: ManualKind) => {
    setKind(k)
    setInstruction(kindInstruction(k))
    if (k === 'sdr') setConfirm(false)
  }
  const setRow = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, n) => (n === i ? { ...x, ...patch } : x)))
  const captured = [state.cpf ? `CPF anotado (…${state.cpf.slice(-2)})` : null, ...Object.keys(state.data).map((k) => `${k} anotado`)].filter(Boolean)

  return (
    <div className="grid h-[calc(100dvh-250px)] min-h-[560px] gap-3 lg:grid-cols-[380px_minmax(0,1fr)]">
      {/* ---------- cenário ---------- */}
      <Card withBorder padding="sm" radius="md" className="scroll-thin min-h-0 overflow-auto">
        <Stack gap="sm">
          <div>
            <Text fw={600}>Cliente e prospecção de teste</Text>
            <Text size="xs" c="dimmed">
              Os mesmos campos da Prospecção manual. Nada é enviado a ninguém nem gravado.
            </Text>
          </div>
          <OptionPicker forceSelect size="xs" label="Carregar exemplo" placeholder="Escolha um exemplo pronto" data={PRESETS.map((p) => ({ value: p.id, label: p.label }))} value={null} onChange={load} />
          <TextInput label="Nome do cliente" value={name} onChange={(e) => setName(e.currentTarget.value)} />
          <OptionPicker label="Finalidade" data={MANUAL_KINDS.map((k) => ({ value: k.value, label: k.label.replace(' (prospecção)', '') }))} value={kind} onChange={(v) => v && pickKind(v as ManualKind)} />
          <OptionPicker forceSelect label="Tom" data={MANUAL_TONES.map((t) => ({ value: t.value, label: t.label }))} value={tone} onChange={(v) => v && setTone(v as ManualTone)} />
          <TextInput label="Empresa" description="Vazio = a do agente." value={company} onChange={(e) => setCompany(e.currentTarget.value)} />
          <Textarea label="Instrução" description="Escreva {{Campo}} para citar (e autorizar) um valor do card." autosize minRows={3} maxRows={8} value={instruction} onChange={(e) => setInstruction(e.currentTarget.value)} />
          <Textarea label="Como abrir a conversa (opcional)" description="Orientação para a IA; nunca é enviada literalmente." autosize minRows={2} maxRows={5} value={opening} onChange={(e) => setOpening(e.currentTarget.value)} />
          <Switch label="Confirmar identidade antes (Sim/Não)" checked={confirm} onChange={(e) => setConfirm(e.currentTarget.checked)} disabled={kind === 'sdr'} />
          <TextInput label="Advogado(a) responsável" description="Usado na abertura padrão." value={responsavel} onChange={(e) => setResponsavel(e.currentTarget.value)} />

          <div>
            <Group justify="space-between" mb={4}>
              <Text size="sm" fw={500}>
                Card do Bitrix
              </Text>
              <Button size="compact-xs" variant="light" leftSection={<IconPlus size={12} />} onClick={() => setRows((r) => [...r, { k: '', v: '' }])}>
                Campo
              </Button>
            </Group>
            <Text size="xs" c="dimmed" mb={6}>
              Na cobrança só campos de débito/pendência valem como dívida; “Total” e “Protocolo” são do CRM.
            </Text>
            <Stack gap={6}>
              {rows.map((r, i) => (
                <Group key={i} gap={4} wrap="nowrap" align="flex-start">
                  <TextInput size="xs" w={120} placeholder="Campo" value={r.k} onChange={(e) => setRow(i, { k: e.currentTarget.value })} aria-label="Nome do campo" />
                  <Textarea size="xs" flex={1} autosize minRows={1} maxRows={4} placeholder="Valor" value={r.v} onChange={(e) => setRow(i, { v: e.currentTarget.value })} aria-label="Valor do campo" />
                  <ActionIcon variant="subtle" color="red" onClick={() => setRows((x) => x.filter((_, n) => n !== i))} aria-label="Remover campo">
                    <IconTrash size={14} />
                  </ActionIcon>
                </Group>
              ))}
              {!rows.length && (
                <Text size="xs" c="dimmed">
                  Sem card: o agente só conhece o nome do cliente.
                </Text>
              )}
            </Stack>
          </div>

          <div>
            <Text size="sm" fw={500}>
              Ajustes do agente só neste teste
            </Text>
            <Text size="xs" c="dimmed" mb={6}>
              Teste uma mudança antes de salvar no agente. Vazio = vale o agente como está.
            </Text>
            <Stack gap={6}>
              <TextInput size="xs" placeholder={`Nome (agente: ${agent.name})`} value={ovName} onChange={(e) => setOvName(e.currentTarget.value)} />
              <TextInput size="xs" placeholder={`Empresa (agente: ${agent.company || '—'})`} value={ovCompany} onChange={(e) => setOvCompany(e.currentTarget.value)} />
              <Textarea size="xs" autosize minRows={2} maxRows={6} placeholder="Instruções extras (substituem as do agente neste teste)" value={ovExtra} onChange={(e) => setOvExtra(e.currentTarget.value)} />
            </Stack>
          </div>
        </Stack>
      </Card>

      {/* ---------- conversa ---------- */}
      <Card withBorder padding={0} radius="md" className="flex min-h-0 flex-col overflow-hidden">
        <Group justify="space-between" wrap="nowrap" className="flex-none border-b border-[var(--mantine-color-dark-5)] px-3 py-2">
          <div className="min-w-0">
            <Text fw={600} size="sm" truncate>
              Conversando com {agent.name}
              {company || agent.company ? ` · ${company || agent.company}` : ''}
            </Text>
            <Text size="xs" c="dimmed" truncate>
              Etapa: {STAGE[state.stage]}
              {captured.length ? ` · ${captured.join(' · ')}` : ''}
            </Text>
          </div>
          <Group gap={6} wrap="nowrap" className="flex-none">
            <Button size="compact-sm" leftSection={<IconPlayerPlay size={14} />} onClick={open} loading={busy === 'opening'} disabled={!!busy}>
              Gerar abertura
            </Button>
            <Tooltip label="Prompt de sistema que a IA recebe agora">
              <Button size="compact-sm" variant="light" color="gray" leftSection={<IconFileText size={14} />} onClick={showPrompt} disabled={!!busy}>
                Ver prompt
              </Button>
            </Tooltip>
            <Tooltip label="Limpar a conversa">
              <ActionIcon variant="subtle" color="gray" onClick={reset} disabled={!!busy} aria-label="Reiniciar conversa">
                <IconRefresh size={16} />
              </ActionIcon>
            </Tooltip>
          </Group>
        </Group>

        <div className="scroll-thin min-h-0 flex-1 overflow-auto px-3 py-3">
          <Stack gap="sm">
            {!bubbles.length && !busy && (
              <Text size="sm" c="dimmed" ta="center" mt="xl">
                Clique em <b>Gerar abertura</b> para ver a 1ª mensagem exatamente como sairia no WhatsApp, ou escreva como o cliente abaixo. Para reproduzir o caso do “R$ 1,00”, carregue o 1º exemplo.
              </Text>
            )}
            {bubbles.map((b) =>
              b.who === 'equipe' ? (
                <Text key={b.id} size="xs" c="dimmed" ta="center" className="rounded-md border border-dashed border-[var(--mantine-color-dark-4)] px-3 py-1">
                  Orientação da equipe à IA: {b.text}
                </Text>
              ) : (
                <div key={b.id} className={b.who === 'agent' ? 'ml-auto max-w-[82%]' : 'mr-auto max-w-[82%]'}>
                  {b.text && (
                    <div className={`whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-sm ${b.who === 'agent' ? 'bg-[var(--mantine-color-teal-9)]' : 'bg-[var(--mantine-color-dark-5)]'}`}>
                      <Text size="xs" c={b.who === 'agent' ? 'teal.2' : 'dimmed'} fw={600} mb={2}>
                        {b.who === 'agent' ? `${agent.name} (IA)` : name || 'Cliente'}
                      </Text>
                      {b.text}
                    </div>
                  )}
                  {b.meta && <Meta r={b.meta} />}
                </div>
              ),
            )}
            {busy && (
              <Text size="xs" c="dimmed" className="ml-auto">
                {busy === 'opening' ? `${agent.name} está escrevendo a abertura…` : `${agent.name} está pensando…`}
              </Text>
            )}
            {error && (
              <Alert color="red" variant="light">
                {error}
              </Alert>
            )}
            <div ref={end} />
          </Stack>
        </div>

        <div className="flex-none border-t border-[var(--mantine-color-dark-5)] p-3">
          <Group gap={8} align="flex-end" wrap="nowrap">
            <Stack gap={4} flex={1} miw={0}>
              <SegmentedControl size="xs" value={as} onChange={(v) => setAs(v as 'lead' | 'equipe')} data={[{ value: 'lead', label: 'Falar como o cliente' }, { value: 'equipe', label: 'Orientar a IA (equipe)' }]} />
              <Textarea
                autosize
                minRows={1}
                maxRows={4}
                value={draft}
                onChange={(e) => setDraft(e.currentTarget.value)}
                placeholder={as === 'lead' ? 'Escreva a resposta do cliente…' : 'Ex.: avise que o desconto vale até sexta (a IA escreve com as próprias palavras)'}
                disabled={!!busy}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    send()
                  }
                }}
              />
            </Stack>
            <ActionIcon size={40} onClick={send} loading={busy === 'reply'} disabled={!draft.trim() || !!busy} aria-label="Enviar">
              <IconSend size={18} />
            </ActionIcon>
          </Group>
        </div>
      </Card>

      <Modal opened={!!prompt} onClose={() => setPrompt(null)} title={`Prompt de sistema (${prompt?.chars.toLocaleString('pt-BR')} caracteres)`} size="xl" scrollAreaComponent={ScrollArea.Autosize}>
        <Group justify="flex-end" mb="xs">
          <CopyButton value={prompt?.prompt ?? ''}>
            {({ copied, copy }) => (
              <Button size="compact-sm" variant="light" leftSection={<IconCopy size={14} />} onClick={copy}>
                {copied ? 'Copiado' : 'Copiar'}
              </Button>
            )}
          </CopyButton>
        </Group>
        <Code block style={{ whiteSpace: 'pre-wrap' }}>
          {prompt?.prompt}
        </Code>
      </Modal>
    </div>
  )
}
