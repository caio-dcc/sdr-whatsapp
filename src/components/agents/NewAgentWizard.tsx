'use client'

import { useState } from 'react'
import { Alert, Button, Checkbox, Group, Input, Modal, SegmentedControl, Stack, Stepper, Switch, Text, TextInput, Textarea } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useQueryClient } from '@tanstack/react-query'
import { DEFAULT_MESSAGES, TTS_VOICES, type Agent, type AgentMessages } from '@shared/types'
import { api } from '@/lib/api'
import { qk } from '@/lib/queries'

const MSG_FIELDS = [
  ['confirm', '1ª mensagem (confirmação de identidade)', 'Primeira mensagem enviada ao lead, com o pedido de resposta “Sim ou Não”.'],
  ['reask', 'Reconfirmação', 'Enviada quando o cliente responde algo que não é “Sim” nem “Não” (no máximo 2 vezes).'],
  ['nudge', '2ª mensagem (cliente não respondeu)', 'Enviada depois do tempo de espera definido em Configurações → Operação.'],
  ['afterConfirm', 'Orientação após o “Sim”', 'Instrução interna para a IA escrever a 1ª resposta. O cliente não a vê.'],
] as const

/** criação de agente em etapas: identidade → instruções → mensagens → voz → revisão. Documentos e números ficam para depois da criação. */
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

  const reset = () => {
    setStep(0)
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
      await qc.invalidateQueries({ queryKey: qk.agents })
      await qc.invalidateQueries({ queryKey: ['agents-overview'] })
      notifications.show({ color: 'teal', message: `Agente “${a.label}” criado. Falta vincular um número e subir os documentos de treinamento.` })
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

  return (
    <Modal opened={opened} onClose={close} title="Novo agente" size="lg" centered closeOnClickOutside={false}>
      <Stack gap="md">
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
            <Alert color="blue" mt="xs">Depois de criar, vincule um número ao agente em Conexões de WhatsApp e suba os documentos de treinamento em “Dados do agente”.</Alert>
          </Stack>
        )}

        <Group justify="space-between">
          <Button variant="default" onClick={() => (step === 0 ? close() : setStep(step - 1))}>
            {step === 0 ? 'Cancelar' : 'Voltar'}
          </Button>
          {last ? (
            <Button onClick={create} loading={saving} disabled={!label.trim()}>
              Criar agente
            </Button>
          ) : (
            <Button onClick={() => setStep(step + 1)} disabled={!canNext}>
              Avançar
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  )
}
