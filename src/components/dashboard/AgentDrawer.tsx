'use client'

import { useEffect, useState } from 'react'
import { ActionIcon, Alert, Badge, Button, Card, Checkbox, Divider, Drawer, Group, Input, Modal, MultiSelect, ScrollArea, SegmentedControl, Stack, Switch, Text, TextInput, Textarea, Tooltip } from '@mantine/core'
import { OptionPicker } from '@/components/OptionPicker'
import { NewAgentWizard } from '@/components/agents/NewAgentWizard'
import { Dropzone } from '@mantine/dropzone'
import { notifications } from '@mantine/notifications'
import { IconInfoCircle, IconRestore, IconArrowRight, IconClipboardText, IconEye, IconFileText, IconPlus, IconTrash, IconUpload } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { DEFAULT_MESSAGES, DOC_SLOTS, TTS_VOICES, type AgentMessages, type AgentDocMeta, type AgentHookLink, type DocSlot } from '@shared/types'
import { api } from '@/lib/api'
import { dm } from '@/lib/format'
import { qk, useAgents, useDashboard, useMe } from '@/lib/queries'

const toast = (e: unknown) => notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })
const MAX_CHARS = 400_000
const TEXT_TYPES = ['text/plain', 'text/markdown', 'text/csv', 'application/json', 'text/html']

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

/** configuração de um agente (quem fala pelo WhatsApp): identidade, instruções e as 3 entradas de documentos. Um agente atende vários números */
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
  const [role, setRole] = useState('')
  const [sellerIds, setSellerIds] = useState<string[]>([])
  const { data: sellers = [] } = useQuery({ queryKey: ['sellers'], queryFn: () => api<{ id: string; name: string; hasBitrixUser: boolean }[]>('/sellers'), enabled: open, staleTime: 60_000 })
  const [company, setCompany] = useState('')
  const [extra, setExtra] = useState('')
  const [tts, setTts] = useState(false)
  const [msgs, setMsgs] = useState<AgentMessages>({ ...DEFAULT_MESSAGES })
  const [reask, setReask] = useState(true)
  const [ttsVoice, setTtsVoice] = useState('nova')
  const [saving, setSaving] = useState(false)
  const [creating, setCreating] = useState(false)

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
      setRole(agent.role)
      setSellerIds(agent.sellerIds)
      setCompany(agent.company)
      setExtra(agent.extra)
      setMsgs(agent.messages)
      setReask(agent.reaskEnabled)
      setTts(agent.tts)
      setTtsVoice(agent.ttsVoice)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current])

  const refresh = () => qc.invalidateQueries({ queryKey: qk.agents })
  const save = async () => {
    setSaving(true)
    try {
      await api(`/agents/${current}`, { method: 'PATCH', body: { label, name, role, sellerIds, company, extra, tts, ttsVoice, messages: msgs, reaskEnabled: reask } })
      await Promise.all([refresh(), qc.invalidateQueries({ queryKey: qk.dashboard })])
      notifications.show({ color: 'teal', message: 'Configuração do agente salva.' })
    } catch (e) {
      toast(e)
    } finally {
      setSaving(false)
    }
  }
  const remove = async () => {
    if (!agent) return
    try {
      await api(`/agents/${agent.id}?cascade=1`, { method: 'DELETE' })
      await qc.invalidateQueries({ queryKey: ['agents-overview'] })
      await refresh()
      setCurrent(null)
    } catch (e) {
      toast(e)
    }
  }
  const served = agent ? instances.filter((i) => agent.instanceIds.includes(i.id)) : []

  return (
    <Drawer opened={open} onClose={onClose} position="left" size="lg" title="Agentes" scrollAreaComponent={ScrollArea.Autosize}>
      <Stack gap="md">
        <Group align="flex-end" wrap="nowrap">
          <OptionPicker forceSelect flex={1} label="Agente" data={agents.map((a) => ({ value: a.id, label: `${a.label} (${a.instanceIds.length} número${a.instanceIds.length === 1 ? '' : 's'})` }))} value={current} onChange={setCurrent} allowDeselect={false} placeholder="Nenhum agente criado" />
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
            <div data-tour="agent-identity" className="flex flex-col gap-4">
            <Group grow align="flex-start" wrap="nowrap">
              <TextInput label="Nome de gestão" description="Como aparece nas listas e no webhook (?agent=)." inputWrapperOrder={['label', 'input', 'description', 'error']} value={label} onChange={(e) => setLabel(e.currentTarget.value)} disabled={!canEdit} />
              <TextInput label="Nome de apresentação" description="Como o agente se apresenta ao cliente no WhatsApp." inputWrapperOrder={['label', 'input', 'description', 'error']} value={name} onChange={(e) => setName(e.currentTarget.value)} disabled={!canEdit} />
            </Group>
            <Group grow align="flex-start" wrap="nowrap">
              <TextInput label="Empresa" value={company} onChange={(e) => setCompany(e.currentTarget.value)} disabled={!canEdit} />
              <TextInput label="Cargo / função (opcional)" description="Ex.: consultora. Vazio: o agente se apresenta só pelo nome e pela empresa." inputWrapperOrder={['label', 'input', 'description', 'error']} value={role} onChange={(e) => setRole(e.currentTarget.value)} disabled={!canEdit} />
            </Group>
            <MultiSelect
              label="Vendedores que recebem as reuniões"
              description="Ao agendar no Bitrix, o agente sorteia um destes vendedores, põe a reunião no calendário dele e o avisa. Vazio: sorteia entre todos os vendedores."
              placeholder={sellers.length ? 'Escolha os vendedores' : 'Nenhum vendedor cadastrado (Configurações → Colaboradores)'}
              data={sellers.map((s) => ({ value: s.id, label: s.hasBitrixUser ? s.name : `${s.name} (sem usuário do Bitrix)`, disabled: !s.hasBitrixUser }))}
              value={sellerIds}
              onChange={setSellerIds}
              searchable
              clearable
              disabled={!canEdit}
              nothingFoundMessage="Nenhum vendedor"
            />
            <Textarea label="Instruções extras" description="Regras específicas deste agente (tom, público, o que nunca dizer…). Use {{campo}} para citar informações do card." autosize minRows={3} maxRows={8} value={extra} onChange={(e) => setExtra(e.currentTarget.value)} disabled={!canEdit} />
            </div>
            <Card withBorder padding="sm" radius="md" data-tour="agent-messages">
              <Stack gap="xs">
                <div>
                  <Text fw={600} size="sm">
                    Mensagens do agente
                  </Text>
                  <Text size="xs" c="dimmed">
                    Textos que o agente envia em momentos fixos da conversa. Use <b>{'{{agente}}'}</b>, <b>{'{{empresa}}'}</b> e <b>{'{{nome}}'}</b> (nome do cliente). Nada fica escondido no código: o que está aqui é o que vai para o cliente.
                  </Text>
                </div>
                {(
                  [
                    ['confirm', '1ª mensagem (confirmação de identidade)', 'Primeira mensagem enviada ao lead. Aqui fica o pedido de resposta “Sim ou Não”: o cliente só avança para a conversa depois de responder.'],
                    ['reask', 'Reconfirmação', 'Enviada quando o cliente responde algo que não é “Sim” nem “Não” à 1ª mensagem (no máximo 2 vezes).'],
                    ['nudge', '2ª mensagem (cliente não respondeu)', 'Enviada depois do tempo de espera definido em Configurações → Operação, quando o cliente não responde.'],
                    ['afterConfirm', 'Orientação após o “Sim”', 'Instrução interna para a IA escrever a 1ª resposta depois que o cliente confirma a identidade. O cliente não a vê.'],
                  ] as const
                ).map(([k, label, hint]) => (
                  <div key={k}>
                    {k === 'reask' && <Checkbox size="xs" mb={6} label="Enviar reconfirmação (desmarcado: a IA segue a conversa direto, sem pedir de novo o Sim/Não)" checked={reask} onChange={(e) => { const v = e.currentTarget.checked; setReask(v) }} disabled={!canEdit} />}
                  <Textarea
                    label={
                      <span className="inline-flex items-center gap-1">
                        {label}
                        <Tooltip label={hint} multiline w={260}>
                          <IconInfoCircle size={14} />
                        </Tooltip>
                      </span>
                    }
                    autosize
                    minRows={2}
                    maxRows={6}
                    value={msgs[k]}
                    onChange={(e) => { const v = e.currentTarget.value; setMsgs((m) => ({ ...m, [k]: v })) }}
                    disabled={!canEdit || (k === 'reask' && !reask)}
                    rightSection={
                      canEdit && msgs[k] !== DEFAULT_MESSAGES[k] ? (
                        <Tooltip label="Restaurar o texto padrão">
                          <ActionIcon variant="subtle" size="sm" onClick={() => setMsgs((m) => ({ ...m, [k]: DEFAULT_MESSAGES[k] }))} aria-label="Restaurar padrão">
                            <IconRestore size={14} />
                          </ActionIcon>
                        </Tooltip>
                      ) : undefined
                    }
                  />
                  </div>
                ))}
              </Stack>
            </Card>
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
              {tts && <Input.Wrapper mt="xs" label="Voz">
                  <SegmentedControl fullWidth size="xs" data={TTS_VOICES.map((v) => ({ value: v.value, label: v.label.split(' (')[0] }))} value={ttsVoice} onChange={setTtsVoice} disabled={!canEdit} />
                </Input.Wrapper>}
            </Card>
            {canEdit && (
              <Group justify="space-between">
                <Button onClick={save} loading={saving} variant="light" disabled={!label.trim()}>
                  Salvar identidade e instruções
                </Button>
                {admin && (
                  <Tooltip label={agent.instanceIds.length ? 'Exclui o agente, seus documentos e os números dele (cascata)' : 'Excluir este agente e seus documentos'}>
                    <Button
                      color="red"
                      variant="subtle"
                      leftSection={<IconTrash size={14} />}
                      onClick={() => (agent.instanceIds.length && !window.confirm(`Excluir “${agent.label}” e também os ${agent.instanceIds.length} número(s) dele? Não dá para desfazer.`) ? undefined : remove())}
                    >
                      Excluir agente
                    </Button>
                  </Tooltip>
                )}
              </Group>
            )}
            <div data-tour="agent-docs" className="flex flex-col gap-4">
            <Divider label="Documentos de treinamento (3 entradas)" labelPosition="left" />
            {DOC_SLOTS.map((s) => (
              <Slot key={s.slot} agentId={agent.id} slot={s} docs={docs} canEdit={canEdit} />
            ))}
            </div>
            <Text size="xs" c="dimmed">
              O agente lê estes textos como exemplos de atuação. Documentos grandes são cortados (≈7 mil caracteres cada). O agente sempre fala português e nunca revela dados de outros clientes.
            </Text>
          </>
        )}
        {!agent && <Alert color="blue">{admin ? 'Crie o primeiro agente para treinar e ligar aos números.' : 'Nenhum agente criado. Peça a um administrador.'}</Alert>}
      </Stack>

      <NewAgentWizard opened={creating} onClose={() => setCreating(false)} onCreated={(a) => setCurrent(a.id)} />
    </Drawer>
  )
}
