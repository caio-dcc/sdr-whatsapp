'use client'

import { useState } from 'react'
import { ActionIcon, Alert, Badge, Button, CopyButton, Group, Modal, MultiSelect, Stack, Switch, Table, Text, TextInput, Title, Tooltip } from '@mantine/core'
import { modals } from '@mantine/modals'
import { notifications } from '@mantine/notifications'
import { IconBrandTabler, IconCheck, IconCopy, IconKey, IconKeyOff, IconPlus, IconTrash } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { BitrixUser, Collaborator } from '@shared/types'
import { api } from '@/lib/api'
import { Loading } from '@/components/Loading'
import { qk, useCollaborators, useMe } from '@/lib/queries'

const fail = (e: unknown) => notifications.show({ color: 'red', message: e instanceof Error ? e.message : String(e) })

type Flag = 'admin' | 'canTakeover' | 'canUploadDocs' | 'canViewReports' | 'isSeller' | 'active'
const COLS: { key: Flag; label: string; hint: string }[] = [
  { key: 'canTakeover', label: 'Assumir conversas', hint: 'Pode assumir, responder e encerrar conversas' },
  { key: 'canUploadDocs', label: 'Treinar IA', hint: 'Pode subir documentos e editar o agente SDR' },
  { key: 'canViewReports', label: 'Relatórios', hint: 'Pode ver o relatório dos SDRs' },
  { key: 'isSeller', label: 'Vendedor', hint: 'Recebe reuniões e fechamentos prioritários' },
  { key: 'admin', label: 'Admin', hint: 'Acesso total (configurações, números e permissões)' },
  { key: 'active', label: 'Ativo', hint: 'Desative para bloquear o acesso sem apagar' },
]

export function PermissionsView() {
  const { data: me } = useMe()
  const { data: people = [], isLoading, error } = useCollaborators(!!me?.admin)
  const qc = useQueryClient()
  const [importing, setImporting] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [manual, setManual] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [shownKey, setShownKey] = useState<{ name: string; key: string } | null>(null)
  const bx = useQuery({ queryKey: ['bx-users-all'], queryFn: () => api<BitrixUser[]>('/bitrix/users'), enabled: importing, retry: false })
  const refresh = () => qc.invalidateQueries({ queryKey: qk.collaborators })

  if (me && !me.admin) return <Alert m="md" color="yellow">Somente administradores gerenciam permissões.</Alert>

  const toggle = async (c: Collaborator, k: Flag, v: boolean) => {
    try {
      await api(`/collaborators/${c.id}`, { method: 'PATCH', body: { [k]: v } })
      await refresh()
    } catch (e) {
      fail(e)
    }
  }
  const genKey = async (c: Collaborator) => {
    try {
      const r = await api<{ key: string }>(`/collaborators/${c.id}/key`, { body: {} })
      setShownKey({ name: c.name, key: r.key })
      await refresh()
    } catch (e) {
      fail(e)
    }
  }
  const revoke = async (c: Collaborator) => {
    await api(`/collaborators/${c.id}/key`, { method: 'DELETE' }).catch(fail)
    await refresh()
  }
  const remove = (c: Collaborator) =>
    modals.openConfirmModal({
      title: 'Remover colaborador',
      children: <Text size="sm">Remover <b>{c.name}</b>? Reuniões já agendadas com essa pessoa ficam sem vendedor atribuído.</Text>,
      labels: { confirm: 'Remover', cancel: 'Cancelar' },
      confirmProps: { color: 'red' },
      onConfirm: async () => {
        await api(`/collaborators/${c.id}`, { method: 'DELETE' }).catch(fail)
        await refresh()
      },
    })
  const doImport = async () => {
    try {
      await api('/bitrix/import-users', { body: { ids: picked } })
      await refresh()
      setImporting(false)
      setPicked([])
    } catch (e) {
      fail(e)
    }
  }
  const addManual = async () => {
    try {
      await api('/collaborators', { body: { name, email: email || null } })
      await refresh()
      setManual(false)
      setName('')
      setEmail('')
    } catch (e) {
      fail(e)
    }
  }
  const existing = new Set(people.map((p) => p.bitrixUserId).filter(Boolean))

  return (
    <div className="scroll-thin h-full overflow-auto p-4">
      <Stack maw={1200} mx="auto" gap="md">
        <Group justify="space-between" align="flex-end">
          <div>
            <Title order={3}>Permissões</Title>
            <Text size="sm" c="dimmed">
              Quem pode assumir conversas, subir documentos de treinamento, ver relatórios e receber reuniões. Cada pessoa entra com a própria chave de acesso.
            </Text>
          </div>
          <Group gap="xs">
            <Button variant="light" leftSection={<IconBrandTabler size={16} />} onClick={() => setImporting(true)}>
              Importar do Bitrix
            </Button>
            <Button leftSection={<IconPlus size={16} />} onClick={() => setManual(true)}>
              Adicionar
            </Button>
          </Group>
        </Group>

        {isLoading && <Loading />}
        {error && <Alert color="red">{(error as Error).message}</Alert>}
        <Table.ScrollContainer minWidth={900}>
          <Table verticalSpacing="xs" highlightOnHover withTableBorder>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Colaborador</Table.Th>
                {COLS.map((c) => (
                  <Table.Th key={c.key} ta="center">
                    <Tooltip label={c.hint}>
                      <span>{c.label}</span>
                    </Tooltip>
                  </Table.Th>
                ))}
                <Table.Th>Acesso</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {people.map((c) => (
                <Table.Tr key={c.id} opacity={c.active ? 1 : 0.55}>
                  <Table.Td>
                    <Text size="sm" fw={600}>
                      {c.name}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {c.email ?? 'sem e-mail'}
                      {c.bitrixUserId ? ` · Bitrix #${c.bitrixUserId}` : ''}
                    </Text>
                  </Table.Td>
                  {COLS.map((col) => (
                    <Table.Td key={col.key} ta="center">
                      <Switch size="sm" checked={c[col.key]} onChange={(e) => toggle(c, col.key, e.currentTarget.checked)} style={{ justifyContent: 'center', display: 'flex' }} aria-label={col.label} />
                    </Table.Td>
                  ))}
                  <Table.Td>
                    <Group gap={4} wrap="nowrap">
                      {c.hasAccessKey ? <Badge size="xs" color="brand">com chave</Badge> : <Badge size="xs" color="dark.4">sem chave</Badge>}
                      <Tooltip label={c.hasAccessKey ? 'Gerar nova chave' : 'Gerar chave de acesso'}>
                        <ActionIcon variant="subtle" onClick={() => genKey(c)} aria-label="Gerar chave">
                          <IconKey size={16} />
                        </ActionIcon>
                      </Tooltip>
                      {c.hasAccessKey && (
                        <Tooltip label="Revogar chave">
                          <ActionIcon variant="subtle" color="orange" onClick={() => revoke(c)} aria-label="Revogar chave">
                            <IconKeyOff size={16} />
                          </ActionIcon>
                        </Tooltip>
                      )}
                      <Tooltip label="Remover">
                        <ActionIcon variant="subtle" color="red" onClick={() => remove(c)} aria-label="Remover">
                          <IconTrash size={16} />
                        </ActionIcon>
                      </Tooltip>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
              {!people.length && !isLoading && (
                <Table.Tr>
                  <Table.Td colSpan={COLS.length + 2}>
                    <Text size="sm" c="dimmed" ta="center" py="md">
                      Ninguém cadastrado. Importe os usuários do Bitrix ou adicione manualmente. (A chave de administrador do servidor sempre funciona.)
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Stack>

      <Modal opened={importing} onClose={() => setImporting(false)} title="Importar usuários do Bitrix24" size="md">
        <Stack>
          {bx.isLoading && <Loading size="sm" />}
          {bx.isError && <Alert color="orange">{(bx.error as Error).message} Configure o webhook em Configurações → Bitrix24.</Alert>}
          {bx.data && (
            <MultiSelect
              label="Usuários ativos"
              data={bx.data.filter((u) => !existing.has(u.id)).map((u) => ({ value: u.id, label: `${u.name}${u.position ? ` — ${u.position}` : ''}` }))}
              value={picked}
              onChange={setPicked}
              searchable
              nothingFoundMessage="Nenhum usuário novo"
              placeholder="Selecione quem vai operar"
            />
          )}
          <Button onClick={doImport} disabled={!picked.length}>
            Importar {picked.length || ''}
          </Button>
          <Text size="xs" c="dimmed">
            Depois de importar, marque as permissões e gere a chave de acesso de cada pessoa.
          </Text>
        </Stack>
      </Modal>

      <Modal opened={manual} onClose={() => setManual(false)} title="Adicionar colaborador" size="sm">
        <Stack>
          <TextInput label="Nome" value={name} onChange={(e) => setName(e.currentTarget.value)} data-autofocus />
          <TextInput label="E-mail (opcional)" value={email} onChange={(e) => setEmail(e.currentTarget.value)} />
          <Button onClick={addManual} disabled={!name.trim()}>
            Adicionar
          </Button>
        </Stack>
      </Modal>

      <Modal opened={!!shownKey} onClose={() => setShownKey(null)} title={`Chave de ${shownKey?.name ?? ''}`} size="md" closeOnClickOutside={false}>
        <Stack>
          <Alert color="yellow">Copie agora: por segurança a chave não será mostrada de novo (gere outra se perder).</Alert>
          <Group wrap="nowrap">
            <TextInput flex={1} readOnly value={shownKey?.key ?? ''} ff="monospace" />
            <CopyButton value={shownKey?.key ?? ''}>
              {({ copied, copy }) => (
                <Button variant="light" leftSection={copied ? <IconCheck size={16} /> : <IconCopy size={16} />} onClick={copy}>
                  {copied ? 'Copiada' : 'Copiar'}
                </Button>
              )}
            </CopyButton>
          </Group>
        </Stack>
      </Modal>
    </div>
  )
}
