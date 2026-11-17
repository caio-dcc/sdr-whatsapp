'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Alert, Badge, Button, CopyButton, Group, Modal, Stack, Stepper, Table, Text, TextInput, Textarea } from '@mantine/core'
import { IconAlertTriangle, IconCheck, IconCopy, IconPlugConnected } from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import type { SetupStatus } from '@shared/types'
import { AddInstanceModal } from '@/components/dashboard/AddInstanceModal'
import { AgentDrawer } from '@/components/dashboard/AgentDrawer'
import { LlmTab } from '@/components/settings/SettingsView'
import { fail, ok } from '@/components/settings/shared'
import { api } from '@/lib/api'
import { qk, useAgents, useDashboard, useMe, useSetupStatus, useSettings } from '@/lib/queries'
import { useUi } from '@/lib/store'

const DISMISS = 'op-setup-dismissed'
const REST_OK = /^https:\/\/[^/]+\/rest\/\d+\/[A-Za-z0-9]+\/?$/

const Status = ({ ok: good, detail }: { ok: boolean; detail: string }) => (
  <Alert color={good ? 'teal' : 'yellow'} icon={good ? <IconCheck size={16} /> : <IconAlertTriangle size={16} />} py={6}>
    {detail}
  </Alert>
)

/** Abre sozinho na primeira entrada de um administrador (enquanto faltar IA, agente ou número) e pode ser reaberto em Configurações */
export function SetupGate() {
  const { data: me } = useMe()
  const open = useUi((s) => s.setupOpen)
  const setOpen = useUi((s) => s.setSetupOpen)
  const { data: st } = useSetupStatus(!!me?.admin)
  const [auto, setAuto] = useState(false)
  useEffect(() => {
    if (auto || !st) return
    setAuto(true)
    let dismissed = false
    try {
      dismissed = localStorage.getItem(DISMISS) === '1'
    } catch {
      /* sem armazenamento */
    }
    if (!st.done && !st.essentialReady && !dismissed) setOpen(true)
  }, [st, auto, setOpen])
  if (!me?.admin) return null
  return <SetupWizard opened={open} onClose={() => setOpen(false)} />
}

/** Assistente em etapas: ambiente, IA, Bitrix, 1º agente, documentos, número, webhook, operação/julgamento e conclusão */
export function SetupWizard({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const router = useRouter()
  const { data: st } = useSetupStatus(opened)
  const [active, setActive] = useState(0)
  const [agentsOpen, setAgentsOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const { data: agents = [] } = useAgents()
  const stepOk = (id: SetupStatus['steps'][number]['id']) => st?.steps.find((s) => s.id === id)
  const refresh = () => qc.invalidateQueries({ queryKey: ['setup-status'] })

  // enquanto aberto, acompanha o que o usuário faz nos outros painéis (QR code lido, agente criado…)
  useEffect(() => {
    if (!opened) return
    const t = setInterval(() => void refresh(), 6000)
    return () => clearInterval(t)
  }, [opened]) // eslint-disable-line react-hooks/exhaustive-deps

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS, '1')
    } catch {
      /* ignora */
    }
    onClose()
  }
  const finish = async () => {
    try {
      await api('/setup/complete', { method: 'POST', body: { done: true } })
      await refresh()
      ok('Configuração inicial concluída.')
      onClose()
    } catch (e) {
      fail(e)
    }
  }
  const go = (path: string) => {
    onClose()
    router.push(path)
  }

  const steps: { id: string; label: string; ok?: boolean; body: ReactNode }[] = [
    {
      id: 'env',
      label: 'Ambiente',
      ok: stepOk('env')?.ok,
      body: <EnvStep st={st} />,
    },
    { id: 'ai', label: 'Modelo de IA', ok: stepOk('ai')?.ok, body: <><Status ok={!!stepOk('ai')?.ok} detail={stepOk('ai')?.detail ?? '…'} /><LlmTab /></> },
    { id: 'bitrix', label: 'Bitrix24', ok: stepOk('bitrix')?.ok, body: <BitrixStep ok={!!stepOk('bitrix')?.ok} onSaved={refresh} /> },
    { id: 'agent', label: 'Primeiro agente', ok: stepOk('agent')?.ok, body: <AgentStep hasAgent={!!agents.length} onCreated={refresh} /> },
    {
      id: 'docs',
      label: 'Documentos',
      ok: stepOk('docs')?.ok,
      body: (
        <Stack gap="sm">
          <Status ok={!!stepOk('docs')?.ok} detail={stepOk('docs')?.detail ?? '…'} />
          <Text size="sm" c="dimmed">
            Os documentos são o conhecimento do agente: roteiros, objeções, ofertas e FAQ (3 entradas de texto). A cada mensagem do cliente, o agente busca os trechos mais relevantes. Sem eles ele ainda conversa, mas com menos contexto.
          </Text>
          <div>
            <Button onClick={() => setAgentsOpen(true)} disabled={!agents.length}>
              Abrir documentos do agente
            </Button>
          </div>
        </Stack>
      ),
    },
    {
      id: 'number',
      label: 'Número de WhatsApp',
      ok: stepOk('number')?.ok,
      body: (
        <Stack gap="sm">
          <Status ok={!!stepOk('number')?.ok} detail={stepOk('number')?.detail ?? '…'} />
          <Text size="sm" c="dimmed">
            Cada número tem um agente. Crie a conexão e leia o QR code em WhatsApp → Aparelhos conectados. Os leads só são contatados por números conectados.
          </Text>
          <div>
            <Button onClick={() => setAddOpen(true)} disabled={!agents.length}>
              Adicionar número
            </Button>
          </div>
          {!agents.length && <Text size="xs" c="dimmed">Crie o agente primeiro (etapa anterior).</Text>}
        </Stack>
      ),
    },
    {
      id: 'hook',
      label: 'Webhooks',
      ok: stepOk('hook')?.ok,
      body: (
        <Stack gap="sm">
          <Status ok={!!stepOk('hook')?.ok} detail={stepOk('hook')?.detail ?? '…'} />
          <Text size="sm" c="dimmed">
            O webhook dispara a prospecção automática quando um card cai numa etapa do funil do Bitrix. No assistente de 4 passos você escolhe funil e etapa, as informações do card para a IA e os números que atendem. Também dá para disparar manualmente pela Lista de disparos do Dashboard, sem webhook.
          </Text>
          <div>
            <Button variant="light" onClick={() => go('/configuracoes')}>
              Abrir Configurações → Bitrix24 → Webhooks
            </Button>
          </div>
        </Stack>
      ),
    },
    {
      id: 'judgment',
      label: 'Operação e julgamento',
      body: (
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            Os padrões já funcionam. Ajuste quando quiser: horário comercial, limites diários e intervalos (Operação) e a régua que decide se um lead é bom (Controle de Julgamento).
          </Text>
          <Group>
            <Button variant="light" onClick={() => go('/configuracoes')}>
              Abrir Configurações
            </Button>
          </Group>
        </Stack>
      ),
    },
    {
      id: 'end',
      label: 'Conclusão',
      body: (
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            O mínimo para um agente funcionar é: modelo de IA, agente e um número conectado. O restante deixa a prospecção automática completa.
          </Text>
          <Table verticalSpacing={4} fz="sm">
            <Table.Tbody>
              {(st?.steps ?? []).map((s) => (
                <Table.Tr key={s.id}>
                  <Table.Td w={40}>{s.ok ? <IconCheck size={16} color="var(--mantine-color-teal-5)" /> : <IconAlertTriangle size={16} color="var(--mantine-color-yellow-5)" />}</Table.Td>
                  <Table.Td>{LABEL[s.id]}</Table.Td>
                  <Table.Td c="dimmed">{s.detail}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {st && !st.essentialReady && <Alert color="yellow">Ainda falta algo essencial (IA, agente ou número conectado). Você pode concluir mesmo assim e voltar pelo botão “Assistente de configuração” em Configurações.</Alert>}
          <Group>
            <Button onClick={finish}>Concluir</Button>
          </Group>
        </Stack>
      ),
    },
  ]

  return (
    <>
      <Modal opened={opened} onClose={dismiss} fullScreen title={<Text fw={700}>Assistente de configuração</Text>} closeButtonProps={{ 'aria-label': 'Fechar e continuar depois' }} zIndex={300}>
        <Stack maw={980} mx="auto" gap="md">
          <Text size="sm" c="dimmed">
            Primeira vez por aqui? Siga as etapas para colocar pelo menos um agente para funcionar. Dá para pular qualquer uma e voltar depois em Configurações → Assistente de configuração.
          </Text>
          <Stepper active={active} onStepClick={setActive} allowNextStepsSelect size="sm">
            {steps.map((s) => (
              <Stepper.Step key={s.id} label={s.label} color={s.ok === false ? 'yellow' : undefined} completedIcon={s.ok ? <IconCheck size={16} /> : undefined}>
                <Stack gap="md" mt="md">
                  {s.body}
                </Stack>
              </Stepper.Step>
            ))}
          </Stepper>
          <Group justify="space-between">
            <Button variant="default" onClick={() => setActive((a) => Math.max(0, a - 1))} disabled={active === 0}>
              Voltar
            </Button>
            <Group gap="xs">
              <Button variant="subtle" color="gray" onClick={dismiss}>
                Continuar depois
              </Button>
              {active < steps.length - 1 && <Button onClick={() => setActive((a) => a + 1)}>Próximo</Button>}
            </Group>
          </Group>
        </Stack>
      </Modal>
      <AgentDrawer open={agentsOpen} initialAgentId={agents[0]?.id ?? null} onClose={() => { setAgentsOpen(false); void refresh() }} />
      <AddInstanceModal opened={addOpen} onClose={() => { setAddOpen(false); void refresh() }} />
    </>
  )
}

const LABEL: Record<string, string> = { env: 'Endereço público (HTTPS)', ai: 'Modelo de IA', bitrix: 'Bitrix24', agent: 'Agente', docs: 'Documentos', number: 'Número de WhatsApp', hook: 'Webhook com funil e etapa', operation: 'Operação', judgment: 'Controle de Julgamento' }

/** variáveis de ambiente: o painel só LÊ o .env (nunca grava); mostra o que falta e um modelo para colar */
function EnvStep({ st }: { st?: SetupStatus }) {
  const missing = (st?.env ?? []).filter((v) => !v.source)
  const template = useMemo(() => missing.map((v) => `${v.key}=`).join('\n'), [missing])
  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        Variáveis de ambiente ficam no arquivo <b>.env</b> do servidor (ou nas variáveis do Docker/hospedagem) e só são lidas ao iniciar. A interface não grava o .env por segurança: as chaves de IA e do Datajud podem ser cadastradas pelo painel (etapa seguinte); o resto você define no servidor e reinicia.
      </Text>
      <Table withTableBorder verticalSpacing={4} fz="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Variável</Table.Th>
            <Table.Th>Situação</Table.Th>
            <Table.Th>Para que serve</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {(st?.env ?? []).map((v) => (
            <Table.Tr key={v.key}>
              <Table.Td>
                <Text size="sm" fw={600}>
                  {v.key}
                </Text>
                <Text size="xs" c="dimmed">
                  {v.label}
                </Text>
              </Table.Td>
              <Table.Td>
                <Badge variant="light" color={v.source ? 'teal' : 'gray'}>
                  {v.source === 'env' ? 'No .env' : v.source === 'painel' ? 'No painel' : 'Não definida'}
                </Badge>
              </Table.Td>
              <Table.Td c="dimmed">{v.hint}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {!!missing.length && (
        <div>
          <Text size="xs" c="dimmed" mb={4}>
            Modelo para colar no .env (preencha o que usar):
          </Text>
          <Textarea readOnly autosize minRows={3} value={template} styles={{ input: { fontFamily: 'monospace' } }} />
          <CopyButton value={template}>
            {({ copied, copy }) => (
              <Button mt={6} size="compact-sm" variant="light" leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />} onClick={copy}>
                {copied ? 'Copiado' : 'Copiar'}
              </Button>
            )}
          </CopyButton>
        </div>
      )}
    </Stack>
  )
}

function BitrixStep({ ok: good, onSaved }: { ok: boolean; onSaved: () => void }) {
  const { data: all } = useSettings()
  const qc = useQueryClient()
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [who, setWho] = useState<string | null>(null)
  useEffect(() => {
    if (all) setUrl(all.bitrix.webhookUrl)
  }, [all?.bitrix.webhookUrl]) // eslint-disable-line react-hooks/exhaustive-deps
  const valid = REST_OK.test(url)
  const test = async () => {
    setBusy(true)
    try {
      const r = await api<{ id: string; name: string }>('/bitrix/test', { body: { url } })
      setWho(`${r.name} (ID ${r.id})`)
    } catch (e) {
      setWho(null)
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  const save = async () => {
    if (!all) return
    setBusy(true)
    try {
      await api('/settings/bitrix', { method: 'PUT', body: { ...all.bitrix, webhookUrl: url.trim() } })
      await qc.invalidateQueries({ queryKey: qk.settings })
      onSaved()
      ok('Conexão com o Bitrix salva.')
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Stack gap="sm">
      <Status ok={good} detail={good ? 'Webhook de entrada salvo.' : 'Opcional para testar, mas necessário para ler cards, criar os qualificados e agendar reuniões.'} />
      <Text size="sm" c="dimmed">
        No Bitrix24: Aplicativos → Recursos para desenvolvedores → Outro → Webhook de entrada (permissões: CRM, Usuários, Calendário e Chat/IM). Cole a URL abaixo.
      </Text>
      <Group align="flex-end" wrap="nowrap">
        <TextInput flex={1} label="URL do webhook" placeholder="https://empresa.bitrix24.com.br/rest/1/xxxxxxxx/" value={url} onChange={(e) => setUrl(e.currentTarget.value)} error={url.trim() && !valid ? 'Formato esperado: https://empresa.bitrix24.com.br/rest/1/xxxxxxxx/' : undefined} />
        <Button variant="light" leftSection={<IconPlugConnected size={16} />} loading={busy} disabled={!valid} onClick={test}>
          Testar
        </Button>
        <Button onClick={save} loading={busy} disabled={!valid}>
          Salvar
        </Button>
      </Group>
      {who && <Badge color="teal">Conectado como {who}</Badge>}
    </Stack>
  )
}

function AgentStep({ hasAgent, onCreated }: { hasAgent: boolean; onCreated: () => void }) {
  const qc = useQueryClient()
  const { data: agents = [] } = useAgents()
  const [label, setLabel] = useState('Agente SDR')
  const [name, setName] = useState('')
  const [company, setCompany] = useState('')
  const [extra, setExtra] = useState('')
  const [busy, setBusy] = useState(false)
  const create = async () => {
    setBusy(true)
    try {
      const a = await api<{ id: string }>('/agents', { body: { label, name, company } })
      if (extra.trim()) await api(`/agents/${a.id}`, { method: 'PATCH', body: { extra } })
      await Promise.all([qc.invalidateQueries({ queryKey: qk.agents }), qc.invalidateQueries({ queryKey: ['agents-overview'] })])
      onCreated()
      ok('Agente criado.')
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Stack gap="sm">
      <Status ok={hasAgent} detail={hasAgent ? `Agentes: ${agents.map((a) => a.label).join(', ')}` : 'Nenhum agente criado ainda.'} />
      <Text size="sm" c="dimmed">
        O agente é o SDR que conversa. O <b>nome de gestão</b> aparece nas listas; o <b>nome de apresentação</b> é como ele se apresenta ao lead; as <b>instruções</b> definem tom, público e o que nunca dizer.
      </Text>
      <Group grow align="flex-start">
        <TextInput label="Nome de gestão" value={label} onChange={(e) => setLabel(e.currentTarget.value)} />
        <TextInput label="Nome de apresentação" placeholder="Ex.: Ana" value={name} onChange={(e) => setName(e.currentTarget.value)} />
        <TextInput label="Empresa" placeholder="Ex.: DAP Advocacia" value={company} onChange={(e) => setCompany(e.currentTarget.value)} />
      </Group>
      <Textarea label="Instruções do agente (opcional)" autosize minRows={3} placeholder="Ex.: Apresente-se, informe o motivo do contato e peça uma reunião…" value={extra} onChange={(e) => setExtra(e.currentTarget.value)} />
      <div>
        <Button onClick={create} loading={busy} disabled={!label.trim()}>
          {hasAgent ? 'Criar mais um agente' : 'Criar agente'}
        </Button>
      </div>
    </Stack>
  )
}
