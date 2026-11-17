import type { SetupEnvVar, SetupStatus } from '@shared/types'
import { hasLlm } from './agent/llm'
import { bitrixConfigured } from './bitrix'
import { PUBLIC_URL } from './config'
import { getSecret, getSetting, listAgents, listHooks, listInstances, setSetting } from './repo'

/*
 * Assistente de primeira configuração: o que falta para pelo menos um agente funcionar.
 * As variáveis de ambiente (.env) só podem ser lidas aqui, nunca gravadas pela interface: o assistente mostra o que
 * falta e o que colar no .env; chaves de IA e do Datajud também podem ser cadastradas no painel.
 */

const env = (k: string) => !!process.env[k]?.trim()

function envVars(): SetupEnvVar[] {
  const key = (k: string, label: string, secret: string, hint: string): SetupEnvVar => ({ key: k, label, required: false, source: env(k) ? 'env' : getSecret(secret) ? 'painel' : null, hint })
  const legal = getSetting<{ datajudKey?: string; cpfLookupUrl?: string }>('legal', {})
  return [
    { key: 'PUBLIC_URL', label: 'Endereço público (HTTPS)', required: false, source: PUBLIC_URL ? 'env' : null, hint: 'O Bitrix24 (nuvem) só entrega o webhook de saída em HTTPS. Ex.: https://agentes.suaempresa.com.br', value: PUBLIC_URL || undefined },
    key('OPENAI_API_KEY', 'Chave OpenAI', 'llm:openai', 'Cadastre no assistente ou no .env. Pelo menos uma chave de IA é obrigatória.'),
    key('ANTHROPIC_API_KEY', 'Chave Anthropic (Claude)', 'llm:anthropic', 'Opcional se outro provedor já tem chave.'),
    key('GEMINI_API_KEY', 'Chave Google Gemini', 'llm:gemini', 'Opcional se outro provedor já tem chave.'),
    { key: 'DATAJUD_API_KEY', label: 'Chave Datajud (CNJ)', required: false, source: env('DATAJUD_API_KEY') ? 'env' : legal.datajudKey ? 'painel' : null, hint: 'Só para consulta de processos pelo agente.' },
    { key: 'CPF_LOOKUP_URL', label: 'Consulta por CPF (URL)', required: false, source: env('CPF_LOOKUP_URL') ? 'env' : legal.cpfLookupUrl ? 'painel' : null, hint: 'Opcional (ex.: Infosimples).' },
    { key: 'ADMIN_KEY', label: 'Chave de administrador', required: false, source: env('ADMIN_KEY') ? 'env' : null, hint: 'Se vazia, uma chave é gerada na 1ª execução e mostrada no console do servidor.' },
    { key: 'ALLOWED_ORIGINS', label: 'Origens permitidas (WebSocket)', required: false, source: env('ALLOWED_ORIGINS') ? 'env' : null, hint: 'Só se o painel for acessado por outro domínio além de localhost.' },
  ]
}

export function setupStatus(): SetupStatus {
  const agents = listAgents()
  const instances = listInstances()
  const connected = instances.filter((i) => i.status === 'open')
  const docs = agents.reduce((n, a) => n + a.docCounts.reduce((x, y) => x + y, 0), 0)
  const armed = listHooks().filter((h) => h.enabled && h.prospectStageId.trim())
  const llm = hasLlm()
  const https = /^https:\/\/[^/]+/.test(PUBLIC_URL)
  const essentialReady = llm && agents.length > 0 && connected.length > 0
  return {
    done: getSetting<boolean>('setup_done', false),
    essentialReady,
    env: envVars(),
    steps: [
      { id: 'env', ok: https, detail: https ? PUBLIC_URL : 'PUBLIC_URL não definido (necessário só para o Bitrix chamar o webhook de saída).' },
      { id: 'ai', ok: llm, detail: llm ? 'Chave de IA cadastrada.' : 'Sem chave de IA: o agente não conversa.' },
      { id: 'bitrix', ok: bitrixConfigured(), detail: bitrixConfigured() ? 'Webhook de entrada salvo.' : 'Webhook de entrada do Bitrix não configurado.' },
      { id: 'agent', ok: agents.length > 0, detail: agents.length ? `${agents.length} agente(s).` : 'Nenhum agente criado.' },
      { id: 'docs', ok: docs > 0, detail: docs ? `${docs} documento(s) de treinamento.` : 'Nenhum documento de treinamento.' },
      { id: 'number', ok: connected.length > 0, detail: connected.length ? `${connected.length} número(s) conectado(s).` : instances.length ? 'Número cadastrado, mas desconectado.' : 'Nenhum número de WhatsApp.' },
      { id: 'hook', ok: armed.length > 0, detail: armed.length ? `${armed.length} webhook(s) com funil e etapa.` : 'Nenhum webhook com funil e etapa de disparo.' },
      { id: 'operation', ok: true, detail: 'Horário comercial, limites e intervalos (os padrões já funcionam).' },
      { id: 'judgment', ok: true, detail: 'Critérios de julgamento do lead (os padrões já funcionam).' },
    ],
  }
}

export const completeSetup = (done = true) => setSetting('setup_done', done)
