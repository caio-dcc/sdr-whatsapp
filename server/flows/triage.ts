import type { Message, Triage } from '@shared/types'
import { z } from 'zod'
import { complete, completeStructured, hasLlm } from '../agent/llm'
import { getConversation, listMessages, logEvent, meetingForConversation, patchConversation } from '../repo'
import { clip, errMsg, fold } from '../util'

/*
 * Triagem da conversa: "personalidade" do lead (hostilidade, entendimento do assunto, demora para responder) e se ele
 * agendou, recusou ou segue interessado. A demora é calculada pelos horários; hostilidade/entendimento/triagem vêm da IA
 * (com regras como reserva, quando não há IA configurada ou ela falha). Nunca lança.
 */

/** tempo médio (s) entre uma mensagem nossa e a resposta do lead; null se ele ainda não respondeu */
export function avgReplySeconds(msgs: Pick<Message, 'direction' | 'author' | 'ts'>[]): number | null {
  const delays: number[] = []
  let lastOut: number | null = null
  for (const m of msgs) {
    if (m.author === 'system') continue
    if (m.direction === 'out') lastOut ??= m.ts
    else if (lastOut != null) {
      delays.push(Math.min(72 * 3600, Math.max(0, (m.ts - lastOut) / 1000)))
      lastOut = null
    }
  }
  return delays.length ? Math.round(delays.reduce((a, b) => a + b, 0) / delays.length) : null
}

/** atualiza só a demora (barato, sem IA); chamado a cada resposta do lead */
export function touchReplyTime(convId: string) {
  const sec = avgReplySeconds(listMessages(convId, 200))
  if (sec != null) patchConversation(convId, { avgReplySec: sec })
}

const HOSTILE = /\b(idiota|imbecil|babaca|palhaco|porra|merda|caralho|puta|vai se|vai tomar|vsf|vtnc|fdp|foda|arrombad|otario|cretino|lixo|golpe|golpista|ladrao|fraude|spam|denunc|bloque|processar|policia|pare de|me deixe em paz|enche|saco|cala a boca|some daqui|tomar no)/

/** o texto tem xingamento/grosseria/ameaça? (usado também para explicar o encerramento) */
export function isHostileText(raw: string): boolean {
  return HOSTILE.test(fold(raw).replace(/[^a-z0-9?]+/g, ' ').trim())
}
const STOP = / (pare|parar|nao tenho interesse|sem interesse|nao quero|nao me interessa|nao (me )?(envie|mande|chame|incomode)|chega|descadastr|me tire|me remova) /
const CONFUSED = / (nao entendi|como assim|do que se trata|que processo|quem (e|eh) (voce|vc)|nao sei (do que|o que)|nao conheco|o que (e isso|voce quer)|que (empresa|assunto)|hein) |\?\?/
const ON_TOPIC = /(processo|advogad|indeniza|valor|inss|aposentad|revis|reuniao|horario|agendar|contrato|cpf|quanto|direito|banco|emprestimo|desconto|beneficio)/

const clamp = (n: number) => Math.max(0, Math.min(10, Math.round(n)))

/** reserva sem IA: lê só as falas do lead */
export function heuristicTraits(leadTexts: string[]): { hostility: number; understanding: number; reception: number; temperature: number } {
  let hostility = 0
  let stops = 0
  let understanding = 5
  let relevant = 0
  for (const raw of leadTexts) {
    const t = ` ${fold(raw).replace(/[^a-z0-9?]+/g, ' ').trim()} `
    hostility += 3 * new Set(t.match(new RegExp(HOSTILE.source, 'g')) ?? []).size // cada ofensa/ameaça diferente pesa
    if (STOP.test(t)) {
      hostility += 2
      stops++
    }
    const letters = raw.replace(/[^A-Za-zÀ-ú]/g, '')
    if (letters.length >= 8 && letters.replace(/[^A-ZÀ-Ú]/g, '').length / letters.length > 0.7) hostility += 2
    if (CONFUSED.test(t)) understanding -= 2
    if (ON_TOPIC.test(t)) relevant++
  }
  understanding += Math.min(4, relevant * 1.5)
  if (!leadTexts.length) understanding = 3
  const h = clamp(hostility)
  // recepção: parte de neutra, cai com hostilidade/pedido de parar, sobe com assunto
  const reception = leadTexts.length ? clamp(6 - h * 0.6 - stops * 2 + Math.min(3, relevant)) : 5
  const temperature = leadTexts.length ? clamp(4 + Math.min(4, relevant * 1.5) - h * 0.7 - stops * 3) : 3
  return { hostility: h, understanding: clamp(understanding), reception, temperature }
}

const TRIAGE_WORD: Record<string, Triage> = { agendou: 'scheduled', recusou: 'declined', interessado: 'interested', indefinido: 'undecided' }

type Ai = { hostility: number; understanding: number; reception: number; temperature: number; triage: Triage }

function parseAi(text: string): Ai | null {
  const m = /\{[\s\S]*\}/.exec(text)
  if (!m) return null
  try {
    const j = JSON.parse(m[0]) as Record<string, unknown>
    const h = Number(j.hostilidade)
    const u = Number(j.entendimento)
    const t = TRIAGE_WORD[fold(String(j.triagem ?? '')).trim()]
    if (!Number.isFinite(h) || !Number.isFinite(u) || !t) return null
    const r = Number(j.recepcao)
    const tp = Number(j.temperatura)
    return { hostility: clamp(h), understanding: clamp(u), reception: Number.isFinite(r) ? clamp(r) : 5, temperature: Number.isFinite(tp) ? clamp(tp) : 5, triage: t }
  } catch {
    return null
  }
}

const TRIAGE_SCHEMA = z.object({
  hostilidade: z.number().min(0).max(10).describe('Tom de voz: 0 = cordial, 10 = agressivo/ofensivo'),
  recepcao: z.number().min(0).max(10).describe('Boa recepção: 0 = recebeu mal/cortou, 10 = recebeu muito bem'),
  temperatura: z.number().min(0).max(10).describe('Temperatura: 0 = frio, sem interesse, 10 = quente, pronto para avançar'),
  entendimento: z.number().min(0).max(10).describe('Compreensão da explicação do bot: 0 = não entendeu, 10 = entendeu bem'),
  triagem: z.enum(['agendou', 'recusou', 'interessado', 'indefinido']),
})

const SYSTEM = `Você avalia uma conversa de prospecção por WhatsApp entre um SDR (IA) e um cliente. Responda SOMENTE um JSON, sem texto extra:
{"hostilidade": 0-10, "recepcao": 0-10, "temperatura": 0-10, "entendimento": 0-10, "triagem": "agendou" | "recusou" | "interessado" | "indefinido"}
- hostilidade (tom de voz do cliente): 0 = cordial, 5 = seco/irritado, 7-10 = agressivo/ofensivo. QUALQUER xingamento, grosseria ("não enche meu saco"), deboche ou ameaça de denunciar/bloquear vale no mínimo 7, mesmo que a mensagem seja curta ou também diga "não".
- recepcao (boa recepção): 0 = recebeu mal, ignorou ou cortou a conversa; 5 = neutro; 10 = recebeu bem, cumprimentou e abriu espaço para conversar.
- temperatura: 0 = frio total (xingou, mandou parar/"não enche", recusou); 3 = pouco interesse; 5 = morno/neutro; 8 = demonstra interesse; 10 = quente ("estou interessado", pergunta valores, quer agendar/fechar).
- entendimento (compreensão da explicação do bot): 0 = não entendeu o assunto/quem somos; 10 = entendeu bem e fala com propriedade do tema.
- triagem: "agendou" se combinou reunião/horário; "recusou" se disse que não quer, pediu para parar ou perdeu o interesse; "interessado" se demonstra interesse mas ainda não agendou; "indefinido" nos demais casos.
Considere só o que o cliente realmente escreveu, incluindo o TOM (não só o conteúdo).`

/** avalia a conversa agora (IA se houver; senão regras) e grava; a reunião marcada/encerramento por recusa sempre valem */
export async function assessConversation(convId: string): Promise<void> {
  try {
    const conv = getConversation(convId)
    if (!conv || conv.imported) return
    const msgs = listMessages(convId, 40).filter((m) => m.author !== 'system')
    const leadTexts = msgs.filter((m) => m.direction === 'in').map((m) => m.text)
    if (!leadTexts.length) return

    let { hostility, understanding, reception, temperature } = heuristicTraits(leadTexts)
    let triage: Triage = hostility >= 7 ? 'declined' : conv.stage === 'closing' || (understanding >= 7 && leadTexts.length >= 3) ? 'interested' : 'undecided'
    if (hasLlm()) {
      try {
        const transcript = msgs.slice(-24).map((m) => `${m.direction === 'in' ? 'Cliente' : 'SDR'}: ${clip(m.text, 400)}`).join('\n')
        // 1º: saída estruturada (LangChain + zod); 2º: JSON em texto, como antes
        const st = await completeStructured(TRIAGE_SCHEMA, SYSTEM, transcript, { maxTokens: 120 })
        const ai: Ai | null = st
          ? { hostility: clamp(st.hostilidade), understanding: clamp(st.entendimento), reception: clamp(st.recepcao), temperature: clamp(st.temperatura), triage: TRIAGE_WORD[st.triagem] }
          : parseAi(await complete(SYSTEM, transcript, { maxTokens: 100 }))
        if (ai) ({ hostility, understanding, reception, temperature, triage } = ai)
      } catch (e) {
        logEvent('triage', `Triagem por IA indisponível, usando regras: ${errMsg(e)}`, { conversationId: convId, level: 'warn' })
      }
    }
    // xingamento/grosseria explícito nunca passa batido, mesmo que a IA subestime
    if (leadTexts.some(isHostileText)) {
      hostility = Math.max(hostility, 7)
      reception = Math.min(reception, 1)
      temperature = 0 // xingou / mandou parar = frio total
    }
    // fatos objetivos mandam sobre a opinião da IA
    if (meetingForConversation(convId)) triage = 'scheduled'
    else if (conv.outcome === 'failed' && (conv.outcomeKind === 'declined' || conv.outcomeKind === 'opt_out' || conv.outcomeKind === 'wrong_contact')) triage = 'declined'
    else if (triage === 'scheduled') triage = 'interested' // a IA disse "agendou", mas não há reunião registrada

    patchConversation(convId, { hostility, understanding, reception, temperature, triage, avgReplySec: avgReplySeconds(listMessages(convId, 200)) })
  } catch (e) {
    logEvent('triage', `Falha na triagem: ${errMsg(e)}`, { conversationId: convId, level: 'warn' })
  }
}

/** agrupa respostas seguidas: avalia 12 s depois da última (evita uma chamada de IA por mensagem) */
const timers = new Map<string, ReturnType<typeof setTimeout>>()
export function scheduleAssess(convId: string, ms = 12_000) {
  clearTimeout(timers.get(convId))
  const t = setTimeout(() => {
    timers.delete(convId)
    void assessConversation(convId)
  }, ms)
  t.unref?.() // não segura o processo ao encerrar
  timers.set(convId, t)
}
