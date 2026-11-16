'use client'

import { Loader, Text, type MantineSize } from '@mantine/core'

/**
 * Carregamento "em bloco", sempre centralizado no espaço disponível. O desenho do spinner (linhas retas) vem do
 * tema do Mantine (Providers.tsx), o mesmo usado em botões e campos. Use `fill` para ocupar a área inteira.
 */
export function Loading({ label, size = 'md', fill = false }: { label?: string; size?: MantineSize | number; fill?: boolean }) {
  return (
    <div role="status" className={`flex w-full flex-col items-center justify-center gap-2 py-6${fill ? ' h-full min-h-40' : ''}`}>
      {fill ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/brand/simbolo-loading-transparente-escuro.svg" alt="Carregando" width={96} height={96} />
      ) : (
        <Loader size={size} />
      )}
      {label && (
        <Text size="xs" c="dimmed">
          {label}
        </Text>
      )}
    </div>
  )
}
