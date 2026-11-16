'use client'

import { useEffect, useRef, useState } from 'react'
import { ActionIcon, Alert, Badge, Button, Group, Menu, Stack, Text, Textarea, Tooltip } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { IconArrowRight, IconCalendarEvent, IconCheck, IconChevronDown, IconHandStop, IconPlayerPlay, IconRobot, IconSend, IconTrash, IconUser, IconX } from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import type { ConversationDetail, Message } from '@shared/types'
import { api } from '@/lib/api'
import { dm, hm, phoneFmt } from '@/lib/format'
import { qk, useConversation, useMe } from '@/lib/queries'
import { useUi } from '@/lib/store'
import { useDeleteConversation } from './ConversationLists'
import { Empty, OutcomeBadge, PanelShell, ScoreBadge } from './common'

const toast = (e: unknown) => notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })

function Bubble({ m }: { m: Message }) {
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
            <Text size="10px" c="gray.4" fw={600}>
              {m.author === 'agent' ? 'SDR (IA)' : 'Atendente'}
            </Text>
          </Group>
        )}
        <Text size="sm" className="bubble">
          {m.text}
        </Text>
        <Text size="10px" c="gray.5" ta="right" mt={2}>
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
        <Bubble key={m.id} m={m} />
      ))}
      <div ref={end} />
    </div>
  )
}

export function ChatPanel() {
  const id = useUi((s) => s.selectedConversationId)
  const { data: conv } = useConversation(id)
  const { data: me } = useMe()
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const del = useDeleteConversation()

  // abrir a conversa zera o contador de não lidas
  useEffect(() => {
    if (id && conv && conv.id === id && conv.unread > 0) void api(`/conversations/${id}/read`, { method: 'POST', body: {} }).then(() => qc.invalidateQueries({ queryKey: qk.dashboard }))
  }, [id, conv, qc])
  useEffect(() => setText(''), [id])

  if (!id || !conv || conv.id !== id) {
    return (
      <PanelShell title="Conversa ativa" icon={<IconUser size={16} />}>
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
      title="Conversa ativa"
      icon={<IconUser size={16} />}
      right={
        canTake && (
          <Group gap={6} wrap="nowrap">
            {conv.mode === 'human' ? (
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
                  <IconChevronDown size={14} />
                </ActionIcon>
              </Menu.Target>
              <Menu.Dropdown>
                {!closed && (
                  <>
                    <Menu.Item leftSection={<IconCheck size={14} />} color="teal" onClick={() => act(() => api(`/conversations/${conv.id}/close`, { body: { outcome: 'success' } }))}>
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
        <Stack gap={4} p="xs" className="flex-none border-b border-[var(--mantine-color-dark-5)]">
          <Group justify="space-between" wrap="nowrap">
            <Text fw={600} truncate>
              {conv.leadName ?? phoneFmt(conv.leadPhone)}
            </Text>
            <Group gap={8} wrap="nowrap">
              {!closed && <ScoreBadge score={conv.score} wide />}
              {closed ? <OutcomeBadge c={conv} /> : <Badge size="sm" variant="light" color={conv.mode === 'human' ? 'blue' : 'teal'}>{conv.mode === 'human' ? `Humano${conv.assignedTo ? ` · ${conv.assignedTo}` : ''}` : 'Agente SDR'}</Badge>}
            </Group>
          </Group>
          <Group gap={4} wrap="nowrap">
            <Text size="xs" c="teal.4" truncate>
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
          {conv.meeting && (
            <Group gap={6} wrap="nowrap">
              <IconCalendarEvent size={14} />
              <Text size="xs" truncate>
                Reunião {dm(conv.meeting.startTs)} · {conv.meeting.assigneeName ?? 'sem vendedor'}
              </Text>
            </Group>
          )}
          {conv.needsHuman && !closed && (
            <Alert color="orange" p={6} variant="light">
              <Text size="xs">Esta conversa pede atendimento humano. Assuma para responder.</Text>
            </Alert>
          )}
        </Stack>

        <Thread conv={conv} />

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
