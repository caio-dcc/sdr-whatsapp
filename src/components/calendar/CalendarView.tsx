'use client'

import { memo, useMemo, useState } from 'react'
import { ActionIcon, Avatar, Badge, Button, Group, Loader, Stack, Text, Title, Tooltip } from '@mantine/core'
import { OptionPicker } from '@/components/OptionPicker'
import { notifications } from '@mantine/notifications'
import { IconCheck, IconChevronLeft, IconChevronRight, IconX } from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import type { Meeting } from '@shared/types'
import { api } from '@/lib/api'
import { dayjs, fullDay, hm, phoneFmt } from '@/lib/format'
import { useMe, useMeetings } from '@/lib/queries'
import { ClientList } from './ClientList'
import { PerformancePanel } from './PerformancePanel'

const WEEK = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const firstName = (n: string | null) => (n ? n.split(' ')[0] : 'Sem vendedor')

const Cell = memo(function Cell({ day, inMonth, today, selected, items, onPick }: { day: string; inMonth: boolean; today: boolean; selected: boolean; items: Meeting[]; onPick: (d: string) => void }) {
  const names = [...new Set(items.map((m) => firstName(m.assigneeName)))]
  return (
    <button
      type="button"
      onClick={() => onPick(day)}
      className="flex min-h-[51px] flex-col gap-1 rounded-md border p-1.5 text-left"
      style={{
        opacity: inMonth ? 1 : 0.4,
        borderColor: selected ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-dark-5)',
        background: selected ? 'color-mix(in srgb, var(--mantine-primary-color-filled) 18%, transparent)' : 'var(--mantine-color-dark-7)',
      }}
    >
      <Group justify="space-between" gap={4}>
        <Text size="xs" fw={today ? 800 : 500} c={today ? 'teal.4' : undefined}>
          {Number(day.slice(8))}
        </Text>
        {items.length > 0 && (
          <Badge size="xs" circle>
            {items.length}
          </Badge>
        )}
      </Group>
      {names.slice(0, 2).map((n) => (
        <Text key={n} size="calc(10px + 0.1rem)" c="dimmed" truncate>
          {n}
        </Text>
      ))}
      {names.length > 2 && (
        <Text size="calc(10px + 0.1rem)" c="dimmed">
          +{names.length - 2}
        </Text>
      )}
    </button>
  )
})

export function CalendarView() {
  const { data: me } = useMe()
  const qc = useQueryClient()
  const [month, setMonth] = useState(() => dayjs().startOf('month'))
  const [selected, setSelected] = useState(() => dayjs().format('YYYY-MM-DD'))
  const [who, setWho] = useState<string | null>(null)

  const gridStart = month.startOf('week')
  const days = useMemo(() => Array.from({ length: 42 }, (_, i) => gridStart.add(i, 'day')), [gridStart])
  const { data = [], isFetching } = useMeetings(gridStart.valueOf(), gridStart.add(42, 'day').valueOf())

  const people = useMemo(() => [...new Map(data.filter((m) => m.assigneeId).map((m) => [m.assigneeId!, m.assigneeName ?? 'Sem nome'])).entries()].map(([value, label]) => ({ value, label })), [data])
  const filtered = useMemo(() => (who ? data.filter((m) => m.assigneeId === who) : data), [data, who])
  const byDay = useMemo(() => {
    const map = new Map<string, Meeting[]>()
    for (const m of filtered) {
      const k = dayjs(m.startTs).format('YYYY-MM-DD')
      map.set(k, [...(map.get(k) ?? []), m])
    }
    return map
  }, [filtered])

  const dayItems = byDay.get(selected) ?? []
  const grouped = useMemo(() => {
    const g = new Map<string, Meeting[]>()
    for (const m of dayItems) g.set(m.assigneeName ?? 'Sem vendedor atribuído', [...(g.get(m.assigneeName ?? 'Sem vendedor atribuído') ?? []), m])
    return [...g.entries()]
  }, [dayItems])

  const mark = async (m: Meeting, status: 'done' | 'cancelled') => {
    try {
      await api(`/meetings/${m.id}`, { method: 'PATCH', body: { status } })
      await qc.invalidateQueries({ queryKey: ['meetings'] })
    } catch (e) {
      notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })
    }
  }
  const today = dayjs().format('YYYY-MM-DD')

  return (
    <div className="scroll-thin flex h-full flex-col gap-3 overflow-auto p-4 lg:flex-row">
      <Stack className="min-w-0 flex-[3]" gap="sm">
        {/* calendário 35% menor (largura e altura das células) */}
        <Stack gap="sm" className="w-[65%] min-w-[460px] max-w-full">
        <Group justify="space-between">
          <Group gap="xs">
            <Title order={3} className="first-letter:uppercase">
              {month.format('MMMM [de] YYYY')}
            </Title>
            {isFetching && <Loader size="xs" />}
          </Group>
          <Group gap="xs">
            <OptionPicker size="xs" placeholder="Todos os atribuídos" data={people} value={who} onChange={setWho} clearable w={190} />
            <Button size="xs" variant="light" onClick={() => { setMonth(dayjs().startOf('month')); setSelected(today) }}>
              Hoje
            </Button>
            <ActionIcon variant="light" onClick={() => setMonth(month.subtract(1, 'month'))} aria-label="Mês anterior">
              <IconChevronLeft size={16} />
            </ActionIcon>
            <ActionIcon variant="light" onClick={() => setMonth(month.add(1, 'month'))} aria-label="Próximo mês">
              <IconChevronRight size={16} />
            </ActionIcon>
          </Group>
        </Group>
        <div className="grid grid-cols-7 gap-1">
          {WEEK.map((d) => (
            <Text key={d} size="xs" c="dimmed" ta="center" fw={600}>
              {d}
            </Text>
          ))}
          {days.map((d) => {
            const k = d.format('YYYY-MM-DD')
            return <Cell key={k} day={k} inMonth={d.month() === month.month()} today={k === today} selected={k === selected} items={byDay.get(k) ?? []} onPick={setSelected} />
          })}
        </div>
        </Stack>
        <PerformancePanel />
      </Stack>

      <Stack className="min-w-0 flex-[2] lg:h-full lg:min-h-0" gap="sm">
        <div>
          <Title order={4} className="first-letter:uppercase">
            {fullDay(dayjs(selected).valueOf())}
          </Title>
          <Text size="sm" c="dimmed">
            {dayItems.length ? `${dayItems.length} atendimento(s) · ${grouped.length} atribuído(s)` : 'Nenhum atendimento neste dia.'}
          </Text>
        </div>
        {grouped.map(([name, list]) => (
          <Stack key={name} gap={6}>
            <Group gap="xs">
              <Avatar size={24} color="brand" variant="light">
                {name.slice(0, 1)}
              </Avatar>
              <Text fw={600} size="sm">
                {name}
              </Text>
              <Badge size="xs">
                {list.length}
              </Badge>
            </Group>
            {list.map((m) => (
              <div key={m.id} className="rounded-md border border-[var(--mantine-color-dark-5)] bg-[var(--mantine-color-dark-7)] p-2">
                <Group justify="space-between" wrap="nowrap" align="flex-start">
                  <Stack gap={2} miw={0}>
                    <Group gap={6}>
                      <Text size="sm" fw={700}>
                        {hm(m.startTs)}–{hm(m.endTs)}
                      </Text>
                      {m.status === 'done' && <Badge size="xs" color="brand">Realizada</Badge>}
                      {m.status === 'scheduled' && m.startTs < Date.now() && <Badge size="xs" color="yellow">Pendente de baixa</Badge>}
                    </Group>
                    <Text size="sm" truncate>
                      {m.leadName ?? phoneFmt(m.leadPhone)}
                    </Text>
                    <Text size="xs" c="dimmed" truncate>
                      {phoneFmt(m.leadPhone)}
                      {m.bitrixEventId ? ' · no Bitrix' : ''}
                    </Text>
                    {m.notes && (
                      <Text size="xs" c="dimmed" lineClamp={2}>
                        {m.notes}
                      </Text>
                    )}
                  </Stack>
                  {me?.canTakeover && m.status === 'scheduled' && (
                    <Group gap={2} wrap="nowrap">
                      <Tooltip label="Marcar como realizada">
                        <ActionIcon variant="subtle" color="brand" onClick={() => mark(m, 'done')} aria-label="Realizada">
                          <IconCheck size={16} />
                        </ActionIcon>
                      </Tooltip>
                      <Tooltip label="Cancelar">
                        <ActionIcon variant="subtle" color="red" onClick={() => mark(m, 'cancelled')} aria-label="Cancelar">
                          <IconX size={16} />
                        </ActionIcon>
                      </Tooltip>
                    </Group>
                  )}
                </Group>
              </div>
            ))}
          </Stack>
        ))}
        <ClientList />
      </Stack>
    </div>
  )
}
