'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { ActionIcon, Alert, Badge, Button, Group, NumberInput, SimpleGrid, Stack, Table, Text, Textarea } from '@mantine/core'
import { IconPlus, IconRestore, IconTrash } from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import { DEFAULT_JUDGMENT, type JudgmentSettings, type ScoreRules } from '@shared/judgment'
import { humanSeconds } from '@shared/score'
import { Loading } from '@/components/Loading'
import { api } from '@/lib/api'
import { useJudgment } from '@/lib/queries'
import { Section, fail, ok } from './shared'

export const SCORE_FIELDS: { key: keyof ScoreRules; label: string; step?: number; max?: number }[] = [
  { key: 'meeting', label: 'Reunião marcada = nota' },
  { key: 'confirmingBase', label: 'Confirmando: base' },
  { key: 'confirmingReplied', label: 'Confirmando: bônus se respondeu' },
  { key: 'engagedBase', label: 'Conversando: base' },
  { key: 'engagedPerReply', label: 'Conversando: por resposta do cliente', step: 0.1, max: 5 },
  { key: 'engagedMax', label: 'Conversando: máx. de bônus' },
  { key: 'closingBase', label: 'Fechando: base' },
  { key: 'closingBonusMax', label: 'Fechando: máx. de bônus' },
  { key: 'unanswered1', label: 'Desconto: 1 msg sem resposta' },
  { key: 'unanswered2', label: 'Desconto: 2+ msgs sem resposta' },
  { key: 'needsHuman', label: 'Desconto: pediu humano' },
  { key: 'staleHours', label: 'Parada há mais de (horas)', max: 720 },
  { key: 'stalePenalty', label: 'Desconto: conversa parada' },
]

export const Num = ({ label, value, onChange, min = 0, max = 10, step = 1 }: { label: string; value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number }) => (
  <NumberInput size="xs" label={label} value={value} min={min} max={max} step={step} decimalScale={1} onChange={(v) => onChange(Number(v) || 0)} />
)

/**
 * Controle de Julgamento: a régua que decide se um lead/atendimento está bom. Tabela editável; o que for salvo passa a valer
 * para as próximas avaliações (nota da conversa, demora, orientação à IA da triagem e regra de xingamento).
 */
export function JudgmentTab() {
  const { data, isLoading, error } = useJudgment()
  const qc = useQueryClient()
  const [j, setJ] = useState<JudgmentSettings | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (data) setJ(data)
  }, [data])
  if (isLoading || !j) return error ? <Alert color="red">{(error as Error).message}</Alert> : <Loading />

  const dirty = JSON.stringify(j) !== JSON.stringify(data)
  const score = (k: keyof ScoreRules, v: number) => setJ({ ...j, score: { ...j.score, [k]: v } })
  const ai = (k: keyof JudgmentSettings['ai'], v: string) => setJ({ ...j, ai: { ...j.ai, [k]: v } })
  const insult = (k: keyof JudgmentSettings['insult'], v: number) => setJ({ ...j, insult: { ...j.insult, [k]: v } })
  const setStep = (i: number, p: 0 | 1, v: number) => setJ({ ...j, slowness: j.slowness.map((s, n) => (n === i ? ((p === 0 ? [Math.max(1, Math.round(v * 60)), s[1]] : [s[0], v]) as [number, number]) : s)) })

  const save = async () => {
    setSaving(true)
    try {
      await api('/settings/judgment', { method: 'PUT', body: j })
      await qc.invalidateQueries({ queryKey: ['judgment'] })
      await qc.invalidateQueries({ queryKey: ['dashboard'] })
      ok('Controle de Julgamento salvo. Vale para as próximas avaliações.')
    } catch (e) {
      fail(e)
    } finally {
      setSaving(false)
    }
  }

  const rows: { name: string; desc: string; origin: 'IA' | 'Regras' | 'Fixo'; edit: ReactNode }[] = [
    {
      name: 'Nota da conversa (0–10)',
      desc: 'Etapa da conversa + engajamento do cliente, menos descontos. Reunião marcada vale a nota máxima.',
      origin: 'Regras',
      edit: (
        <SimpleGrid cols={{ base: 2, md: 3 }} spacing="xs">
          {SCORE_FIELDS.map((f) => (
            <Num key={f.key} label={f.label} value={j.score[f.key]} onChange={(v) => score(f.key, v)} step={f.step ?? 1} max={f.max ?? 10} min={f.key === 'staleHours' ? 1 : 0} />
          ))}
        </SimpleGrid>
      ),
    },
    {
      name: 'Tom de voz do cliente',
      desc: '0–10 (10 = cordial). A IA lê as falas do cliente; xingamento explícito vale sobre a opinião dela.',
      origin: 'IA',
      edit: (
        <Stack gap="xs">
          <Textarea size="xs" autosize minRows={3} label="Orientação para a IA" value={j.ai.hostility} onChange={(e) => ai('hostility', e.currentTarget.value)} />
          <Num label="Xingamento/ameaça: hostilidade mínima" value={j.insult.hostilityFloor} onChange={(v) => insult('hostilityFloor', v)} />
        </Stack>
      ),
    },
    {
      name: 'Boa recepção',
      desc: '0–10. Como o cliente recebeu a abordagem.',
      origin: 'IA',
      edit: (
        <Stack gap="xs">
          <Textarea size="xs" autosize minRows={3} label="Orientação para a IA" value={j.ai.reception} onChange={(e) => ai('reception', e.currentTarget.value)} />
          <Num label="Xingamento/ameaça: recepção máxima" value={j.insult.receptionCap} onChange={(v) => insult('receptionCap', v)} />
        </Stack>
      ),
    },
    {
      name: 'Temperatura',
      desc: '0–10. Quão perto o cliente está de avançar.',
      origin: 'IA',
      edit: (
        <Stack gap="xs">
          <Textarea size="xs" autosize minRows={3} label="Orientação para a IA" value={j.ai.temperature} onChange={(e) => ai('temperature', e.currentTarget.value)} />
          <Num label="Xingamento/ameaça: temperatura" value={j.insult.temperature} onChange={(v) => insult('temperature', v)} />
        </Stack>
      ),
    },
    {
      name: 'Compreensão',
      desc: '0–10. Quanto o cliente entendeu da explicação do agente.',
      origin: 'IA',
      edit: <Textarea size="xs" autosize minRows={3} label="Orientação para a IA" value={j.ai.understanding} onChange={(e) => ai('understanding', e.currentTarget.value)} />,
    },
    {
      name: 'Demora para responder',
      desc: '0 (na hora) a 10 (some por dias), pelo tempo médio de resposta; interpolado entre os degraus.',
      origin: 'Regras',
      edit: (
        <Stack gap={6}>
          {j.slowness.map((s, i) => (
            <Group key={i} gap="xs" align="flex-end" wrap="nowrap">
              <NumberInput size="xs" label={i === 0 ? 'Até (minutos)' : undefined} value={Math.round((s[0] / 60) * 100) / 100} min={0.1} step={1} decimalScale={2} onChange={(v) => setStep(i, 0, Number(v) || 1)} w={110} />
              <NumberInput size="xs" label={i === 0 ? 'Nota' : undefined} value={s[1]} min={0} max={10} step={1} decimalScale={1} onChange={(v) => setStep(i, 1, Number(v) || 0)} w={80} />
              <Text size="xs" c="dimmed" w={70}>
                {humanSeconds(s[0])}
              </Text>
              <ActionIcon variant="subtle" color="red" aria-label="Remover degrau" disabled={j.slowness.length <= 2} onClick={() => setJ({ ...j, slowness: j.slowness.filter((_, n) => n !== i) })}>
                <IconTrash size={14} />
              </ActionIcon>
            </Group>
          ))}
          <div>
            <Button size="compact-xs" variant="light" leftSection={<IconPlus size={12} />} disabled={j.slowness.length >= 12} onClick={() => setJ({ ...j, slowness: [...j.slowness, [(j.slowness.at(-1)?.[0] ?? 60) * 2, 10]] })}>
              Adicionar degrau
            </Button>
          </div>
        </Stack>
      ),
    },
    {
      name: 'Triagem',
      desc: 'Agendou · Interessado · Indefinido · Não quis. Os fatos (reunião registrada, recusa) mandam sobre a IA.',
      origin: 'IA',
      edit: <Textarea size="xs" autosize minRows={3} label="Orientação para a IA" value={j.ai.triage} onChange={(e) => ai('triage', e.currentTarget.value)} />,
    },
    {
      name: 'Lead bom',
      desc: 'Marca o lead como “bom” no painel da conversa quando atinge a nota e a temperatura mínimas sem passar da hostilidade máxima.',
      origin: 'Regras',
      edit: (
        <SimpleGrid cols={3} spacing="xs">
          <Num label="Nota mínima" value={j.goodLead.minScore} onChange={(v) => setJ({ ...j, goodLead: { ...j.goodLead, minScore: v } })} />
          <Num label="Temperatura mínima" value={j.goodLead.minTemperature} onChange={(v) => setJ({ ...j, goodLead: { ...j.goodLead, minTemperature: v } })} />
          <Num label="Hostilidade máxima" value={j.goodLead.maxHostility} onChange={(v) => setJ({ ...j, goodLead: { ...j.goodLead, maxHostility: v } })} />
        </SimpleGrid>
      ),
    },
    {
      name: 'Desfecho',
      desc: 'Sucesso: reunião, contrato ou pagamento. Falha: sem resposta, recusa, contato errado, pediu para parar ou número indisponível.',
      origin: 'Fixo',
      edit: (
        <Text size="xs" c="dimmed">
          Definido pelo fluxo da conversa; não editável.
        </Text>
      ),
    },
  ]

  return (
    <Stack>
      <Section title="Controle de Julgamento" desc="Critérios que decidem se um lead é bom ou não. Edite os valores e as orientações à IA e salve: a nota da conversa, a demora, o prompt da triagem e a regra de xingamento passam a usar o que está aqui.">
        <Table.ScrollContainer minWidth={760}>
          <Table verticalSpacing="sm" withTableBorder withColumnBorders fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={230}>Critério</Table.Th>
                <Table.Th w={90}>Origem</Table.Th>
                <Table.Th>Valores editáveis</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.name}>
                  <Table.Td style={{ verticalAlign: 'top' }}>
                    <Text fw={600} size="sm">
                      {r.name}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {r.desc}
                    </Text>
                  </Table.Td>
                  <Table.Td style={{ verticalAlign: 'top' }}>
                    <Badge variant="light" color={r.origin === 'IA' ? 'violet' : r.origin === 'Fixo' ? 'gray' : 'blue'}>
                      {r.origin}
                    </Badge>
                  </Table.Td>
                  <Table.Td>{r.edit}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <Group justify="space-between">
          <Button variant="default" leftSection={<IconRestore size={16} />} onClick={() => setJ(DEFAULT_JUDGMENT)} disabled={JSON.stringify(j) === JSON.stringify(DEFAULT_JUDGMENT)}>
            Restaurar padrão
          </Button>
          <Group gap="xs">
            {dirty && <Text size="xs" c="yellow">Alterações não salvas</Text>}
            <Button onClick={save} loading={saving} disabled={!dirty}>
              Salvar alterações
            </Button>
          </Group>
        </Group>
      </Section>
    </Stack>
  )
}
