'use client'

import { useEffect, useState } from 'react'
import { Text } from '@mantine/core'

const TZ = 'America/Sao_Paulo'
const TIME = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
const DATE = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, weekday: 'short', day: '2-digit', month: '2-digit' })

/** relógio de São Paulo (Brasília), em segundos; independe do fuso do computador */
export function SaoPauloClock() {
  const [now, setNow] = useState<number | null>(null) // só no cliente: evita divergência de hidratação

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      setNow(Date.now())
      timer = setTimeout(tick, 1000 - (Date.now() % 1000)) // acerta na virada de cada segundo, sem acumular atraso
    }
    tick()
    return () => clearTimeout(timer)
  }, [])

  return (
    <div className="flex flex-col items-center gap-0.5 px-1 py-2 text-center" role="timer" aria-label="Horário de São Paulo">
      <Text fw={700} lh={1.1} size="md" className="tabular-nums" suppressHydrationWarning>
        {now === null ? '--:--:--' : TIME.format(now)}
      </Text>
      <Text size="calc(10px + 0.1rem)" c="dimmed" lh={1.2} className="first-letter:uppercase">
        {now === null ? ' ' : DATE.format(now).replace('.', '')}
      </Text>
      <Text size="calc(10px + 0.1rem)" c="dimmed" lh={1.2}>
        São Paulo
      </Text>
    </div>
  )
}
