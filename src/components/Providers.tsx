'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { ActionIcon, Avatar, Button, MantineProvider, ThemeIcon, createTheme } from '@mantine/core'
import { DatesProvider } from '@mantine/dates'
import { ModalsProvider } from '@mantine/modals'
import { Notifications } from '@mantine/notifications'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import 'dayjs/locale/pt-br'
import { WS_URL } from '@/lib/api'
import { onRealtime } from '@/lib/queries'
import type { RealtimeMsg } from '@shared/types'
import { AuthGate } from './AuthGate'

const theme = createTheme({
  primaryColor: 'teal',
  primaryShade: 6,
  // fonte do sistema: nada para baixar (performance)
  fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  headings: { fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
  defaultRadius: 'md',
  components: {
    ActionIcon: ActionIcon.extend({ defaultProps: { radius: 'sm' } }),
    ThemeIcon: ThemeIcon.extend({ defaultProps: { radius: 'sm' } }),
    Avatar: Avatar.extend({ defaultProps: { radius: 'sm' } }),
    Button: Button.extend({ defaultProps: { radius: 'sm' } }),
  },
})

/** WebSocket do servidor: reconecta sozinho; cada pacote é uma lista de "algo mudou" */
function Realtime({ client, enabled }: { client: QueryClient; enabled: boolean }) {
  useEffect(() => {
    if (!enabled) return
    let ws: WebSocket | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let closed = false
    const open = () => {
      try {
        ws = new WebSocket(WS_URL())
      } catch {
        return
      }
      ws.onmessage = (e) => {
        try {
          const parsed = JSON.parse(e.data as string) as RealtimeMsg | RealtimeMsg[]
          onRealtime(client, Array.isArray(parsed) ? parsed : [parsed])
        } catch {
          /* mensagem inválida */
        }
      }
      ws.onclose = () => {
        if (!closed) timer = setTimeout(open, 3000)
      }
    }
    open()
    return () => {
      closed = true
      clearTimeout(timer)
      ws?.close()
    }
  }, [client, enabled])
  return null
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 4000, refetchOnWindowFocus: true, retry: 1 } } }))
  const [authed, setAuthed] = useState(false)
  return (
    <QueryClientProvider client={client}>
      <MantineProvider theme={theme} forceColorScheme="dark">
        <DatesProvider settings={{ locale: 'pt-br', firstDayOfWeek: 0 }}>
          <ModalsProvider>
            <Notifications position="top-right" />
            <Realtime client={client} enabled={authed} />
            <AuthGate onAuth={setAuthed}>{children}</AuthGate>
          </ModalsProvider>
        </DatesProvider>
      </MantineProvider>
    </QueryClientProvider>
  )
}
