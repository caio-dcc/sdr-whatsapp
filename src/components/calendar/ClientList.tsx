'use client'

import { memo, useDeferredValue, useMemo, useState } from 'react'
import { Badge, Group, Loader, Text, TextInput } from '@mantine/core'
import { IconSearch } from '@tabler/icons-react'
import { phoneFmt } from '@/lib/format'
import { useClients, type ClientRow } from '@/lib/queries'

const STATUS: Record<string, { label: string; color: string }> = {
  new: { label: 'Aguardando', color: 'gray' },
  queued: { label: 'Na fila', color: 'gray' },
  contacted: { label: 'Contatado', color: 'blue' },
  replied: { label: 'Respondeu', color: 'cyan' },
  won: { label: 'Sucesso', color: 'teal' },
  lost: { label: 'Perdido', color: 'red' },
  opted_out: { label: 'Pediu para parar', color: 'orange' },
  invalid: { label: 'Inválido', color: 'red' },
}

const digits = (s: string) => s.replace(/\D/g, '')

const Row = memo(function Row({ c }: { c: ClientRow }) {
  const st = STATUS[c.status] ?? { label: c.status, color: 'gray' }
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border border-[var(--mantine-color-dark-5)] bg-[var(--mantine-color-dark-7)] px-2.5 py-2">
      <div className="min-w-0">
        <Text size="sm" fw={600} truncate>
          {c.name ?? 'Sem nome'}
        </Text>
        <Text size="xs" c="dimmed" truncate>
          {phoneFmt(c.phone)}
        </Text>
      </div>
      <Badge size="xs" variant="light" color={st.color} className="flex-none">
        {st.label}
      </Badge>
    </div>
  )
})

/** lista de todos os clientes (leads) com busca por nome ou telefone */
export function ClientList() {
  const { data = [], isLoading, isError } = useClients()
  const [q, setQ] = useState('')
  const term = useDeferredValue(q.trim().toLowerCase())

  const rows = useMemo(() => {
    if (!term) return data
    const d = digits(term)
    return data.filter((c) => (c.name ?? '').toLowerCase().includes(term) || (d && digits(c.phone).includes(d)))
  }, [data, term])

  return (
    <section className="flex min-h-[260px] flex-1 flex-col gap-2 lg:min-h-0" aria-label="Clientes">
      <Group justify="space-between" gap="xs">
        <Text fw={700} size="sm">
          Clientes
        </Text>
        <Text size="xs" c="dimmed">
          {term ? `${rows.length} de ${data.length}` : data.length}
        </Text>
      </Group>
      <TextInput size="xs" placeholder="Buscar por nome ou telefone" value={q} onChange={(e) => setQ(e.currentTarget.value)} leftSection={<IconSearch size={14} />} />
      <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-1.5 overflow-auto pr-1">
        {isLoading && <Loader size="xs" className="self-center" />}
        {isError && (
          <Text size="xs" c="red">
            Não foi possível carregar os clientes.
          </Text>
        )}
        {!isLoading && !isError && rows.length === 0 && (
          <Text size="xs" c="dimmed">
            {term ? 'Nenhum cliente encontrado.' : 'Nenhum cliente cadastrado.'}
          </Text>
        )}
        {rows.map((c) => (
          <Row key={c.id} c={c} />
        ))}
      </div>
    </section>
  )
}
