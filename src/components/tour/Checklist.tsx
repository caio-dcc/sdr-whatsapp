'use client'

import { Text } from '@mantine/core'
import { IconCheck, IconInfoCircle, IconX } from '@tabler/icons-react'
import { useAgents, useDashboard, useMe, useSettings } from '@/lib/queries'

const REST_OK = /\/rest\/\d+\/\w+/

type State = 'ok' | 'todo' | 'manual'

/** o que falta configurar para a prospecção automática funcionar, lido dos dados reais do sistema */
export function SetupChecklist() {
  const { data: me } = useMe()
  const { data: all } = useSettings(!!me?.admin)
  const { data: agents = [] } = useAgents()
  const { data: instances = [] } = useDashboard((d) => d.instances)

  const hooks = all?.hooks ?? []
  const armed = hooks.filter((h) => h.enabled && h.prospectStageId.trim())
  // números escolhidos nos webhooks ativos (webhook sem números = vale qualquer número com agente ligado)
  const anyNumber = armed.some((h) => !h.instanceIds.length)
  const chosen = new Set(armed.flatMap((h) => h.instanceIds))
  const online = instances.filter((i) => i.status === 'open' && i.agent.enabled && (anyNumber || chosen.has(i.id)))

  const items: { state: State; text: string; hint: string }[] = [
    { state: agents.length ? 'ok' : 'todo', text: 'Agente SDR criado (identidade, mensagens e documentos)', hint: 'Agentes → Editar' },
    { state: all ? (REST_OK.test(all.bitrix.webhookUrl) ? 'ok' : 'todo') : 'manual', text: 'Conexão com o Bitrix24 salva', hint: 'Configurações → Bitrix24 → Conexão' },
    { state: all ? (armed.length ? 'ok' : 'todo') : 'manual', text: 'Webhook ativo com funil e etapa de disparo', hint: 'Configurações → Bitrix24 → Webhooks' },
    { state: 'manual', text: 'URL do webhook colada no Bitrix (eventos de lead e negócio)', hint: 'Só você sabe: confirme no Bitrix' },
    { state: all ? (armed.length && armed.every((h) => h.instanceIds.length) ? 'ok' : armed.length ? 'manual' : 'todo') : agents.length ? 'manual' : 'todo', text: 'Números escolhidos em cada webhook', hint: 'Configurações → Bitrix24 → Webhooks → Números que atendem' },
    { state: all ? (online.length ? 'ok' : 'todo') : 'manual', text: 'Número conectado, com agente ligado, atendendo o webhook', hint: 'Conexões de WhatsApp → QR code e agente' },
  ]
  const missing = items.filter((i) => i.state === 'todo').length

  return (
    <div className="flex flex-col gap-1.5">
      {items.map((it) => (
        <div key={it.text} className="flex items-start gap-2">
          <span
            className="mt-[1px] flex h-[18px] w-[18px] flex-none items-center justify-center rounded-full"
            style={{ background: it.state === 'ok' ? 'var(--mantine-color-teal-8)' : it.state === 'todo' ? 'var(--mantine-color-red-9)' : 'var(--mantine-color-dark-4)' }}
          >
            {it.state === 'ok' ? <IconCheck size={12} /> : it.state === 'todo' ? <IconX size={12} /> : <IconInfoCircle size={12} />}
          </span>
          <div>
            <Text size="xs" fw={600} lh={1.3}>
              {it.text}
            </Text>
            <Text size="11px" c="dimmed" lh={1.3}>
              {it.hint}
            </Text>
          </div>
        </div>
      ))}
      <Text size="xs" mt={4} c={missing ? 'orange' : 'teal.3'} fw={600}>
        {missing ? `Faltam ${missing} item${missing > 1 ? 's' : ''} para a prospecção automática funcionar.` : 'Tudo certo: a prospecção automática está pronta.'}
      </Text>
    </div>
  )
}
