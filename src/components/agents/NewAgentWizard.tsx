'use client'

import { useState } from 'react'
import { Alert, Button, Checkbox, Group, Input, Modal, SegmentedControl, Stack, Stepper, Switch, Text, TextInput, Textarea } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useQueryClient } from '@tanstack/react-query'
import { DEFAULT_MESSAGES, TTS_VOICES, type Agent, type AgentMessages } from '@shared/types'
import { Confetti } from '@/components/Confetti'
import { OptionPicker } from '@/components/OptionPicker'
import { api } from '@/lib/api'
import { qk, useDashboard } from '@/lib/queries'

const MSG_FIELDS = [
  ['confirm', '1ª mensagem (confirmação de identidade)', 'Primeira mensagem enviada ao lead, com o pedido de resposta “Sim ou Não”.'],
  ['reask', 'Reconfirmação', 'Enviada quando o cliente responde algo que não é “Sim” nem “Não” (no máximo 2 vezes).'],
  ['nudge', '2ª mensagem (cliente não respondeu)', 'Enviada depois do tempo de espera definido em Configurações → Operação.'],
  ['afterConfirm', 'Orientação após o “Sim”', 'Instrução interna para a IA escrever a 1ª resposta. O cliente não a vê.'],
] as const

/** metade do trilho deslizante; `inert` tira o painel escondido do foco e da leitura de tela */
function Panel({ children, hidden, side }: { children: React.ReactNode; hidden: boolean; side: 'left' | 'right' }) {
  const off = side === 'left' ? '-100%' : '100%'
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', padding: '0 2px', transform: `translateX(${hidden ? off : '0'})`, transition: 'transform 450ms cubic-bezier(.4,0,.2,1)' }} {...(hidden ? { inert: true } : {})}>
      {children}
    </div>
  )
}

/**
 * criação de agente em etapas: identidade → instruções → mensagens → voz → revisão. Ao finalizar, solta confetes e desliza para o
 * formulário completo (já preenchido com o que foi digitado), onde opcionalmente já se escolhe uma instância existente para o
 * agente atender (pode ficar sem nenhuma e vincular depois). Conectar o número (QR code) fica fora do wizard, em Conexões de
 * WhatsApp. Documentos de treinamento sobem depois da criação.
 */
export function NewAgentWizard({ opened, onClose, onCreated }: { opened: boolean; onClose: () => void; onCreated: (agent: Agent) => void }) {
  const qc = useQueryClient()
  const [step, setStep] = useState(0)
  const [label, setLabel] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [company, setCompany] = useState('')
  const [extra, setExtra] = useState('')
  const [msgs, setMsgs] = useState<AgentMessages>({ ...DEFAULT_MESSAGES })
  const [reask, setReask] = useState(true)
  const [tts, setTts] = useState(false)
  const [ttsVoice, setTtsVoice] = useState('nova')
  const [saving, setSaving] = useState(false)
  const [phase, setPhase] = useState<'wizard' | 'form'>('wizard')
  const [fire, setFire] = useState(0)
  const [instanceId, setInstanceId] = useState<string | null>(null)
  const { data: instances = [] } = useDashboard((d) => d.instances)
  const instOpen = instances.find((i) => i.id === instanceId)?.status === 'open'

  const reset = () => {
    setStep(0)
    setPhase('wizard')
    setInstanceId(null)
    setLabel('')
    setName('')
    setRole('')
    setCompany('')
    setExtra('')
    setMsgs({ ...DEFAULT_MESSAGES })
    setReask(true)
    setTts(false)
    setTtsVoice('nova')
  }
  const close = () => {
    reset()
    onClose()
  }
  const create = async () => {
    setSaving(true)
    try {
      const a = await api<Agent>('/agents', { body: { label: label.trim(), name: name.trim() || undefined, role: role.trim() || undefined, company: company.trim() } })
      await api(`/agents/${a.id}`, { method: 'PATCH', body: { extra, tts, ttsVoice, messages: msgs, reaskEnabled: reask } })
      if (instanceId) await api(`/instances/${instanceId}`, { method: 'PATCH', body: { agentId: a.id } })
      await qc.invalidateQueries({ queryKey: qk.agents })
      await qc.invalidateQueries({ queryKey: qk.dashboard })
      await qc.invalidateQueries({ queryKey: ['agents-overview'] })
      notifications.show({ color: 'teal', message: instanceId ? `Agente “${a.label}” criado e vinculado ao número. Falta subir os documentos de treinamento.` : `Agente “${a.label}” criado. Vincule um número em Conexões de WhatsApp e suba os documentos de treinamento.` })
      onCreated(a)
      close()
    } catch (e) {
      notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })
    } finally {
      setSaving(false)
    }
  }
  const canNext = step === 0 ? !!label.trim() : true
  const last = step === 4
  const finish = () => {
    setFire((n) => n + 1)
    setPhase('form')
  }
  const form = phase === 'form'
  const instData = instances.map((i) => ({
    value: i.id,
    label: `${i.label}${i.phone ? ` · ${i.phone}` : ''} (${i.status === 'open' ? 'conectado' : 'desconectado'})${i.agentId ? ' · já tem agente' : ''}`,
    disabled: i.status !== 'open',
  }))

  return (
    <>
      <Confetti fire={fire} durationMs={500} />
      <Modal
        opened={opened}
        onClose={close}
        title={form ? 'Revise e salve o agente' : 'Novo agente'}
        size={775}
        centered
        closeOnClickOutside={false}
        styles={{ content: { height: 'min(670px, 94vh)', display: 'flex', flexDirection: 'column' }, body: { flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' } }}
      >
        {/* dois painéis lado a lado: o de cadastro sai para a esquerda e o formulário completo entra pela direita */}
        <div style={{ flex: 1, minHeight: 0, overflow: 'hidden', position: 'relative' }}>
          <>
            <Panel hidden={form} side="left">
              <Stack gap="md" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }} pr={4} pb="md">
                <Stepper active={step} onStepClick={(i) => (i <= step || label.trim()) && setStep(i)} size="xs" allowNextStepsSelect={!!label.trim()}>
                  <Stepper.Step label="Identidade" />
                  <Stepper.Step label="Instruções" />
                  <Stepper.Step label="Mensagens" />
                  <Stepper.Step label="Voz" />
                  <Stepper.Step label="Revisão" />
                </Stepper>

                {step === 0 && (
                  <Stack gap="sm">
                    <TextInput label="Nome de gestão" description="Como aparece nas listas e no webhook (?agent=)." placeholder="Ex.: Ana — Previdenciário" value={label} onChange={(e) => setLabel(e.currentTarget.value)} data-autofocus required />
                    <TextInput label="Nome de apresentação" description="Como o agente se apresenta ao cliente no WhatsApp. Vazio = nome padrão." value={name} onChange={(e) => setName(e.currentTarget.value)} />
                    <TextInput label="Cargo / função (opcional)" description="Ex.: consultora. Vazio: o agente se apresenta só pelo nome e pela empresa, sem inventar cargo." value={role} onChange={(e) => setRole(e.currentTarget.value)} />
                    <TextInput label="Empresa" value={company} onChange={(e) => setCompany(e.currentTarget.value)} />
                  </Stack>
                )}

                {step === 1 && (
                  <Textarea label="Instruções extras (opcional)" description="Regras específicas deste agente (tom, público, o que nunca dizer…). Use {{campo}} para citar informações do card." autosize minRows={6} maxRows={12} value={extra} onChange={(e) => setExtra(e.currentTarget.value)} maxLength={6000} />
                )}

                {step === 2 && (
                  <Stack gap="sm">
                    <Text size="xs" c="dimmed">
                      Use <b>{'{{agente}}'}</b>, <b>{'{{empresa}}'}</b> e <b>{'{{nome}}'}</b> (nome do cliente). Os textos padrão já funcionam; edite só o que quiser mudar.
                    </Text>
                    {MSG_FIELDS.map(([k, title, hint]) => (
                      <div key={k}>
                        {k === 'reask' && <Checkbox size="xs" mb={6} label="Enviar reconfirmação (desmarcado: a IA segue a conversa direto)" checked={reask} onChange={(e) => setReask(e.currentTarget.checked)} />}
                        <Textarea
                          label={title}
                          description={hint}
                          autosize
                          minRows={2}
                          maxRows={6}
                          value={msgs[k]}
                          onChange={(e) => {
                            const v = e.currentTarget.value
                            setMsgs((m) => ({ ...m, [k]: v }))
                          }}
                          disabled={k === 'reask' && !reask}
                        />
                      </div>
                    ))}
                  </Stack>
                )}

                {step === 3 && (
                  <Stack gap="sm">
                    <Group justify="space-between" wrap="nowrap" align="flex-start">
                      <div>
                        <Text fw={600} size="sm">
                          Responder por áudio (acessibilidade)
                        </Text>
                        <Text size="xs" c="dimmed">
                          O agente envia a mensagem como áudio em voz sintetizada. Mensagens com link continuam escritas. Usa a chave da OpenAI de Configurações → Modelos de IA.
                        </Text>
                      </div>
                      <Switch checked={tts} onChange={(e) => setTts(e.currentTarget.checked)} aria-label="Responder por áudio" />
                    </Group>
                    {tts && (
                      <Input.Wrapper label="Voz">
                        <SegmentedControl fullWidth size="xs" data={TTS_VOICES.map((v) => ({ value: v.value, label: v.label.split(' (')[0] }))} value={ttsVoice} onChange={setTtsVoice} />
                      </Input.Wrapper>
                    )}
                  </Stack>
                )}

                {step === 4 && (
                  <Stack gap={6}>
                    <Text size="sm"><b>Nome de gestão:</b> {label}</Text>
                    <Text size="sm"><b>Apresenta-se como:</b> {name.trim() || 'nome padrão'}</Text>
                    <Text size="sm"><b>Cargo:</b> {role.trim() || 'nenhum (só nome e empresa)'}</Text>
                    <Text size="sm"><b>Empresa:</b> {company.trim() || '—'}</Text>
                    <Text size="sm"><b>Instruções extras:</b> {extra.trim() ? `${extra.trim().length} caracteres` : 'nenhuma'}</Text>
                    <Text size="sm"><b>Mensagens:</b> {MSG_FIELDS.some(([k]) => msgs[k] !== DEFAULT_MESSAGES[k]) ? 'personalizadas' : 'padrão'}{reask ? '' : ' · sem reconfirmação'}</Text>
                    <Text size="sm"><b>Áudio:</b> {tts ? `ligado (${TTS_VOICES.find((v) => v.value === ttsVoice)?.label.split(' (')[0] ?? ttsVoice})` : 'desligado'}</Text>
                    <Alert color="blue" mt="xs">Ao finalizar, você revisa tudo num formulário e pode já escolher um número conectado para o agente atender (ou deixar para depois, em Conexões de WhatsApp). Os documentos de treinamento sobem depois, em “Dados do agente”.</Alert>
                  </Stack>
                )}
              </Stack>
              <Group justify="space-between" pt="md">
                <Button variant="default" onClick={() => (step === 0 ? close() : setStep(step - 1))}>
                  {step === 0 ? 'Cancelar' : 'Voltar'}
                </Button>
                {last ? (
                  <Button onClick={finish} disabled={!label.trim()}>
                    Finalizar
                  </Button>
                ) : (
                  <Button onClick={() => setStep(step + 1)} disabled={!canNext}>
                    Avançar
                  </Button>
                )}
              </Group>
            </Panel>

            <Panel hidden={!form} side="right">
              <Stack gap="sm" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }} pr={4} pb="md">
                <TextInput label="Nome de gestão" value={label} onChange={(e) => setLabel(e.currentTarget.value)} required />
                <Group grow align="flex-start">
                  <TextInput label="Nome de apresentação" value={name} onChange={(e) => setName(e.currentTarget.value)} />
                  <TextInput label="Cargo / função" value={role} onChange={(e) => setRole(e.currentTarget.value)} />
                </Group>
                <TextInput label="Empresa" value={company} onChange={(e) => setCompany(e.currentTarget.value)} />
                <Textarea label="Instruções extras" autosize minRows={3} maxRows={8} value={extra} onChange={(e) => setExtra(e.currentTarget.value)} maxLength={6000} />
                <Checkbox size="xs" label="Enviar reconfirmação (desmarcado: a IA segue a conversa direto)" checked={reask} onChange={(e) => setReask(e.currentTarget.checked)} />
                {MSG_FIELDS.map(([k, title]) => (
                  <Textarea
                    key={k}
                    label={title}
                    autosize
                    minRows={2}
                    maxRows={5}
                    value={msgs[k]}
                    onChange={(e) => {
                      const v = e.currentTarget.value
                      setMsgs((m) => ({ ...m, [k]: v }))
                    }}
                    disabled={k === 'reask' && !reask}
                  />
                ))}
                <Group justify="space-between" wrap="nowrap">
                  <Text fw={600} size="sm">
                    Responder por áudio
                  </Text>
                  <Switch checked={tts} onChange={(e) => setTts(e.currentTarget.checked)} aria-label="Responder por áudio" />
                </Group>
                {tts && <SegmentedControl key="voice-form" fullWidth size="xs" data={TTS_VOICES.map((v) => ({ value: v.value, label: v.label.split(' (')[0] }))} value={ttsVoice} onChange={setTtsVoice} />}
                <OptionPicker forceSelect label="Número que o agente vai atender (opcional)" description="Pode deixar sem número agora e vincular depois em Conexões de WhatsApp." data={instData} value={instanceId} onChange={setInstanceId} placeholder={instances.length ? 'Nenhum por enquanto' : 'Nenhum número cadastrado ainda'} nothingFoundMessage="Nenhum número" clearable />
                {instanceId && !instOpen && (
                  <Alert color="yellow">Esse número precisa estar conectado para o agente responder por ele.</Alert>
                )}
              </Stack>
              <Group justify="space-between" pt="md">
                <Button variant="default" onClick={() => setPhase('wizard')}>
                  Voltar
                </Button>
                <Button onClick={create} loading={saving} disabled={!label.trim()}>
                  Salvar Agente
                </Button>
              </Group>
            </Panel>
          </>
        </div>
      </Modal>
    </>
  )
}
