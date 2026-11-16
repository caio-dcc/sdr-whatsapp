'use client'

import type { ReactNode } from 'react'
import { Badge, Group, Progress, Text, Tooltip } from '@mantine/core'
import { OUTCOME_KIND_LABEL, type Conversation, type InstanceStatus } from '@shared/types'

/** cartão de um quadrante: barra de título fixa + corpo rolável */
export function PanelShell({ title, icon, right, children, count }: { title: string; icon: ReactNode; right?: ReactNode; children: ReactNode; count?: number }) {
  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-[var(--mantine-color-dark-4)] bg-[var(--mantine-color-dark-7)]">
      <header className="flex h-10 flex-none items-center justify-between gap-2 border-b border-[var(--mantine-color-dark-5)] px-3">
        <Group gap={8} wrap="nowrap" miw={0}>
          <span className="flex text-[var(--mantine-color-dimmed)]">{icon}</span>
          <Text fw={600} size="sm" truncate>
            {title}
          </Text>
          {count !== undefined && (
            <Badge size="sm" variant="light" color="gray" circle={count < 100}>
              {count}
            </Badge>
          )}
        </Group>
        {right}
      </header>
      <div className="scroll-thin min-h-0 flex-1 overflow-auto">{children}</div>
    </section>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full min-h-24 items-center justify-center p-4 text-center">
      <Text size="sm" c="dimmed" maw={320}>
        {children}
      </Text>
    </div>
  )
}

const STATUS: Record<InstanceStatus, { label: string; color: string }> = {
  open: { label: 'Conectado', color: 'teal' },
  connecting: { label: 'Conectando', color: 'yellow' },
  qr: { label: 'Aguardando QR', color: 'blue' },
  disconnected: { label: 'Desconectado', color: 'gray' },
  logged_out: { label: 'Caiu / banido', color: 'red' },
}
export const StatusBadge = ({ status }: { status: InstanceStatus }) => (
  <Badge size="sm" variant="light" color={STATUS[status].color}>
    {STATUS[status].label}
  </Badge>
)

export function ConvBadges({ c }: { c: Conversation }) {
  return (
    <Group gap={4} wrap="nowrap">
      {c.imported && (
        <Tooltip label="Conversa trazida do histórico do WhatsApp: só consulta e atendimento humano, o agente não responde" openDelay={300}>
          <Badge size="xs" color="gray" variant="light">
            importada
          </Badge>
        </Tooltip>
      )}
      {c.mode === 'human' && !c.imported && (
        <Badge size="xs" color="blue" variant="filled">
          humano{c.assignedTo ? ` · ${c.assignedTo.split(' ')[0]}` : ''}
        </Badge>
      )}
      {c.needsHuman && (
        <Badge size="xs" color="orange" variant="filled">
          precisa de humano
        </Badge>
      )}
      {c.mode === 'agent' && c.stage === 'confirming' && (
        <Badge size="xs" color="gray" variant="light">
          confirmando
        </Badge>
      )}
      {c.mode === 'agent' && c.stage === 'closing' && (
        <Badge size="xs" color="grape" variant="light">
          fechando
        </Badge>
      )}
      {c.mode === 'agent' && c.unanswered >= 2 && (
        <Badge size="xs" color="yellow" variant="light">
          2ª sem resposta
        </Badge>
      )}
    </Group>
  )
}

export function OutcomeBadge({ c }: { c: Conversation }) {
  const ok = c.outcome === 'success'
  return (
    <Badge size="xs" variant={ok ? 'filled' : 'light'} color={ok ? 'teal' : 'red'}>
      {ok ? 'Concluída' : 'Falha'}
      {c.outcomeKind ? ` · ${OUTCOME_KIND_LABEL[c.outcomeKind]}` : ''}
    </Badge>
  )
}

/** nota 0–10 de como a conversa está indo (verde ≥ 7, amarelo 4–6, vermelho ≤ 3) */
export function ScoreBadge({ score, wide }: { score: number; wide?: boolean }) {
  const color = score >= 7 ? 'teal' : score >= 4 ? 'yellow' : 'red'
  return (
    <Tooltip label={`Como está indo: ${score}/10 (etapa, engajamento, respostas pendentes e tempo parado)`} openDelay={300}>
      <Group gap={6} wrap="nowrap" style={{ flex: 'none' }}>
        <Progress value={score * 10} color={color} size="sm" w={wide ? 90 : 44} />
        <Text size="xs" fw={700} c={`${color}.4`}>
          {score}/10
        </Text>
      </Group>
    </Tooltip>
  )
}
