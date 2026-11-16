-- =====================================================================================
-- Operação SDR — modelagem PostgreSQL (proposta v1)
-- Executa uma única vez, na criação do volume (docker-entrypoint-initdb.d).
-- Convenções: PK uuid · datas em timestamptz (UTC) · dados livres em jsonb · enums como text + CHECK
-- (mais fácil de evoluir que CREATE TYPE) · tudo que é histórico/auditoria é APPEND-ONLY.
-- Ver docs/MODELAGEM.md (organograma e justificativas).
-- =====================================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;   -- busca por trecho (ILIKE '%x%') rápida
CREATE EXTENSION IF NOT EXISTS unaccent;  -- busca sem acento

-- unaccent() não é IMMUTABLE; este invólucro permite usá-lo em índices
CREATE OR REPLACE FUNCTION f_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT public.unaccent('public.unaccent', $1) $$;

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
  LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

-- -------------------------------------------------------------------------------------
-- 1. ACESSO E CONFIGURAÇÃO
-- -------------------------------------------------------------------------------------
CREATE TABLE collaborators (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bitrix_user_id   text UNIQUE,
  name             text NOT NULL,
  email            text,
  access_key_hash  text UNIQUE,                       -- só o hash da chave; a chave em si nunca é guardada
  is_admin         boolean NOT NULL DEFAULT false,
  can_takeover     boolean NOT NULL DEFAULT false,
  can_upload_docs  boolean NOT NULL DEFAULT false,
  can_view_reports boolean NOT NULL DEFAULT false,
  is_seller        boolean NOT NULL DEFAULT false,    -- recebe reuniões
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE settings (                               -- operação, Bitrix, LLM, jurídico…
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE secrets (                                -- tokens/API keys: cifrados pela aplicação (chave mestra fora do banco)
  key        text PRIMARY KEY,
  value_enc  bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- -------------------------------------------------------------------------------------
-- 2. AGENTES (SDR) — um agente atende vários números
-- -------------------------------------------------------------------------------------
CREATE TABLE agents (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label              text NOT NULL UNIQUE,            -- nome de gestão (também usado em ?agent=)
  persona_name       text NOT NULL DEFAULT 'Ana',     -- como se apresenta ao cliente
  company            text NOT NULL DEFAULT '',
  extra_instructions text NOT NULL DEFAULT '',
  active             boolean NOT NULL DEFAULT true,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE agent_docs (                             -- as 3 entradas de treinamento
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id    uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  slot        smallint NOT NULL CHECK (slot BETWEEN 1 AND 3),
  name        text NOT NULL,
  content     text NOT NULL,
  uploaded_by uuid REFERENCES collaborators(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_agent_docs_agent ON agent_docs (agent_id, slot);

CREATE TABLE agent_revisions (                        -- foto da configuração a cada mudança: base da retroalimentação
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id           uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  revision           integer NOT NULL,
  persona_name       text NOT NULL,
  company            text NOT NULL,
  extra_instructions text NOT NULL,
  docs_snapshot      jsonb NOT NULL DEFAULT '[]',     -- [{slot,name,content_sha256}]
  created_by         uuid REFERENCES collaborators(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, revision)
);

-- -------------------------------------------------------------------------------------
-- 3. NÚMEROS DE WHATSAPP (INSTÂNCIAS) — estado atual + histórico de ativas/inativas
-- -------------------------------------------------------------------------------------
CREATE TABLE instances (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label         text NOT NULL,
  phone         text UNIQUE,
  agent_id      uuid REFERENCES agents(id) ON DELETE SET NULL,
  agent_enabled boolean NOT NULL DEFAULT true,        -- chave "o agente responde neste número?"
  enabled       boolean NOT NULL DEFAULT true,        -- número ligado/desligado pelo admin
  status        text NOT NULL DEFAULT 'disconnected'
                CHECK (status IN ('open','connecting','qr','disconnected','logged_out')),
  priority      integer NOT NULL DEFAULT 1,
  daily_limit   integer,                              -- null = usa o limite global
  last_open_at  timestamptz,
  last_error    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_instances_agent ON instances (agent_id);

CREATE TABLE instance_status_log (                    -- linha do tempo: quando ficou online/offline e por quê
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  instance_id uuid NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
  status      text NOT NULL,
  reason      text,
  started_at  timestamptz NOT NULL DEFAULT now(),
  ended_at    timestamptz                             -- null = estado atual
);
CREATE INDEX ix_instance_status_log ON instance_status_log (instance_id, started_at DESC);

CREATE TABLE instance_daily_stats (                   -- substitui sent_today/sent_date; permite série histórica
  instance_id uuid NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
  day         date NOT NULL,
  sent        integer NOT NULL DEFAULT 0,
  received    integer NOT NULL DEFAULT 0,
  PRIMARY KEY (instance_id, day)
);

-- -------------------------------------------------------------------------------------
-- 4. ENTRADA: WEBHOOKS DO BITRIX
-- -------------------------------------------------------------------------------------
CREATE TABLE webhooks (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL,
  token_hash        text NOT NULL UNIQUE,
  enabled           boolean NOT NULL DEFAULT true,
  prospect_stage_id text NOT NULL DEFAULT '',          -- só prospecta quando o card estiver nesta etapa
  destination       jsonb,                             -- funil dos qualificados (null = padrão)
  agent_id          uuid REFERENCES agents(id) ON DELETE SET NULL,  -- agente que atende os leads deste webhook
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- -------------------------------------------------------------------------------------
-- 5. LEADS / CLIENTES
-- -------------------------------------------------------------------------------------
CREATE TABLE leads (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone      text NOT NULL UNIQUE,                     -- só dígitos com DDI
  name       text,
  cpf_enc    bytea,                                    -- LGPD: cifrado pela aplicação
  cpf_hash   text,                                     -- hash com pepper: dedupe/consulta sem expor o CPF
  status     text NOT NULL DEFAULT 'new'
             CHECK (status IN ('new','queued','contacted','replied','won','lost','opted_out','invalid')),
  source     text NOT NULL DEFAULT 'manual',           -- bitrix · webhook · manual · inbound · whatsapp_import
  webhook_id uuid REFERENCES webhooks(id) ON DELETE SET NULL,
  agent_id   uuid REFERENCES agents(id) ON DELETE SET NULL,   -- agente definido pelo webhook
  data       jsonb NOT NULL DEFAULT '{}',              -- valor do negócio, campos do Bitrix…
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_leads_status ON leads (status, created_at);
CREATE INDEX ix_leads_cpf_hash ON leads (cpf_hash) WHERE cpf_hash IS NOT NULL;
CREATE INDEX ix_leads_name_trgm ON leads USING gin (f_unaccent(name) gin_trgm_ops);
CREATE INDEX ix_leads_data ON leads USING gin (data jsonb_path_ops);

CREATE TABLE lead_status_log (                        -- bem-sucedidos x mal-sucedidos ao longo do tempo
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lead_id     uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  from_status text,
  to_status   text NOT NULL,
  reason      text,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_lead_status_log ON lead_status_log (lead_id, at);

CREATE TABLE bitrix_links (                           -- o mesmo lead pode ter card de origem, card qualificado e evento de agenda
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id     uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('lead','deal','contact','calendar_event')),
  role        text NOT NULL DEFAULT 'origin' CHECK (role IN ('origin','qualified','meeting')),
  bitrix_id   text NOT NULL,
  pipeline_id text,
  stage_id    text,
  synced_at   timestamptz,
  error       text,
  UNIQUE (kind, bitrix_id, role)
);
CREATE INDEX ix_bitrix_links_lead ON bitrix_links (lead_id);
CREATE INDEX ix_bitrix_links_bitrix_id ON bitrix_links (bitrix_id text_pattern_ops);

CREATE TABLE webhook_events (                         -- tudo que chegou (auditoria, idempotência, "por que foi ignorado?")
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  webhook_id  uuid REFERENCES webhooks(id) ON DELETE SET NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  payload     jsonb NOT NULL,
  result      text NOT NULL CHECK (result IN ('created','duplicate','ignored','rejected','error')),
  detail      text,
  lead_id     uuid REFERENCES leads(id) ON DELETE SET NULL
);
CREATE INDEX ix_webhook_events_at ON webhook_events (received_at DESC);

-- -------------------------------------------------------------------------------------
-- 6. CONVERSAS E MENSAGENS
-- -------------------------------------------------------------------------------------
CREATE TABLE conversations (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id              uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  instance_id          uuid REFERENCES instances(id) ON DELETE SET NULL,
  agent_id             uuid REFERENCES agents(id) ON DELETE SET NULL,
  agent_revision_id    uuid REFERENCES agent_revisions(id) ON DELETE SET NULL,  -- versão do agente que conduziu
  origin               text NOT NULL DEFAULT 'prospecting' CHECK (origin IN ('prospecting','inbound','imported')),
  jid                  text NOT NULL,
  lid                  text,
  mode                 text NOT NULL DEFAULT 'agent' CHECK (mode IN ('agent','human','closed')),
  stage                text NOT NULL DEFAULT 'confirming' CHECK (stage IN ('confirming','engaged','closing')),
  needs_human          boolean NOT NULL DEFAULT false,
  assigned_to          uuid REFERENCES collaborators(id) ON DELETE SET NULL,
  unread               integer NOT NULL DEFAULT 0,
  unanswered           smallint NOT NULL DEFAULT 0,
  next_action_at       timestamptz,
  closing_since        timestamptz,
  summary              text NOT NULL DEFAULT '',
  outcome              text CHECK (outcome IN ('success','failed')),
  outcome_kind         text CHECK (outcome_kind IN ('meeting','contract','no_response','declined','wrong_contact','opt_out','banned','other')),
  outcome_note         text NOT NULL DEFAULT '',
  last_message_at      timestamptz NOT NULL DEFAULT now(),
  last_message_preview text NOT NULL DEFAULT '',
  first_reply_at       timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  closed_at            timestamptz
);
CREATE INDEX ix_conv_lead ON conversations (lead_id);
CREATE INDEX ix_conv_instance_mode ON conversations (instance_id, mode);
CREATE INDEX ix_conv_open_recent ON conversations (last_message_at DESC) WHERE mode <> 'closed';
CREATE INDEX ix_conv_closed ON conversations (closed_at DESC) WHERE mode = 'closed';
CREATE INDEX ix_conv_due ON conversations (next_action_at) WHERE mode = 'agent' AND next_action_at IS NOT NULL;
CREATE INDEX ix_conv_jid ON conversations (jid);
CREATE INDEX ix_conv_lid ON conversations (lid) WHERE lid IS NOT NULL;
CREATE INDEX ix_conv_agent ON conversations (agent_id, created_at);

CREATE TABLE conversation_outcomes (                  -- histórico de desfechos (a conversa pode ser reaberta)
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  outcome         text NOT NULL CHECK (outcome IN ('success','failed')),
  kind            text NOT NULL,
  note            text NOT NULL DEFAULT '',
  decided_by      text NOT NULL CHECK (decided_by IN ('agent','human','system')),
  decided_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_conv_outcomes ON conversation_outcomes (decided_at DESC, outcome, kind);

CREATE TABLE messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  direction       text NOT NULL CHECK (direction IN ('in','out')),
  author          text NOT NULL CHECK (author IN ('lead','agent','human','system')),
  kind            text NOT NULL DEFAULT 'text' CHECK (kind IN ('text','audio','image','other')),
  text            text NOT NULL DEFAULT '',
  wa_id           text,
  status          text NOT NULL DEFAULT 'sent',
  ts              timestamptz NOT NULL DEFAULT now(),
  meta            jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX ix_msg_conv ON messages (conversation_id, ts);
CREATE UNIQUE INDEX ux_msg_wa ON messages (conversation_id, wa_id) WHERE wa_id IS NOT NULL;
CREATE INDEX ix_msg_text_trgm ON messages USING gin (f_unaccent(text) gin_trgm_ops);  -- busca por palavra-chave

CREATE TABLE meetings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid REFERENCES conversations(id) ON DELETE SET NULL,
  lead_id         uuid REFERENCES leads(id) ON DELETE SET NULL,
  title           text NOT NULL,
  start_at        timestamptz NOT NULL,
  end_at          timestamptz NOT NULL,
  assignee_id     uuid REFERENCES collaborators(id) ON DELETE SET NULL,
  status          text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','done','cancelled')),
  notes           text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (end_at > start_at)
);
CREATE INDEX ix_meetings_start ON meetings (start_at);

CREATE TABLE lid_map (lid text PRIMARY KEY, jid text NOT NULL);

-- -------------------------------------------------------------------------------------
-- 7. OBSERVABILIDADE: EXECUÇÕES DO AGENTE E LOG DE EVENTOS
-- -------------------------------------------------------------------------------------
CREATE TABLE agent_runs (                             -- cada chamada ao LLM: custo, latência, ferramentas usadas
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id   uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  agent_id          uuid REFERENCES agents(id) ON DELETE SET NULL,
  agent_revision_id uuid REFERENCES agent_revisions(id) ON DELETE SET NULL,
  provider          text,
  model             text,
  input_tokens      integer,
  output_tokens     integer,
  latency_ms        integer,
  tool_calls        jsonb NOT NULL DEFAULT '[]',
  error             text,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_agent_runs_conv ON agent_runs (conversation_id, created_at);
CREATE INDEX ix_agent_runs_day ON agent_runs (created_at);

CREATE TABLE events (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id uuid REFERENCES conversations(id) ON DELETE SET NULL,
  type            text NOT NULL,
  level           text NOT NULL DEFAULT 'info' CHECK (level IN ('info','warn','error')),
  text            text NOT NULL,
  data            jsonb,
  ts              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_events_ts ON events (ts DESC);
CREATE INDEX ix_events_type ON events (type, ts DESC);

-- -------------------------------------------------------------------------------------
-- 8. RETROALIMENTAÇÃO (aprender com o que deu certo / errado)
-- -------------------------------------------------------------------------------------
CREATE TABLE feedback (                               -- aprovação/reprovação humana (ou automática) de conversas e respostas
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  message_id      uuid REFERENCES messages(id) ON DELETE SET NULL,
  agent_run_id    uuid REFERENCES agent_runs(id) ON DELETE SET NULL,
  source          text NOT NULL CHECK (source IN ('human','auto')),
  rating          smallint NOT NULL CHECK (rating IN (-1, 0, 1)),   -- -1 ruim · 0 neutro · 1 bom
  tags            text[] NOT NULL DEFAULT '{}',                     -- ex.: {tom, preco, objecao}
  comment         text NOT NULL DEFAULT '',
  by_collaborator uuid REFERENCES collaborators(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_feedback_conv ON feedback (conversation_id);

CREATE TABLE conversation_reviews (                   -- pós-análise automática de cada conversa encerrada
  conversation_id   uuid PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  summary           text NOT NULL DEFAULT '',
  success_factors   jsonb NOT NULL DEFAULT '[]',
  failure_reasons   jsonb NOT NULL DEFAULT '[]',
  objections        jsonb NOT NULL DEFAULT '[]',
  suggested_changes text NOT NULL DEFAULT '',
  model             text,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE training_examples (                      -- trechos de conversas boas, sugeridos para virar documento do agente
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id        uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES conversations(id) ON DELETE SET NULL,
  slot            smallint NOT NULL DEFAULT 1 CHECK (slot BETWEEN 1 AND 3),
  title           text NOT NULL,
  content         text NOT NULL,
  status          text NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested','approved','rejected')),
  reviewed_by     uuid REFERENCES collaborators(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  reviewed_at     timestamptz
);
CREATE INDEX ix_training_status ON training_examples (agent_id, status);

-- -------------------------------------------------------------------------------------
-- 9. VISÕES PARA RELATÓRIOS
-- -------------------------------------------------------------------------------------
-- as conversas importadas do histórico NÃO entram nos indicadores da prospecção
CREATE VIEW v_funnel_daily AS
SELECT date_trunc('day', c.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS day,
       c.instance_id, c.agent_id,
       count(*)                                                    AS contacted,
       count(*) FILTER (WHERE c.first_reply_at IS NOT NULL)        AS replied,
       count(*) FILTER (WHERE c.outcome = 'success')               AS success,
       count(*) FILTER (WHERE c.outcome = 'failed')                AS failed
FROM conversations c
WHERE c.origin <> 'imported'
GROUP BY 1, 2, 3;

CREATE VIEW v_agent_performance AS
SELECT c.agent_id, c.agent_revision_id,
       count(*)                                             AS conversations,
       count(*) FILTER (WHERE c.outcome = 'success')        AS success,
       count(*) FILTER (WHERE c.outcome = 'failed')         AS failed,
       round(100.0 * count(*) FILTER (WHERE c.outcome = 'success')
             / NULLIF(count(*) FILTER (WHERE c.outcome IS NOT NULL), 0), 1) AS success_rate_pct
FROM conversations c
WHERE c.origin <> 'imported'
GROUP BY 1, 2;

CREATE VIEW v_instance_uptime_30d AS
SELECT l.instance_id,
       sum(extract(epoch FROM (coalesce(l.ended_at, now()) - greatest(l.started_at, now() - interval '30 days'))))
         FILTER (WHERE l.status = 'open') / (30 * 86400.0) AS uptime_ratio
FROM instance_status_log l
WHERE coalesce(l.ended_at, now()) > now() - interval '30 days'
GROUP BY 1;

-- -------------------------------------------------------------------------------------
-- 10. GATILHOS
-- -------------------------------------------------------------------------------------
CREATE TRIGGER trg_agents_updated    BEFORE UPDATE ON agents    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_instances_updated BEFORE UPDATE ON instances FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_leads_updated     BEFORE UPDATE ON leads     FOR EACH ROW EXECUTE FUNCTION set_updated_at();
