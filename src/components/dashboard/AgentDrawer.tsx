'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { ActionIcon, Alert, Badge, Button, Card, Divider, Drawer, Group, Modal, MultiSelect, ScrollArea, Select, Stack, Switch, Text, TextInput, Textarea, Tooltip } from '@mantine/core'
import { Dropzone } from '@mantine/dropzone'
import { notifications } from '@mantine/notifications'
import { IconArrowRight, IconClipboardText, IconEye, IconFileText, IconPlus, IconTrash, IconUpload } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { DOC_SLOTS, TTS_VOICES, type AgentDocMeta, type AgentHookLink, type DocSlot } from '@shared/types'
import { api } from '@/lib/api'
import { dm } from '@/lib/format'
import { qk, useAgentHooks, useAgents, useDashboard, useMe } from '@/lib/queries'
import { useStageLabel } from '@/lib/stages'

const toast = (e: unknown) => notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })
const MAX_CHARS = 400_000
const TEXT_TYPES = ['text/plain', 'text/markdown', 'text/csv', 'application/json', 'text/html']

/**
 * Informações do card do Bitrix que chegam para este agente, vindas dos webhooks (funil/etapa) onde os números dele atuam.
 * Cada uma vira um {{campo}} que pode ser usado nas instruções; o agente também recebe todas elas no contexto do cliente.
 */
function CardInfo({ agentId, onInsert, canEdit }: { agentId: string; onInsert: (token: string) => void; canEdit: boolean }) {
  const { data: hooks = [] } = useAgentHooks(agentId)
  const { data: me } = useMe()
  const label = useStageLabel(!!me?.admin)
  // webhooks que de fato atendem este agente: algum número dele foi escolhido, ou o webhook aceita qualquer número
  const rows = useMemo(() => hooks.filter((h) => h.cardFields.length && (h.instanceIds.length > 0 || h.totalInstances === 0)), [hooks])
  return (
    <Card withBorder padding="sm" radius="md" data-tour="agent-card-info">
      <Stack gap={6}>
        <div>
          <Text fw={600} size="sm">
            Informações do card disponíveis
          </Text>
          <Text size="xs" c="dimmed">
            Definidas em cada webhook (Configurações → Bitrix24 → Funil, etapa e informações). Clique para inserir o campo nas instruções como <b>{'{{campo}}'}</b>; na conversa ele vira o valor do card daquele cliente. Mesmo sem inserir, a IA recebe todas as informações abaixo.
          </Text>
        </div>
        {!rows.length && (
          <Text size="xs" c="dimmed">
            Nenhum webhook entrega informações do card a este agente ainda. Escolha-as no assistente do webhook e marque os números deste agente.
          </Text>
        )}
        {rows.map((h) => (
          <div key={h.hookId}>
            <Text size="xs" c="dimmed" mb={4}>
              {h.name}
              {label(h.prospectStageId) ? ` · ${label(h.prospectStageId)!.funnel} — ${label(h.prospectStageId)!.stage}` : ''}
            </Text>
            <Group gap={4}>
              {h.cardFields.map((f) => (
                <Badge key={f.code} variant="light" color="blue" style={{ cursor: canEdit ? 'pointer' : 'default', textTransform: 'none' }} onClick={() => canEdit && onInsert(`{{${f.label}}}`)} title={canEdit ? `Inserir {{${f.label}}} nas instruções` : f.label}>
                  {f.label}
                </Badge>
              ))}
            </Group>
          </div>
        ))}
      </Stack>
    </Card>
  )
}

function Slot({ agentId, slot, docs, canEdit }: { agentId: string; slot: (typeof DOC_SLOTS)[number]; docs: AgentDocMeta[]; canEdit: boolean }) {
  const qc = useQueryClient()
  const [paste, setPaste] = useState(false)
  const [pasteName, setPasteName] = useState('')
  const [pasteText, setPasteText] = useState('')
  const [view, setView] = useState<{ name: string; content: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const refresh = () => qc.invalidateQueries({ queryKey: qk.docs(agentId) })
  const mine = docs.filter((d) => d.slot === slot.slot)

  const add = async (name: string, content: string) => {
    if (!content.trim()) throw new Error(`“${name}” está vazio.`)
    if (content.length > MAX_CHARS) throw new Error(`“${name}” passa de ${MAX_CHARS.toLocaleString('pt-BR')} caracteres.`)
    await api(`/agents/${agentId}/docs`, { body: { slot: slot.slot as DocSlot, name, content } })
  }
  const onDrop = async (files: File[]) => {
    setBusy(true)
    try {
      for (const f of files) await add(f.name, await f.text())
      await refresh()
    } catch (e) {
      toast(e)
    } finally {
      setBusy(false)
    }
  }
  const savePaste = async () => {
    setBusy(true)
    try {
      await add(pasteName.trim() || 'Texto colado', pasteText)
      await refresh()
      setPaste(false)
      setPasteName('')
      setPasteText('')
    } catch (e) {
      toast(e)
    } finally {
      setBusy(false)
    }
  }
  const open = async (d: AgentDocMeta) => {
    try {
      setView(await api<{ name: string; content: string }>(`/docs/${d.id}`))
    } catch (e) {
      toast(e)
    }
  }
  const del = async (d: AgentDocMeta) => {
    try {
      await api(`/docs/${d.id}`, { method: 'DELETE' })
      await refresh()
    } catch (e) {
      toast(e)
    }
  }

  return (
    <Card withBorder padding="sm" radius="md">
      <Group justify="space-between" wrap="nowrap" align="flex-start" mb={6}>
        <Stack gap={2}>
          <Group gap={6}>
            <Badge size="sm" circle>
              {slot.slot}
            </Badge>
            <Text fw={600} size="sm">
              {slot.title}
            </Text>
          </Group>
          <Text size="xs" c="dimmed">
            {slot.hint}
          </Text>
        </Stack>
        {canEdit && (
          <Tooltip label="Colar texto">
            <ActionIcon variant="light" onClick={() => setPaste(true)} aria-label="Colar texto">
              <IconClipboardText size={16} />
            </ActionIcon>
          </Tooltip>
        )}
      </Group>

      {mine.map((d) => (
        <Group key={d.id} justify="space-between" wrap="nowrap" py={3}>
          <Group gap={6} wrap="nowrap" miw={0}>
            <IconFileText size={14} style={{ flex: 'none' }} />
            <Text size="xs" truncate>
              {d.name}
            </Text>
            <Text size="xs" c="dimmed" style={{ flex: 'none' }}>
              {(d.chars / 1000).toFixed(1)}k · {d.uploadedBy || '—'} · {dm(d.createdAt)}
            </Text>
          </Group>
          <Group gap={2} wrap="nowrap">
            <ActionIcon size="sm" variant="subtle" onClick={() => open(d)} aria-label="Ver">
              <IconEye size={14} />
            </ActionIcon>
            {canEdit && (
              <ActionIcon size="sm" variant="subtle" color="red" onClick={() => del(d)} aria-label="Excluir">
                <IconTrash size={14} />
              </ActionIcon>
            )}
          </Group>
        </Group>
      ))}

      {canEdit && (
        <Dropzone onDrop={onDrop} loading={busy} accept={TEXT_TYPES} maxSize={2_000_000} mt={6} p="sm" onReject={() => toast(new Error('Envie arquivos de texto (.txt, .md, .csv, .json) de até 2 MB.'))}>
          <Group justify="center" gap="xs">
            <IconUpload size={16} />
            <Text size="xs" c="dimmed">
              Arraste documentos de texto ou clique para enviar
            </Text>
          </Group>
        </Dropzone>
      )}

      <Modal opened={paste} onClose={() => setPaste(false)} title={`Colar texto — ${slot.title}`} size="lg">
        <Stack>
          <TextInput label="Nome do documento" value={pasteName} onChange={(e) => setPasteName(e.currentTarget.value)} placeholder="Ex.: Roteiro de abordagem v1" />
          <Textarea label="Conteúdo" autosize minRows={10} maxRows={20} value={pasteText} onChange={(e) => setPasteText(e.currentTarget.value)} />
          <Button onClick={savePaste} loading={busy} disabled={!pasteText.trim()}>
            Salvar documento
          </Button>
        </Stack>
      </Modal>
      <Modal opened={!!view} onClose={() => setView(null)} title={view?.name} size="lg" scrollAreaComponent={ScrollArea.Autosize}>
        <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
          {view?.content}
        </Text>
      </Modal>
    </Card>
  )
}

/** configuração de um agente SDR: identidade, instruções e as 3 entradas de documentos. Um agente atende vários números */
export function AgentDrawer({ open, initialAgentId, onClose }: { open: boolean; initialAgentId: string | null; onClose: () => void }) {
  const { data: agents = [] } = useAgents()
  const { data: instances = [] } = useDashboard((d) => d.instances)
  const { data: me } = useMe()
  const qc = useQueryClient()
  const canEdit = !!me && (me.admin || me.canUploadDocs)
  const admin = !!me?.admin
  const [current, setCurrent] = useState<string | null>(null)
  const agent = agents.find((a) => a.id === current)
  const { data: docs = [] } = useQuery({ queryKey: qk.docs(current ?? ''), queryFn: () => api<AgentDocMeta[]>(`/agents/${current}/docs`), enabled: !!current && open })
  const [label, setLabel] = useState('')
  const [name, setName] = useState('')
  const [company, setCompany] = useState('')
  const [extra, setExtra] = useState('')
  const extraRef = useRef<HTMLTextAreaElement>(null)
  /** insere o campo na posição do cursor (ou no fim) */
  const insertToken = (t: string) => {
    const el = extraRef.current
    const a = el?.selectionStart ?? extra.length
    const b = el?.selectionEnd ?? extra.length
    setExtra(`${extra.slice(0, a)}${t}${extra.slice(b)}`)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(a + t.length, a + t.length)
    })
  }
  const [tts, setTts] = useState(false)
  const [ttsVoice, setTtsVoice] = useState('nova')
  const [saving, setSaving] = useState(false)
  const [creating, setCreating] = useState(false)
  const [newLabel, setNewLabel] = useState('')

  // ao abrir: o agente pedido (ou o primeiro)
  useEffect(() => {
    if (open) setCurrent(initialAgentId ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialAgentId])
  useEffect(() => {
    if (open && !agents.some((a) => a.id === current)) setCurrent(agents[0]?.id ?? null)
  }, [open, agents, current])
  // só recarrega os campos ao trocar de agente (não a cada atualização em tempo real)
  useEffect(() => {
    if (agent) {
      setLabel(agent.label)
      setName(agent.name)
      setCompany(agent.company)
      setExtra(agent.extra)
      setTts(agent.tts)
      setTtsVoice(agent.ttsVoice)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current])

  const refresh = () => qc.invalidateQueries({ queryKey: qk.agents })
  const save = async () => {
    setSaving(true)
    try {
      await api(`/agents/${current}`, { method: 'PATCH', body: { label, name, company, extra, tts, ttsVoice } })
      await Promise.all([refresh(), qc.invalidateQueries({ queryKey: qk.dashboard })])
      notifications.show({ color: 'teal', message: 'Configuração do agente salva.' })
    } catch (e) {
      toast(e)
    } finally {
      setSaving(false)
    }
  }
  const create = async () => {
    try {
      const a = await api<{ id: string }>('/agents', { body: { label: newLabel.trim() } })
      await refresh()
      setCurrent(a.id)
      setCreating(false)
      setNewLabel('')
    } catch (e) {
      toast(e)
    }
  }
  const remove = async () => {
    if (!agent) return
    try {
      await api(`/agents/${agent.id}`, { method: 'DELETE' })
      await refresh()
      setCurrent(null)
    } catch (e) {
      toast(e)
    }
  }
  const served = agent ? instances.filter((i) => agent.instanceIds.includes(i.id)) : []

  return (
    <Drawer opened={open} onClose={onClose} position="left" size="lg" title="Agentes SDR" scrollAreaComponent={ScrollArea.Autosize}>
      <Stack gap="md">
        <Group align="flex-end" wrap="nowrap">
          <Select flex={1} label="Agente" data={agents.map((a) => ({ value: a.id, label: `${a.label} (${a.instanceIds.length} número${a.instanceIds.length === 1 ? '' : 's'})` }))} value={current} onChange={setCurrent} allowDeselect={false} placeholder="Nenhum agente criado" />
          {admin && (
            <Button variant="light" leftSection={<IconPlus size={14} />} onClick={() => setCreating(true)}>
              Novo agente
            </Button>
          )}
        </Group>

        {agent && (
          <>
            {!canEdit && <Alert color="yellow">Você pode ver, mas não editar. Peça permissão de “subir documentos” a um administrador.</Alert>}
            <Text size="xs" c="dimmed">
              {served.length ? `Atende: ${served.map((i) => i.label).join(', ')}. Troque o agente de cada número no painel de conexões.` : 'Ainda não atende nenhum número: escolha este agente no card de uma conexão.'}
            </Text>
            <Group grow align="flex-start">
              <TextInput label="Nome de gestão" description="Como aparece nas listas e no webhook (?agent=)." value={label} onChange={(e) => setLabel(e.currentTarget.value)} disabled={!canEdit} />
              <TextInput label="Nome do SDR" description="Como se apresenta ao cliente." value={name} onChange={(e) => setName(e.currentTarget.value)} disabled={!canEdit} />
            </Group>
            <TextInput label="Empresa" value={company} onChange={(e) => setCompany(e.currentTarget.value)} disabled={!canEdit} />
            <Textarea ref={extraRef} label="Instruções extras" description="Regras específicas deste agente (tom, público, o que nunca dizer…). Use {{campo}} para citar informações do card." autosize minRows={3} maxRows={8} value={extra} onChange={(e) => setExtra(e.currentTarget.value)} disabled={!canEdit} />
            <CardInfo agentId={agent.id} onInsert={insertToken} canEdit={canEdit} />
            <Card withBorder padding="sm" radius="md">
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <Stack gap={2}>
                  <Text fw={600} size="sm">
                    Responder por áudio (acessibilidade)
                  </Text>
                  <Text size="xs" c="dimmed">
                    O agente envia a mesma mensagem que escreveria, como áudio em voz sintetizada (TTS). Mensagens com link continuam escritas, e se a voz falhar a mensagem sai em texto. Usa a chave da OpenAI de Configurações → Modelos de IA.
                  </Text>
                </Stack>
                <Switch checked={tts} onChange={(e) => setTts(e.currentTarget.checked)} disabled={!canEdit} aria-label="Responder por áudio" />
              </Group>
              {tts && <Select mt="xs" label="Voz" data={TTS_VOICES.map((v) => ({ value: v.value, label: v.label }))} value={ttsVoice} onChange={(v) => setTtsVoice(v ?? 'nova')} allowDeselect={false} disabled={!canEdit} />}
            </Card>
            {canEdit && (
              <Group justify="space-between">
                <Button onClick={save} loading={saving} variant="light" disabled={!label.trim()}>
                  Salvar identidade e instruções
                </Button>
                {admin && (
                  <Tooltip label={agent.instanceIds.length ? 'Passe os números deste agente para outro antes de excluir' : 'Excluir este agente e seus documentos'}>
                    <Button color="red" variant="subtle" leftSection={<IconTrash size={14} />} disabled={agent.instanceIds.length > 0} onClick={remove}>
                      Excluir agente
                    </Button>
                  </Tooltip>
                )}
              </Group>
            )}
            <Divider label="Documentos de treinamento (3 entradas)" labelPosition="left" />
            {DOC_SLOTS.map((s) => (
              <Slot key={s.slot} agentId={agent.id} slot={s} docs={docs} canEdit={canEdit} />
            ))}
            <Text size="xs" c="dimmed">
              O agente lê estes textos como exemplos de atuação. Documentos grandes são cortados (≈7 mil caracteres cada). O SDR sempre fala português e nunca revela dados de outros clientes.
            </Text>
          </>
        )}
        {!agent && <Alert color="blue">{admin ? 'Crie o primeiro agente para treinar e ligar aos números.' : 'Nenhum agente criado. Peça a um administrador.'}</Alert>}
      </Stack>

      <Modal opened={creating} onClose={() => setCreating(false)} title="Novo agente" centered size="sm">
        <Stack>
          <TextInput label="Nome de gestão" placeholder="Ex.: Ana — Previdenciário" value={newLabel} onChange={(e) => setNewLabel(e.currentTarget.value)} data-autofocus onKeyDown={(e) => e.key === 'Enter' && newLabel.trim() && create()} />
          <Button onClick={create} disabled={!newLabel.trim()}>
            Criar agente
          </Button>
        </Stack>
      </Modal>
    </Drawer>
  )
}
