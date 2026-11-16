'use client'

import { useEffect, useState } from 'react'
import { ActionIcon, Alert, Badge, Button, Card, Divider, Drawer, Group, Modal, ScrollArea, Stack, Text, TextInput, Textarea, Tooltip } from '@mantine/core'
import { Dropzone } from '@mantine/dropzone'
import { notifications } from '@mantine/notifications'
import { IconClipboardText, IconEye, IconFileText, IconTrash, IconUpload } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { DOC_SLOTS, type AgentDocMeta, type DocSlot } from '@shared/types'
import { api } from '@/lib/api'
import { dm } from '@/lib/format'
import { qk, useDashboard, useMe } from '@/lib/queries'

const toast = (e: unknown) => notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })
const MAX_CHARS = 400_000
const TEXT_TYPES = ['text/plain', 'text/markdown', 'text/csv', 'application/json', 'text/html']

function Slot({ instanceId, slot, docs, canEdit }: { instanceId: string; slot: (typeof DOC_SLOTS)[number]; docs: AgentDocMeta[]; canEdit: boolean }) {
  const qc = useQueryClient()
  const [paste, setPaste] = useState(false)
  const [pasteName, setPasteName] = useState('')
  const [pasteText, setPasteText] = useState('')
  const [view, setView] = useState<{ name: string; content: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const refresh = () => qc.invalidateQueries({ queryKey: qk.docs(instanceId) })
  const mine = docs.filter((d) => d.slot === slot.slot)

  const add = async (name: string, content: string) => {
    if (!content.trim()) throw new Error(`“${name}” está vazio.`)
    if (content.length > MAX_CHARS) throw new Error(`“${name}” passa de ${MAX_CHARS.toLocaleString('pt-BR')} caracteres.`)
    await api(`/instances/${instanceId}/docs`, { body: { slot: slot.slot as DocSlot, name, content } })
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

/** configuração do agente SDR da instância: identidade, instruções e as 3 entradas de documentos */
export function AgentDrawer({ instanceId, onClose }: { instanceId: string | null; onClose: () => void }) {
  const { data: inst } = useDashboard((d) => d.instances.find((i) => i.id === instanceId))
  const { data: me } = useMe()
  const qc = useQueryClient()
  const canEdit = !!me && (me.admin || me.canUploadDocs)
  const { data: docs = [] } = useQuery({ queryKey: qk.docs(instanceId ?? ''), queryFn: () => api<AgentDocMeta[]>(`/instances/${instanceId}/docs`), enabled: !!instanceId })
  const [name, setName] = useState('')
  const [company, setCompany] = useState('')
  const [extra, setExtra] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (inst) {
      setName(inst.agent.name)
      setCompany(inst.agent.company)
      setExtra(inst.agent.extra)
    }
    // só recarrega os campos ao trocar de instância (não a cada atualização em tempo real)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instanceId])

  const save = async () => {
    setSaving(true)
    try {
      await api(`/instances/${instanceId}`, { method: 'PATCH', body: { agent: { name, company, extra } } })
      await qc.invalidateQueries({ queryKey: qk.dashboard })
      notifications.show({ color: 'teal', message: 'Configuração do agente salva.' })
    } catch (e) {
      toast(e)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Drawer opened={!!instanceId} onClose={onClose} position="left" size="lg" title={`Agente SDR · ${inst?.label ?? ''}`} scrollAreaComponent={ScrollArea.Autosize}>
      {inst && (
        <Stack gap="md">
          {!canEdit && <Alert color="yellow">Você pode ver, mas não editar. Peça permissão de “subir documentos” a um administrador.</Alert>}
          <Group grow align="flex-start">
            <TextInput label="Nome do SDR" value={name} onChange={(e) => setName(e.currentTarget.value)} disabled={!canEdit} />
            <TextInput label="Empresa" value={company} onChange={(e) => setCompany(e.currentTarget.value)} disabled={!canEdit} />
          </Group>
          <Textarea label="Instruções extras" description="Regras específicas desta instância (tom, público, o que nunca dizer…)." autosize minRows={3} maxRows={8} value={extra} onChange={(e) => setExtra(e.currentTarget.value)} disabled={!canEdit} />
          {canEdit && (
            <Button onClick={save} loading={saving} variant="light">
              Salvar identidade e instruções
            </Button>
          )}
          <Divider label="Documentos de treinamento (3 entradas)" labelPosition="left" />
          {DOC_SLOTS.map((s) => (
            <Slot key={s.slot} instanceId={inst.id} slot={s} docs={docs} canEdit={canEdit} />
          ))}
          <Text size="xs" c="dimmed">
            O agente lê estes textos como exemplos de atuação. Documentos grandes são cortados (≈7 mil caracteres cada). O SDR sempre fala português e nunca revela dados de outros clientes.
          </Text>
        </Stack>
      )}
    </Drawer>
  )
}
