'use client'

import { Fragment, useMemo, useState } from 'react'
import { Badge, Card, Code, Group, List, Stack, Table, Text, TextInput, Title, UnstyledButton } from '@mantine/core'
import { IconSearch } from '@tabler/icons-react'
import { API, SECTIONS, type ApiRoute } from '@/lib/docs'

/** **negrito** e `código` → elementos */
function Rich({ text, size = 'sm' }: { text: string; size?: 'xs' | 'sm' }) {
  return (
    <Text size={size} lh={1.55}>
      {text.split(/(\*\*.+?\*\*|`.+?`)/g).map((p, i) =>
        p.startsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : p.startsWith('`') ? <Code key={i}>{p.slice(1, -1)}</Code> : <Fragment key={i}>{p}</Fragment>,
      )}
    </Text>
  )
}

const METHOD: Record<ApiRoute['method'], string> = { GET: 'teal', POST: 'blue', PUT: 'orange', PATCH: 'yellow', DELETE: 'red' }
const PERM: Record<ApiRoute['perm'], string> = { público: 'sem login', login: 'qualquer login', assumir: 'assumir conversas', relatórios: 'ver relatórios', treinar: 'subir documentos', admin: 'admin', token: 'token do webhook' }

/** Documentação: telas, funcionalidades e todas as rotas da API, com a busca no topo */
export function DocsView() {
  const [q, setQ] = useState('')
  const term = q.trim().toLowerCase()
  const match = (s: string) => !term || s.toLowerCase().includes(term)

  const sections = useMemo(
    () =>
      SECTIONS.map((s) => ({ ...s, items: s.items.filter((i) => match(`${s.title} ${i.title} ${i.body.join(' ')} ${(i.steps ?? []).join(' ')}`)) })).filter((s) => s.items.length),
    [term], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const api = useMemo(() => API.map((g) => ({ ...g, routes: g.routes.filter((r) => match(`${g.group} ${r.path} ${r.what} ${r.method}`)) })).filter((g) => g.routes.length), [term]) // eslint-disable-line react-hooks/exhaustive-deps
  const nav = [...SECTIONS.map((s) => ({ id: s.id, title: s.title })), { id: 'api', title: 'Rotas da API' }]

  return (
    <div className="scroll-thin h-full overflow-auto p-6">
      <Stack maw={1000} mx="auto" gap="lg">
        <div>
          <Title order={2}>Documentação</Title>
          <Text size="sm" c="dimmed">
            Como o sistema funciona, tela por tela, e todas as rotas da API.
          </Text>
        </div>
        <Group gap="xs" wrap="wrap" align="center">
          <TextInput flex={1} miw={220} placeholder="Buscar (ex.: webhook, triagem, /api/prospect)" leftSection={<IconSearch size={14} />} value={q} onChange={(e) => setQ(e.currentTarget.value)} />
          {nav.map((n) => (
            <UnstyledButton key={n.id} onClick={() => document.getElementById(`doc-${n.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
              <Badge variant="light" size="lg" style={{ cursor: 'pointer', textTransform: 'none' }}>
                {n.title}
              </Badge>
            </UnstyledButton>
          ))}
        </Group>

        {sections.map((s) => (
          <section key={s.id} id={`doc-${s.id}`} className="scroll-mt-4">
            <Title order={3}>{s.title}</Title>
            <Rich text={s.intro} />
            <Stack gap="sm" mt="sm">
              {s.items.map((i) => (
                <Card key={i.title} withBorder padding="md" radius="md">
                  <Text fw={700} mb={6}>
                    {i.title.split(/(`.+?`)/g).map((p, k) => (p.startsWith('`') ? <Code key={k}>{p.slice(1, -1)}</Code> : <Fragment key={k}>{p}</Fragment>))}
                  </Text>
                  <Stack gap={6}>
                    {i.body.map((b, k) => (
                      <Rich key={k} text={b} />
                    ))}
                    {i.steps && (
                      <List type="ordered" spacing={4} size="sm">
                        {i.steps.map((st, k) => (
                          <List.Item key={k}>
                            <Rich text={st} />
                          </List.Item>
                        ))}
                      </List>
                    )}
                  </Stack>
                </Card>
              ))}
            </Stack>
          </section>
        ))}

        <section id="doc-api" className="scroll-mt-4">
          <Title order={3}>Rotas da API</Title>
          <Rich text="Todas começam em **/api** (exceto o webhook de entrada). A coluna **Quem** mostra a permissão necessária; **admin** pode tudo." />
          <Stack gap="md" mt="sm">
            {api.map((g) => (
              <Card key={g.group} withBorder padding="sm" radius="md">
                <Text fw={700} mb={6}>
                  {g.group}
                </Text>
                <Table.ScrollContainer minWidth={640}>
                  <Table verticalSpacing={4} horizontalSpacing="xs">
                    <Table.Tbody>
                      {g.routes.map((r) => (
                        <Table.Tr key={`${r.method}${r.path}`}>
                          <Table.Td w={70}>
                            <Badge size="sm" color={METHOD[r.method]} variant="light">
                              {r.method}
                            </Badge>
                          </Table.Td>
                          <Table.Td w={330}>
                            <Code>{r.path}</Code>
                          </Table.Td>
                          <Table.Td w={140}>
                            <Text size="xs" c="dimmed">
                              {PERM[r.perm]}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Rich text={r.what} size="xs" />
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              </Card>
            ))}
            {!api.length && (
              <Text size="sm" c="dimmed">
                Nenhuma rota encontrada.
              </Text>
            )}
          </Stack>
        </section>
      </Stack>
    </div>
  )
}
