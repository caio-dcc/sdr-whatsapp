'use client'

import { useEffect, useMemo, useState } from 'react'
import { Alert, Badge, Button, Card, Checkbox, CopyButton, Group, Input, MultiSelect, NumberInput, PasswordInput, SegmentedControl, Stack, Switch, Table, Text, TextInput, Textarea, Title } from '@mantine/core'
import { OptionPicker } from '@/components/OptionPicker'
import { notifications } from '@mantine/notifications'
import { IconCash, IconBuildingBank, IconCheck, IconClockHour4, IconCopy, IconPlugConnected, IconGavel, IconRobot, IconScale, IconUsersGroup } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CHAT_MODELS, PROVIDERS, type BitrixPipeline, type BitrixSettings, type PaymentSettings, type BitrixUser, type LegalSettings, type OperationSettings, type Provider } from '@shared/types'
import { api } from '@/lib/api'
import { Loading } from '@/components/Loading'
import { dm, phoneFmt } from '@/lib/format'
import { qk, useMe, useSettings } from '@/lib/queries'
import { BitrixTab } from './BitrixTab'
import { JudgmentTab } from './JudgmentTab'
import { useUi } from '@/lib/store'
import { Section, fail, ok } from './shared'


/* ------------------------------ operação ------------------------------ */

const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

function OperationTab({ initial }: { initial: OperationSettings }) {
  const qc = useQueryClient()
  const [s, setS] = useState(initial)
  const [saving, setSaving] = useState(false)
  const set = <K extends keyof OperationSettings>(k: K, v: OperationSettings[K]) => setS((p) => ({ ...p, [k]: v }))
  const num = (k: keyof OperationSettings, label: string, suffix: string, desc?: string) => (
    <NumberInput label={label} description={desc} suffix={` ${suffix}`} min={0} value={s[k] as number} onChange={(v) => set(k, Number(v) as never)} />
  )
  const save = async () => {
    setSaving(true)
    try {
      await api('/settings/operation', { method: 'PUT', body: s })
      await qc.invalidateQueries({ queryKey: qk.settings })
      ok('Parâmetros da operação salvos.')
    } catch (e) {
      fail(e)
    } finally {
      setSaving(false)
    }
  }
  return (
    <Stack>
      <Section title="Regra das duas mensagens" desc="Se o cliente não responder: 1ª mensagem (confirmação Sim/Não) → espera → 2ª mensagem (“o senhor/senhora está aí?”) → espera → encerra como falha. Resposta negativa também encerra, sem novas mensagens.">
        <Group grow align="flex-start">
          {num('nudgeAfterMinutes', 'Esperar até a 2ª mensagem', 'min')}
          {num('giveUpAfterMinutes', 'Esperar após a 2ª mensagem', 'min', 'Depois disso a conversa vira “sem resposta”')}
        </Group>
      </Section>
      <Section title="Ritmo e proteção dos números" desc="Intervalos aleatórios e limite diário reduzem o risco de bloqueio.">
        <Group grow align="flex-start">
          {num('firstContactGapMin', 'Intervalo mínimo entre prospecções', 's')}
          {num('firstContactGapMax', 'Intervalo máximo', 's')}
          {num('dailyLimitPerNumber', 'Limite diário por número', 'envios', '0 = sem limite')}
        </Group>
        <Group grow align="flex-start">
          {num('debounceSeconds', 'Juntar mensagens do cliente', 's')}
          {num('replyDelayMin', 'Digitando… mínimo', 's')}
          {num('replyDelayMax', 'Digitando… máximo', 's')}
        </Group>
        <Switch label="Prospectar só em horário comercial" checked={s.businessHours.enabled} onChange={(e) => set('businessHours', { ...s.businessHours, enabled: e.currentTarget.checked })} />
        {s.businessHours.enabled && (
          <Group>
            <TextInput label="Das" type="time" value={s.businessHours.start} onChange={(e) => set('businessHours', { ...s.businessHours, start: e.currentTarget.value })} />
            <TextInput label="Até" type="time" value={s.businessHours.end} onChange={(e) => set('businessHours', { ...s.businessHours, end: e.currentTarget.value })} />
          </Group>
        )}
      </Section>
      <Section title="Reuniões" desc="Horários em que os vendedores atendem (Brasília). O SDR só oferece horários livres dentro desta janela.">
        <Group align="flex-end">
          <NumberInput label="Duração" suffix=" min" min={15} step={15} value={s.meetingMinutes} onChange={(v) => set('meetingMinutes', Number(v))} w={140} />
          <TextInput label="Das" type="time" value={s.meetingHours.start} onChange={(e) => set('meetingHours', { ...s.meetingHours, start: e.currentTarget.value })} />
          <TextInput label="Até" type="time" value={s.meetingHours.end} onChange={(e) => set('meetingHours', { ...s.meetingHours, end: e.currentTarget.value })} />
        </Group>
        <Checkbox.Group value={s.meetingHours.days.map(String)} onChange={(v) => set('meetingHours', { ...s.meetingHours, days: v.map(Number) })}>
          <Group gap="sm">
            {DAYS.map((d, i) => (
              <Checkbox key={d} value={String(i)} label={d} />
            ))}
          </Group>
        </Checkbox.Group>
      </Section>
      <Group>
        <Button onClick={save} loading={saving}>
          Salvar
        </Button>
      </Group>
    </Stack>
  )
}

/* ------------------------------ IA ------------------------------ */

export function LlmTab() {
  const { data: all } = useSettings()
  const qc = useQueryClient()
  const [provider, setProvider] = useState<Provider>('openai')
  const [models, setModels] = useState<Record<Provider, string>>({ openai: '', gemini: '', anthropic: '' })
  const [keys, setKeys] = useState<Record<string, string>>({})
  const [list, setList] = useState<Partial<Record<Provider, string[]>>>({})
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (all) {
      setProvider(all.llm.provider)
      setModels(all.llm.models)
    }
  }, [all?.llm.provider]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!all) return <Loading fill />
  const refresh = () => qc.invalidateQueries({ queryKey: qk.settings })
  const saveKey = async (p: Provider) => {
    try {
      await api('/settings/secret', { method: 'PUT', body: { name: p, value: keys[p] ?? '' } })
      setKeys((k) => ({ ...k, [p]: '' }))
      await refresh()
      ok('Chave salva.')
    } catch (e) {
      fail(e)
    }
  }
  const loadModels = async () => {
    setBusy(true)
    try {
      setList((l) => ({ ...l, [provider]: [] }))
      const r = await api<string[]>(`/llm/models?provider=${provider}`)
      setList((l) => ({ ...l, [provider]: r }))
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  const save = async () => {
    try {
      await api('/settings/llm', { method: 'PUT', body: { provider, models } })
      await refresh()
      ok('Modelo salvo.')
    } catch (e) {
      fail(e)
    }
  }
  const options = Array.from(new Set([...(list[provider] ?? []), ...CHAT_MODELS[provider], models[provider]].filter(Boolean)))
  return (
    <Stack>
      <Section title="Modelo do agente SDR" desc="Todos os agentes (um por instância) usam este provedor/modelo via LangChain. Use um modelo com bom suporte a ferramentas.">
        <Group grow align="flex-end">
          <Input.Wrapper label="Provedor">
            <SegmentedControl fullWidth data={PROVIDERS.map((p) => ({ value: p.id, label: p.label }))} value={provider} onChange={(v) => setProvider(v as Provider)} />
          </Input.Wrapper>
          <OptionPicker label="Modelo" data={options} value={models[provider]} onChange={(v) => setModels((m) => ({ ...m, [provider]: v ?? '' }))} searchable allowDeselect={false} />
          <Button variant="light" loading={busy} onClick={loadModels} disabled={!all.llm.hasKey[provider]}>
            Listar modelos da conta
          </Button>
        </Group>
        <Group>
          <Button onClick={save}>Salvar modelo</Button>
        </Group>
      </Section>
      <Section title="Chaves de API" desc="Ficam só no servidor (nunca voltam para o navegador). Também aceitamos OPENAI_API_KEY, ANTHROPIC_API_KEY e GEMINI_API_KEY no .env.">
        {PROVIDERS.map((p) => (
          <Group key={p.id} align="flex-end" wrap="nowrap">
            <PasswordInput flex={1} label={`${p.label}${all.llm.hasKey[p.id] ? ` — configurada (${all.llm.keyHint[p.id]})` : ''}`} placeholder={p.keyHint} value={keys[p.id] ?? ''} onChange={(e) => { const v = e.currentTarget.value; setKeys((k) => ({ ...k, [p.id]: v })) }} />
            <Button variant="light" onClick={() => saveKey(p.id)} disabled={!(keys[p.id] ?? '').trim()}>
              Salvar
            </Button>
            {all.llm.hasKey[p.id] && (
              <Button
                variant="subtle"
                color="red"
                onClick={async () => {
                  await api('/settings/secret', { method: 'PUT', body: { name: p.id, value: '' } }).catch(fail)
                  void refresh()
                }}
              >
                Remover
              </Button>
            )}
          </Group>
        ))}
      </Section>
    </Stack>
  )
}

/* ------------------------------ consulta jurídica ------------------------------ */

function PaymentTab({ initial }: { initial: PaymentSettings }) {
  const qc = useQueryClient()
  const [s, setS] = useState(initial)
  const [token, setToken] = useState('')
  const save = async () => {
    try {
      await api('/settings/payment', { method: 'PUT', body: { provider: s.provider, urlTemplate: s.urlTemplate, maxAmount: s.maxAmount, ...(token.trim() ? { token: token.trim() } : {}) } })
      setToken('')
      await qc.invalidateQueries({ queryKey: qk.settings })
      ok('Pagamento salvo.')
    } catch (e) {
      fail(e)
    }
  }
  return (
    <Stack>
      <Alert color="blue" title="Como a cobrança gera o link">
        <Text size="sm">
          Na finalidade <b>Cobrança</b> (e na <b>Negociação</b>), quando o cliente concorda em pagar, o agente <b>gera o link de pagamento</b> e o envia na conversa. Ele só gera links com um <b>valor que está no card ou que foi combinado no chat</b>, e nunca acima do limite abaixo.
        </Text>
      </Alert>
      <Section title="Provedor do link">
        <SegmentedControl
          value={s.provider}
          onChange={(v) => setS((p) => ({ ...p, provider: v as PaymentSettings['provider'] }))}
          data={[
            { value: 'none', label: 'Desligado' },
            { value: 'template', label: 'URL própria' },
            { value: 'mercadopago', label: 'Mercado Pago' },
          ]}
        />
        {s.provider === 'template' && <TextInput label="URL do link" description="Use {{valor}} (ex.: 1500.00), {{valor_centavos}}, {{descricao}}, {{referencia}}, {{nome}} e {{telefone}}. Serve para qualquer provedor que aceite o valor na URL." placeholder="https://pagamento.suaempresa.com.br/pagar?valor={{valor}}&ref={{referencia}}" value={s.urlTemplate} onChange={(e) => { const v = e.currentTarget.value; setS((p) => ({ ...p, urlTemplate: v })) }} />}
        {s.provider === 'mercadopago' && <PasswordInput label={`Access Token${s.hasToken ? ' — configurado' : ''}`} description="Gera um link de Checkout Pro para cada cobrança." value={token} onChange={(e) => setToken(e.currentTarget.value)} />}
        <NumberInput label="Valor máximo que o agente pode cobrar (R$)" description="0 = sem limite." min={0} value={s.maxAmount} onChange={(v) => setS((p) => ({ ...p, maxAmount: Number(v) || 0 }))} thousandSeparator="." decimalSeparator="," />
      </Section>
      <Group>
        <Button onClick={save}>Salvar</Button>
      </Group>
    </Stack>
  )
}

function LegalTab({ initial, hasToken }: { initial: LegalSettings; hasToken: boolean }) {
  const qc = useQueryClient()
  const [s, setS] = useState(initial)
  const [token, setToken] = useState('')
  const save = async () => {
    try {
      await api('/settings/legal', { method: 'PUT', body: { datajudKey: s.datajudKey, cpfLookupUrl: s.cpfLookupUrl } })
      if (token.trim()) await api('/settings/secret', { method: 'PUT', body: { name: 'cpfToken', value: token.trim() } })
      setToken('')
      await qc.invalidateQueries({ queryKey: qk.settings })
      ok('Fontes de consulta salvas.')
    } catch (e) {
      fail(e)
    }
  }
  return (
    <Stack>
      <Alert color="blue" title="Como a busca por CPF funciona">
        <Text size="sm">
          O SDR só consulta o CPF que o próprio cliente informa na conversa. O <b>DJEN</b> é pesquisado por texto (só vale o resultado que contém o CPF) e o <b>Datajud (CNJ)</b> detalha cada processo encontrado — a API pública do CNJ não indexa CPF. Para busca direta por CPF, configure um provedor privado abaixo (ex.: Infosimples).
        </Text>
      </Alert>
      <Section title="Datajud (CNJ)">
        <TextInput label="Chave pública (APIKey)" description="Publicada em datajud-wiki.cnj.jus.br/api-publica/acesso (ou use DATAJUD_API_KEY no .env)" value={s.datajudKey} onChange={(e) => { const v = e.currentTarget.value; setS((p) => ({ ...p, datajudKey: v })) }} />
      </Section>
      <Section title="Provedor privado por CPF (opcional)" desc="URL completa do endpoint; use {cpf} no lugar do CPF ou deixe que o parâmetro cpf seja acrescentado. O token vai como parâmetro token.">
        <TextInput label="URL" placeholder="https://api.infosimples.com/api/v2/consultas/…" value={s.cpfLookupUrl} onChange={(e) => { const v = e.currentTarget.value; setS((p) => ({ ...p, cpfLookupUrl: v })) }} />
        <PasswordInput label={`Token${hasToken ? ' — configurado' : ''}`} value={token} onChange={(e) => setToken(e.currentTarget.value)} />
      </Section>
      <Group>
        <Button onClick={save}>Salvar</Button>
      </Group>
    </Stack>
  )
}

/* ------------------------------ leads ------------------------------ */

interface LeadRow {
  id: string
  phone: string
  name: string | null
  status: string
  source: string
  created_at: number
}
const LEAD_STATUS: Record<string, string> = { new: 'Aguardando', queued: 'Na fila', contacted: 'Contatado', replied: 'Respondeu', won: 'Sucesso', lost: 'Perdido', opted_out: 'Pediu para parar', invalid: 'Inválido' }

function LeadsTab({ webhook }: { webhook: string }) {
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const leads = useQuery({ queryKey: ['leads'], queryFn: () => api<LeadRow[]>('/leads'), refetchInterval: 15_000 })
  const url = useMemo(() => (webhook.startsWith('http') ? webhook : `${typeof window === 'undefined' ? '' : window.location.origin}${webhook}`), [webhook])
  const send = async () => {
    setBusy(true)
    try {
      const r = await api<{ created: number; duplicated: number; rejected: number }>('/leads', { body: { text } })
      ok(`${r.created} lead(s) na fila${r.duplicated ? ` · ${r.duplicated} já existiam` : ''}${r.rejected ? ` · ${r.rejected} linha(s) sem telefone válido` : ''}.`)
      setText('')
      await qc.invalidateQueries({ queryKey: ['leads'] })
      await qc.invalidateQueries({ queryKey: qk.dashboard })
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Stack>
      <Section title="Entrada automática (webhook)" desc="A origem principal é o webhook de saída do Bitrix (aba Bitrix24, mesma URL). Também aceita leads de qualquer sistema: POST JSON com phone/telefone/whatsapp, name/nome e cpf (um objeto, lista ou {leads:[…]}). Cada lead novo entra na fila e é prospectado automaticamente.">
        <Group wrap="nowrap">
          <TextInput flex={1} readOnly value={url} />
          <CopyButton value={url}>
            {({ copied, copy }) => (
              <Button variant="light" leftSection={copied ? <IconCheck size={16} /> : <IconCopy size={16} />} onClick={copy}>
                {copied ? 'Copiado' : 'Copiar'}
              </Button>
            )}
          </CopyButton>
        </Group>
      </Section>
      <Section title="Adicionar leads manualmente" desc="Uma linha por lead: telefone;nome;cpf (nome e CPF opcionais). Ex.: (31) 99999-1234;Maria Souza">
        <Textarea autosize minRows={4} maxRows={12} value={text} onChange={(e) => setText(e.currentTarget.value)} placeholder={'(31) 99999-1234;Maria Souza\n11988887777;João;529.982.247-25'} />
        <Group>
          <Button onClick={send} loading={busy} disabled={!text.trim()}>
            Enviar para a fila de prospecção
          </Button>
        </Group>
      </Section>
      <Section title="Últimos leads">
        <Table.ScrollContainer minWidth={420}>
          <Table verticalSpacing={4} fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Telefone</Table.Th>
                <Table.Th>Nome</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th>Origem</Table.Th>
                <Table.Th>Entrada</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {(leads.data ?? []).slice(0, 50).map((l) => (
                <Table.Tr key={l.id}>
                  <Table.Td>{phoneFmt(l.phone)}</Table.Td>
                  <Table.Td>{l.name ?? '—'}</Table.Td>
                  <Table.Td>{LEAD_STATUS[l.status] ?? l.status}</Table.Td>
                  <Table.Td>{l.source}</Table.Td>
                  <Table.Td>{dm(l.created_at)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Section>
    </Stack>
  )
}

/* ------------------------------ página ------------------------------ */

export function SettingsView() {
  const { data: me } = useMe()
  const { data: all, error, isLoading } = useSettings(!!me?.admin)
  const [tab, setTab] = useState('bitrix')
  if (me && !me.admin) return <Alert m="md" color="yellow">Somente administradores acessam as configurações.</Alert>
  return (
    <div className="scroll-thin h-full overflow-auto p-4">
      <Stack maw={980} mx="auto" gap="md">
        <Group justify="space-between">
          <Title order={3}>Configurações</Title>
          <Button variant="light" size="compact-sm" onClick={() => useUi.getState().setSetupOpen(true)}>
            Assistente de configuração
          </Button>
        </Group>
        {isLoading && <Loading />}
        {error && <Alert color="red">{(error as Error).message}</Alert>}
        {all && (
          <Stack gap="md">
            <SegmentedControl
              fullWidth
              size="md"
              value={tab}
              onChange={setTab}
              data={[
                { value: 'bitrix', label: <span data-tour="tab-bitrix" className="inline-flex items-center justify-center gap-2 px-2"><IconBuildingBank size={16} />Bitrix24</span> },
                { value: 'leads', label: <span className="inline-flex items-center justify-center gap-2 px-2"><IconUsersGroup size={16} />Leads</span> },
                { value: 'operacao', label: <span className="inline-flex items-center justify-center gap-2 px-2"><IconClockHour4 size={16} />Operação</span> },
                { value: 'julgamento', label: <span data-tour="tab-julgamento" className="inline-flex items-center justify-center gap-2 px-2"><IconGavel size={16} />Controle de Julgamento</span> },
                { value: 'ia', label: <span className="inline-flex items-center justify-center gap-2 px-2"><IconRobot size={16} />Modelos de IA</span> },
                { value: 'pagamento', label: <span className="inline-flex items-center justify-center gap-2 px-2"><IconCash size={16} />Pagamento</span> },
                { value: 'juridico', label: <span className="inline-flex items-center justify-center gap-2 px-2"><IconScale size={16} />Consulta jurídica</span> },
              ]}
            />
            {tab === 'bitrix' && <BitrixTab initial={all.bitrix} hooks={all.hooks} />}
            {tab === 'leads' && <LeadsTab webhook={all.leadWebhookUrl} />}
            {tab === 'operacao' && <OperationTab initial={all.operation} />}
            {tab === 'julgamento' && <JudgmentTab />}
            {tab === 'ia' && <LlmTab />}
            {tab === 'pagamento' && <PaymentTab initial={all.payment} />}
            {tab === 'juridico' && <LegalTab initial={all.legal} hasToken={!!all.legal.cpfLookupHasToken} />}
          </Stack>
        )}
      </Stack>
    </div>
  )
}

