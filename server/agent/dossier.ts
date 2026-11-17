import { MANUAL_KINDS, MANUAL_TONES, OUTCOME_KIND_LABEL, TRIAGE_LABEL, type AgentBehavior, type AgentDossier, type AgentRow, type AgentStats, type ConvMode, type Outcome, type OutcomeKind, type Triage } from '@shared/types'
import { all, get } from '../db'
import { getAgent, hooksOfAgent, listAgents, listDocs, listInstances, llmSettings, operationSettings } from '../repo'
import { apiKeyFor, fallbackProviders } from './llm'
import { goalFor, identityRules, RULES, ROLE_BY_KIND, styleRules, TONE_STYLE } from './prompt'
import { buildTools } from './tools'

/*
 * Dossiê do agente (tela Agentes): identidade, números, webhooks, documentos, desempenho e comportamento.
 * O comportamento é lido das MESMAS constantes que montam o prompt (prompt.ts) e das ferramentas reais (tools.ts):
 * o que a tela mostra é o que a IA recebe, sem texto copiado que possa ficar desatualizado.
 */

const onlyAgent = 'c.imported = 0 AND i.agent_id = ?'

function statsOf(agentId: string): AgentStats {
  const t = get<Record<string, number | null>>(
    `SELECT COUNT(*) AS conversations,
            SUM(CASE WHEN c.mode != 'closed' THEN 1 ELSE 0 END) AS active,
            SUM(CASE WHEN c.outcome = 'success' THEN 1 ELSE 0 END) AS success,
            SUM(CASE WHEN c.outcome = 'failed' THEN 1 ELSE 0 END) AS failed,
            SUM(CASE WHEN c.first_reply_at IS NOT NULL THEN 1 ELSE 0 END) AS replied,
            SUM(c.needs_human) AS handoffs,
            AVG(c.hostility) AS hostility, AVG(c.understanding) AS understanding, AVG(c.avg_reply_sec) AS reply_sec
     FROM conversations c JOIN instances i ON i.id = c.instance_id WHERE ${onlyAgent}`,
    agentId,
  )
  const n = (k: string) => Number(t?.[k] ?? 0)
  const avg = (k: string) => (t?.[k] == null ? null : Math.round(Number(t[k]) * 10) / 10)
  const conversations = n('conversations')
  const closed = n('success') + n('failed')
  const outcomes = all<{ kind: OutcomeKind; n: number }>(`SELECT c.outcome_kind AS kind, COUNT(*) AS n FROM conversations c JOIN instances i ON i.id = c.instance_id WHERE ${onlyAgent} AND c.outcome_kind IS NOT NULL GROUP BY c.outcome_kind ORDER BY n DESC`, agentId).map((r) => ({ kind: r.kind, label: OUTCOME_KIND_LABEL[r.kind] ?? r.kind, count: r.n }))
  const triage = all<{ triage: Triage; n: number }>(`SELECT c.triage AS triage, COUNT(*) AS n FROM conversations c JOIN instances i ON i.id = c.instance_id WHERE ${onlyAgent} AND c.triage IS NOT NULL GROUP BY c.triage ORDER BY n DESC`, agentId).map((r) => ({ triage: r.triage, label: TRIAGE_LABEL[r.triage] ?? r.triage, count: r.n }))
  const meetings = get<{ n: number }>(`SELECT COUNT(*) AS n FROM meetings m JOIN conversations c ON c.id = m.conversation_id JOIN instances i ON i.id = c.instance_id WHERE ${onlyAgent} AND m.status != 'cancelled'`, agentId)?.n ?? 0
  const messagesOut = get<{ n: number }>(`SELECT COUNT(*) AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id JOIN instances i ON i.id = c.instance_id WHERE ${onlyAgent} AND m.direction = 'out' AND m.author = 'agent'`, agentId)?.n ?? 0
  const recent = all<{ id: string; lead_name: string | null; outcome: Outcome | null; outcome_kind: OutcomeKind | null; mode: ConvMode; last_message_at: number; last_message_preview: string }>(
    `SELECT c.id, l.name AS lead_name, c.outcome, c.outcome_kind, c.mode, c.last_message_at, c.last_message_preview
     FROM conversations c JOIN instances i ON i.id = c.instance_id JOIN leads l ON l.id = c.lead_id WHERE ${onlyAgent} ORDER BY c.last_message_at DESC LIMIT 8`,
    agentId,
  ).map((r) => ({ id: r.id, leadName: r.lead_name, outcome: r.outcome, outcomeKind: r.outcome_kind, mode: r.mode, lastMessageAt: r.last_message_at, preview: r.last_message_preview }))
  return {
    conversations,
    active: n('active'),
    success: n('success'),
    failed: n('failed'),
    successRate: closed ? n('success') / closed : 0,
    replyRate: conversations ? n('replied') / conversations : 0,
    meetings,
    messagesOut,
    handoffs: n('handoffs'),
    avgHostility: avg('hostility'),
    avgUnderstanding: avg('understanding'),
    avgReplySeconds: t?.reply_sec == null ? null : Math.round(Number(t.reply_sec)),
    outcomes,
    triage,
    recent,
  }
}

const hhmm = (b: { enabled: boolean; start: string; end: string }) => (b.enabled ? `${b.start}–${b.end}` : 'sem restrição de horário')

function behaviorOf(agentName: string, company: string, role: string): AgentBehavior {
  const op = operationSettings()
  const co = company.trim() || 'nossa empresa'
  // ferramentas reais (só nomes e descrições: nada é executado aqui)
  const noop = { simulate: true, lead: () => ({}) as never, patchLead: () => undefined, messages: () => [], closing: () => ({ stage: 'engaged' as const, since: null }), setClosing: () => undefined, scheduleMeeting: () => undefined, log: () => undefined }
  const tools = buildTools({ instance: {} as never, conversationId: '', leadId: '', pending: {}, io: noop }).map((t) => ({ name: t.name, description: t.description }))
  return {
    rules: [
      { id: 'identidade', title: 'Quem é e como fala de si (1ª pessoa)', items: identityRules({ name: agentName.trim() || 'Ana', role, company: co, client: '{nome do cliente}' }) },
      { id: 'estilo', title: 'Idioma e estilo', items: styleRules('(o tom escolhido na prospecção; ver “Tons de voz”)') },
      { id: 'contexto', title: RULES.contexto.title, items: RULES.contexto.items },
      { id: 'agenda', title: RULES.agenda.title, items: RULES.agenda.items },
      { id: 'sigilo', title: RULES.sigilo.title, items: RULES.sigilo.items },
    ],
    tones: MANUAL_TONES.map((t) => ({ value: t.value, label: t.label, style: TONE_STYLE[t.value] })),
    kinds: MANUAL_KINDS.map((k) => ({ value: k.value, label: k.label, role: ROLE_BY_KIND[k.value], instruction: k.instruction, goal: goalFor(k.value).replace(/^- /gm, '') })),
    tools,
    opening: [
      { title: '1. Confirmação de identidade', detail: 'Prospecção manual com “Confirmar identidade” ligado (exceto SDR): envia o texto “1ª mensagem” do agente, pedindo Sim/Não. A conversa fica em “confirmando” até o “Sim”.' },
      { title: '2. A IA escreve a abertura', detail: 'Prospecção manual com “Como abrir a conversa” ou com instrução personalizada: o redator escreve a mensagem (a orientação nunca é enviada literalmente), o revisor confere se a ordem foi cumprida e a conferência garante 1ª pessoa e fatos com base.' },
      { title: '3. Abertura padrão (2 mensagens)', detail: 'Há dado do processo (empresa, audiência, advogado) no formulário, card ou webhook e o agente não personalizou a 1ª mensagem: sai o texto padrão em 2 balões, sem IA. Sem dado do processo, nada é afirmado.' },
      { title: '4. Só nome e telefone', detail: 'Lead de webhook sem dados: a IA deduz a função pelas instruções e documentos do agente e se apresenta; sem IA, vale o texto “1ª mensagem” configurado no agente.' },
    ],
    conversation: [
      { title: 'Espera do cliente', detail: `Junta mensagens seguidas do cliente: responde depois de ${op.debounceSeconds}s de silêncio (no máximo 2s na prospecção manual).` },
      { title: 'Digitando…', detail: `Mostra “digitando” por ${op.replyDelayMin}–${op.replyDelayMax}s, proporcional ao tamanho da mensagem (curto na prospecção manual). Até 3 balões por resposta.` },
      { title: 'Sem resposta', detail: `Sem resposta em ${op.nudgeAfterMinutes} min: envia a 2ª mensagem. Depois de mais ${op.giveUpAfterMinutes} min sem resposta, encerra como “Sem resposta”.` },
      { title: 'Memória', detail: 'Lê as últimas 30 falas; acima disso entra o resumo da conversa. Os documentos entram pelo início de cada um + os trechos mais relevantes para a última fala do cliente (BM25).' },
      { title: 'Ferramentas', detail: 'Até 5 rodadas de ferramentas por resposta; passou disso, é forçado a responder em texto.' },
      { title: 'Recusa e “número errado”', detail: 'Encerram a conversa sem o agente escrever mais nada.' },
      { title: 'Pede uma pessoa', detail: 'Cliente pede atendente/humano, está irritado ou a dúvida foge do que o agente pode responder: a conversa passa para um atendente (“precisa de humano”).' },
      { title: 'Horário e limites', detail: `Prospecção ativa: ${hhmm(op.businessHours)}; limite de ${op.dailyLimitPerNumber > 0 ? `${op.dailyLimitPerNumber} envios por número/dia` : 'envios por número/dia desligado'}; intervalo aleatório de ${op.firstContactGapMin}–${op.firstContactGapMax}s entre contatos.` },
    ],
    guards: [
      { title: '1ª pessoa', detail: 'Se a mensagem inverte os papéis (“Você está falando com {cliente}?”), ela é reescrita; persistindo, é corrigida para “Estou falando com…?”.' },
      { title: 'Fatos com base', detail: 'Valor em R$, protocolo e número de processo só saem se vierem da instrução da equipe, de campo de cobrança do card, do cliente ou de uma ferramenta. Na cobrança, “Total” e “Protocolo do Atendimento” do CRM não são dívida (escreva {{Total}} na instrução para autorizar). Sem base: reescreve, corta a frase ou passa para um atendente.' },
      { title: 'Revisor da ordem', detail: 'Uma segunda chamada de IA confere se a mensagem cumpre a ordem da equipe e o tom; se não, reescreve uma vez com o motivo.' },
      { title: 'Limpeza', detail: 'Tira nomes de ferramentas e marcas de instrução interna, converte markdown para WhatsApp e mascara CPF (o do cliente sai com 2 dígitos; de terceiros, nunca).' },
      { title: 'Link de pagamento', detail: 'Só é gerado se o valor constar no card/formulário ou na conversa e o cliente concordou; o link gerado sempre vai na mensagem.' },
      { title: 'Provedor reserva', detail: 'Se o provedor de IA principal falhar (cota, limite, instabilidade), a chamada tenta os outros com chave cadastrada.' },
    ],
  }
}

export function buildDossier(agentId: string): AgentDossier | undefined {
  const agent = getAgent(agentId)
  if (!agent) return undefined
  const previews = new Map(all<{ id: string; preview: string }>('SELECT id, SUBSTR(content, 1, 360) AS preview FROM agent_docs WHERE agent_id = ?', agentId).map((r) => [r.id, r.preview]))
  const llm = llmSettings()
  const op = operationSettings()
  return {
    agent,
    numbers: listInstances()
      .filter((i) => i.agentId === agentId)
      .map((i) => ({ id: i.id, label: i.label, phone: i.phone, status: i.status, enabled: i.enabled, sentToday: i.sentToday, activeConversations: i.activeConversations })),
    hooks: hooksOfAgent(agentId),
    docs: listDocs(agentId).map((d) => ({ ...d, preview: previews.get(d.id) ?? '' })),
    llm: { provider: llm.provider, model: llm.models[llm.provider], hasKey: !!apiKeyFor(llm.provider), fallbacks: fallbackProviders().map((p) => ({ provider: p, model: llm.models[p] })) },
    cadence: { nudgeAfterMinutes: op.nudgeAfterMinutes, giveUpAfterMinutes: op.giveUpAfterMinutes, debounceSeconds: op.debounceSeconds, replyDelayMin: op.replyDelayMin, replyDelayMax: op.replyDelayMax, dailyLimitPerNumber: op.dailyLimitPerNumber, businessHours: op.businessHours },
    stats: statsOf(agentId),
    behavior: behaviorOf(agent.name, agent.company, agent.role),
  }
}

/** tabela da rota /agentes: um resumo leve por agente (o dossiê completo só é montado ao abrir o modal) */
export function buildAgentsOverview(): AgentRow[] {
  const instances = listInstances()
  return listAgents().map((a) => {
    const mine = instances.filter((i) => i.agentId === a.id)
    const s = statsOf(a.id)
    return {
      id: a.id,
      label: a.label,
      name: a.name,
      company: a.company,
      tts: a.tts,
      createdAt: a.createdAt,
      numbers: { total: mine.length, connected: mine.filter((i) => i.status === 'open').length },
      docs: a.docCounts.reduce((x, y) => x + y, 0),
      hooks: hooksOfAgent(a.id).filter((h) => h.enabled && h.instanceIds.length).length,
      stats: { conversations: s.conversations, active: s.active, success: s.success, failed: s.failed, successRate: s.successRate, replyRate: s.replyRate, meetings: s.meetings, handoffs: s.handoffs, avgHostility: s.avgHostility, avgUnderstanding: s.avgUnderstanding, avgReplySeconds: s.avgReplySeconds },
    }
  })
}
