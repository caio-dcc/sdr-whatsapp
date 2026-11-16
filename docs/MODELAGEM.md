# Modelagem do banco (PostgreSQL) — proposta v1

O schema está em [`docker/postgres/init/001_schema.sql`](../docker/postgres/init/001_schema.sql) e é criado sozinho na primeira subida do `docker compose`.
**Estado atual:** o Postgres sobe e já tem todas as tabelas, mas o app ainda grava no SQLite (`/data/operacao.db`). A troca é a próxima etapa (ver "Plano de migração").

## Organograma

```
OPERAÇÃO SDR
│
├── 1. ACESSO E CONFIGURAÇÃO
│     collaborators ─ settings ─ secrets(cifrado)
│
├── 2. AGENTES  (1 agente → N números)
│     agents ──┬── agent_docs            (3 entradas de treinamento)
│              └── agent_revisions       (foto a cada mudança → compara versões)
│
├── 3. NÚMEROS DE WHATSAPP
│     instances ──┬── instance_status_log    (linha do tempo online/offline)
│     (agent_id)  └── instance_daily_stats   (envios/recebidos por dia)
│
├── 4. ENTRADA (Bitrix)
│     webhooks ── webhook_events             (tudo que chegou e o resultado)
│     (agent_id)
│
├── 5. LEADS / CLIENTES
│     leads ──┬── lead_status_log            (ganhou / perdeu ao longo do tempo)
│             └── bitrix_links               (card de origem, card qualificado, evento)
│
├── 6. CONVERSAS
│     conversations ──┬── messages
│     (lead, número,  ├── conversation_outcomes   (histórico de desfechos; reabre)
│      agente, versão)├── meetings
│                     └── lid_map
│
├── 7. OBSERVABILIDADE
│     agent_runs  (cada chamada ao LLM: tokens, latência, ferramentas)  ·  events (log)
│
├── 8. RETROALIMENTAÇÃO
│     feedback ── conversation_reviews ── training_examples → vira agent_docs
│
└── 9. RELATÓRIOS (views)
      v_funnel_daily · v_agent_performance · v_instance_uptime_30d
```

## Diagrama de entidades

```mermaid
erDiagram
  agents ||--o{ agent_docs : tem
  agents ||--o{ agent_revisions : versiona
  agents ||--o{ instances : "atende N números"
  agents ||--o{ webhooks : "definido por"
  agents ||--o{ leads : "atende"
  agents ||--o{ conversations : conduz
  agent_revisions ||--o{ conversations : "versão usada"
  instances ||--o{ instance_status_log : historico
  instances ||--o{ instance_daily_stats : "por dia"
  instances ||--o{ conversations : "envia por"
  webhooks ||--o{ webhook_events : recebe
  webhooks ||--o{ leads : origem
  leads ||--o{ lead_status_log : historico
  leads ||--o{ bitrix_links : "cards Bitrix"
  leads ||--o{ conversations : tem
  leads ||--o{ meetings : agenda
  conversations ||--o{ messages : contem
  conversations ||--o{ conversation_outcomes : desfechos
  conversations ||--o{ meetings : gera
  conversations ||--o{ agent_runs : chamadas
  conversations ||--o{ feedback : avaliada
  conversations ||--o| conversation_reviews : "pós-análise"
  agents ||--o{ training_examples : "sugestões"
  conversations ||--o{ training_examples : origem
  collaborators ||--o{ conversations : assume
  collaborators ||--o{ meetings : atende
  collaborators ||--o{ feedback : avalia
```

## Decisões principais

| Decisão | Por quê |
|---|---|
| **Agente separado do número** (`agents` ← `instances.agent_id`) | Um agente atende vários números; docs e instruções ficam num lugar só. O webhook escolhe o agente (`webhooks.agent_id` ou `?agent=` na URL) e o envio sai de um número daquele agente. |
| **`agent_revisions` + `conversations.agent_revision_id`** | Sem saber *qual versão* do agente conduziu cada conversa não há como dizer se mudar o roteiro melhorou o resultado. É a base da retroalimentação. |
| **Tabelas `*_log` append-only** (status de número, status de lead, desfechos) | Ativos/inativos e bem/mal sucedidos viram séries históricas, não só o "estado de agora". |
| **`conversation_outcomes` separado** | Conversa encerrada pode ser reaberta; guardar só o último desfecho perderia o histórico. |
| **`origin` em `conversations`** (`prospecting`/`inbound`/`imported`) | Conversas importadas do histórico do WhatsApp ficam fora dos indicadores (as views filtram). |
| **`bitrix_links`** em vez de `leads.bitrix_id` | O mesmo lead tem card de origem, card qualificado e evento de agenda; a busca por ID de card usa índice. |
| **`webhook_events`** | Guarda todo payload recebido e o resultado (criado, duplicado, ignorado…): responde "por que esse lead não entrou?". |
| **`agent_runs`** | Custo e latência por chamada, ferramentas usadas, erros. Alimenta o relatório de gasto com IA. |
| **CPF cifrado (`cpf_enc`) + `cpf_hash`** | LGPD: nunca em texto puro; o hash permite deduplicar. Chave mestra fora do banco. |
| **Busca** com `pg_trgm` + `unaccent` | "inss" acha "INSS", "acai" acha "Açaí", sem varrer a tabela. Substitui o `LIKE` do SQLite. |
| **PK `uuid`, `timestamptz`, `jsonb`** | Sem colisão entre ambientes, fuso correto nos relatórios, campos livres do Bitrix pesquisáveis. |

## Retroalimentação (fluxo proposto)

```
conversa encerrada ─► conversation_reviews  (LLM resume por que deu certo/errado, objeções)
                  └─► feedback              (humano marca bom/ruim, por trecho)
                                 │
          trechos bons ─► training_examples (sugeridos) ─► revisão humana ─► agent_docs
                                                                              │
                                      nova agent_revision ◄───────────────────┘
                                      v_agent_performance compara as versões
```

Nada entra no prompt do agente sem aprovação humana.

## Redis (a discutir)

Candidatos a cache/fila, em ordem de ganho: (1) fila de primeiro contato e do debounce de respostas (hoje em memória; sobrevive a reinício), (2) lock por conversa (hoje `keyedQueue` em memória; necessário se houver mais de um processo), (3) cache do painel (`/dashboard` é recalculado a cada 30 s por cliente), (4) pub/sub do tempo real entre processos. O Postgres cobre o resto bem; sugiro medir antes de adicionar.

## Plano de migração SQLite → PostgreSQL

1. Camada de dados assíncrona (`pg`): hoje `repo.ts` usa `node:sqlite` de forma síncrona, então todas as funções e quem as chama passam a `async`.
2. Script único de migração: lê o SQLite, converte ids (16 hex → `uuid`) e epoch em ms → `timestamptz`, e povoa os logs a partir do estado atual.
3. Escrever também `agent_revisions`, `instance_status_log`, `lead_status_log`, `conversation_outcomes`, `agent_runs` e `webhook_events` (hoje não existem no SQLite).
4. Virar a chave (`DATABASE_URL`), manter o SQLite como backup por alguns dias.
