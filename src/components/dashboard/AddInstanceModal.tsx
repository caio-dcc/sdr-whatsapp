'use client'

import { useEffect, useState } from 'react'
import { Button, Modal, Stack, Text, TextInput } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useQueryClient } from '@tanstack/react-query'
import type { Instance } from '@shared/types'
import { OptionPicker } from '@/components/OptionPicker'
import { api } from '@/lib/api'
import { qk, useAgents } from '@/lib/queries'
import { QrModal } from './QrModal'

/** máscara +DDI (DD) 9XXXX-XXXX enquanto digita (DDI de 2 dígitos, ex.: 55) */
const maskPhone = (v: string) => {
  const d = v.replace(/\D/g, '').slice(0, 13)
  if (!d) return ''
  let out = `+${d.slice(0, 2)}`
  if (d.length > 2) out += ` (${d.slice(2, 4)}`
  if (d.length >= 4) out += ')'
  if (d.length > 4) out += ` ${d.slice(4, d.length > 12 ? 9 : 8)}`
  if (d.length > (d.length > 12 ? 9 : 8)) out += `-${d.slice(d.length > 12 ? 9 : 8)}`
  return out
}

/** "Nova conexão de WhatsApp": nome + agente; ao criar, abre o QR code. Usado no quadrante de Conexões e na sidebar da direita. */
export function AddInstanceModal({ opened, onClose, agentId }: { opened: boolean; onClose: () => void; agentId?: string }) {
  const qc = useQueryClient()
  const { data: agents = [] } = useAgents()
  const [agent, setAgent] = useState<string | null>(null)
  const [label, setLabel] = useState('')
  const [phone, setPhone] = useState('')
  const [qrPhone, setQrPhone] = useState('')
  const [qrId, setQrId] = useState<string | null>(null)
  useEffect(() => {
    // aberto a partir de um agente: já vem escolhido; senão, sem agente (vincula depois)
    if (opened) setAgent((a) => agentId ?? a ?? null)
  }, [opened, agentId])

  const create = async () => {
    try {
      const inst = await api<Instance>('/instances', { body: { label, agentId: agent ?? undefined } })
      await qc.invalidateQueries({ queryKey: qk.dashboard })
      onClose()
      setQrPhone(phone.replace(/\D/g, ''))
      setLabel('')
      setPhone('')
      setAgent(null)
      setQrId(inst.id)
    } catch (e) {
      notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })
    }
  }

  return (
    <>
      <Modal opened={opened} onClose={onClose} title="Nova conexão de WhatsApp" centered size="sm">
        <Stack>
          <TextInput label="Nome da conexão" placeholder="Ex.: Comercial 01" value={label} onChange={(e) => setLabel(e.currentTarget.value)} data-autofocus onKeyDown={(e) => e.key === 'Enter' && label.trim() && create()} />
          <TextInput label="Número do WhatsApp (opcional)" description="Com DDI e DDD. Informado, gera o código de pareamento para conectar sem QR code." placeholder="+55 (11) 99999-9999" inputMode="numeric" value={phone} onChange={(e) => setPhone(maskPhone(e.currentTarget.value))} />
          <OptionPicker forceSelect label="Agente que atende este número (opcional)" description="Pode deixar sem agente agora e vincular depois; um agente pode atender vários números. Sem agente, o número fica conectado mas pausado (sem IA)." data={agents.map((a) => ({ value: a.id, label: a.label }))} value={agent} onChange={setAgent} placeholder={agents.length ? 'Sem agente por enquanto' : 'Nenhum agente criado ainda'} nothingFoundMessage="Nenhum agente criado" clearable />
          <Text size="xs" c="dimmed">
            Ao criar, abre a tela para conectar: código de pareamento (se informou o número) ou QR code (WhatsApp → Aparelhos conectados).
          </Text>
          <Button onClick={create} disabled={!label.trim() || (phone.trim() !== '' && phone.replace(/\D/g, '').length < 10)}>
            Criar
          </Button>
        </Stack>
      </Modal>
      <QrModal instanceId={qrId} initialPhone={qrPhone} onClose={() => setQrId(null)} />
    </>
  )
}
