import { MANUAL_TONES, TRIAGE_LABEL, type Triage } from '@shared/types'
import { cleanSummary, stripHeading } from '@shared/summary'
import { z } from 'zod'
import { complete, completeStructured, hasLlm } from '../agent/llm'
import { getConversation, getLead, listMessages, logEvent, patchConversation } from '../repo'
import { cardOf } from '../agent/prompt'
import { clip, errMsg } from '../util'
import { assessConversation } from './triage'
import { respond } from './converse'

/* Acompanhamento da prospecção: análise da IA (salva como resumo da conversa) e orientação da equipe ao agente. */

/** argumentos prontos (botões): o agente os usa com as próprias palavras, no tom escolhido */
export const ARGUMENTS: Record<string, { label: string; hint: string; prompt: string }> = {
  beneficios: { label: 'Benefícios', hint: 'Mostra o ganho concreto para o cliente.', prompt: 'Destaque, de forma simples, o principal benefício que o cliente tem ao conversar com a equipe, ligado ao que ele disse.' },
  prova_social: { label: 'Prova social', hint: 'Cita que outros clientes resolveram casos parecidos (sem inventar números nem nomes).', prompt: 'Mencione que muitos clientes com situação parecida já foram atendidos pela equipe, sem inventar números, nomes ou resultados.' },
  urgencia: { label: 'Urgência', hint: 'Mostra o custo de esperar, sem pressionar.', prompt: 'Explique com delicadeza por que vale agir logo (prazos, perda de oportunidade), sem pressionar nem exagerar.' },
  sem_compromisso: { label: 'Sem compromisso', hint: 'Reduz o medo: a conversa não obriga a nada.', prompt: 'Deixe claro que a reunião é sem compromisso e serve para o cliente tirar dúvidas.' },
  seguranca: { label: 'Segurança', hint: 'Responde à desconfiança (golpe, origem do contato).', prompt: 'Passe segurança: explique quem somos, por que estamos entrando em contato e que nunca pedimos pagamento ou senha por aqui.' },
  preco: { label: 'Valor / preço', hint: 'Contorna a objeção de custo sem prometer o que não está nos documentos.', prompt: 'Contorne a objeção de custo: explique que os valores são apresentados pelo vendedor conforme o caso e destaque o custo-benefício, sem inventar valores.' },
  reuniao: { label: 'Propor reunião', hint: 'Conduz para marcar um horário.', prompt: 'Conduza para agendar a reunião: use horarios_disponiveis e ofereça 2 ou 3 opções.' },
}

/** a equipe orienta; o agente comunica ao cliente com as próprias palavras e no tom escolhido (nada é enviado literalmente) */
export function guideAgent(convId: string, o: { text?: string; argument?: string; tone: string }) {
  const tone = MANUAL_TONES.find((t) => t.value === o.tone)?.label ?? o.tone
  const arg = o.argument ? ARGUMENTS[o.argument] : undefined
  const parts = [arg ? `Use este argumento: ${arg.prompt}` : '', o.text?.trim() ? `Comunique ao cliente o seguinte, que a equipe quer passar: ${clip(o.text.trim(), 1500)}` : ''].filter(Boolean)
  const instruction = `ORIENTAÇÃO DA EQUIPE (o cliente não a vê). Escreva a próxima mensagem ao cliente no tom "${tone}". ${parts.join(' ')} Reescreva com suas palavras, NÃO copie o texto da orientação literalmente, NÃO diga que recebeu uma orientação e continue coerente com a conversa.`
  logEvent('guide', `Orientação da equipe ao agente${arg ? ` (argumento: ${arg.label})` : ''}${o.text?.trim() ? `: “${clip(o.text.trim(), 140)}”` : ''}.`, { conversationId: convId, data: { text: o.text, argument: o.argument, tone: o.tone } })
  return respond(convId, { instruction })
}

const ANALYSIS_SCHEMA = z.object({
  situacao: z.string().describe('em que ponto está a conversa e o interesse do cliente (1-2 frases), sem repetir o título'),
  objecoes: z.string().describe('dúvidas, resistência ou irritação, ou "nenhum até agora" (1-2 frases)'),
  proximoPasso: z.string().describe('o que a equipe ou o agente deve fazer agora (1-2 frases)'),
})

const SYSTEM = `Você acompanha, para a equipe comercial, uma prospecção por WhatsApp feita por um SDR (IA). Escreva em português, em NO MÁXIMO 700 caracteres, com estes três títulos em negrito (asteriscos duplos), cada um seguido de 1-2 frases:
**Situação** – em que ponto está a conversa e o interesse do cliente.
**Objeções e riscos** – dúvidas, resistência ou sinais de irritação (ou "nenhum até agora").
**Próximo passo** – o que a equipe ou o agente deve fazer agora.
Use só o que está na conversa; não invente nada.`

/** analisa a prospecção agora e salva o resultado como resumo da conversa */
export async function analyzeConversation(convId: string): Promise<{ summary: string; triage: Triage | null }> {
  await assessConversation(convId)
  const conv = getConversation(convId)
  const lead = conv && getLead(conv.leadId)
  if (!conv || !lead) return { summary: '', triage: null }
  const msgs = listMessages(convId, 40).filter((m) => m.author !== 'system')
  const t = conv.traits
  let text = ''
  if (!msgs.length) text = '**Situação** – ainda não há mensagens.'
  else if (hasLlm()) {
    try {
      const card = Object.entries(cardOf(lead)).map(([k, v]) => `${k}: ${clip(v, 120)}`).join('; ')
      const input = `${card ? `Card: ${card}\n` : ''}Hostilidade ${t?.hostility ?? '?'}/10, entendimento ${t?.understanding ?? '?'}/10.\n\n${msgs.slice(-30).map((m) => `${m.direction === 'in' ? 'Cliente' : 'SDR'}: ${clip(m.text, 300)}`).join('\n')}`
      // saída estruturada (LangChain + zod); se o modelo não suportar, cai no texto livre
      const st = await completeStructured(ANALYSIS_SCHEMA, SYSTEM, input, { maxTokens: 450 })
      text = st ? `**Situação** – ${stripHeading(st.situacao)}\n**Objeções e riscos** – ${stripHeading(st.objecoes)}\n**Próximo passo** – ${stripHeading(st.proximoPasso)}` : cleanSummary(await complete(SYSTEM, input, { maxTokens: 400 }))
    } catch (e) {
      logEvent('analysis', `Análise por IA indisponível: ${errMsg(e)}`, { conversationId: convId, level: 'warn' })
    }
  }
  if (!text) {
    const inn = msgs.filter((m) => m.direction === 'in').length
    text = `**Situação** – ${msgs.length} mensagens (${inn} do cliente). ${inn ? 'O cliente respondeu.' : 'Aguardando a primeira resposta.'}\n**Objeções e riscos** – ${t && t.hostility >= 5 ? 'cliente com sinais de irritação.' : 'nenhum identificado por regras.'}\n**Próximo passo** – ${inn ? 'conduzir para a reunião.' : 'aguardar a resposta do cliente.'} (Configure a chave de IA para uma análise completa.)`
  }
  patchConversation(convId, { summary: text })
  return { summary: text, triage: conv.traits?.triage ?? null }
}

export const triageLabel = (t: Triage | null | undefined) => (t ? TRIAGE_LABEL[t] : '')
