import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { DATA_DIR } from './config'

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

CREATE TABLE IF NOT EXISTS agent_docs (
  id TEXT PRIMARY KEY,
  instance_id TEXT NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL,
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  uploaded_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_docs_instance ON agent_docs(instance_id, slot);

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
  // conversa trazida do histórico do WhatsApp (só consulta/atendimento humano: o agente nunca responde, fora de relatórios e do fallback)
  db.exec('ALTER TABLE conversations ADD COLUMN imported INTEGER NOT NULL DEFAULT 0')
} catch {
  /* coluna já existe */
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
