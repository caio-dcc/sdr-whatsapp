import type { Metadata, Viewport } from 'next'
import { ColorSchemeScript } from '@mantine/core'
import { Providers } from '@/components/Providers'
import './globals.css'

export const metadata: Metadata = {
  title: 'Operação SDR · WhatsApp',
  description: 'Operação de prospecção por WhatsApp com agentes SDR (Baileys + LangChain) integrada ao Bitrix24',
}
export const viewport: Viewport = { themeColor: '#4b7a18' }

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        <ColorSchemeScript forceColorScheme="dark" />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
