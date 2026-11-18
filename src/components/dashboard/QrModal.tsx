'use client'

import { useEffect, useState } from 'react'
import { Alert, Button, Center, Group, Image, Loader, Modal, SegmentedControl, Stack, Text, TextInput } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { IconCheck } from '@tabler/icons-react'
import { api } from '@/lib/api'
import { useDashboard } from '@/lib/queries'
import { StatusBadge } from './common'

/** vincula um número: QR code (atualiza sozinho pelo tempo real) ou código de pareamento de 8 dígitos */
export function QrModal({ instanceId, onClose, initialPhone }: { instanceId: string | null; onClose: () => void; initialPhone?: string }) {
  const { data: inst } = useDashboard((d) => d.instances.find((i) => i.id === instanceId))
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState('qr')

  // criada com número informado: já abre na aba do código e gera o código de pareamento
  useEffect(() => {
    if (!instanceId) return
    const d = (initialPhone ?? '').replace(/\D/g, '')
    if (d.length < 10) {
      setTab('qr')
      return
    }
    setTab('code')
    setPhone(d)
    setBusy(true)
    api(`/instances/${instanceId}/pair`, { body: { phone: d } })
      .catch((e) => notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) }))
      .finally(() => setBusy(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instanceId])

  // conectou: fecha sozinho
  useEffect(() => {
    if (instanceId && inst?.status === 'open') {
      notifications.show({ color: 'teal', icon: <IconCheck size={16} />, message: `${inst.label} conectado.` })
      onClose()
    }
  }, [inst?.status, instanceId, inst?.label, onClose])

  const connect = async () => {
    if (!instanceId) return
    await api(`/instances/${instanceId}/connect`, { body: {} }).catch((e) => notifications.show({ color: 'red', message: String(e.message) }))
  }
  const pair = async () => {
    if (!instanceId) return
    setBusy(true)
    try {
      await api(`/instances/${instanceId}/pair`, { body: { phone } })
    } catch (e) {
      notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal opened={!!instanceId} onClose={onClose} title={`Vincular ${inst?.label ?? ''}`} centered size="sm">
      {inst && (
        <Stack gap="md">
          <SegmentedControl fullWidth value={tab} onChange={setTab} data={[{ value: 'qr', label: 'QR code' }, { value: 'code', label: 'Código de pareamento' }]} />
          {tab === 'qr' && (
            <Stack align="center" gap="xs">
              <StatusBadge status={inst.status} />
              {inst.qr ? (
                <Image src={inst.qr} w={260} h={260} alt="QR code do WhatsApp" />
              ) : (
                <Center h={260}>{inst.status === 'logged_out' || inst.status === 'disconnected' ? <Button onClick={connect}>Gerar QR code</Button> : <Loader />}</Center>
              )}
              <Text size="xs" c="dimmed" ta="center">
                No celular: WhatsApp → Configurações → Aparelhos conectados → Conectar um aparelho.
              </Text>
              {inst.lastError && inst.status !== 'connecting' && inst.status !== 'qr' && <Alert color="orange" p="xs"><Text size="xs">{inst.lastError}</Text></Alert>}
            </Stack>
          )}
          {tab === 'code' && (
            <Stack gap="xs">
              <Text size="xs" c="dimmed">
                Informe o número com DDI e DDD. No celular: Aparelhos conectados → Conectar um aparelho → Conectar com número de telefone.
              </Text>
              <Group wrap="nowrap" align="flex-end">
                <TextInput flex={1} label="Telefone" placeholder="5511999999999" value={phone} onChange={(e) => setPhone(e.currentTarget.value)} />
                <Button onClick={pair} loading={busy} disabled={phone.replace(/\D/g, '').length < 10}>
                  Gerar código
                </Button>
              </Group>
              {inst.pairingCode && (
                <Alert color="brand" title="Digite este código no celular">
                  <Text fz={28} fw={700} ff="monospace" ta="center">
                    {inst.pairingCode}
                  </Text>
                </Alert>
              )}
            </Stack>
          )}
        </Stack>
      )}
    </Modal>
  )
}
