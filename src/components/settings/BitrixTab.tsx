'use client'

import { useState } from 'react'
import { Alert, Badge, Button, Group, MultiSelect, Stack, Switch, Text, TextInput } from '@mantine/core'
import { IconAlertTriangle, IconCircleX, IconPlugConnected } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { BitrixSettings, BitrixUser, LeadHook, ReadinessCheck } from '@shared/types'
import { api } from '@/lib/api'
import { Loading } from '@/components/Loading'
import { qk } from '@/lib/queries'
import { Section, fail, ok } from './shared'

const REST_OK = /\/rest\/\d+\/\w+/

/** o que falta para a prospecção AUTOMÁTICA funcionar quando o card cai na etapa do Bitrix */
function ReadinessPanel() {
  const q = useQuery({ queryKey: ['readiness'], queryFn: () => api<ReadinessCheck[]>('/readiness'), refetchInterval: 20_000, staleTime: 5000 })
  const checks = q.data ?? []
  const bad = checks.filter((c) => c.level === 'error').length
  const warn = checks.filter((c) => c.level === 'warn').length
  return (
    <Section tour="bx-ready" title="Prontidão" desc="Só o que falta para a prospecção automática aparece aqui.">
      {q.isLoading && <Loading size="sm" />}
      {q.isError && <Alert color="red">{(q.error as Error).message}</Alert>}
      {checks.length > 0 && (
        <>
          <Badge size="lg" color={bad ? 'red' : warn ? 'yellow' : 'brand'} variant="light">
            {bad ? `${bad} pendência(s) impedem a prospecção` : warn ? `Pronto, com ${warn} aviso(s)` : 'Tudo pronto'}
          </Badge>
          {checks
            .filter((c) => c.level !== 'ok')
            .map((c) => (
              <Group key={c.id} gap={8} wrap="nowrap" align="center" title={c.detail}>
                {c.level === 'warn' ? <IconAlertTriangle size={16} color="var(--mantine-color-yellow-5)" style={{ flex: 'none' }} /> : <IconCircleX size={16} color="var(--mantine-color-red-5)" style={{ flex: 'none' }} />}
                <Text size="sm" truncate>
                  {c.title}
                  <Text span size="xs" c="dimmed">
                    {' '}
                    — {c.detail.length > 70 ? `${c.detail.slice(0, 70)}…` : c.detail}
                  </Text>
                </Text>
              </Group>
            ))}
        </>
      )}
    </Section>
  )
}

export function BitrixTab({ initial }: { initial: BitrixSettings; hooks?: LeadHook[] }) {
  const qc = useQueryClient()
  const [s, setS] = useState(initial)
  const [testing, setTesting] = useState(false)
  const [who, setWho] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const configured = REST_OK.test(s.webhookUrl)
  const saved = REST_OK.test(initial.webhookUrl)
  const users = useQuery({ queryKey: ['bx-users', initial.webhookUrl], queryFn: () => api<BitrixUser[]>('/bitrix/users'), enabled: saved, retry: false })
  const set = <K extends keyof BitrixSettings>(k: K, v: BitrixSettings[K]) => setS((p) => ({ ...p, [k]: v }))

  const test = async () => {
    setTesting(true)
    try {
      const r = await api<{ id: string; name: string }>('/bitrix/test', { body: { url: s.webhookUrl } })
      setWho(`${r.name} (ID ${r.id})`)
      ok('Webhook do Bitrix válido.')
    } catch (e) {
      setWho(null)
      fail(e)
    } finally {
      setTesting(false)
    }
  }
  const save = async () => {
    setSaving(true)
    try {
      await api('/settings/bitrix', { method: 'PUT', body: s })
      await qc.invalidateQueries({ queryKey: qk.settings })
      await qc.invalidateQueries({ queryKey: ['bx-pipelines'] })
      await qc.invalidateQueries({ queryKey: ['bx-users'] })
      ok('Configuração do Bitrix salva.')
    } catch (e) {
      fail(e)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Stack>
      <Section tour="bx-conn" title="Conexão" desc="Webhook de entrada do Bitrix24 (permissões: CRM, Usuários, Calendário, Chat).">
        <Group align="flex-end" wrap="nowrap">
          <TextInput flex={1} label="URL do webhook" placeholder="https://empresa.bitrix24.com.br/rest/1/xxxxxxxxxxxxxxxx/" value={s.webhookUrl} onChange={(e) => set('webhookUrl', e.currentTarget.value)} error={s.webhookUrl.trim() && !configured ? (/\/crm\/(deal|lead)\//.test(s.webhookUrl) ? 'Este é o endereço de um card, não um webhook. Crie um em Aplicativos → Recursos para desenvolvedores → Outro → Webhook de entrada.' : 'Formato esperado: https://empresa.bitrix24.com.br/rest/1/xxxxxxxx/') : undefined} />
          <Button variant="light" leftSection={<IconPlugConnected size={16} />} loading={testing} disabled={!configured} onClick={test}>
            Testar
          </Button>
          <Button onClick={save} loading={saving} disabled={!!s.webhookUrl.trim() && !configured}>
            Salvar conexão
          </Button>
        </Group>
        {who && (
          <Badge color="brand">
            Conectado como {who}
          </Badge>
        )}
      </Section>

      <ReadinessPanel />

      <Section title="Avisos e calendário" desc="Quem mais é avisado nos fechamentos.">
        <MultiSelect
          label="Avisar também (usuários do Bitrix)"
          data={(users.data ?? []).map((u) => ({ value: u.id, label: u.name }))}
          value={s.notifyUserIds}
          onChange={(v) => set('notifyUserIds', v)}
          searchable
          placeholder={users.isLoading ? 'Carregando…' : 'Selecione'}
          nothingFoundMessage="Nenhum usuário"
        />
        <MultiSelect
          label="Mencionar no card quando a reunião for marcada"
          description="Cada um é citado (@) no comentário que o sistema deixa no card, junto com a data e o vendedor."
          data={(users.data ?? []).map((u) => ({ value: u.id, label: u.name }))}
          value={s.mentionUserIds}
          onChange={(v) => set('mentionUserIds', v)}
          searchable
          placeholder={users.isLoading ? 'Carregando…' : 'Selecione'}
          nothingFoundMessage="Nenhum usuário"
        />
        <Switch label="Criar o compromisso também no calendário do Bitrix do vendedor" checked={s.syncCalendar} onChange={(e) => set('syncCalendar', e.currentTarget.checked)} />
        <Group>
          <Button onClick={save} loading={saving}>
            Salvar avisos
          </Button>
        </Group>
      </Section>
    </Stack>
  )
}
