import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { DATA_DIR } from './config'
import { uid } from './util'

/* SQLite embutido do Node (node:sqlite). Um arquivo só: data/operacao.db */
export const db = new DatabaseSync(path.join(DATA_DIR, 'operacao.db'))
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;')

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS secrets (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS collaborators (
  id TEXT PRIMARY KEY,
  bitrix_user_id TEXT UNIQUE,
  name TEXT NOT NULL,
  email TEXT,
  access_key TEXT UNIQUE,
  admin INTEGER NOT NULL DEFAULT 0,
  can_takeover INTEGER NOT NULL DEFAULT 0,
  can_upload_docs INTEGER NOT NULL DEFAULT 0,
  can_view_reports INTEGER NOT NULL DEFAULT 0,
  is_seller INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS instances (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  phone TEXT,
  priority INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'disconnected',
  agent TEXT NOT NULL DEFAULT '{}',
  sent_today INTEGER NOT NULL DEFAULT 0,
  sent_date TEXT,
  last_open_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL
);

/* agentes (SDR): identidade, instruções e documentos. Um agente atende vários números (instances.agent_id) */
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT 'Ana',
  company TEXT NOT NULL DEFAULT '',
  extra TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_docs (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL,
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  uploaded_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE,
  name TEXT,
  cpf TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'new',
  source TEXT NOT NULL DEFAULT 'manual',
  bitrix_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status, created_at);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  instance_id TEXT REFERENCES instances(id) ON DELETE SET NULL,
  jid TEXT NOT NULL,
  lid TEXT,
  mode TEXT NOT NULL DEFAULT 'agent',
  stage TEXT NOT NULL DEFAULT 'confirming',
  outcome TEXT,
  outcome_kind TEXT,
  outcome_note TEXT NOT NULL DEFAULT '',
  needs_human INTEGER NOT NULL DEFAULT 0,
  assigned_to TEXT,
  unread INTEGER NOT NULL DEFAULT 0,
  unanswered INTEGER NOT NULL DEFAULT 0,
  next_action_at INTEGER,
  closing_since INTEGER,
  summary TEXT NOT NULL DEFAULT '',
  last_message_at INTEGER NOT NULL,
  last_message_preview TEXT NOT NULL DEFAULT '',
  first_reply_at INTEGER,
  created_at INTEGER NOT NULL,
  closed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_conv_mode ON conversations(mode, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_conv_jid ON conversations(jid);
CREATE INDEX IF NOT EXISTS idx_conv_instance ON conversations(instance_id, mode);
CREATE INDEX IF NOT EXISTS idx_conv_created ON conversations(created_at);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  direction TEXT NOT NULL,
  author TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'text',
  text TEXT NOT NULL DEFAULT '',
  wa_id TEXT,
  status TEXT NOT NULL DEFAULT 'sent',
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_msg_conv ON messages(conversation_id, ts);
CREATE INDEX IF NOT EXISTS idx_msg_wa ON messages(wa_id);

CREATE TABLE IF NOT EXISTS meetings (
  id TEXT PRIMARY KEY,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  lead_id TEXT REFERENCES leads(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  start_ts INTEGER NOT NULL,
  end_ts INTEGER NOT NULL,
  assignee_id TEXT REFERENCES collaborators(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'scheduled',
  notes TEXT NOT NULL DEFAULT '',
  bitrix_event_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_meet_start ON meetings(start_ts);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  conversation_id TEXT,
  type TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'info',
  text TEXT NOT NULL,
  data TEXT,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts DESC);

CREATE TABLE IF NOT EXISTS lid_map (lid TEXT PRIMARY KEY, jid TEXT NOT NULL);
`)

try {
  db.exec('ALTER TABLE leads ADD COLUMN hook_id TEXT')
} catch {
  /* coluna já existe */
}
try {
  // vendedores (collaborators.id, JSON) entre os quais o agente distribui as reuniões que agenda no Bitrix
  db.exec("ALTER TABLE agents ADD COLUMN seller_ids TEXT NOT NULL DEFAULT '[]'")
} catch {
  /* coluna já existe */
}
try {
  // cargo/função com que o agente se apresenta (vazio = só nome e empresa)
  db.exec("ALTER TABLE agents ADD COLUMN role TEXT NOT NULL DEFAULT ''")
} catch {
  /* coluna já existe */
}
try {
  // 1 = disparo parado pela equipe: o lead continua "novo", mas o agendador não o coloca mais na fila sozinho
  db.exec('ALTER TABLE leads ADD COLUMN paused INTEGER NOT NULL DEFAULT 0')
} catch {
  /* coluna já existe */
}

try {
  // conversa trazida do histórico do WhatsApp (só consulta/atendimento humano: o agente nunca responde, fora de relatórios e do fallback)
  db.exec('ALTER TABLE conversations ADD COLUMN imported INTEGER NOT NULL DEFAULT 0')
} catch {
  /* coluna já existe */
}

for (const sql of [
  // mídia da mensagem (JSON): como baixar do WhatsApp ou o arquivo local (áudio TTS enviado pelo agente)
  'ALTER TABLE messages ADD COLUMN media TEXT',
  // triagem da IA: "personalidade" do lead (0–10), tempo médio de resposta e se agendou/recusou
  'ALTER TABLE conversations ADD COLUMN hostility INTEGER',
  'ALTER TABLE conversations ADD COLUMN understanding INTEGER',
  'ALTER TABLE conversations ADD COLUMN triage TEXT',
  // triagem: boa recepção e temperatura (tom de voz = 10 - hostility, compreensão = understanding)
  'ALTER TABLE conversations ADD COLUMN reception INTEGER',
  'ALTER TABLE conversations ADD COLUMN temperature INTEGER',
  'ALTER TABLE conversations ADD COLUMN avg_reply_sec INTEGER',
  // agente responde por áudio (voz sintetizada) em vez de texto
  'ALTER TABLE agents ADD COLUMN tts INTEGER NOT NULL DEFAULT 0',
  "ALTER TABLE agents ADD COLUMN tts_voice TEXT NOT NULL DEFAULT 'nova'",
  "ALTER TABLE agents ADD COLUMN msg_confirm TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE agents ADD COLUMN msg_reask TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE agents ADD COLUMN msg_nudge TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE agents ADD COLUMN msg_after TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE agents ADD COLUMN msg_reask_off INTEGER NOT NULL DEFAULT 0',
]) {
  try {
    db.exec(sql)
  } catch {
    /* coluna já existe */
  }
}

type Row = Record<string, any>
export const all = <T = Row>(sql: string, ...p: any[]) => db.prepare(sql).all(...p) as unknown as T[]
export const get = <T = Row>(sql: string, ...p: any[]) => (db.prepare(sql).get(...p) ?? undefined) as T | undefined
export const run = (sql: string, ...p: any[]) => db.prepare(sql).run(...p)
export const json = <T>(s: unknown, fallback: T): T => {
  try {
    return typeof s === 'string' && s ? (JSON.parse(s) as T) : fallback
  } catch {
    return fallback
  }
}

/* ------------------------------ migração: agente por instância -> agentes compartilhados ------------------------------ */

const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as Row[]).map((r) => String(r.name))
for (const t of ['instances', 'leads']) if (!cols(t).includes('agent_id')) db.exec(`ALTER TABLE ${t} ADD COLUMN agent_id TEXT`)

if (cols('agent_docs').includes('instance_id')) {
  // bancos antigos: cada número ganha um agente com a configuração e os documentos que já tinha (dá para juntar depois, pela interface)
  db.exec('BEGIN')
  try {
    for (const i of all<{ id: string; label: string; agent: string }>('SELECT id, label, agent FROM instances WHERE agent_id IS NULL')) {
      const cfg = json<{ name?: string; company?: string; extra?: string }>(i.agent, {})
      const id = uid()
      const name = (cfg.name ?? '').trim() || 'Ana'
      run('INSERT INTO agents (id, label, name, company, extra, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, `${name} · ${i.label}`, name, cfg.company ?? '', cfg.extra ?? '', Date.now())
      run('UPDATE instances SET agent_id = ? WHERE id = ?', id, i.id)
    }
    db.exec('ALTER TABLE agent_docs RENAME TO agent_docs_old')
    db.exec(`CREATE TABLE agent_docs (
      id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
      slot INTEGER NOT NULL,
      name TEXT NOT NULL,
      content TEXT NOT NULL,
      uploaded_by TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    )`)
    db.exec('INSERT INTO agent_docs (id, agent_id, slot, name, content, uploaded_by, created_at) SELECT o.id, i.agent_id, o.slot, o.name, o.content, o.uploaded_by, o.created_at FROM agent_docs_old o JOIN instances i ON i.id = o.instance_id WHERE i.agent_id IS NOT NULL')
    db.exec('DROP TABLE agent_docs_old')
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
db.exec('CREATE INDEX IF NOT EXISTS idx_docs_agent ON agent_docs(agent_id, slot)')
