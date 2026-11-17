'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { ActionIcon, Alert, Badge, Button, Group, NumberInput, Paper, SimpleGrid, Stack, Text, Textarea } from '@mantine/core'
import { IconPlus, IconRestore, IconTrash } from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import { DEFAULT_JUDGMENT, type JudgmentSettings, type ScoreRules } from '@shared/judgment'
import { humanSeconds } from '@shared/score'
import { Loading } from '@/components/Loading'
import { Section, fail, ok } from '@/components/settings/shared'
import { Num, SCORE_FIELDS } from '@/components/settings/JudgmentTab'
import { api } from '@/lib/api'
import { useJudgment } from '@/lib/queries'

const f = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',')

/** bloco de um critério: título, de onde vem a nota (IA ou regras) e o que ele mede */
function Block({ title, origin, desc, children }: { title: string; origin: 'IA' | 'Regras'; desc: string; children: ReactNode }) {
  return (
    <Paper withBorder p="sm" radius="md">
      <Stack gap={8}>
        <div>
          <Group gap={6}>
            <Text size="sm" fw={700}>
              {title}
            </Text>
            <Badge size="xs" variant="light" color={origin === 'IA' ? 'violet' : 'blue'}>
              {origin === 'IA' ? 'a IA avalia' : 'regra do sistema'}
            </Badge>
          </Group>
          <Text size="xs" c="dimmed">
            {desc}
          </Text>
        </div>
        {children}
      </Stack>
    </Paper>
  )
}

const Line = ({ label, value }: { label: string; value: ReactNode }) => (
  <Group justify="space-between" gap="xs" wrap="nowrap">
    <Text size="xs" c="dimmed">
      {label}
    </Text>
    <Text size="xs" fw={600} ta="right">
      {value}
    </Text>
  </Group>
)

/** o texto que a IA recebe como orientação, em destaque para quem treina o agente */
const Guidance = ({ text }: { text: string }) => (
  <Text size="xs" style={{ borderLeft: '3px solid var(--mantine-color-violet-6)', paddingLeft: 8, whiteSpace: 'pre-wrap' }}>
    {text}
  </Text>
)

/**
 * Critérios de avaliação de cada lead, na ordem em que o treinamento da IA os usa. Em modo leitura mostra os valores atuais;
 * em modo edição (botão "Editar" do agente) os valores viram campos e "Salvar" grava no Controle de Julgamento (vale para todos os agentes).
 */
export function CriteriaPanel({ editing, onDone }: { editing: boolean; onDone: () => void }) {
  const { data, isLoading, error } = useJudgment()
  const qc = useQueryClient()
  const [draft, setDraft] = useState<JudgmentSettings | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    setDraft(editing && data ? data : null)
    // só ao entrar/sair da edição; não sobrescreve o que a pessoa digitou quando os dados são recarregados
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing])

  if (isLoading || !data) return error ? <Alert color="red">{(error as Error).message}</Alert> : <Loading />
  const j = editing ? (draft ?? data) : data
  const dirty = editing && !!draft && JSON.stringify(draft) !== JSON.stringify(data)

  const upd = (p: Partial<JudgmentSettings>) => setDraft({ ...j, ...p })
  const score = (k: keyof ScoreRules, v: number) => upd({ score: { ...j.score, [k]: v } })
  const ai = (k: keyof JudgmentSettings['ai'], v: string) => upd({ ai: { ...j.ai, [k]: v } })
  const insult = (k: keyof JudgmentSettings['insult'], v: number) => upd({ insult: { ...j.insult, [k]: v } })
  const good = (k: keyof JudgmentSettings['goodLead'], v: number) => upd({ goodLead: { ...j.goodLead, [k]: v } })
  const setStep = (i: number, p: 0 | 1, v: number) => upd({ slowness: j.slowness.map((s, n) => (n === i ? ((p === 0 ? [Math.max(1, Math.round(v * 60)), s[1]] : [s[0], v]) as [number, number]) : s)) })

  const save = async () => {
    setSaving(true)
    try {
      await api('/settings/judgment', { method: 'PUT', body: j })
      await qc.invalidateQueries({ queryKey: ['judgment'] })
      await qc.invalidateQueries({ queryKey: ['dashboard'] })
      ok('Critérios salvos. Valem para as próximas avaliações.')
      onDone()
    } catch (e) {
      fail(e)
    } finally {
      setSaving(false)
    }
  }

  /** texto da IA: leitura em destaque ou campo editável */
  const aiText = (k: keyof JudgmentSettings['ai']) => (editing ? <Textarea size="xs" autosize minRows={3} label="Orientação enviada à IA" value={j.ai[k]} onChange={(e) => ai(k, e.currentTarget.value)} /> : <Guidance text={j.ai[k]} />)

  return (
    <Section
      title="Critérios de avaliação de cada lead"
      desc={editing ? 'Modo edição: altere os valores e as orientações e salve. Vale para todos os agentes e para as próximas avaliações.' : 'A régua que a IA e o sistema usam para dizer se um lead é bom. Clique em “Editar” no topo para alterar.'}
    >
      {editing && (
        <Paper withBorder p="xs" radius="md" bg="var(--mantine-color-dark-6)" style={{ position: 'sticky', top: 0, zIndex: 2 }}>
          <Group justify="space-between" gap="xs">
            <Button size="compact-sm" variant="default" leftSection={<IconRestore size={14} />} onClick={() => setDraft(DEFAULT_JUDGMENT)} disabled={JSON.stringify(j) === JSON.stringify(DEFAULT_JUDGMENT)}>
              Padrão
            </Button>
            <Group gap="xs">
              {dirty && (
                <Text size="xs" c="yellow">
                  Não salvo
                </Text>
              )}
              <Button size="compact-sm" variant="subtle" color="gray" onClick={onDone}>
                Cancelar
              </Button>
              <Button size="compact-sm" loading={saving} disabled={!dirty} onClick={save}>
                Salvar
              </Button>
            </Group>
          </Group>
        </Paper>
      )}

      <Block title="Lead bom" origin="Regras" desc="Quando o painel da conversa marca o lead como “bom”.">
        {editing ? (
          <SimpleGrid cols={3} spacing="xs">
            <Num label="Nota mínima" value={j.goodLead.minScore} onChange={(v) => good('minScore', v)} />
            <Num label="Temperatura mínima" value={j.goodLead.minTemperature} onChange={(v) => good('minTemperature', v)} />
            <Num label="Hostilidade máxima" value={j.goodLead.maxHostility} onChange={(v) => good('maxHostility', v)} />
          </SimpleGrid>
        ) : (
          <Group gap={6}>
            <Badge variant="light" color="teal">Nota ≥ {f(j.goodLead.minScore)}</Badge>
            <Badge variant="light" color="teal">Temperatura ≥ {f(j.goodLead.minTemperature)}</Badge>
            <Badge variant="light" color="teal">Hostilidade ≤ {f(j.goodLead.maxHostility)}</Badge>
          </Group>
        )}
      </Block>

      <Block title="Nota da conversa (0–10)" origin="Regras" desc="Pontos pela etapa em que o cliente está, mais o engajamento dele, menos os descontos. Reunião marcada vale a nota máxima.">
        {editing ? (
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
            {SCORE_FIELDS.map((x) => (
              <Num key={x.key} label={x.label} value={j.score[x.key]} onChange={(v) => score(x.key, v)} step={x.step ?? 1} max={x.max ?? 10} min={x.key === 'staleHours' ? 1 : 0} />
            ))}
          </SimpleGrid>
        ) : (
          <Stack gap={4}>
            <Line label="Reunião marcada" value={`nota ${f(j.score.meeting)}`} />
            <Line label="Confirmando" value={`${f(j.score.confirmingBase)} (+${f(j.score.confirmingReplied)} se já respondeu)`} />
            <Line label="Conversando" value={`${f(j.score.engagedBase)} + ${f(j.score.engagedPerReply)} por resposta (até +${f(j.score.engagedMax)})`} />
            <Line label="Fechando" value={`${f(j.score.closingBase)} + até ${f(j.score.closingBonusMax)}`} />
            <Text size="xs" fw={600} mt={4}>
              Descontos
            </Text>
            <Line label="1 mensagem nossa sem resposta" value={`−${f(j.score.unanswered1)}`} />
            <Line label="2 ou mais sem resposta" value={`−${f(j.score.unanswered2)}`} />
            <Line label="Pediu atendimento humano" value={`−${f(j.score.needsHuman)}`} />
            <Line label={`Conversa parada há mais de ${f(j.score.staleHours)} h`} value={`−${f(j.score.stalePenalty)}`} />
          </Stack>
        )}
      </Block>

      <Block title="Tom de voz do cliente" origin="IA" desc="0 = cordial, 10 = agressivo. A IA lê as falas do cliente; xingamento explícito vale sobre a opinião dela.">
        {aiText('hostility')}
        {editing ? (
          <Num label="Xingamento/ameaça: hostilidade mínima" value={j.insult.hostilityFloor} onChange={(v) => insult('hostilityFloor', v)} />
        ) : (
          <Text size="xs" c="dimmed">
            Xingamento ou ameaça força hostilidade ≥ {f(j.insult.hostilityFloor)}.
          </Text>
        )}
      </Block>

      <Block title="Boa recepção" origin="IA" desc="0–10. Como o cliente recebeu a abordagem.">
        {aiText('reception')}
        {editing ? (
          <Num label="Xingamento/ameaça: recepção máxima" value={j.insult.receptionCap} onChange={(v) => insult('receptionCap', v)} />
        ) : (
          <Text size="xs" c="dimmed">
            Xingamento ou ameaça limita a recepção a {f(j.insult.receptionCap)}.
          </Text>
        )}
      </Block>

      <Block title="Temperatura" origin="IA" desc="0–10. Quão perto o cliente está de avançar.">
        {aiText('temperature')}
        {editing ? (
          <Num label="Xingamento/ameaça: temperatura" value={j.insult.temperature} onChange={(v) => insult('temperature', v)} />
        ) : (
          <Text size="xs" c="dimmed">
            Xingamento ou ameaça zera a temperatura para {f(j.insult.temperature)}.
          </Text>
        )}
      </Block>

      <Block title="Compreensão" origin="IA" desc="0–10. Quanto o cliente entendeu da explicação do agente.">
        {aiText('understanding')}
      </Block>

      <Block title="Triagem" origin="IA" desc="Agendou · Interessado · Indefinido · Não quis. Os fatos (reunião registrada, recusa) mandam sobre a IA.">
        {aiText('triage')}
      </Block>

      <Block title="Demora para responder" origin="Regras" desc="Tempo médio de resposta do cliente: 0 (na hora) a 10 (some por dias), interpolado entre os degraus.">
        {editing ? (
          <Stack gap={6}>
            {j.slowness.map((s, i) => (
              <Group key={i} gap="xs" align="flex-end" wrap="nowrap">
                <NumberInput size="xs" label={i === 0 ? 'Até (minutos)' : undefined} value={Math.round((s[0] / 60) * 100) / 100} min={0.1} step={1} decimalScale={2} onChange={(v) => setStep(i, 0, Number(v) || 1)} w={110} />
                <NumberInput size="xs" label={i === 0 ? 'Nota' : undefined} value={s[1]} min={0} max={10} step={1} decimalScale={1} onChange={(v) => setStep(i, 1, Number(v) || 0)} w={80} />
                <ActionIcon variant="subtle" color="red" aria-label="Remover degrau" disabled={j.slowness.length <= 2} onClick={() => upd({ slowness: j.slowness.filter((_, n) => n !== i) })}>
                  <IconTrash size={14} />
                </ActionIcon>
              </Group>
            ))}
            <div>
              <Button size="compact-xs" variant="light" leftSection={<IconPlus size={12} />} disabled={j.slowness.length >= 12} onClick={() => upd({ slowness: [...j.slowness, [(j.slowness.at(-1)?.[0] ?? 60) * 2, 10]] })}>
                Adicionar degrau
              </Button>
            </div>
          </Stack>
        ) : (
          <Group gap={6}>
            {j.slowness.map((s, i) => (
              <Badge key={i} variant="light" color="gray" tt="none">
                até {humanSeconds(s[0])} → {f(s[1])}
              </Badge>
            ))}
          </Group>
        )}
      </Block>
    </Section>
  )
}
