import type { Metadata, Viewport } from 'next'
import { Providers } from '@/components/Providers'
import './globals.css'

export const metadata: Metadata = {
  title: 'Hermes Agents',
  description: 'Operação de prospecção por WhatsApp com agentes SDR (Baileys + LangChain) integrada ao Bitrix24',
}
export const viewport: Viewport = { themeColor: '#0E1116' }

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // tema sempre escuro: o atributo fixo no <html> substitui o ColorSchemeScript (que gera o aviso de <script> do React 19)
    <html lang="pt-BR" data-mantine-color-scheme="dark" suppressHydrationWarning>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
