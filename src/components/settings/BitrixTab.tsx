'use client'

import { useEffect, useMemo, useState } from 'react'
import { Alert, Badge, Button, Card, CopyButton, Group, Loader, MultiSelect, SegmentedControl, Select, Stack, Switch, Text, TextInput } from '@mantine/core'
import { IconCheck, IconCopy, IconPlugConnected, IconPlus, IconRefresh, IconTrash } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { BitrixDestination, BitrixPipeline, BitrixSettings, BitrixUser, LeadHook } from '@shared/types'
import { api } from '@/lib/api'
import { qk } from '@/lib/queries'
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
      {loading && <Loader size="xs" />}
      {error && <Alert color="orange">{error}</Alert>}
      {list && (
        <Group grow align="flex-start">
          {value.entity === 'deal' && <Select label="Funil (pipeline)" data={list.map((p) => ({ value: p.id, label: p.name }))} value={pipeline?.id ?? null} onChange={(v) => onChange({ ...value, categoryId: v ?? '0', stageId: '' })} allowDeselect={false} searchable />}
          <Select label="Etapa de entrada" data={(pipeline?.stages ?? []).map((st) => ({ value: st.id, label: st.name }))} value={value.stageId || null} onChange={(v) => onChange({ ...value, stageId: v ?? '' })} placeholder="Primeira etapa do funil" clearable searchable />
        </Group>
      )}
      <TextInput label="Origem (SOURCE_ID)" description="Ex.: WEB, WHATSAPP, CALL…" value={value.sourceId} onChange={(e) => onChange({ ...value, sourceId: e.currentTarget.value })} w={220} />
    </Stack>
  )
}

type HookDraft = Omit<LeadHook, 'url'> & { url?: string }
let draftSeq = 0
const strip = (l: HookDraft[]) => JSON.stringify(l.map(({ url: _url, ...r }) => r))

/** webhooks que enviam os números a prospectar; cada um com a etapa que dispara e o funil dos qualificados */
function HooksSection({ initial, defaults, deals, leads, loading, error, configured }: { initial: LeadHook[]; defaults: BitrixDestination; deals?: BitrixPipeline[]; leads?: BitrixPipeline[]; loading: boolean; error?: string; configured: boolean }) {
  const qc = useQueryClient()
  const [list, setList] = useState<HookDraft[]>(initial)
  const [saving, setSaving] = useState(false)
  useEffect(() => setList(initial), [initial])

  const stageOptions = useMemo(
    () =>
      [
        { group: 'Negócios', items: (deals ?? []).flatMap((p) => p.stages.map((st) => ({ value: `deal:${st.id}`, label: `${p.name} — ${st.name}` }))) },
        { group: 'Leads', items: (leads ?? []).flatMap((p) => p.stages.map((st) => ({ value: `lead:${st.id}`, label: st.name }))) },
      ].filter((g) => g.items.length),
    [deals, leads],
  )
  const flat = useMemo(() => stageOptions.flatMap((g) => g.items), [stageOptions])
  const patch = (id: string, p: Partial<HookDraft>) => setList((l) => l.map((h) => (h.id === id ? { ...h, ...p } : h)))
  const add = () => setList((l) => [...l, { id: `new-${++draftSeq}`, name: `Webhook ${l.length + 1}`, enabled: true, prospectStageId: '', destination: null }])

  const save = async () => {
    setSaving(true)
    try {
      await api('/settings/hooks', { method: 'PUT', body: list.map((h) => ({ id: h.id.startsWith('new-') ? undefined : h.id, name: h.name, enabled: h.enabled, prospectStageId: h.prospectStageId, destination: h.destination })) })
      await qc.invalidateQueries({ queryKey: qk.settings })
      ok('Webhooks salvos.')
    } catch (e) {
      fail(e)
    } finally {
      setSaving(false)
    }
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

  return (
    <Section title="Webhooks de entrada (números a prospectar)" desc="Cada webhook recebe os eventos de saída do Bitrix, lê o telefone do lead/contato e o número da operação inicia a conversa. Defina qual etapa dispara e para qual funil vai o card quando o lead for qualificado.">
      {list.map((h) => {
        const custom = h.destination !== null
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

              <Select
                label="Prospectar quando o card estiver na etapa"
                description="Ex.: mover o card para “Prospectar” dispara o contato. Vazio = todo item criado ou atualizado."
                data={stageOptions}
                value={stageValue}
                onChange={(v) => patch(h.id, { prospectStageId: v ?? '' })}
                clearable
                searchable
                placeholder={configured ? 'Qualquer etapa' : 'Salve a conexão com o Bitrix para listar as etapas'}
                disabled={!configured}
              />

              <div>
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
            </Stack>
          </Card>
        )
      })}
      {!list.length && <Alert color="yellow">Nenhum webhook: o sistema não recebe números para prospectar.</Alert>}
      <Group>
        <Button variant="light" leftSection={<IconPlus size={16} />} onClick={add}>
          Adicionar webhook
        </Button>
        <Button onClick={save} loading={saving} disabled={!dirty}>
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
      <Section title="Conexão com o Bitrix24 (webhook de entrada)" desc="Permite ao sistema ler leads/contatos, criar os cards qualificados, avisar vendedores e usar o calendário. Aplicativos → Recursos para desenvolvedores → Outro → Webhook de entrada (permissões: CRM, Usuários, Calendário e Chat/IM).">
        <Group align="flex-end" wrap="nowrap">
          <TextInput flex={1} label="URL do webhook" placeholder="https://empresa.bitrix24.com.br/rest/1/xxxxxxxxxxxxxxxx/" value={s.webhookUrl} onChange={(e) => set('webhookUrl', e.currentTarget.value)} />
          <Button variant="light" leftSection={<IconPlugConnected size={16} />} loading={testing} disabled={!configured} onClick={test}>
            Testar
          </Button>
          <Button onClick={save} loading={saving}>
            Salvar conexão
          </Button>
        </Group>
        {who && (
          <Badge color="teal" variant="light">
            Conectado como {who}
          </Badge>
        )}
      </Section>

      <HooksSection initial={hooks} defaults={defaults} deals={deals.data} leads={leads.data} loading={loading} error={error} configured={saved} />

      <Section title="Funil padrão dos qualificados" desc="Reunião marcada ou contrato confirmado: o SDR cria o card neste funil e avisa o vendedor no chat do Bitrix. Vale para todo webhook que não tenha funil próprio.">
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
