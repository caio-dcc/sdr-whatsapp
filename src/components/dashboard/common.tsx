'use client'

import type { ReactNode } from 'react'
import { ActionIcon, Badge, Group, Progress, Text, Tooltip } from '@mantine/core'
import { IconX } from '@tabler/icons-react'
import { OUTCOME_KIND_LABEL, type Conversation, type InstanceStatus } from '@shared/types'
import { useUi } from '@/lib/store'

/** cartão de um quadrante: barra de título fixa + corpo rolável (`tour` = id do quadrante; com ele dá para fechar) */
export function PanelShell({ title, icon, right, children, count, tour }: { title: string; icon: ReactNode; right?: ReactNode; children: ReactNode; count?: number; tour?: string }) {
  const hidePanel = useUi((s) => s.hidePanel)
  return (
    <section data-tour={tour} className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-[var(--mantine-color-dark-4)] bg-[var(--mantine-color-dark-7)]">
      <header className="flex min-h-[60px] flex-none items-center justify-between gap-2 border-b border-[var(--mantine-color-dark-5)] px-3 py-[15px]">
        <Group gap={8} wrap="nowrap" miw={0}>
          <span className="flex text-[var(--mantine-color-dimmed)]">{icon}</span>
          <Text fw={600} size="sm" truncate>
            {title}
          </Text>
          {count !== undefined && (
            <Badge size="sm" circle={count < 100}>
              {count}
            </Badge>
          )}
        </Group>
        <Group gap={6} wrap="nowrap">
          {right}
          {tour && (
            <Tooltip label="Fechar (reabre na barra da direita)" withArrow openDelay={400}>
              <ActionIcon variant="subtle" color="gray" size="sm" aria-label={`Fechar ${title}`} onClick={() => hidePanel(tour)}>
                <IconX size={14} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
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
  <Badge size="sm" color={STATUS[status].color}>
    {STATUS[status].label}
  </Badge>
)

export function ConvBadges({ c }: { c: Conversation }) {
  return (
    <Group gap={4} wrap="nowrap">
      {c.imported && (
        <Tooltip label="Conversa trazida do histórico do WhatsApp: só consulta e atendimento humano, o agente não responde" openDelay={300}>
          <Badge size="xs">
            importada
          </Badge>
        </Tooltip>
      )}
      {c.mode === 'human' && !c.imported && (
        <Badge size="xs" color="blue">
          humano{c.assignedTo ? ` · ${c.assignedTo.split(' ')[0]}` : ''}
        </Badge>
      )}
      {c.needsHuman && (
        <Badge size="xs" color="orange">
          precisa de humano
        </Badge>
      )}
      {c.mode === 'agent' && c.stage === 'confirming' && (
        <Badge size="xs">
          confirmando
        </Badge>
      )}
      {c.mode === 'agent' && c.stage === 'closing' && (
        <Badge size="xs" color="grape">
          fechando
        </Badge>
      )}
      {c.mode === 'agent' && c.unanswered >= 2 && (
        <Badge size="xs" color="yellow">
          2ª sem resposta
        </Badge>
      )}
    </Group>
  )
}

export function OutcomeBadge({ c }: { c: Conversation }) {
  // conversa ainda aberta (sem desfecho): não é falha
  if (!c.outcome) return <Badge size="xs" color="blue" variant="light">Em andamento</Badge>
  const ok = c.outcome === 'success'
  return (
    <Badge size="xs" color={ok ? 'teal' : 'red'}>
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
