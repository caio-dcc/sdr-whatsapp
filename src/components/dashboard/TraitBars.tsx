'use client'

import { Badge, Group, Progress, Text, Tooltip } from '@mantine/core'
import { IconSparkles } from '@tabler/icons-react'
import type { Conversation } from '@shared/types'
import { TRIAGE_LABEL } from '@shared/types'
import { humanSeconds, slownessOf } from '@shared/score'

const TRIAGE_COLOR = { scheduled: 'brand', declined: 'red', interested: 'blue', undecided: 'gray' } as const

/** verde → amarelo → vermelho; `goodHigh`: valores altos são bons (entendimento) */
const tone = (v: number, goodHigh: boolean) => {
  const bad = goodHigh ? 10 - v : v
  return bad >= 7 ? 'red.6' : bad >= 4 ? 'yellow.6' : 'teal.6'
}

function Bar({ label, value, color, right, hint }: { label: string; value: number | null; color: string; right: string; hint: string }) {
  return (
    <Tooltip label={hint} multiline w={260} withinPortal openDelay={300}>
      <div>
        <Group justify="space-between" gap={4} wrap="nowrap">
          <Text size="calc(10px + 0.1rem)" c="dimmed" truncate>
            {label}
          </Text>
          <Text size="calc(10px + 0.1rem)" fw={600} className="flex-none">
            {right}
          </Text>
        </Group>
        <Progress mt={4} value={value == null ? 0 : value * 10} color={color} size={6} radius="xl" aria-label={label} />
      </div>
    </Tooltip>
  )
}

/** "barrinhas de personalidade" do lead nesta conversa + triagem da IA (agendou / não quis / interessado) */
export function TraitBars({ conv }: { conv: Conversation }) {
  const t = conv.traits
  if (!t) return null
  const slow = slownessOf(t.avgReplySeconds)
  return (
    <div className="grid gap-2.5 px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
      <Group justify="space-between" gap={6} wrap="nowrap">
        <Group gap={4} wrap="nowrap">
          <IconSparkles size={13} />
          <Text size="xs" c="dimmed">
            Triagem da IA
          </Text>
        </Group>
        <Badge size="xs" color={TRIAGE_COLOR[t.triage]} variant="light">
          {TRIAGE_LABEL[t.triage]}
        </Badge>
      </Group>
      <div className="grid grid-cols-1 gap-x-6 gap-y-2.5 sm:grid-cols-3">
        <Bar label="Nível de hostilidade do lead" value={t.hostility} color={tone(t.hostility, false)} right={`${t.hostility}/10`} hint="0 = cordial · 10 = agressivo (xingamentos, ameaça de denunciar ou bloquear). A IA reavalia a cada resposta do lead." />
        <Bar label="Entendimento sobre o assunto" value={t.understanding} color={tone(t.understanding, true)} right={`${t.understanding}/10`} hint="0 = não entendeu o assunto nem quem somos · 10 = entendeu bem e fala com propriedade do tema." />
        <Bar
          label="Demora para responder"
          value={slow}
          color={slow == null ? 'gray.6' : tone(slow, false)}
          right={t.avgReplySeconds == null ? 'sem resposta' : `~${humanSeconds(t.avgReplySeconds)}`}
          hint="Tempo médio que o lead leva para responder às nossas mensagens. A barra enche quanto mais demora (1 min = vazia · 12 h = quase cheia)."
        />
      </div>
    </div>
  )
}
