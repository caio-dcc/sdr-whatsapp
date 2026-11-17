'use client'

import { Badge, Group, Progress, Text, Tooltip } from '@mantine/core'
import { IconSparkles } from '@tabler/icons-react'
import type { Conversation } from '@shared/types'
import { TRIAGE_LABEL } from '@shared/types'
import { humanSeconds, slownessOf } from '@shared/score'
import { useJudgment } from '@/lib/queries'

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
  const { data: judgment } = useJudgment()
  const t = conv.traits
  if (!t) return null
  const good = !!judgment && conv.score >= judgment.goodLead.minScore && t.temperature >= judgment.goodLead.minTemperature && t.hostility <= judgment.goodLead.maxHostility
  const slow = slownessOf(t.avgReplySeconds, judgment?.slowness)
  return (
    <div className="grid gap-2.5 px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
      <Group justify="space-between" gap={6} wrap="nowrap">
        <Group gap={4} wrap="nowrap">
          <IconSparkles size={13} />
          <Text size="xs" c="dimmed">
            Triagem da IA
          </Text>
        </Group>
        <Group gap={4} wrap="nowrap">
          {judgment && (
            <Badge size="xs" variant="light" color={good ? 'teal' : 'gray'} title="Critério em Configurações → Controle de Julgamento">
              {good ? 'Lead bom' : 'Lead fraco'}
            </Badge>
          )}
          <Badge size="xs" color={TRIAGE_COLOR[t.triage]} variant="light">
            {TRIAGE_LABEL[t.triage]}
          </Badge>
        </Group>
      </Group>
      <div className="grid grid-cols-1 gap-x-5 gap-y-2.5 sm:grid-cols-3 xl:grid-cols-5">
        <Bar label="Tom de voz" value={10 - t.hostility} color={tone(10 - t.hostility, true)} right={`${10 - t.hostility}/10`} hint="10 = cordial · 0 = agressivo (xingamentos, grosseria, ameaça de denunciar ou bloquear). A IA reavalia a cada resposta do lead." />
        <Bar label="Boa recepção" value={t.reception} color={tone(t.reception, true)} right={`${t.reception}/10`} hint="Como o lead recebeu a abordagem: 0 = recebeu mal, ignorou ou cortou · 10 = recebeu bem e abriu espaço para conversar." />
        <Bar label="Temperatura" value={t.temperature} color={tone(t.temperature, true)} right={`${t.temperature}/10`} hint="0 = frio (sem interesse, quer parar) · 10 = quente (pergunta, negocia, quer agendar ou fechar)." />
        <Bar label="Compreensão" value={t.understanding} color={tone(t.understanding, true)} right={`${t.understanding}/10`} hint="Quanto o lead entendeu da explicação do bot: 0 = não entendeu o assunto nem quem somos · 10 = entendeu bem e fala com propriedade do tema." />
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
