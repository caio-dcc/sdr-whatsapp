'use client'

import { Accordion, Badge, Code, Group, Stack, Text } from '@mantine/core'
import { IconAlertTriangle, IconClockHour4, IconDoorEnter, IconShieldCheck, IconSpeakerphone, IconTargetArrow, IconTool, IconUserCircle } from '@tabler/icons-react'
import type { AgentDossier } from '@shared/types'

const Bullets = ({ items }: { items: string[] }) => (
  <Stack gap={6}>
    {items.map((t, i) => (
      <Text key={i} size="sm" className="flex gap-2">
        <span className="flex-none text-[var(--mantine-color-dimmed)]">•</span>
        <span style={{ overflowWrap: 'anywhere' }}>{t}</span>
      </Text>
    ))}
  </Stack>
)

const Steps = ({ items }: { items: { title: string; detail: string }[] }) => (
  <Stack gap="xs">
    {items.map((s) => (
      <div key={s.title} className="rounded-md border border-[var(--mantine-color-dark-5)] px-3 py-2">
        <Text size="sm" fw={600}>
          {s.title}
        </Text>
        <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
          {s.detail}
        </Text>
      </div>
    ))}
  </Stack>
)

const Item = ({ value, icon, title, hint, children }: { value: string; icon: React.ReactNode; title: string; hint: string; children: React.ReactNode }) => (
  <Accordion.Item value={value}>
    <Accordion.Control icon={icon}>
      <Text fw={600} size="sm">
        {title}
      </Text>
      <Text size="xs" c="dimmed">
        {hint}
      </Text>
    </Accordion.Control>
    <Accordion.Panel>{children}</Accordion.Panel>
  </Accordion.Item>
)

/**
 * Comportamento: o que a IA recebe e faz. As regras, tons, finalidades e ferramentas vêm das MESMAS constantes que montam o prompt
 * (server/agent/prompt.ts e tools.ts), então o que está aqui é exatamente o que o agente segue.
 */
export function BehaviorTab({ d }: { d: AgentDossier }) {
  const b = d.behavior
  const rule = (id: string) => b.rules.find((r) => r.id === id)
  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        Tudo aqui é lido do código que monta o prompt do agente: não há texto copiado que possa ficar desatualizado. Para ver o prompt completo de um caso real, use <b>Ver prompt</b> no Playground.
      </Text>
      <Accordion multiple variant="separated" radius="md" defaultValue={['quem', 'abertura']}>
        <Item value="quem" icon={<IconUserCircle size={18} />} title="Quem é e como fala de si" hint="1ª pessoa: o agente é quem escreve; nunca “Você está falando com {cliente}?”">
          <Bullets items={rule('identidade')?.items ?? []} />
        </Item>

        <Item value="abertura" icon={<IconDoorEnter size={18} />} title="Como a conversa abre" hint="Qual 1ª mensagem sai, por ordem de prioridade (a mesma lógica do envio real)">
          <Steps items={b.opening} />
        </Item>

        <Item value="finalidades" icon={<IconTargetArrow size={18} />} title="Finalidades (papel e meta)" hint="O que o agente tenta conseguir em cada tipo de prospecção, com as ferramentas de cada uma">
          <Stack gap="sm">
            {b.kinds.map((k) => (
              <div key={k.value} className="rounded-md border border-[var(--mantine-color-dark-5)] px-3 py-2">
                <Group gap={8} mb={4}>
                  <Badge variant="light">{k.label}</Badge>
                  <Text size="xs" c="dimmed">
                    papel: {k.role}
                  </Text>
                </Group>
                <Text size="xs" c="dimmed" mb={4}>
                  Instrução padrão: {k.instruction}
                </Text>
                <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {k.goal}
                </Text>
              </div>
            ))}
          </Stack>
        </Item>

        <Item value="tons" icon={<IconSpeakerphone size={18} />} title="Tons de voz" hint="Escolhidos na prospecção (e nas orientações da equipe); mudam como o agente escreve">
          <Stack gap="xs">
            {b.tones.map((t) => (
              <div key={t.value}>
                <Text size="sm" fw={600}>
                  {t.label}
                </Text>
                <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                  {t.style}
                </Text>
              </div>
            ))}
          </Stack>
        </Item>

        <Item value="estilo" icon={<IconSpeakerphone size={18} />} title="Idioma e estilo" hint="Regras de forma, valem em todos os tons">
          <Bullets items={rule('estilo')?.items ?? []} />
        </Item>

        <Item value="agenda" icon={<IconClockHour4 size={18} />} title="Agenda: nunca prometer o que não foi feito" hint="Horários e reuniões só existem depois das ferramentas">
          <Bullets items={rule('agenda')?.items ?? []} />
        </Item>

        <Item value="sigilo" icon={<IconShieldCheck size={18} />} title="Sigilo, fidelidade e segurança" hint="Dados de outros clientes, CPF, valores/protocolos, ordens internas">
          <Bullets items={rule('sigilo')?.items ?? []} />
        </Item>

        <Item value="ferramentas" icon={<IconTool size={18} />} title={`Ferramentas (${b.tools.length})`} hint="O que o agente consegue fazer além de escrever (no Playground elas rodam simuladas)">
          <Stack gap="xs">
            {b.tools.map((t) => (
              <div key={t.name}>
                <Code>{t.name}</Code>
                <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                  {t.description}
                </Text>
              </div>
            ))}
          </Stack>
        </Item>

        <Item value="cadencia" icon={<IconClockHour4 size={18} />} title="Cadência da conversa" hint="Tempos e limites (editáveis em Configurações → Operação)">
          <Steps items={b.conversation} />
        </Item>

        <Item value="barreiras" icon={<IconAlertTriangle size={18} />} title="Barreiras antes de enviar" hint="Conferências automáticas que protegem o cliente de respostas erradas">
          <Steps items={b.guards} />
        </Item>
      </Accordion>
    </Stack>
  )
}
