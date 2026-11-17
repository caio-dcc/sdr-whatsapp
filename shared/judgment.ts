/*
 * Controle de Julgamento: os critérios que decidem se um lead/atendimento está bom ou ruim. Tudo aqui é editável em
 * Configurações → Controle de Julgamento; os padrões abaixo reproduzem o comportamento original do sistema.
 */

/** nota da conversa (0–10): pontos por etapa e descontos */
export interface ScoreRules {
  /** nota quando há reunião marcada */
  meeting: number
  /** etapa "confirmando": base e bônus se o cliente já respondeu */
  confirmingBase: number
  confirmingReplied: number
  /** etapa "conversando": base + pontos por mensagem do cliente (até o máximo) */
  engagedBase: number
  engagedPerReply: number
  engagedMax: number
  /** etapa "fechando": base + 0,1 por mensagem do cliente (até o bônus máximo) */
  closingBase: number
  closingBonusMax: number
  /** descontos */
  unanswered1: number
  unanswered2: number
  needsHuman: number
  staleHours: number
  stalePenalty: number
}

export interface JudgmentSettings {
  score: ScoreRules
  /** demora para responder: [segundos, nota 0–10], em ordem crescente */
  slowness: [number, number][]
  /** xingamento/grosseria explícito vale sobre a opinião da IA */
  insult: { hostilityFloor: number; receptionCap: number; temperature: number }
  /** orientação dada à IA para cada traço (vira parte do prompt da triagem) */
  ai: { hostility: string; reception: string; temperature: string; understanding: string; triage: string }
  /** lead "bom": o painel destaca quem atinge a nota mínima e a temperatura mínima, sem passar da hostilidade máxima */
  goodLead: { minScore: number; minTemperature: number; maxHostility: number }
}

export const DEFAULT_JUDGMENT: JudgmentSettings = {
  score: { meeting: 10, confirmingBase: 1, confirmingReplied: 1, engagedBase: 4, engagedPerReply: 0.6, engagedMax: 3, closingBase: 8, closingBonusMax: 1, unanswered1: 1, unanswered2: 3, needsHuman: 1, staleHours: 24, stalePenalty: 1 },
  slowness: [[60, 0], [300, 2], [1800, 4], [7200, 6], [43200, 8], [172800, 10]],
  insult: { hostilityFloor: 7, receptionCap: 1, temperature: 0 },
  ai: {
    hostility: 'Tom de voz do cliente: 0 = cordial, 5 = seco/irritado, 7-10 = agressivo/ofensivo. Qualquer xingamento, grosseria ("não enche meu saco"), deboche ou ameaça de denunciar/bloquear conta como agressivo, mesmo que a mensagem seja curta ou também diga "não".',
    reception: 'Boa recepção: 0 = recebeu mal, ignorou ou cortou a conversa; 5 = neutro; 10 = recebeu bem, cumprimentou e abriu espaço para conversar.',
    temperature: 'Temperatura: 0 = frio total (xingou, mandou parar, recusou); 3 = pouco interesse; 5 = morno/neutro; 8 = demonstra interesse; 10 = quente (estou interessado, pergunta valores, quer agendar/fechar).',
    understanding: 'Compreensão da explicação do bot: 0 = não entendeu o assunto nem quem somos; 10 = entendeu bem e fala com propriedade do tema.',
    triage: 'Triagem: "agendou" se combinou reunião/horário; "recusou" se disse que não quer, pediu para parar ou perdeu o interesse; "interessado" se demonstra interesse mas ainda não agendou; "indefinido" nos demais casos.',
  },
  goodLead: { minScore: 6, minTemperature: 6, maxHostility: 4 },
}

/** junta o que foi salvo com os padrões (campos novos ou ausentes voltam ao padrão) */
export function mergeJudgment(saved: Partial<JudgmentSettings> | null | undefined): JudgmentSettings {
  const s = saved ?? {}
  const slow = Array.isArray(s.slowness) && s.slowness.length >= 2 ? s.slowness.filter((p) => Array.isArray(p) && p.length === 2).map((p) => [Number(p[0]), Number(p[1])] as [number, number]).sort((a, b) => a[0] - b[0]) : DEFAULT_JUDGMENT.slowness
  return {
    score: { ...DEFAULT_JUDGMENT.score, ...s.score },
    slowness: slow.length >= 2 ? slow : DEFAULT_JUDGMENT.slowness,
    insult: { ...DEFAULT_JUDGMENT.insult, ...s.insult },
    ai: { ...DEFAULT_JUDGMENT.ai, ...s.ai },
    goodLead: { ...DEFAULT_JUDGMENT.goodLead, ...s.goodLead },
  }
}
