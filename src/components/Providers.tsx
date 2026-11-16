'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { ActionIcon, InputWrapper, Avatar, Badge, Button, Loader, MantineColorsTuple, MantineProvider, Switch, ThemeIcon, createTheme } from '@mantine/core'
import { DatesProvider } from '@mantine/dates'
import { ModalsProvider } from '@mantine/modals'
import { Notifications } from '@mantine/notifications'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import 'dayjs/locale/pt-br'
import { WS_URL } from '@/lib/api'
import { onRealtime } from '@/lib/queries'
import type { RealtimeMsg } from '@shared/types'
import { AuthGate } from './AuthGate'
import { ClickPulse } from './ClickPulse'
import { StraightSpinner } from './StraightLoader'

// Paleta global baseada em rgba(75, 122, 24, 1) (#4b7a18)
const brand: MantineColorsTuple = [
  '#f2f8eb',
  '#e2efd4',
  '#c4dea9',
  '#a4cb7d',
  '#84b653',
  '#659931',
  '#4b7a18', // shade 6: rgba(75, 122, 24, 1)
  '#406814',
  '#335410',
  '#253d0b',
]

const theme = createTheme({
  colors: {
    brand,
  },
  primaryColor: 'brand',
  primaryShade: 6,
  // fonte do sistema: nada para baixar (performance)
  fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  // fonte geral +0.1rem em relação ao padrão do Mantine (xs .75 · sm .875 · md 1 · lg 1.125 · xl 1.25)
  fontSizes: { xs: '0.85rem', sm: '0.975rem', md: '1.1rem', lg: '1.225rem', xl: '1.35rem' },
  headings: {
    fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    // títulos também +0.1rem (h1 2.125 · h2 1.625 · h3 1.375 · h4 1.125 · h5 1 · h6 .875)
    sizes: {
      h1: { fontSize: '2.225rem' },
      h2: { fontSize: '1.725rem' },
      h3: { fontSize: '1.475rem' },
      h4: { fontSize: '1.225rem' },
      h5: { fontSize: '1.1rem' },
      h6: { fontSize: '0.975rem' },
    },
  },
  defaultRadius: 'md',
  components: {
    ActionIcon: ActionIcon.extend({ defaultProps: { radius: 'sm' } }),
    ThemeIcon: ThemeIcon.extend({ defaultProps: { radius: 'sm' } }),
    Avatar: Avatar.extend({ defaultProps: { radius: 'sm' } }),
    Button: Button.extend({ defaultProps: { radius: 'sm' } }),
    // único loader do sistema: linhas retas (substitui o oval do Mantine em botões, listas, modais…)
    Loader: Loader.extend({ defaultProps: { type: 'straight', loaders: { ...Loader.defaultLoaders, straight: StraightSpinner } } }),
    // todos os badges: sólidos, cantos quase retos, verde padrão (cores semânticas continuam por badge)
    Badge: Badge.extend({ defaultProps: { color: 'brand', radius: 'xs', variant: 'filled', autoContrast: true } }),
    // todo label de campo (TextInput, Select, Textarea, NumberInput…) tem 5px de respiro até o input
    InputWrapper: InputWrapper.extend({ styles: { label: { marginBottom: 5 } } }),
    // switches retangulares com cantos suaves
    Switch: Switch.extend({ defaultProps: { radius: 'xs' } }),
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
            <ClickPulse />
            <Realtime client={client} enabled={authed} />
            <AuthGate onAuth={setAuthed}>{children}</AuthGate>
          </ModalsProvider>
        </DatesProvider>
      </MantineProvider>
    </QueryClientProvider>
  )
}
