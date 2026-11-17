import { tool, type StructuredToolInterface } from '@langchain/core/tools'
import { z } from 'zod'
import type { ConvStage, Instance, Lead, Message, Outcome, OutcomeKind } from '@shared/types'
import { addMeeting, bitrixSettings, getAgent, convRaw, destinationForLead, getConversation, getLead, listMessages, logEvent, meetingForConversation, operationSettings, patchConversation, patchLead, patchMeeting, sellers } from '../repo'
import { bitrixConfigured, createSuccessItem, notifyUser } from '../bitrix'
import { amountsIn, createPaymentLink, fmtBRL, paymentConfigured } from '../payments'
import { cardOf, manualOf } from './prompt'
import { availableSlots, brParts, brTs, fmtBr, pickSeller } from '../flows/schedule'
import { clip, findCpfs, fold, validCpf } from '../util'
import { formatLegal, searchProcessesByCpf } from './legal'
import { classifyReply, contextOf } from '../flows/classify'
import { hasLlm } from './llm'

/*
 * Ferramentas do SDR (LangChain). Efeitos que dependem de a mensagem final sair antes (encerrar conversa, passar
 * para humano) ficam em `pending` e são aplicados pelo fluxo depois do envio.
 *
 * Tudo o que toca o banco passa por `ToolIO`: no envio real é o banco (dbIO); no playground dos agentes é memória, e os
 * efeitos externos (consulta paga, Bitrix, link de pagamento) são simulados (`simulate`): nada é gravado nem cobrado.
 */

export interface Pending {
  /** link de pagamento gerado: a mensagem ao cliente precisa conter este link */
  link?: string
  outcome?: { outcome: Outcome; kind: OutcomeKind; note: string }
  handoff?: string
}

/** o que as ferramentas leem e gravam da conversa */
export interface ToolIO {
  /** playground: nada é gravado e os efeitos externos (consulta paga, Bitrix, pagamento) são simulados */
  simulate: boolean
  lead(): Lead
  patchLead(p: { name?: string; cpf?: string; data?: Record<string, unknown>; bitrixId?: string }): void
  messages(limit: number): Message[]
  /** etapa de confirmação de fechamento de contrato */
  closing(): { stage: ConvStage; since: number | null }
  setClosing(on: boolean): void
  /** registra a reunião da conversa (substitui a anterior) */
  scheduleMeeting(m: { title: string; startTs: number; endTs: number; assigneeId: string | null; notes: string }): void
  log(type: string, text: string): void
}

/** ferramentas ligadas ao banco (envio real) */
export function dbIO(ctx: { conversationId: string; leadId: string }): ToolIO {
  const { conversationId, leadId } = ctx
  return {
    simulate: false,
    lead: () => getLead(leadId)!,
    patchLead: (p) => patchLead(leadId, p),
    messages: (n) => listMessages(conversationId, n),
    closing: () => ({ stage: getConversation(conversationId)?.stage ?? 'engaged', since: convRaw(conversationId)?.closing_since ?? null }),
    setClosing: (on) => void patchConversation(conversationId, on ? { stage: 'closing', closingSince: Date.now() } : { stage: 'engaged', closingSince: null }),
    scheduleMeeting: (m) => {
      const old = meetingForConversation(conversationId)
      if (old) patchMeeting(old.id, { status: 'cancelled' })
      addMeeting({ conversationId, leadId, ...m })
    },
    log: (type, text) => logEvent(type, text, { conversationId }),
  }
}

export interface ToolCtx {
  instance: Instance
  conversationId: string
  leadId: string
  pending: Pending
  /** padrão: o banco. O playground injeta uma versão em memória */
  io?: ToolIO
}

const ok = (s: string) => s
const dayRe = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/

/** o cliente afirmou, sem ambiguidade, que quer fechar? (regras estritas; a IA só confirma quando não há "não") */
async function clientConfirmedClosing(io: ToolIO, since: number): Promise<boolean> {
  const replies = io.messages(20).filter((m) => m.direction === 'in' && m.author === 'lead' && m.ts > since)
  const last = replies[replies.length - 1]
  if (!last) return false
  // com IA: ela julga o "sim" pelo contexto ("sim, mas quero entender antes" ou um "sim" a outra pergunta não fecha contrato)
  if (hasLlm()) {
    const ctx = io.messages(12).filter((m) => m.author !== 'system').map((m) => ({ who: m.direction === 'in' ? ('lead' as const) : ('agent' as const), text: m.text }))
    return (await classifyReply(last.text, 'closing', contextOf(ctx))) === 'yes'
  }
  const t = ` ${fold(last.text).replace(/[^a-z0-9]+/g, ' ').trim()} `
  if (/ (nao|nunca|nem|depois|talvez|pensar|vou ver) /.test(t)) return false
  if (/ (sim|quero|pode|vamos|bora|fechado|fechou|combinado|aceito|confirmo|tenho certeza|com certeza|claro) /.test(t)) return true
  return (await classifyReply(last.text, 'closing')) === 'yes'
}

export function buildTools(ctx: ToolCtx): StructuredToolInterface[] {
  const io = ctx.io ?? dbIO(ctx)
  const lead = () => io.lead()
  const op = operationSettings()
  // vendedores escolhidos no agente (vazio = todos)
  const mySellers = getAgent(ctx.instance.agentId)?.sellerIds ?? []

  return [
    tool(
      async () => {
        const { slots, sellerCount } = availableSlots(5, 10, Date.now(), mySellers)
        if (!sellerCount) return `Ainda não há agenda de vendedores cadastrada. Combine direto com o cliente um dia e horário (dias úteis, entre ${op.meetingHours.start} e ${op.meetingHours.end}, Brasília) e, assim que ele aceitar um horário, chame agendar_reuniao com esse horário: a equipe define o advogado depois. Não invente horários além desse intervalo.`
        if (!slots.length) return 'Sem horários livres nos próximos dias. Diga que um especialista entrará em contato e use chamar_atendente_humano.'
        return `Horários livres (Brasília), reuniões de ${op.meetingMinutes} min:\n${slots.map((s) => `- ${fmtBr(s.startTs)}  [inicio=${new Date(s.startTs - 3 * 3600_000).toISOString().slice(0, 16)}]`).join('\n')}\nOfereça 2 ou 3 opções ao cliente.`
      },
      { name: 'horarios_disponiveis', description: 'Lista os próximos horários livres de reunião com um vendedor.', schema: z.object({}) },
    ),

    tool(
      async (a: { inicio: string; assunto?: string; advogado?: string }) => {
        const m = dayRe.exec(String(a.inicio ?? ''))
        if (!m) return 'Formato inválido. Use inicio no formato AAAA-MM-DDTHH:mm (horário de Brasília), como em horarios_disponiveis.'
        const startTs = brTs(m[1], m[2])
        // sem vendedores cadastrados: registra o aceite mesmo assim (a equipe define o advogado depois)
        const p = brParts(startTs)
        const noTeam = sellers().length === 0
        if (noTeam && (startTs < Date.now() + 30 * 60_000 || !op.meetingHours.days.includes(p.dow) || p.hm < op.meetingHours.start || p.hm >= op.meetingHours.end)) return `Não foi possível agendar: horário passado ou fora do atendimento (${op.meetingHours.start}–${op.meetingHours.end}, dias úteis). Combine outro horário com o cliente e chame agendar_reuniao de novo.`
        const r = noTeam ? ({ ok: true, seller: null, endTs: startTs + op.meetingMinutes * 60_000 } as const) : pickSeller(startTs, a.advogado, mySellers)
        if (!r.ok) return `Não foi possível agendar: ${r.reason} Chame horarios_disponiveis e ofereça outro horário.`
        const l = lead()
        io.scheduleMeeting({
          title: `Reunião SDR — ${l.name ?? l.phone}${a.assunto ? ` (${clip(a.assunto, 60)})` : ''}`,
          startTs,
          endTs: r.endTs,
          assigneeId: r.seller?.id ?? null,
          notes: a.assunto ?? '',
        })
        ctx.pending.outcome = { outcome: 'success', kind: 'meeting', note: `Reunião em ${fmtBr(startTs)} com ${r.seller?.name ?? 'advogado a definir pela equipe'}` }
        io.log('meeting', `Reunião agendada: ${fmtBr(startTs)} com ${r.seller?.name ?? 'advogado a definir'}`)
        return ok(r.seller ? `Reunião agendada para ${fmtBr(startTs)} com ${r.seller.name}. Confirme ao cliente apenas o dia e o horário, agradeça e despeça-se (não pergunte contato nem prometa link). A conversa será encerrada como sucesso.` : `Reunião registrada para ${fmtBr(startTs)}; um advogado da equipe será definido e entrará em contato. Confirme ao cliente apenas o dia e o horário (não cite nome de advogado nem link), agradeça e despeça-se. A conversa será encerrada como sucesso.`)
      },
      {
        name: 'agendar_reuniao',
        description: 'Agenda a reunião do cliente com um vendedor livre no horário escolhido. Use só depois de o cliente escolher um horário.',
        schema: z.object({ inicio: z.string().describe('Início no formato AAAA-MM-DDTHH:mm, horário de Brasília'), assunto: z.string().optional().describe('Assunto resumido da reunião'), advogado: z.string().optional().describe('Nome (ou parte do nome) do advogado da lista, se o cliente pediu um específico') }),
      },
    ),

    tool(
      async (a: { cpf: string }) => {
        const cpf = validCpf(a.cpf)
        if (!cpf) return 'CPF inválido. Peça ao cliente para conferir e enviar novamente.'
        const l = lead()
        const said = io
          .messages(100)
          .filter((m) => m.direction === 'in' && m.author === 'lead')
          .flatMap((m) => findCpfs(m.text))
        // sigilo: só se consulta o CPF que o próprio cliente informou nesta conversa
        if (!said.includes(cpf) && l.cpf !== cpf) return 'Recusado: só é permitido consultar o CPF que o próprio cliente informou nesta conversa. Peça que ele envie o CPF dele.'
        if (l.cpf !== cpf) io.patchLead({ cpf })
        // playground: a consulta é paga/externa, então não roda
        if (io.simulate) return 'Consulta simulada no playground (nada foi pesquisado nem cobrado): nenhum processo encontrado para este CPF. Diga ao cliente que a busca é limitada e que um especialista confere melhor na reunião.'
        try {
          return formatLegal(await searchProcessesByCpf(cpf))
        } catch (e) {
          return `A consulta falhou (${e instanceof Error ? e.message : String(e)}). Diga ao cliente que um especialista fará a verificação na reunião.`
        }
      },
      {
        name: 'buscar_processos_cpf',
        description: 'Busca processos judiciais (DJEN, Datajud/CNJ e base por CPF) do CPF que o próprio cliente informou nesta conversa.',
        schema: z.object({ cpf: z.string().describe('CPF informado pelo cliente') }),
      },
    ),

    tool(
      async (a: { nome?: string; cpf?: string; observacoes?: string }) => {
        const cpf = a.cpf ? validCpf(a.cpf) : null
        io.patchLead({ name: a.nome?.trim() || undefined, cpf: cpf ?? undefined, data: a.observacoes ? { observacoes: clip(a.observacoes, 400) } : undefined })
        return a.cpf && !cpf ? 'Dados salvos, mas o CPF informado parece inválido; peça confirmação.' : 'Dados do cliente atualizados.'
      },
      {
        name: 'atualizar_dados_lead',
        description: 'Guarda no cadastro dados que o cliente acabou de informar (nome, CPF, assunto, melhor horário).',
        schema: z.object({ nome: z.string().optional(), cpf: z.string().optional(), observacoes: z.string().optional() }),
      },
    ),

    tool(
      async (a: { resumo?: string }) => {
        if (!sellers().length) return 'Nenhum vendedor cadastrado para receber o fechamento. Use chamar_atendente_humano.'
        io.setClosing(true)
        return `Etapa de confirmação iniciada${a.resumo ? ` (${clip(a.resumo, 120)})` : ''}. Agora pergunte ao cliente, de forma clara e simples, se ele quer mesmo fechar contrato e que um vendedor falará com ele com prioridade. NÃO chame confirmar_fechamento_contrato ainda: espere a resposta dele.`
      },
      {
        name: 'iniciar_confirmacao_fechamento',
        description: 'Use quando o cliente demonstrar muita necessidade/urgência: inicia a confirmação de fechamento de contrato (depois você pergunta ao cliente).',
        schema: z.object({ resumo: z.string().optional().describe('Por que ele parece pronto para fechar') }),
      },
    ),

    tool(
      async (a: { observacao?: string }) => {
        const c = io.closing()
        if (c.stage !== 'closing' || !c.since) return 'Recusado: a confirmação não foi iniciada. Chame iniciar_confirmacao_fechamento e pergunte ao cliente primeiro.'
        if (!(await clientConfirmedClosing(io, c.since))) return 'Recusado: o cliente ainda não confirmou claramente que quer fechar contrato. Pergunte e aguarde a resposta dele.'
        ctx.pending.outcome = { outcome: 'success', kind: 'contract', note: a.observacao ? clip(a.observacao, 300) : 'Cliente confirmou que quer fechar contrato' }
        return 'Fechamento confirmado. Avise o cliente que um vendedor entrará em contato em breve, com prioridade, e despeça-se. A conversa será encerrada como sucesso e o vendedor será avisado no Bitrix.'
      },
      {
        name: 'confirmar_fechamento_contrato',
        description: 'Registra o fechamento DEPOIS de o cliente ter respondido claramente que quer fechar contrato. Avisa um vendedor com prioridade no Bitrix.',
        schema: z.object({ observacao: z.string().optional() }),
      },
    ),

    tool(
      async () => {
        io.setClosing(false)
        return 'Confirmação cancelada. Volte a oferecer a reunião com um vendedor.'
      },
      { name: 'cancelar_fechamento', description: 'Use quando o cliente disser que ainda não quer fechar contrato.', schema: z.object({}) },
    ),

    tool(
      async (a: { motivo: string }) => {
        ctx.pending.outcome = { outcome: 'failed', kind: 'declined', note: clip(a.motivo ?? '', 300) }
        return 'Registrado. NÃO escreva mais nenhuma mensagem ao cliente: responda apenas "ok".'
      },
      {
        name: 'registrar_desfecho_negativo',
        description: 'Use SÓ quando o cliente recusar de forma firme e informada (já entendeu quem somos e por que o procurei) ou pedir para parar. NÃO use para dúvida, confusão (“não entendi”, “que Karen?”), pedido para falar depois ou objeção: nesses casos responda. Encerra a conversa sem enviar nada mais.',
        schema: z.object({ motivo: z.string().describe('Motivo em uma frase') }),
      },
    ),

    tool(
      async (a: { motivo: string }) => {
        ctx.pending.handoff = clip(a.motivo || 'O agente pediu ajuda humana.', 300)
        return 'Combinado: a conversa será passada a um atendente depois da sua mensagem. Avise o cliente, em uma frase, que uma pessoa continuará em breve.'
      },
      {
        name: 'chamar_atendente_humano',
        description: 'Passa a conversa a uma pessoa: o cliente pediu um humano, está irritado ou a pergunta foge do que você pode responder com segurança.',
        schema: z.object({ motivo: z.string() }),
      },
    ),

    tool(
      async () => {
        const team = sellers()
        return team.length ? `Advogados/vendedores disponíveis para reunião:\n${team.map((s) => `- ${s.name}`).join('\n')}\nPara marcar com um deles, passe o nome em agendar_reuniao (campo advogado); sem nome, o sistema escolhe o mais livre.` : 'Nenhum advogado cadastrado. Use chamar_atendente_humano.'
      },
      { name: 'listar_advogados', description: 'Lista os advogados (vendedores) cadastrados que podem atender a reunião.', schema: z.object({}) },
    ),

    tool(
      async (a: { valor: number; descricao?: string }) => {
        const manual = manualOf(lead())
        if (!manual || manual.kind === 'sdr') return 'Não se aplica: link de pagamento só existe nas finalidades Cobrança, Negociação e Venda.'
        if (!paymentConfigured() && !io.simulate) return 'Link de pagamento não configurado. Diga ao cliente que um atendente enviará o link e use chamar_atendente_humano.'
        const valor = Math.round(Number(a.valor) * 100) / 100
        if (!(valor > 0)) return 'Valor inválido.'
        // fidelidade: só cobra um valor que está no card/formulário ou que foi dito na conversa
        const known = [...Object.values(cardOf(lead())), ...Object.values(lead().data).filter((v): v is string => typeof v === 'string'), ...io.messages(100).filter((m) => m.author !== 'system').map((m) => m.text)].flatMap(amountsIn)
        if (!known.some((k) => Math.abs(k - valor) < 0.01)) return `Recusado: ${fmtBRL(valor)} não consta no card, no formulário nem na conversa. Confirme o valor com o cliente (ou use o do card) antes de gerar o link.`
        try {
          const link = io.simulate ? `https://pagamento.exemplo.invalid/simulado?valor=${valor.toFixed(2)}` : await createPaymentLink({ amount: valor, description: a.descricao?.trim() || `Pagamento ${manual.company || ''}`.trim(), reference: ctx.conversationId, name: lead().name, phone: lead().phone })
          io.patchLead({ data: { paymentLink: link, paymentAmount: valor } })
          ctx.pending.link = link
          ctx.pending.outcome = { outcome: 'success', kind: 'payment', note: `Link de pagamento de ${fmtBRL(valor)} enviado` }
          io.log('payment', `Link de pagamento de ${fmtBRL(valor)} gerado.`)
          return `Link gerado: ${link}\nEscreva ao cliente o valor (${fmtBRL(valor)}) e inclua este link EXATAMENTE como está na mensagem. Depois despeça-se: a conversa será encerrada como concluída.`
        } catch (e) {
          return `Não foi possível gerar o link: ${e instanceof Error ? e.message : String(e)}. Diga que um atendente enviará o link e use chamar_atendente_humano.`
        }
      },
      {
        name: 'gerar_link_pagamento',
        description: 'Gera o link de pagamento da cobrança DEPOIS de o cliente concordar em pagar. O valor precisa constar no card ou ter sido combinado na conversa.',
        schema: z.object({ valor: z.number().describe('Valor em reais (ex.: 1500.50)'), descricao: z.string().optional().describe('Descrição curta do que está sendo pago') }),
      },
    ),

    tool(
      async (a: { titulo: string; observacoes?: string }) => {
        const l = lead()
        if (io.simulate) {
          if ((l.data as { cardCreated?: unknown }).cardCreated) return `O card já foi criado (${String((l.data as { cardCreated?: unknown }).cardCreated)}).`
          io.patchLead({ data: { cardCreated: 'deal:0' } })
          return 'Card criado no Bitrix (negócio #0, simulado: nada foi gravado). Não diga isso ao cliente; siga a conversa.'
        }
        if (!bitrixConfigured()) return 'Bitrix não configurado: não é possível criar o card. Use chamar_atendente_humano se for importante.'
        if ((l.data as { cardCreated?: unknown }).cardCreated) return `O card já foi criado (${String((l.data as { cardCreated?: unknown }).cardCreated)}).`
        try {
          const lines = [a.observacoes?.trim(), `Telefone: +${l.phone}`, ...Object.entries(cardOf(l)).map(([k, v]) => `${k}: ${clip(v, 200)}`)].filter(Boolean).join('\n')
          const made = await createSuccessItem({ title: clip(a.titulo.trim() || `WhatsApp — ${l.name ?? l.phone}`, 120), name: l.name, phone: l.phone, comments: lines, dest: destinationForLead(l.id) })
          io.patchLead({ bitrixId: `${made.entity}:${made.id}`, data: { cardCreated: `${made.entity}:${made.id}` } })
          io.log('bitrix', `Card criado pelo agente: ${made.entity} #${made.id}.`)
          return `Card criado no Bitrix (${made.entity === 'deal' ? 'negócio' : 'lead'} #${made.id}). Não diga isso ao cliente; siga a conversa.`
        } catch (e) {
          return `Não foi possível criar o card: ${e instanceof Error ? e.message : String(e)}`
        }
      },
      {
        name: 'criar_card_bitrix',
        description: 'Cria o card (negócio/lead) deste cliente no Bitrix, com as informações levantadas. Use quando houver algo concreto a registrar (interesse real, dados do precatório, acordo). Cria no máximo um por cliente.',
        schema: z.object({ titulo: z.string().describe('Título do card'), observacoes: z.string().optional().describe('Resumo das informações levantadas (sem inventar)') }),
      },
    ),

    tool(
      async (a: { mensagem: string }) => {
        const sent = Number((lead().data as { messengerNotices?: unknown }).messengerNotices ?? 0)
        if (sent >= 3) return 'Limite de avisos desta conversa atingido (3).'
        if (io.simulate) {
          io.patchLead({ data: { messengerNotices: sent + 1 } })
          return 'Equipe avisada no messenger do Bitrix (simulado: nada foi enviado). Não diga isso ao cliente.'
        }
        if (!bitrixConfigured()) return 'Bitrix não configurado: não foi possível avisar a equipe.'
        const ids = new Set([...sellers().map((s) => s.bitrixUserId).filter((x): x is string => !!x), ...bitrixSettings().notifyUserIds])
        if (!ids.size) return 'Ninguém cadastrado para receber o aviso (Permissões → vendedor com ID do Bitrix, ou Configurações → Avisar também).'
        const l = lead()
        const text = `📣 Aviso do SDR (WhatsApp) — ${l.name ?? 'Cliente'} (+${l.phone})\n${clip(a.mensagem, 600)}`
        let ok = 0
        for (const id of ids) await notifyUser(id, text).then(() => ok++).catch(() => undefined)
        io.patchLead({ data: { messengerNotices: sent + 1 } })
        io.log('bitrix', `Aviso enviado no messenger do Bitrix a ${ok} pessoa(s).`)
        return ok ? `Equipe avisada no messenger do Bitrix (${ok}). Não diga isso ao cliente.` : 'Não foi possível entregar o aviso no Bitrix.'
      },
      {
        name: 'avisar_equipe_messenger',
        description: 'Manda uma mensagem no messenger do Bitrix para os advogados/vendedores (ex.: cliente quer negociar, dúvida que só humano resolve, oportunidade quente). Máximo 3 por conversa.',
        schema: z.object({ mensagem: z.string().describe('O que a equipe precisa saber, em 1-3 frases') }),
      },
    ),

    tool(async () => fmtBr(Date.now()), { name: 'data_hora_atual', description: 'Data e hora atuais (Brasília).', schema: z.object({}) }),
  ]
}
