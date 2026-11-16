'use client'

import { Fragment } from 'react'
import { Text } from '@mantine/core'
import { IconCheck, IconChevronRight } from '@tabler/icons-react'

/** as 7 fases do caminho de um lead, do card no Bitrix até o card qualificado */
export const FLOW = [
  { short: 'Card', title: 'Card entra na etapa', text: 'No Bitrix, o card é criado ou movido para a etapa de disparo do funil configurado.' },
  { short: 'Webhook', title: 'Webhook confere', text: 'O Bitrix avisa o sistema; ele só segue se o funil e a etapa forem os configurados no webhook.' },
  { short: 'Fila', title: 'Fila e número', text: 'O telefone entra na fila e um dos números escolhidos no webhook é usado (o que enviou menos no dia), com o agente desse número.' },
  { short: 'Número', title: 'Número envia', text: 'Um número conectado ao agente (respeitando horário, limite diário e intervalo) manda a 1ª mensagem.' },
  { short: 'Conversa', title: 'Conversa', text: 'O SDR (IA) confirma a identidade, conversa e conduz a reunião ou o contrato. Um humano pode assumir.' },
  { short: 'Resultado', title: 'Resultado', text: 'A conversa termina como concluída (reunião/contrato) ou fracassada (sem resposta, recusa, contato errado…).' },
  { short: 'Bitrix', title: 'Card qualificado', text: 'Em caso de sucesso, o card nasce no funil de destino, com resumo, e o vendedor é avisado.' },
] as const

/** trilho de 7 pontos: o ponto atual brilha, os anteriores ficam marcados */
export function FlowRail({ active }: { active: number }) {
  return (
    <div>
      <div className="flex items-center">
        {FLOW.map((f, i) => {
          const done = i < active
          const now = i === active
          return (
            <Fragment key={f.short}>
              <div
                title={f.title}
                className="flex h-[22px] w-[22px] flex-none items-center justify-center rounded-full text-[11px] font-bold transition-colors"
                style={{
                  background: now ? 'var(--mantine-primary-color-filled)' : done ? 'color-mix(in srgb, var(--mantine-primary-color-filled) 45%, transparent)' : 'var(--mantine-color-dark-5)',
                  color: now || done ? '#fff' : 'var(--mantine-color-dimmed)',
                  boxShadow: now ? '0 0 0 3px color-mix(in srgb, var(--mantine-primary-color-filled) 35%, transparent)' : undefined,
                }}
              >
                {done ? <IconCheck size={12} /> : i + 1}
              </div>
              {i < FLOW.length - 1 && <div className="h-[2px] flex-1" style={{ background: i < active ? 'color-mix(in srgb, var(--mantine-primary-color-filled) 45%, transparent)' : 'var(--mantine-color-dark-5)' }} />}
            </Fragment>
          )
        })}
      </div>
      <Text size="xs" mt={6} c="teal.3" fw={600}>
        Fase {active + 1} de {FLOW.length} · {FLOW[active].title}
      </Text>
    </div>
  )
}

/** lista completa das fases (usada na abertura e no fim do tour) */
export function FlowList({ highlight }: { highlight?: number }) {
  return (
    <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
      {FLOW.map((f, i) => (
        <li key={f.short} className="flex gap-2">
          <span
            className="mt-[1px] flex h-[20px] w-[20px] flex-none items-center justify-center rounded-full text-[11px] font-bold"
            style={{ background: highlight === i ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-dark-5)', color: highlight === i ? '#fff' : 'var(--mantine-color-gray-4)' }}
          >
            {i + 1}
          </span>
          <Text size="xs" lh={1.35}>
            <b>{f.title}.</b>{' '}
            <span className="text-[var(--mantine-color-dimmed)]">{f.text}</span>
          </Text>
        </li>
      ))}
    </ol>
  )
}

/** "A → B → C" em linha, para resumir um raciocínio dentro de um passo */
export function Chain({ items }: { items: string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
      {items.map((t, i) => (
        <Fragment key={t}>
          <span className="rounded bg-[var(--mantine-color-dark-5)] px-1.5 py-[1px] text-[11px]">{t}</span>
          {i < items.length - 1 && <IconChevronRight size={12} className="text-[var(--mantine-color-dimmed)]" />}
        </Fragment>
      ))}
    </div>
  )
}
