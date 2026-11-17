'use client'

import { useEffect, useState } from 'react'
import { Alert, Badge, Button, Group, SegmentedControl, Stack, Text, Title } from '@mantine/core'
import { IconBrain, IconFlask, IconIdBadge2, IconPencil, IconSend } from '@tabler/icons-react'
import { OptionPicker } from '@/components/OptionPicker'
import { Loading } from '@/components/Loading'
import { AgentDrawer } from '@/components/dashboard/AgentDrawer'
import { useAgents, useDossier, useMe } from '@/lib/queries'
import { BehaviorTab } from './BehaviorTab'
import { DossierTab } from './DossierTab'
import { PlaygroundTab } from './PlaygroundTab'
import { QueueTab } from './QueueTab'

const STORE = 'op-agent'
const tab = (icon: React.ReactNode, label: string, tour: string) => (
  <span data-tour={tour} className="inline-flex items-center justify-center gap-2 px-2">
    {icon}
    {label}
  </span>
)

/**
 * Rota /agentes: escolha um agente e veja o dossiê completo (quem é, números, webhooks, documentos, desempenho),
 * o comportamento (regras, tons, ferramentas, cadência, barreiras) e o playground para conversar com ele sem WhatsApp.
 */
export function AgentsView() {
  const { data: agents = [], isLoading } = useAgents()
  const { data: me } = useMe()
  const [agentId, setAgentId] = useState<string | null>(null)
  const [view, setView] = useState('dossie')
  const [editing, setEditing] = useState(false)

  // lembra o último agente escolhido (só neste navegador)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORE)
      if (saved) setAgentId(saved)
    } catch {
      /* sem armazenamento: começa pelo primeiro */
    }
  }, [])
  useEffect(() => {
    if (agents.length && !agents.some((a) => a.id === agentId)) setAgentId(agents[0].id)
  }, [agents, agentId])
  const pick = (v: string | null) => {
    setAgentId(v)
    try {
      if (v) localStorage.setItem(STORE, v)
    } catch {
      /* ignora */
    }
  }

  const { data: d, error, isLoading: loading } = useDossier(agentId)
  const canTest = !!me && (me.admin || me.canTakeover)
  const canEdit = !!me && (me.admin || me.canUploadDocs)

  return (
    <div className="scroll-thin h-full overflow-auto p-4">
      <Stack maw={1280} mx="auto" gap="md">
        <Group justify="space-between" align="flex-end" wrap="wrap">
          <div>
            <Title order={3}>Agentes</Title>
            <Text size="xs" c="dimmed">
              Escolha um agente para ver o dossiê, o comportamento e conversar com ele no playground.
            </Text>
          </div>
          <Group data-tour="agents-picker" align="flex-end" gap="xs" wrap="nowrap">
            <OptionPicker
              forceSelect
              miw={300}
              label="Agente"
              data={agents.map((a) => ({ value: a.id, label: `${a.label} — ${a.name}${a.company ? ` · ${a.company}` : ''}` }))}
              value={agentId}
              onChange={pick}
              allowDeselect={false}
              placeholder={isLoading ? 'Carregando…' : 'Nenhum agente criado'}
              searchable
              nothingFoundMessage="Nenhum agente"
            />
            {canEdit && (
              <Button data-tour="agents-edit" variant="light" leftSection={<IconPencil size={14} />} onClick={() => setEditing(true)} disabled={!agentId}>
                Editar
              </Button>
            )}
          </Group>
        </Group>

        {isLoading && <Loading />}
        {!isLoading && !agents.length && <Alert color="blue">Nenhum agente criado. Crie o primeiro em Dashboard → Conexões de WhatsApp → Agentes.</Alert>}
        {error && <Alert color="red">{(error as Error).message}</Alert>}

        {agentId && (
          <>
            <Group gap={6}>
              {d && (
                <>
                  <Badge variant="light" color={d.numbers.some((n) => n.status === 'open') ? 'teal' : 'gray'}>
                    {d.numbers.length} número{d.numbers.length === 1 ? '' : 's'} · {d.numbers.filter((n) => n.status === 'open').length} conectado{d.numbers.filter((n) => n.status === 'open').length === 1 ? '' : 's'}
                  </Badge>
                  <Badge variant="light" color={d.llm.hasKey ? 'blue' : 'red'}>
                    IA: {d.llm.model}
                    {d.llm.hasKey ? '' : ' (sem chave)'}
                  </Badge>
                  <Badge variant="light" color="gray">
                    {d.docs.length} documento{d.docs.length === 1 ? '' : 's'}
                  </Badge>
                </>
              )}
            </Group>
            <SegmentedControl
              data-tour="agents-tabs"
              fullWidth
              size="md"
              value={view}
              onChange={setView}
              data={[
                { value: 'dossie', label: tab(<IconIdBadge2 size={16} />, 'Dossiê', 'tab-dossie') },
                { value: 'comportamento', label: tab(<IconBrain size={16} />, 'Comportamento', 'tab-comportamento') },
                { value: 'fila', label: tab(<IconSend size={16} />, 'Fila de disparos', 'tab-fila') },
                { value: 'playground', label: tab(<IconFlask size={16} />, 'Playground', 'tab-playground') },
              ]}
            />
            {loading && !d && <Loading />}
            {d && (
              <>
                {view === 'dossie' && <DossierTab d={d} />}
                {view === 'comportamento' && <BehaviorTab d={d} />}
                {view === 'fila' && <QueueTab agentId={d.agent.id} canStart={canTest} />}
              </>
            )}
            {/* o playground fica montado (só escondido) para não perder a conversa ao trocar de aba */}
            {d && (
              <div data-tour="agents-playground" className={view === 'playground' ? '' : 'hidden'}>
                {canTest ? <PlaygroundTab key={d.agent.id} agent={d.agent} /> : <Alert color="yellow">Você não tem permissão para conversar com os agentes (precisa da permissão de assumir conversas).</Alert>}
              </div>
            )}
          </>
        )}
      </Stack>
      <AgentDrawer open={editing} initialAgentId={agentId} onClose={() => setEditing(false)} />
    </div>
  )
}
