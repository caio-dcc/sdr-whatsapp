'use client'

import { memo, useDeferredValue, useMemo, useState } from 'react'
import { Drawer, Group, Text, TextInput } from '@mantine/core'
import { IconSearch } from '@tabler/icons-react'
import type { Conversation } from '@shared/types'
import { ago, phoneFmt } from '@/lib/format'
import { Loading } from '@/components/Loading'
import { useClients } from '@/lib/queries'
import { useUi } from '@/lib/store'
import { ChatPanel } from '../dashboard/ChatPanel'
import { OutcomeBadge } from '../dashboard/common'

const digits = (s: string) => s.replace(/\D/g, '')

const Row = memo(function Row({ c, onOpen }: { c: Conversation; onOpen: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(c.id)}
      className="row-item flex w-full items-center justify-between gap-2 rounded-md border border-[var(--mantine-color-dark-5)] bg-[var(--mantine-color-dark-7)] px-2.5 py-2 text-left"
      title="Ver a conversa"
    >
      <div className="min-w-0">
        <Text size="sm" fw={600} truncate>
          {c.leadName ?? 'Sem nome'}
        </Text>
        <Text size="xs" c="dimmed" truncate>
          {phoneFmt(c.leadPhone)}
          {c.bitrixId ? ` · Card #${c.bitrixId}` : ''}
        </Text>
        {/* atendente: quem prospectou (nome e número da instância) */}
        <Text size="xs" c="teal.4" truncate>
          {c.instanceLabel ?? 'Sem instância'} · {phoneFmt(c.fromPhone)}
        </Text>
      </div>
      <div className="flex flex-none flex-col items-end gap-1">
        <OutcomeBadge c={c} />
        <Text size="calc(10px + 0.1rem)" c="dimmed">
          {ago(c.closedAt ?? c.lastMessageAt)}
        </Text>
      </div>
    </button>
  )
})

/** clientes do Bitrix cuja conversa foi concluída ou fracassou; clique abre a conversa */
export function ClientList() {
  const { data = [], isLoading, isError } = useClients()
  const select = useUi((s) => s.select)
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const term = useDeferredValue(q.trim().toLowerCase())

  const rows = useMemo(() => {
    if (!term) return data
    const d = digits(term)
    return data.filter(
      (c) =>
        (c.leadName ?? '').toLowerCase().includes(term) ||
        (c.instanceLabel ?? '').toLowerCase().includes(term) ||
        (d && (digits(c.leadPhone).includes(d) || digits(c.fromPhone ?? '').includes(d))) ||
        (c.bitrixId ?? '').includes(term.replace(/^#/, '')),
    )
  }, [data, term])

  const openConv = (id: string) => {
    select(id)
    setOpen(true)
  }

  return (
    <section data-tour="clients" className="flex min-h-[260px] flex-1 flex-col gap-2 lg:min-h-0" aria-label="Clientes">
      <Group justify="space-between" gap="xs">
        <Text fw={700} size="sm">
          Clientes
        </Text>
        <Text size="xs" c="dimmed">
          {term ? `${rows.length} de ${data.length}` : data.length}
        </Text>
      </Group>
      <TextInput size="xs" placeholder="Buscar por nome, telefone, atendente ou card" value={q} onChange={(e) => setQ(e.currentTarget.value)} leftSection={<IconSearch size={14} />} />
      <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-1.5 overflow-auto pr-1">
        {isLoading && <Loading size="sm" />}
        {isError && (
          <Text size="xs" c="red">
            Não foi possível carregar os clientes.
          </Text>
        )}
        {!isLoading && !isError && rows.length === 0 && (
          <Text size="xs" c="dimmed">
            {term ? 'Nenhum cliente encontrado.' : 'Nenhuma conversa concluída ou fracassada de contatos do Bitrix.'}
          </Text>
        )}
        {rows.map((c) => (
          <Row key={c.id} c={c} onOpen={openConv} />
        ))}
      </div>
      <Drawer opened={open} onClose={() => setOpen(false)} position="right" size="lg" padding={0} withCloseButton title="Conversa" styles={{ body: { height: 'calc(100% - 60px)' } }}>
        <ChatPanel />
      </Drawer>
    </section>
  )
}
