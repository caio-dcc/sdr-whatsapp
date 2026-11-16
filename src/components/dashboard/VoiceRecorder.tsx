'use client'

import { useEffect, useRef, useState } from 'react'
import { ActionIcon, Group, Text, Tooltip } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { IconMicrophone, IconPlayerStopFilled, IconSend, IconX } from '@tabler/icons-react'

const MAX_SECONDS = 180
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
const fail = (message: string) => notifications.show({ color: 'red', message })

/** grava pelo microfone e envia como mensagem de voz (o servidor converte para o formato do WhatsApp) */
export function VoiceRecorder({ conversationId, onSent }: { conversationId: string; onSent: () => void | Promise<unknown> }) {
  const [state, setState] = useState<'idle' | 'recording' | 'sending'>('idle')
  const [secs, setSecs] = useState(0)
  const rec = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const stream = useRef<MediaStream | null>(null)
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const discard = useRef(false)

  const release = () => {
    clearInterval(timer.current)
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
  }
  // trocar de conversa ou sair da tela cancela a gravação
  useEffect(
    () => () => {
      discard.current = true
      if (rec.current?.state === 'recording') rec.current.stop()
      release()
    },
    [conversationId],
  )

  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return fail('Este navegador não permite gravar áudio (use HTTPS ou localhost).')
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true })
      stream.current = s
      const r = new MediaRecorder(s)
      chunks.current = []
      discard.current = false
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data)
      r.onstop = () => {
        release()
        if (discard.current) return setState('idle')
        void upload(new Blob(chunks.current, { type: r.mimeType || 'audio/webm' }))
      }
      rec.current = r
      r.start()
      setSecs(0)
      setState('recording')
      timer.current = setInterval(() => {
        setSecs((v) => {
          if (v + 1 >= MAX_SECONDS) r.state === 'recording' && r.stop()
          return v + 1
        })
      }, 1000)
    } catch {
      fail('Sem acesso ao microfone. Libere a permissão do navegador para gravar.')
    }
  }
  const stop = (send: boolean) => {
    discard.current = !send
    if (send) setState('sending')
    if (rec.current?.state === 'recording') rec.current.stop()
    else release()
  }
  const upload = async (blob: Blob) => {
    setState('sending')
    try {
      const res = await fetch(`/api/conversations/${conversationId}/audio`, { method: 'POST', headers: { 'Content-Type': blob.type || 'audio/webm' }, body: blob, credentials: 'same-origin' })
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null
        throw new Error(data?.error ?? `Erro ${res.status}`)
      }
      await onSent()
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e))
    } finally {
      setState('idle')
    }
  }

  if (state === 'idle') {
    return (
      <Tooltip label="Gravar e enviar áudio">
        <ActionIcon size={36} variant="light" onClick={start} aria-label="Gravar áudio">
          <IconMicrophone size={16} />
        </ActionIcon>
      </Tooltip>
    )
  }
  return (
    <Group gap={6} wrap="nowrap">
      <Text size="sm" c="red.4" fw={600} className="tabular-nums">
        ● {mmss(secs)}
      </Text>
      <Tooltip label="Cancelar">
        <ActionIcon size={36} variant="subtle" color="gray" onClick={() => stop(false)} disabled={state === 'sending'} aria-label="Cancelar gravação">
          <IconX size={16} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Parar e enviar">
        <ActionIcon size={36} color="red" onClick={() => stop(true)} loading={state === 'sending'} aria-label="Enviar áudio">
          {state === 'recording' ? <IconSend size={16} /> : <IconPlayerStopFilled size={16} />}
        </ActionIcon>
      </Tooltip>
    </Group>
  )
}
