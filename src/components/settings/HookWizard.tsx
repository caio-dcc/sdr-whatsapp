'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { Alert, Badge, Button, Checkbox, Group, Input, Modal, ScrollArea, SegmentedControl, Stack, Stepper, Switch, Text, TextInput, Textarea, Timeline, UnstyledButton } from '@mantine/core'
import { OptionPicker } from '@/components/OptionPicker'
import { IconCalendarEvent, IconChartBar, IconCheck, IconMessages, IconRobot, IconSearch, IconTargetArrow, IconUserCheck } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { MANUAL_KINDS, MANUAL_TONES, type BitrixCardField, type BitrixPipeline, type CardField, type HookPlaybook, type LeadHook, type ManualKind, type ManualTone } from '@shared/types'
import { Loading } from '@/components/Loading'
import { api } from '@/lib/api'
import { useCollaborators } from '@/lib/queries'

type Kind = 'deal' | 'lead'
export type WizardResult = Pick<LeadHook, 'prospectStageId' | 'cardFields' | 'enabled' | 'instanceIds' | 'playbook'>

const RECOMMENDED = ['TITLE', 'OPPORTUNITY', 'COMMENTS', 'COMPANY_TITLE', 'SOURCE_ID', 'contact:EMAIL']

/** escolhe um item numa lista (cartão clicável) */
function Choice({ active, onClick, title, hint, badge }: { active: boolean; onClick: () => void; title: string; hint?: string; badge?: string }) {
  return (
    <UnstyledButton
      onClick={onClick}
      className="row-item w-full rounded-md border px-3 py-2 text-left"
      style={{ borderColor: active ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-dark-4)', background: active ? 'color-mix(in srgb, var(--mantine-primary-color-filled) 16%, transparent)' : undefined }}
      aria-pressed={active}
    >
      <Group justify="space-between" wrap="nowrap" gap={6}>
        <div className="min-w-0">
          <Text size="sm" fw={600} truncate>
            {title}
          </Text>
          {hint && (
            <Text size="xs" c="dimmed" truncate>
              {hint}
            </Text>
          )}
        </div>
        <Group gap={6} wrap="nowrap" className="flex-none">
          {badge && (
            <Badge size="xs" variant="light" color="gray">
              {badge}
            </Badge>
          )}
          {active && <IconCheck size={16} />}
        </Group>
      </Group>
    </UnstyledButton>
  )
}

/**
 * Assistente do webhook: Funil → Etapa → Informações do card para a IA → Prospecção automática.
 * Ao concluir devolve os dados escolhidos; quem chama salva.
 */
export function HookWizard({
  opened,
  onClose,
  hook,
  deals,
  leads,
  loading,
  syncCalendar,
  renderNumbers,
  onApply,
}: {
  opened: boolean
  onClose: () => void
  hook: Pick<LeadHook, 'name' | 'prospectStageId' | 'cardFields' | 'enabled' | 'instanceIds' | 'playbook'>
  deals?: BitrixPipeline[]
  leads?: BitrixPipeline[]
  loading: boolean
  syncCalendar: boolean
  renderNumbers: (value: string[], onChange: (v: string[]) => void) => ReactNode
  onApply: (r: WizardResult) => Promise<void>
}) {
  const funnels = useMemo(() => [...(deals ?? []).map((p) => ({ kind: 'deal' as Kind, p })), ...(leads ?? []).map((p) => ({ kind: 'lead' as Kind, p }))].filter((f) => f.p.stages.length), [deals, leads])

  // estado inicial a partir do que já está no webhook ("deal:C2:NEW" → funil C2, etapa C2:NEW)
  const initial = useMemo(() => {
    const m = /^(deal|lead):(.*)$/.exec(hook.prospectStageId)
    const kind = (m?.[1] as Kind | undefined) ?? 'deal'
    const stage = m ? m[2] : hook.prospectStageId
    const f = funnels.find((x) => x.kind === kind && x.p.stages.some((s) => s.id === stage))
    return { funnelKey: f ? `${f.kind}:${f.p.id}` : null, stage: f ? stage : null }
  }, [hook.prospectStageId, funnels])

  const [active, setActive] = useState(0)
  const [funnelKey, setFunnelKey] = useState<string | null>(initial.funnelKey)
  const [stage, setStage] = useState<string | null>(initial.stage)
  const [fields, setFields] = useState<CardField[]>(hook.cardFields)
  const [enabled, setEnabled] = useState(hook.enabled)
  const [numbers, setNumbers] = useState<string[]>(hook.instanceIds)
  const [goal, setGoal] = useState<ManualKind>(hook.playbook?.kind ?? 'sdr')
  const [tone, setTone] = useState<ManualTone>(hook.playbook?.tone ?? 'conversacional')
  const [instruction, setInstruction] = useState(hook.playbook?.instruction ?? MANUAL_KINDS[0].instruction)
  const [opening, setOpening] = useState(hook.playbook?.opening ?? '')
  const [q, setQ] = useState('')
  const [saving, setSaving] = useState(false)

  const funnel = funnels.find((f) => `${f.kind}:${f.p.id}` === funnelKey)
  const kind: Kind = funnel?.kind ?? 'deal'
  const stageName = funnel?.p.stages.find((s) => s.id === stage)?.name
  const fieldsQ = useQuery({ queryKey: ['bx-fields', kind], queryFn: () => api<BitrixCardField[]>(`/bitrix/fields?entity=${kind}`), enabled: opened && active >= 2 && !!funnel, retry: false, staleTime: 5 * 60_000 })
  const { data: people = [] } = useCollaborators(opened && active === 3)
  const sellers = people.filter((p) => p.isSeller && p.active)

  const term = q.trim().toLowerCase()
  const list = (fieldsQ.data ?? []).filter((f) => !term || f.label.toLowerCase().includes(term) || f.code.toLowerCase().includes(term))
  const picked = new Set(fields.map((f) => f.code))
  const toggle = (f: BitrixCardField) => setFields((l) => (l.some((x) => x.code === f.code) ? l.filter((x) => x.code !== f.code) : [...l, { code: f.code, label: f.label, source: f.source }]))
  const recommended = () => setFields((l) => [...l, ...(fieldsQ.data ?? []).filter((f) => RECOMMENDED.includes(f.code) && !l.some((x) => x.code === f.code)).map((f) => ({ code: f.code, label: f.label, source: f.source }))])

  const pickFunnel = (key: string) => {
    if (key !== funnelKey) {
      setFunnelKey(key)
      setStage(null)
      setFields([]) // cada tipo de item (negócio/lead) tem campos diferentes
    }
  }
  const canNext = active === 0 ? !!funnel : active === 1 ? !!stage : true
  const finish = async () => {
    if (!funnel || !stage) return
    setSaving(true)
    try {
      const playbook: HookPlaybook = { kind: goal, tone, instruction: instruction.trim(), ...(opening.trim() ? { opening: opening.trim() } : {}) }
      await onApply({ prospectStageId: `${funnel.kind}:${stage}`, cardFields: fields, enabled, instanceIds: numbers, playbook })
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal opened={opened} onClose={onClose} title={`Funil, etapa e informações — ${hook.name}`} size="xl" centered closeOnClickOutside={false}>
      <Stepper active={active} onStepClick={(i) => i <= active && setActive(i)} size="sm" allowNextStepsSelect={false}>
        <Stepper.Step label="Funil" description="De onde vêm os leads">
          <Stack gap={6} mt="md">
            <Text size="sm" c="dimmed">
              Escolha o funil do Bitrix em que o webhook vai observar os cards.
            </Text>
            {loading && <Loading size="sm" />}
            {!loading && !funnels.length && <Alert color="orange">Nenhum funil encontrado. Salve a conexão com o Bitrix24 e confira as permissões do webhook de entrada (CRM).</Alert>}
            <ScrollArea.Autosize mah={340} type="auto" offsetScrollbars>
              <Stack gap={6}>
                {funnels.map((f) => (
                  <Choice key={`${f.kind}:${f.p.id}`} active={funnelKey === `${f.kind}:${f.p.id}`} onClick={() => pickFunnel(`${f.kind}:${f.p.id}`)} title={f.p.name} hint={`${f.p.stages.length} etapa(s)`} badge={f.kind === 'deal' ? 'Negócios' : 'Leads'} />
                ))}
              </Stack>
            </ScrollArea.Autosize>
          </Stack>
        </Stepper.Step>

        <Stepper.Step label="Etapa" description="O que dispara o contato">
          <Stack gap={6} mt="md">
            <Text size="sm" c="dimmed">
              O webhook só aciona a IA quando o card cai nesta etapa de <b>{funnel?.p.name}</b> (ex.: mover para “Prospectar”). Em qualquer outra etapa o evento é ignorado.
            </Text>
            <ScrollArea.Autosize mah={340} type="auto" offsetScrollbars>
              <Stack gap={6}>
                {(funnel?.p.stages ?? []).map((s, i) => (
                  <Choice key={s.id} active={stage === s.id} onClick={() => setStage(s.id)} title={`${i + 1}. ${s.name}`} hint={s.id} />
                ))}
              </Stack>
            </ScrollArea.Autosize>
          </Stack>
        </Stepper.Step>

        <Stepper.Step label="Informações do card" description="O que a IA recebe">
          <Stack gap="xs" mt="md">
            <Text size="sm" c="dimmed">
              Marque as informações do card {kind === 'deal' ? '(e do contato)' : ''} que a IA precisa para prospectar. Elas chegam junto com o lead e aparecem na configuração do agente como <b>{'{{campo}}'}</b>, para usar nas instruções.
            </Text>
            <Group gap="xs" wrap="nowrap">
              <TextInput flex={1} size="xs" placeholder="Buscar campo" leftSection={<IconSearch size={14} />} value={q} onChange={(e) => setQ(e.currentTarget.value)} />
              <Button size="compact-sm" variant="light" onClick={recommended} disabled={!fieldsQ.data}>
                Marcar recomendadas
              </Button>
              <Button size="compact-sm" variant="subtle" color="gray" onClick={() => setFields([])} disabled={!fields.length}>
                Limpar
              </Button>
            </Group>
            {fieldsQ.isLoading && <Loading size="sm" label="Lendo os campos do Bitrix…" />}
            {fieldsQ.isError && <Alert color="orange">Não foi possível ler os campos do Bitrix: {(fieldsQ.error as Error).message}. Você pode seguir sem escolher informações.</Alert>}
            {fieldsQ.data && (
              <ScrollArea.Autosize mah={300} type="auto" offsetScrollbars>
                <Stack gap={4}>
                  {list.map((f) => (
                    <Checkbox key={f.code} size="xs" checked={picked.has(f.code)} onChange={() => toggle(f)} label={f.label} description={`${f.code.replace(/^contact:/, '')}${f.custom ? ' · personalizado' : ''}`} />
                  ))}
                  {!list.length && (
                    <Text size="sm" c="dimmed">
                      Nenhum campo encontrado.
                    </Text>
                  )}
                </Stack>
              </ScrollArea.Autosize>
            )}
            <Text size="xs" c="dimmed">
              {fields.length ? `${fields.length} selecionada(s): ${fields.map((f) => f.label).join(', ')}` : 'Nenhuma selecionada: a IA recebe só o nome, o telefone e o título do card.'}
            </Text>
          </Stack>
        </Stepper.Step>

        <Stepper.Step label="Prospecção automática" description="O fluxo completo">
          <Stack gap="sm" mt="md">
            <Timeline active={5} bulletSize={26} lineWidth={2}>
              <Timeline.Item bullet={<IconTargetArrow size={14} />} title="Card entra na etapa">
                <Text size="xs" c="dimmed">
                  {funnel?.p.name} — {stageName}. O Bitrix avisa o webhook e o sistema lê o telefone e as {fields.length} informação(ões) escolhida(s).
                </Text>
              </Timeline.Item>
              <Timeline.Item bullet={<IconMessages size={14} />} title="Prospecção pelo WhatsApp">
                <Text size="xs" c="dimmed">
                  Um dos números abaixo confirma a identidade do cliente e a IA do agente daquele número conduz a conversa, contra-argumentando as objeções.
                </Text>
              </Timeline.Item>
              <Timeline.Item bullet={<IconCalendarEvent size={14} />} title="Reunião no calendário">
                <Text size="xs" c="dimmed">
                  Se o cliente topar, a IA oferece horários livres e cadastra a reunião no calendário{syncCalendar ? ', também no Bitrix do vendedor' : ' (a sincronização com o Bitrix está desligada)'}.
                </Text>
              </Timeline.Item>
              <Timeline.Item bullet={<IconRobot size={14} />} title="Triagem da IA">
                <Text size="xs" c="dimmed">
                  A cada resposta a IA avalia se o lead agendou, quer fechar ou não quis, e mostra as barras de tom de voz, boa recepção, temperatura, demora para responder e compreensão.
                </Text>
              </Timeline.Item>
              <Timeline.Item bullet={<IconUserCheck size={14} />} title="Entrega ao vendedor">
                <Text size="xs" c="dimmed">
                  Reunião ou contrato: o card qualificado é criado no funil de destino e o vendedor é avisado. Recusa: a conversa é encerrada e vai para o relatório.
                </Text>
              </Timeline.Item>
              <Timeline.Item bullet={<IconChartBar size={14} />} title="Resultado no painel">
                <Text size="xs" c="dimmed">
                  Conclusão e fracasso por número, abordagem e contra-argumentação aparecem em Calendário → Desempenho.
                </Text>
              </Timeline.Item>
            </Timeline>

            <Stack gap="xs" className="rounded-md border border-[var(--mantine-color-dark-4)] p-3">
              <Text size="sm" fw={600}>
                Objetivo da IA nestes leads
              </Text>
              <Text size="xs" c="dimmed">
                Vale para todo lead que cair nesta etapa, como na Prospecção manual: define a meta da conversa e as ferramentas que a IA usa (marcar reunião com advogado, gerar link de pagamento, criar card, avisar a equipe).
              </Text>
              <Group grow align="flex-start">
                <Input.Wrapper label="Finalidade">
                  <SegmentedControl
                    fullWidth
                    data={MANUAL_KINDS.map((k) => ({ value: k.value, label: k.label }))}
                    value={goal}
                    onChange={(v) => {
                      setGoal(v as ManualKind)
                      setInstruction(MANUAL_KINDS.find((k) => k.value === v)!.instruction)
                    }}
                  />
                </Input.Wrapper>
                <OptionPicker forceSelect label="Tom" data={MANUAL_TONES.map((t) => ({ value: t.value, label: t.label }))} value={tone} onChange={(v) => v && setTone(v as ManualTone)} />
              </Group>
              <Textarea label="Instrução" description="Ordem para a IA (ela nunca a repete ao cliente). Use {{campo}} para citar informações do card." autosize minRows={2} maxRows={6} value={instruction} onChange={(e) => setInstruction(e.currentTarget.value)} />
              <Textarea label="Como abrir a conversa (opcional)" description="Orientação para a 1ª mensagem; a IA escreve o texto, com palavras diferentes a cada lead." autosize minRows={1} maxRows={4} value={opening} onChange={(e) => setOpening(e.currentTarget.value)} />
            </Stack>

            {renderNumbers(numbers, setNumbers)}
            {!sellers.length && (
              <Alert color="orange" p="xs">
                Nenhum vendedor cadastrado em Permissões: a IA não consegue agendar reuniões e passará o lead a um atendente.
              </Alert>
            )}
            <Switch checked={enabled} onChange={(e) => setEnabled(e.currentTarget.checked)} label="Prospecção automática ativa neste webhook" description="Desligado, o webhook ignora os eventos do Bitrix." />
          </Stack>
        </Stepper.Step>
      </Stepper>

      <Group justify="space-between" mt="lg">
        <Button variant="default" onClick={() => (active === 0 ? onClose() : setActive(active - 1))}>
          {active === 0 ? 'Cancelar' : 'Voltar'}
        </Button>
        {active < 3 ? (
          <Button onClick={() => setActive(active + 1)} disabled={!canNext}>
            Avançar
          </Button>
        ) : (
          <Button onClick={finish} loading={saving} disabled={!funnel || !stage}>
            Concluir e salvar
          </Button>
        )}
      </Group>
    </Modal>
  )
}
