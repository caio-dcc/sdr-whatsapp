'use client'

import { Fragment, useEffect, useRef, useState } from 'react'
import { ActionIcon, Alert, Badge, Button, Group, Menu, Modal, Stack, Text, TextInput, Textarea, Tooltip } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { IconArrowRight, IconCalendarEvent, IconCheck, IconSettings, IconGitCommit, IconHandStop, IconPlayerPlay, IconRobot, IconSend, IconTrash, IconUser, IconX } from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import type { ConversationDetail, Message } from '@shared/types'
import { api } from '@/lib/api'
import { dm, hm, phoneFmt } from '@/lib/format'
import { qk, useConversation, useMe } from '@/lib/queries'
import { useUi } from '@/lib/store'
import { useDeleteConversation } from './ConversationLists'
import { ConversationTimelineModal } from './ConversationTimelineModal'
import { Empty, OutcomeBadge, PanelShell, ScoreBadge } from './common'
import { TraitBars } from './TraitBars'
import { VoiceRecorder } from './VoiceRecorder'

const toast = (e: unknown) => notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })

/** áudio (player) ou imagem/figurinha da mensagem; baixa do WhatsApp na 1ª vez */
function MediaView({ m }: { m: Message }) {
  const [failed, setFailed] = useState(false)
  const src = `/api/messages/${m.id}/media`
  if (failed) return <Text size="xs" c="gray.4" fs="italic">{m.media === 'audio' ? 'Áudio indisponível (expirou no WhatsApp)' : 'Imagem indisponível (expirou no WhatsApp)'}</Text>
  if (m.media === 'audio') return <audio controls preload="none" src={src} onError={() => setFailed(true)} style={{ height: 36, width: 240, maxWidth: '100%' }} />
  return (
    <a href={src} target="_blank" rel="noreferrer">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={m.media === 'sticker' ? 'Figurinha' : 'Imagem'} loading="lazy" onError={() => setFailed(true)} style={{ display: 'block', maxWidth: '100%', maxHeight: m.media === 'sticker' ? 130 : 260, borderRadius: 6 }} />
    </a>
  )
}
/** formatação do WhatsApp: *negrito* e _itálico_ */
function WaText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*[^*\n]+\*|_[^_\n]+_)/g).map((p, i) =>
        p.length > 2 && p.startsWith('*') && p.endsWith('*') ? <b key={i}>{p.slice(1, -1)}</b> : p.length > 2 && p.startsWith('_') && p.endsWith('_') ? <i key={i}>{p.slice(1, -1)}</i> : <Fragment key={i}>{p}</Fragment>,
      )}
    </>
  )
}
const PLACEHOLDER = /^\((áudio|imagem|mensagem sem texto)/

function Bubble({ m, name, phone }: { m: Message; name: string | null; phone: string | null }) {
  if (m.author === 'system') {
    return (
      <Text size="xs" c="dimmed" ta="center" className="bubble" px="md" py={2}>
        {m.text}
      </Text>
    )
  }
  const mine = m.direction === 'out'
  const color = m.author === 'lead' ? 'var(--mantine-color-dark-5)' : m.author === 'human' ? 'var(--mantine-color-blue-9)' : 'var(--mantine-color-teal-9)'
  return (
    <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div className="max-w-[82%] rounded-lg px-2.5 py-1.5" style={{ background: color }}>
        {mine && (
          <Group gap={4} mb={2}>
            {m.author === 'agent' ? <IconRobot size={11} /> : <IconUser size={11} />}
            <Text size="calc(10px + 0.1rem)" c="gray.4" fw={600} title={phone ? phoneFmt(phone) : undefined}>
              {m.author === 'agent' ? 'SDR (IA)' : (name ?? (phone ? phoneFmt(phone) : 'Atendente'))}
            </Text>
          </Group>
        )}
        {m.media && <MediaView m={m} />}
        {m.text && !(m.media === 'sticker' || (m.direction === 'in' && PLACEHOLDER.test(m.text))) && (
          <Text size="sm" className="bubble" mt={m.media ? 4 : 0}>
            <WaText text={m.text} />
          </Text>
        )}
        <Text size="calc(10px + 0.1rem)" c="gray.5" ta="right" mt={2}>
          {hm(m.ts)}
        </Text>
      </div>
    </div>
  )
}

function Thread({ conv }: { conv: ConversationDetail }) {
  const end = useRef<HTMLDivElement>(null)
  const last = conv.messages[conv.messages.length - 1]?.id
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [conv.id, last])
  return (
    <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-1.5 overflow-auto p-3">
      {conv.messages.map((m) => (
        <Bubble key={m.id} m={m} name={conv.instanceLabel} phone={conv.fromPhone} />
      ))}
      <div ref={end} />
    </div>
  )
}

interface BookResult {
  startTs: number
  sellerName: string
  calendar: boolean
  notified: boolean
  warnings: string[]
}

/** "Agendar reunião no Bitrix": a IA lê a conversa e agenda no calendário de um vendedor sorteado do agente, avisando-o no Bitrix */
function BookMeeting({ conv, onDone }: { conv: ConversationDetail; onDone: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false)
  const [when, setWhen] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      const r = await api<BookResult>(`/conversations/${conv.id}/book-meeting`, { body: when ? { inicio: when } : {} })
      notifications.show({ color: 'teal', title: 'Reunião agendada', message: `${dm(r.startTs)} com ${r.sellerName}${r.calendar ? ' · no calendário do Bitrix' : ''}${r.notified ? ' · vendedor avisado' : ''}.` })
      for (const w of r.warnings) notifications.show({ color: 'orange', message: w })
      setOpen(false)
      setWhen('')
      await onDone()
    } catch (e) {
      toast(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button size="compact-xs" variant="light" color="teal" leftSection={<IconCalendarEvent size={13} />} onClick={() => setOpen(true)}>
        {conv.meeting ? 'Reagendar no Bitrix' : 'Agendar reunião no Bitrix'}
      </Button>
      <Modal opened={open} onClose={() => setOpen(false)} title="Agendar reunião no Bitrix" centered size="sm">
        <Stack gap="sm">
          <Text size="sm">
            A IA lê a conversa, descobre o dia e o horário combinados e cria o compromisso no calendário do Bitrix de um vendedor sorteado entre os do agente. Esse vendedor recebe uma mensagem com o resumo.
          </Text>
          <TextInput type="datetime-local" label="Horário (opcional)" description="Deixe vazio para a IA descobrir pela conversa. Horário de Brasília." value={when} onChange={(e) => setWhen(e.currentTarget.value)} />
          <Button onClick={run} loading={busy} leftSection={<IconCalendarEvent size={14} />}>
            {when ? 'Agendar neste horário' : 'Agendar pela conversa'}
          </Button>
        </Stack>
      </Modal>
    </>
  )
}

export function ChatPanel() {
  const id = useUi((s) => s.selectedConversationId)
  const { data: conv } = useConversation(id)
  const { data: me } = useMe()
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [timelineOpen, setTimelineOpen] = useState(false)
  const del = useDeleteConversation()

  // abrir a conversa zera o contador de não lidas
  useEffect(() => {
    if (id && conv && conv.id === id && conv.unread > 0) void api(`/conversations/${id}/read`, { method: 'POST', body: {} }).then(() => qc.invalidateQueries({ queryKey: qk.dashboard }))
  }, [id, conv, qc])
  useEffect(() => setText(''), [id])

  if (!id || !conv || conv.id !== id) {
    return (
      <PanelShell tour="chat" title="Conversa ativa" icon={<IconUser size={16} />}>
        <Empty>Selecione uma conversa à esquerda para acompanhar em tempo real e, se precisar, assumir o atendimento.</Empty>
      </PanelShell>
    )
  }

  const canTake = !!me?.canTakeover
  const closed = conv.mode === 'closed'
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
      await qc.invalidateQueries({ queryKey: qk.dashboard })
      await qc.invalidateQueries({ queryKey: qk.conversation(conv.id) })
    } catch (e) {
      toast(e)
    } finally {
      setBusy(false)
    }
  }
  const send = () => {
    const t = text.trim()
    if (!t) return
    void act(async () => {
      await api(`/conversations/${conv.id}/messages`, { body: { text: t } })
      setText('')
    })
  }

  return (
    <PanelShell
      tour="chat"
      title="Conversa ativa"
      icon={<IconUser size={16} />}
      right={
        canTake && (
          <Group gap={6} wrap="nowrap">
            {conv.mode === 'human' && !conv.needsHuman ? (
              <Button size="compact-xs" variant="light" leftSection={<IconPlayerPlay size={13} />} loading={busy} onClick={() => act(() => api(`/conversations/${conv.id}/release`, { body: {} }))}>
                Devolver ao agente
              </Button>
            ) : !closed ? (
              <Button size="compact-xs" leftSection={<IconHandStop size={13} />} loading={busy} onClick={() => act(() => api(`/conversations/${conv.id}/takeover`, { body: {} }))}>
                Assumir conversa
              </Button>
            ) : null}
            <Menu position="bottom-end" withinPortal>
              <Menu.Target>
                <ActionIcon variant="subtle" size="sm" aria-label="Mais ações">
                  <IconSettings size={14} />
                </ActionIcon>
              </Menu.Target>
              <Menu.Dropdown>
                {!closed && (
                  <>
                    <Menu.Item leftSection={<IconCheck size={14} />} color="brand" onClick={() => act(() => api(`/conversations/${conv.id}/close`, { body: { outcome: 'success' } }))}>
                      Marcar como concluída
                    </Menu.Item>
                    <Menu.Item leftSection={<IconX size={14} />} color="red" onClick={() => act(() => api(`/conversations/${conv.id}/close`, { body: { outcome: 'failed' } }))}>
                      Marcar como falha
                    </Menu.Item>
                    <Menu.Divider />
                  </>
                )}
                <Menu.Item leftSection={<IconTrash size={14} />} color="red" onClick={() => del(conv)}>
                  Excluir conversa
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
        )
      }
    >
      <div className="flex h-full min-h-0 flex-col">
        <Stack
          gap={4}
          p="xs"
          className="flex-none border-b border-[var(--mantine-color-dark-5)] cursor-pointer transition-colors hover:bg-[var(--mantine-color-dark-6)]"
          onClick={() => setTimelineOpen(true)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              setTimelineOpen(true)
            }
          }}
          title="Clique para ver a Linha do Tempo e o Resumo Minucioso"
        >
          <Group justify="space-between" wrap="nowrap">
            <Group gap={8} wrap="nowrap" align="center">
              <Text fw={600} truncate>
                {conv.leadName ?? phoneFmt(conv.leadPhone)}
              </Text>
              <Badge size="xs" variant="light" color="brand" leftSection={<IconGitCommit size={11} />}>
                Linha do Tempo
              </Badge>
            </Group>
            <Group gap={8} wrap="nowrap">
              {!closed && <ScoreBadge score={conv.score} wide />}
              {closed ? <OutcomeBadge c={conv} /> : <Badge size="sm" color={conv.mode === 'human' ? 'blue' : 'brand'}>{conv.mode === 'human' ? (conv.needsHuman ? 'Aguardando humano' : `Humano${conv.assignedTo ? ` · ${conv.assignedTo}` : ''}`) : 'Agente SDR'}</Badge>}
            </Group>
          </Group>
          <Group gap={4} wrap="nowrap">
            <Text size="xs" c="brand.4" truncate>
              {conv.instanceLabel ?? 'sem número'} · {phoneFmt(conv.fromPhone)}
            </Text>
            <IconArrowRight size={12} style={{ flex: 'none' }} />
            <Text size="xs" c="dimmed" truncate>
              {phoneFmt(conv.leadPhone)}
            </Text>
            <Text size="xs" c="dimmed" ml="auto" style={{ flex: 'none' }}>
              iniciada {dm(conv.createdAt)}
            </Text>
          </Group>
          <TraitBars conv={conv} />
          {(conv.meeting || canTake) && (
            <Group gap={6} wrap="nowrap" justify="space-between" onClick={(e) => e.stopPropagation()}>
              {conv.meeting ? (
                <Group gap={6} wrap="nowrap" miw={0}>
                  <IconCalendarEvent size={14} style={{ flex: 'none' }} />
                  <Text size="xs" truncate>
                    Reunião {dm(conv.meeting.startTs)} · {conv.meeting.assigneeName ?? 'sem vendedor'}
                  </Text>
                </Group>
              ) : (
                <span />
              )}
              {canTake && (
                <BookMeeting
                  conv={conv}
                  onDone={async () => {
                    await qc.invalidateQueries({ queryKey: qk.dashboard })
                    await qc.invalidateQueries({ queryKey: qk.conversation(conv.id) })
                    await qc.invalidateQueries({ queryKey: ['meetings'] })
                  }}
                />
              )}
            </Group>
          )}
          {conv.needsHuman && !closed && (
            <Alert color="orange" p={6} variant="light">
              <Text size="xs">Esta conversa pede atendimento humano. Assuma para responder.</Text>
            </Alert>
          )}
        </Stack>

        <Thread conv={conv} />

        <ConversationTimelineModal
          opened={timelineOpen}
          onClose={() => setTimelineOpen(false)}
          conv={conv}
        />

        <div className="flex-none border-t border-[var(--mantine-color-dark-5)] p-2">
          {canTake ? (
            <Group gap={6} align="flex-end" wrap="nowrap">
              <Textarea
                flex={1}
                autosize
                minRows={1}
                maxRows={4}
                value={text}
                onChange={(e) => setText(e.currentTarget.value)}
                placeholder={conv.mode === 'human' ? 'Escreva sua mensagem…' : closed ? 'Enviar reabre a conversa como atendimento humano' : 'Enviar assume a conversa (o agente é pausado)'}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    send()
                  }
                }}
              />
              <VoiceRecorder
                conversationId={conv.id}
                onSent={async () => {
                  await qc.invalidateQueries({ queryKey: qk.dashboard })
                  await qc.invalidateQueries({ queryKey: qk.conversation(conv.id) })
                }}
              />
              <Tooltip label="Enviar (Enter)">
                <ActionIcon size={36} onClick={send} loading={busy} disabled={!text.trim()} aria-label="Enviar">
                  <IconSend size={16} />
                </ActionIcon>
              </Tooltip>
            </Group>
          ) : (
            <Text size="xs" c="dimmed" ta="center">
              Você não tem permissão para assumir conversas. Peça a um administrador em Permissões.
            </Text>
          )}
        </div>
      </div>
    </PanelShell>
  )
}
