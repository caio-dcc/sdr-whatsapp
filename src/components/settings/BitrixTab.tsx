'use client'

import { useEffect, useMemo, useState } from 'react'
import { ActionIcon, Alert, Badge, Button, Card, CopyButton, Group, MultiSelect, NumberInput, SegmentedControl, Stack, Switch, Table, Text, TextInput } from '@mantine/core'
import { OptionPicker } from '@/components/OptionPicker'
import { IconAdjustments, IconAlertTriangle, IconCircleCheck, IconCircleX, IconCheck, IconCopy, IconPlugConnected, IconPlus, IconRefresh, IconTrash } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { BitrixDestination, BitrixPipeline, BitrixSettings, BitrixUser, HookTestResult, LeadHook, ReadinessCheck } from '@shared/types'
import { api } from '@/lib/api'
import { Loading } from '@/components/Loading'
import { phoneFmt } from '@/lib/format'
import { qk, useAgents, useDashboard } from '@/lib/queries'
import { HookWizard, type WizardResult } from './HookWizard'
import { Section, fail, ok } from './shared'

const REST_OK = /\/rest\/\d+\/\w+/
const absUrl = (u: string) => (u.startsWith('http') || typeof window === 'undefined' ? u : `${window.location.origin}${u}`)

/** escolhe o funil (ou "Lead") e a etapa onde o card qualificado é criado */
function DestinationPicker({ value, onChange, deals, leads, loading, error }: { value: BitrixDestination; onChange: (v: BitrixDestination) => void; deals?: BitrixPipeline[]; leads?: BitrixPipeline[]; loading: boolean; error?: string }) {
  const list = value.entity === 'deal' ? deals : leads
  const pipeline = list?.find((p) => p.id === value.categoryId) ?? list?.[0]
  return (
    <Stack gap="xs">
      <SegmentedControl
        value={value.entity}
        onChange={(v) => onChange({ ...value, entity: v as 'deal' | 'lead', categoryId: '0', stageId: '' })}
        data={[
          { value: 'deal', label: 'Negócio (funil de vendas)' },
          { value: 'lead', label: 'Lead' },
        ]}
      />
      {loading && <Loading size="sm" />}
      {error && <Alert color="orange">{error}</Alert>}
      {list && (
        <Group grow align="flex-start">
          {value.entity === 'deal' && <OptionPicker label="Funil (pipeline)" data={list.map((p) => ({ value: p.id, label: p.name }))} value={pipeline?.id ?? null} onChange={(v) => onChange({ ...value, categoryId: v ?? '0', stageId: '' })} allowDeselect={false} searchable />}
          <OptionPicker label="Etapa de entrada" data={(pipeline?.stages ?? []).map((st) => ({ value: st.id, label: st.name }))} value={value.stageId || null} onChange={(v) => onChange({ ...value, stageId: v ?? '' })} placeholder="Primeira etapa do funil" clearable searchable />
        </Group>
      )}
      <TextInput label="Origem (SOURCE_ID)" description="Ex.: WEB, WHATSAPP, CALL…" value={value.sourceId} onChange={(e) => onChange({ ...value, sourceId: e.currentTarget.value })} w={220} />
    </Stack>
  )
}

/** números (conexões) que atendem este webhook/funil/etapa: o agente é o de cada número */
function NumbersPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const { data: instances = [] } = useDashboard((d) => d.instances)
  const { data: agents = [] } = useAgents()
  const agentLabel = (id: string | null) => agents.find((a) => a.id === id)?.label
  const data = instances.map((i) => ({ value: i.id, label: `${i.label}${i.phone ? ` · ${phoneFmt(i.phone)}` : ''} — ${agentLabel(i.agentId) ?? 'sem agente'}` }))
  const picked = instances.filter((i) => value.includes(i.id))
  const noAgent = picked.filter((i) => !i.agent.enabled)
  const offline = picked.filter((i) => i.status !== 'open')
  return (
    <Stack gap={6}>
      <MultiSelect
        label="Números que atendem este funil e etapa"
        description="Quando o card cai na etapa de disparo, o lead é atendido por um destes números, com o agente de cada um (configurado em Conexões de WhatsApp). Cada lead vai para o número com menos envios no dia. Vazio = qualquer número com agente ligado. Para restringir a um agente numa requisição, use ?agent=NomeOuID na URL."
        data={data}
        value={value.filter((id) => instances.some((i) => i.id === id))}
        onChange={onChange}
        placeholder={value.length ? undefined : 'Qualquer número com agente ligado'}
        nothingFoundMessage="Nenhum número cadastrado"
        searchable
        clearable
        hidePickedOptions
      />
      {noAgent.length > 0 && (
        <Alert color="orange" p="xs">
          {noAgent.map((i) => i.label).join(', ')}: sem agente (ou com o agente desligado) — esse número não atende leads. Escolha o agente no card da conexão.
        </Alert>
      )}
      {!noAgent.length && offline.length > 0 && (
        <Text size="xs" c="dimmed">
          Desconectado agora: {offline.map((i) => i.label).join(', ')}. Os leads usam os números conectados; se nenhum estiver, esperam na fila.
        </Text>
      )}
    </Stack>
  )
}

/** o que falta para a prospecção AUTOMÁTICA funcionar quando o card cai na etapa do Bitrix */
function ReadinessPanel() {
  const q = useQuery({ queryKey: ['readiness'], queryFn: () => api<ReadinessCheck[]>('/readiness'), refetchInterval: 20_000, staleTime: 5000 })
  const checks = q.data ?? []
  const bad = checks.filter((c) => c.level === 'error').length
  const warn = checks.filter((c) => c.level === 'warn').length
  return (
    <Section tour="bx-ready" title="Prontidão da prospecção automática" desc="O que precisa estar pronto para a IA prospectar sozinha quando um card cair na etapa do Bitrix. Atualiza a cada 20 s.">
      {q.isLoading && <Loading size="sm" />}
      {q.isError && <Alert color="red">{(q.error as Error).message}</Alert>}
      {checks.length > 0 && (
        <>
          <Badge size="lg" color={bad ? 'red' : warn ? 'yellow' : 'brand'} variant="light">
            {bad ? `${bad} item(ns) impedem a prospecção automática` : warn ? `Pronto, com ${warn} aviso(s)` : 'Tudo pronto'}
          </Badge>
          <Stack gap={8}>
            {checks.map((c) => (
              <Group key={c.id} gap={10} wrap="nowrap" align="flex-start">
                {c.level === 'ok' ? <IconCircleCheck size={18} color="var(--mantine-color-teal-5)" style={{ flex: 'none', marginTop: 2 }} /> : c.level === 'warn' ? <IconAlertTriangle size={18} color="var(--mantine-color-yellow-5)" style={{ flex: 'none', marginTop: 2 }} /> : <IconCircleX size={18} color="var(--mantine-color-red-5)" style={{ flex: 'none', marginTop: 2 }} />}
                <div className="min-w-0">
                  <Text size="sm" fw={600}>
                    {c.title}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {c.detail}
                  </Text>
                </div>
              </Group>
            ))}
          </Stack>
        </>
      )}
    </Section>
  )
}

/** testa o webhook com um card real: mostra o telefone achado e o que aconteceria (nada é enviado) */
function HookTester({ hookId }: { hookId: string }) {
  const [entity, setEntity] = useState<'deal' | 'lead'>('deal')
  const [id, setId] = useState('')
  const [busy, setBusy] = useState(false)
  const [r, setR] = useState<HookTestResult | null>(null)
  const run = async () => {
    setBusy(true)
    setR(null)
    try {
      setR(await api<HookTestResult>(`/settings/hooks/${hookId}/test`, { body: { entity, id: id.trim() } }))
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Stack gap={6}>
      <Text size="sm" fw={500}>
        Testar com um card
      </Text>
      <Group gap={6} wrap="nowrap" align="flex-end">
        <SegmentedControl size="xs" value={entity} onChange={(v) => setEntity(v as 'deal' | 'lead')} data={[{ value: 'deal', label: 'Negócio' }, { value: 'lead', label: 'Lead' }]} />
        <TextInput flex={1} size="xs" placeholder="ID ou link do card" value={id} onChange={(e) => { const v = e.currentTarget.value; const m = /\/crm\/(deal|lead)\/details\/(\d+)/.exec(v); if (m) setEntity(m[1] as 'deal' | 'lead'); setId(m ? m[2] : v.replace(/\D/g, '')) }} />
        <Button size="xs" variant="light" onClick={run} loading={busy} disabled={!id}>
          Testar
        </Button>
      </Group>
      {r && (
        <Alert color={r.ok ? 'teal' : 'yellow'} p="xs">
          <Text size="sm" fw={600}>
            {r.verdict}
          </Text>
          {r.phone && (
            <Text size="xs">
              Telefone encontrado: +{r.phone}
              {r.name ? ` · ${r.name}` : ''}
              {r.fields && Object.keys(r.fields).length ? ` · ${Object.keys(r.fields).length} informação(ões) do card para a IA` : ''}
            </Text>
          )}
        </Alert>
      )}
    </Stack>
  )
}

type HookDraft = Omit<LeadHook, 'url'> & { url?: string }
let draftSeq = 0
const strip = (l: HookDraft[]) => JSON.stringify(l.map(({ url: _url, ...r }) => r))

/** webhooks que enviam os números a prospectar; cada um com a etapa que dispara e o funil dos qualificados */
function HooksSection({ initial, defaults, deals, leads, loading, error, configured, syncCalendar }: { initial: LeadHook[]; defaults: BitrixDestination; deals?: BitrixPipeline[]; leads?: BitrixPipeline[]; loading: boolean; error?: string; configured: boolean; syncCalendar: boolean }) {
  const qc = useQueryClient()
  const [list, setList] = useState<HookDraft[]>(initial)
  const [saving, setSaving] = useState(false)
  const [wizard, setWizard] = useState<string | null>(null) // webhook aberto no assistente
  useEffect(() => setList(initial), [initial])

  const stageOptions = useMemo(
    () =>
      [
        // um grupo por funil: o nome do funil aparece como cabeçalho e junto da etapa escolhida
        ...(deals ?? []).map((p) => ({ group: `Negócio · ${p.name}`, items: p.stages.map((st) => ({ value: `deal:${st.id}`, label: `${p.name} — ${st.name}` })) })),
        ...(leads ?? []).map((p) => ({ group: `Lead · ${p.name}`, items: p.stages.map((st) => ({ value: `lead:${st.id}`, label: `${p.name} — ${st.name}` })) })),
      ].filter((g) => g.items.length),
    [deals, leads],
  )
  const flat = useMemo(() => stageOptions.flatMap((g) => g.items), [stageOptions])
  const patch = (id: string, p: Partial<HookDraft>) => setList((l) => l.map((h) => (h.id === id ? { ...h, ...p } : h)))
  const add = () => setList((l) => [...l, { id: `new-${++draftSeq}`, name: `Webhook ${l.length + 1}`, enabled: true, prospectStageId: '', destination: null, instanceIds: [], cardFields: [], playbook: null }])

  const persist = async (next: HookDraft[]) => {
    setSaving(true)
    try {
      await api('/settings/hooks', { method: 'PUT', body: next.map((h) => ({ id: h.id.startsWith('new-') ? undefined : h.id, name: h.name, enabled: h.enabled, prospectStageId: h.prospectStageId, destination: h.destination, instanceIds: h.instanceIds, cardFields: h.cardFields, playbook: h.playbook })) })
      await qc.invalidateQueries({ queryKey: qk.settings })
      await qc.invalidateQueries({ queryKey: ['agent-hooks'] })
      ok('Webhooks salvos.')
    } catch (e) {
      fail(e)
      throw e
    } finally {
      setSaving(false)
    }
  }
  const save = () => void persist(list).catch(() => undefined)
  /** conclui o assistente: aplica as escolhas ao webhook e salva (as informações do card passam a aparecer no agente) */
  const applyWizard = async (id: string, r: WizardResult) => {
    const next = list.map((h) => (h.id === id ? { ...h, ...r } : h))
    setList(next)
    await persist(next)
  }
  const regen = async (h: HookDraft) => {
    try {
      await api(`/settings/hooks/${h.id}/token`, { body: {} })
      await qc.invalidateQueries({ queryKey: qk.settings })
      ok('Nova URL gerada: atualize o webhook de saída no Bitrix.')
    } catch (e) {
      fail(e)
    }
  }
  const dirty = strip(list) !== strip(initial)
  const missingStage = list.some((h) => h.enabled && !h.prospectStageId)

  return (
    <Section tour="bx-hooks" title="Webhooks de entrada (números a prospectar)" desc="Cada webhook recebe os eventos de saída do Bitrix, lê o telefone do lead/contato e o número da operação inicia a conversa. Defina qual etapa dispara e para qual funil vai o card quando o lead for qualificado.">
      {list.map((h) => {
        const custom = h.destination !== null
        const first = h.id === list[0]?.id // o tour aponta para o primeiro webhook
        const stageValue = h.prospectStageId ? (flat.find((i) => i.value === h.prospectStageId)?.value ?? flat.find((i) => i.value.endsWith(`:${h.prospectStageId}`))?.value ?? null) : null
        return (
          <Card key={h.id} withBorder padding="sm" radius="md" bg="var(--mantine-color-dark-6)">
            <Stack gap="sm">
              <Group justify="space-between" wrap="nowrap" align="flex-end">
                <TextInput flex={1} label="Nome do webhook" value={h.name} onChange={(e) => patch(h.id, { name: e.currentTarget.value })} />
                <Switch label="Ativo" checked={h.enabled} onChange={(e) => patch(h.id, { enabled: e.currentTarget.checked })} mb={8} />
                {h.url && (
                  <Button variant="subtle" color="orange" size="compact-sm" leftSection={<IconRefresh size={14} />} onClick={() => regen(h)} mb={4}>
                    Nova URL
                  </Button>
                )}
                <Button variant="subtle" color="red" size="compact-sm" leftSection={<IconTrash size={14} />} onClick={() => setList((l) => l.filter((x) => x.id !== h.id))} mb={4}>
                  Remover
                </Button>
              </Group>

              <div data-tour={first ? 'hook-url' : undefined}>
              {h.url ? (
                <Group wrap="nowrap">
                  <TextInput flex={1} readOnly label="URL do webhook de saída (cole no Bitrix)" value={absUrl(h.url)} />
                  <CopyButton value={absUrl(h.url)}>
                    {({ copied, copy }) => (
                      <Button variant="light" mt={25} leftSection={copied ? <IconCheck size={16} /> : <IconCopy size={16} />} onClick={copy}>
                        {copied ? 'Copiado' : 'Copiar'}
                      </Button>
                    )}
                  </CopyButton>
                </Group>
              ) : (
                <Alert color="blue" p="xs">
                  Salve para gerar a URL deste webhook.
                </Alert>
              )}
              </div>

              <div data-tour={first ? 'hook-stage' : undefined}>
                <Text size="sm" fw={500}>
                  Funil e etapa que disparam o contato <span style={{ color: 'var(--mantine-color-red-6)' }}>*</span>
                </Text>
                <Text size="xs" c="dimmed" mb={6}>
                  O webhook só aciona o agente quando o card cai nesta etapa do funil (ex.: mover para “Prospectar”). Em qualquer outra etapa o evento é ignorado. O assistente também escolhe as informações do card que a IA recebe.
                </Text>
                <Group gap="xs" wrap="nowrap" align="center">
                  <div className="min-w-0 flex-1 rounded-md border border-[var(--mantine-color-dark-4)] px-3 py-1.5">
                    {h.prospectStageId ? (
                      <>
                        <Text size="sm" fw={600} truncate>
                          {flat.find((i) => i.value === stageValue)?.label ?? h.prospectStageId}
                        </Text>
                        <Text size="xs" c="dimmed" truncate>
                          {h.cardFields.length ? `${h.cardFields.length} informação(ões) do card para a IA: ${h.cardFields.map((f) => f.label).join(', ')}` : 'Nenhuma informação do card escolhida (a IA recebe só nome, telefone e título).'}
                        </Text>
                      </>
                    ) : (
                      <Text size="sm" c={h.enabled ? 'red' : 'dimmed'}>
                        {h.enabled ? 'Escolha o funil e a etapa de disparo' : 'Nenhum funil/etapa escolhidos'}
                      </Text>
                    )}
                  </div>
                  <Button variant={h.prospectStageId ? 'light' : 'filled'} leftSection={<IconAdjustments size={16} />} onClick={() => setWizard(h.id)} disabled={!configured} className="flex-none">
                    {h.prospectStageId ? 'Alterar' : 'Configurar'}
                  </Button>
                </Group>
                {!configured && (
                  <Text size="xs" c="dimmed" mt={4}>
                    Salve a conexão com o Bitrix para listar os funis e etapas.
                  </Text>
                )}
              </div>

              <div data-tour={first ? 'hook-dest' : undefined}>
                <Text size="sm" fw={500} mb={4}>
                  Funil do card quando o lead for qualificado
                </Text>
                <SegmentedControl
                  size="xs"
                  mb="xs"
                  value={custom ? 'custom' : 'default'}
                  onChange={(v) => patch(h.id, { destination: v === 'custom' ? { ...defaults } : null })}
                  data={[
                    { value: 'default', label: 'Usar o funil padrão' },
                    { value: 'custom', label: 'Funil específico deste webhook' },
                  ]}
                />
                {custom ? (
                  <DestinationPicker value={h.destination!} onChange={(d) => patch(h.id, { destination: d })} deals={deals} leads={leads} loading={loading} error={error} />
                ) : (
                  <Text size="xs" c="dimmed">
                    Vai para o funil padrão definido abaixo.
                  </Text>
                )}
              </div>

              <div data-tour={first ? 'hook-agents' : undefined}>
                <NumbersPicker value={h.instanceIds} onChange={(v) => patch(h.id, { instanceIds: v })} />
              </div>
              {h.url ? <HookTester hookId={h.id} /> : null}
            </Stack>
          </Card>
        )
      })}
      {list.map((h) => (
        <HookWizard
          key={`wiz-${h.id}`}
          opened={wizard === h.id}
          onClose={() => setWizard(null)}
          hook={h}
          deals={deals}
          leads={leads}
          loading={loading}
          syncCalendar={syncCalendar}
          renderNumbers={(value, onChange) => <NumbersPicker value={value} onChange={onChange} />}
          onApply={(r) => applyWizard(h.id, r)}
        />
      ))}
      {!list.length && <Alert color="yellow">Nenhum webhook: o sistema não recebe números para prospectar.</Alert>}
      <Group>
        <Button variant="light" leftSection={<IconPlus size={16} />} onClick={add}>
          Adicionar webhook
        </Button>
        <Button onClick={save} loading={saving} disabled={!dirty || missingStage}>
          Salvar webhooks
        </Button>
      </Group>
    </Section>
  )
}

export function BitrixTab({ initial, hooks }: { initial: BitrixSettings; hooks: LeadHook[] }) {
  const qc = useQueryClient()
  const [s, setS] = useState(initial)
  const [testing, setTesting] = useState(false)
  const [who, setWho] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const configured = REST_OK.test(s.webhookUrl)
  const saved = REST_OK.test(initial.webhookUrl)
  const deals = useQuery({ queryKey: ['bx-pipelines', 'deal', initial.webhookUrl], queryFn: () => api<BitrixPipeline[]>('/bitrix/pipelines?entity=deal'), enabled: saved, retry: false })
  const leads = useQuery({ queryKey: ['bx-pipelines', 'lead', initial.webhookUrl], queryFn: () => api<BitrixPipeline[]>('/bitrix/pipelines?entity=lead'), enabled: saved, retry: false })
  const users = useQuery({ queryKey: ['bx-users', initial.webhookUrl], queryFn: () => api<BitrixUser[]>('/bitrix/users'), enabled: saved, retry: false })
  const set = <K extends keyof BitrixSettings>(k: K, v: BitrixSettings[K]) => setS((p) => ({ ...p, [k]: v }))
  const loading = deals.isLoading || leads.isLoading
  const error = ((deals.error ?? leads.error) as Error | null)?.message ?? (saved ? undefined : 'Salve o webhook do Bitrix primeiro para carregar os funis.')

  const test = async () => {
    setTesting(true)
    try {
      const r = await api<{ id: string; name: string }>('/bitrix/test', { body: { url: s.webhookUrl } })
      setWho(`${r.name} (ID ${r.id})`)
      ok('Webhook do Bitrix válido.')
    } catch (e) {
      setWho(null)
      fail(e)
    } finally {
      setTesting(false)
    }
  }
  const save = async () => {
    setSaving(true)
    try {
      await api('/settings/bitrix', { method: 'PUT', body: s })
      await qc.invalidateQueries({ queryKey: qk.settings })
      await qc.invalidateQueries({ queryKey: ['bx-pipelines'] })
      await qc.invalidateQueries({ queryKey: ['bx-users'] })
      ok('Configuração do Bitrix salva.')
    } catch (e) {
      fail(e)
    } finally {
      setSaving(false)
    }
  }
  const defaults: BitrixDestination = { entity: s.entity, categoryId: s.categoryId, stageId: s.stageId, sourceId: s.sourceId }

  return (
    <Stack>
      <Section tour="bx-conn" title="Conexão com o Bitrix24 (webhook de entrada)" desc="Permite ao sistema ler leads/contatos, criar os cards qualificados, avisar vendedores e usar o calendário. Aplicativos → Recursos para desenvolvedores → Outro → Webhook de entrada (permissões: CRM, Usuários, Calendário e Chat/IM).">
        <Group align="flex-end" wrap="nowrap">
          <TextInput flex={1} label="URL do webhook" placeholder="https://empresa.bitrix24.com.br/rest/1/xxxxxxxxxxxxxxxx/" value={s.webhookUrl} onChange={(e) => set('webhookUrl', e.currentTarget.value)} error={s.webhookUrl.trim() && !configured ? (/\/crm\/(deal|lead)\//.test(s.webhookUrl) ? 'Este é o endereço de um card, não um webhook. Crie um em Aplicativos → Recursos para desenvolvedores → Outro → Webhook de entrada.' : 'Formato esperado: https://empresa.bitrix24.com.br/rest/1/xxxxxxxx/') : undefined} />
          <Button variant="light" leftSection={<IconPlugConnected size={16} />} loading={testing} disabled={!configured} onClick={test}>
            Testar
          </Button>
          <Button onClick={save} loading={saving} disabled={!!s.webhookUrl.trim() && !configured}>
            Salvar conexão
          </Button>
        </Group>
        {who && (
          <Badge color="brand">
            Conectado como {who}
          </Badge>
        )}
      </Section>

      <ReadinessPanel />

      <HooksSection initial={hooks} defaults={defaults} deals={deals.data} leads={leads.data} loading={loading} error={error} configured={saved} syncCalendar={s.syncCalendar} />

      <Section tour="bx-default" title="Funil padrão dos qualificados" desc="Reunião marcada ou contrato confirmado: o SDR cria o card neste funil e avisa o vendedor no chat do Bitrix. Vale para todo webhook que não tenha funil próprio.">
        <DestinationPicker value={defaults} onChange={(d) => setS((p) => ({ ...p, ...d }))} deals={deals.data} leads={leads.data} loading={loading} error={error} />
        <Group>
          <Button onClick={save} loading={saving}>
            Salvar funil padrão
          </Button>
        </Group>
      </Section>

      <Section title="Avisos e calendário" desc="Em fechamentos prioritários todos os vendedores marcados em Permissões são avisados; você pode incluir mais pessoas.">
        <MultiSelect
          label="Avisar também (usuários do Bitrix)"
          data={(users.data ?? []).map((u) => ({ value: u.id, label: u.name }))}
          value={s.notifyUserIds}
          onChange={(v) => set('notifyUserIds', v)}
          searchable
          placeholder={users.isLoading ? 'Carregando…' : 'Selecione'}
          nothingFoundMessage="Nenhum usuário"
        />
        <Switch label="Criar o compromisso também no calendário do Bitrix do vendedor" checked={s.syncCalendar} onChange={(e) => set('syncCalendar', e.currentTarget.checked)} />
        <Group>
          <Button onClick={save} loading={saving}>
            Salvar avisos
          </Button>
        </Group>
      </Section>
    </Stack>
  )
}
