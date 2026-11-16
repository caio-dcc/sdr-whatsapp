import { tool, type StructuredToolInterface } from '@langchain/core/tools'
import { z } from 'zod'
import type { Instance, Outcome, OutcomeKind } from '@shared/types'
import { addMeeting, convRaw, getConversation, getLead, listMessages, logEvent, meetingForConversation, operationSettings, patchConversation, patchLead, patchMeeting, sellers } from '../repo'
import { availableSlots, brTs, fmtBr, pickSeller } from '../flows/schedule'
import { clip, findCpfs, fold, validCpf } from '../util'
import { formatLegal, searchProcessesByCpf } from './legal'
import { classifyReply } from '../flows/classify'

/*
 * Ferramentas do SDR (LangChain). Efeitos que dependem de a mensagem final sair antes (encerrar conversa, passar
 * para humano) ficam em `pending` e são aplicados pelo fluxo depois do envio.
 */

export interface Pending {
  outcome?: { outcome: Outcome; kind: OutcomeKind; note: string }
  handoff?: string
}

export interface ToolCtx {
  instance: Instance
  conversationId: string
  leadId: string
  pending: Pending
}

const ok = (s: string) => s
const dayRe = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/

/** o cliente afirmou, sem ambiguidade, que quer fechar? (regras estritas; a IA só confirma quando não há "não") */
async function clientConfirmedClosing(convId: string, since: number): Promise<boolean> {
  const replies = listMessages(convId, 20).filter((m) => m.direction === 'in' && m.author === 'lead' && m.ts > since)
  const last = replies[replies.length - 1]
  if (!last) return false
  const t = ` ${fold(last.text).replace(/[^a-z0-9]+/g, ' ').trim()} `
  if (/ (nao|nunca|nem|depois|talvez|pensar|vou ver) /.test(t)) return false
  if (/ (sim|quero|pode|vamos|bora|fechado|fechou|combinado|aceito|confirmo|tenho certeza|com certeza|claro) /.test(t)) return true
  return (await classifyReply(last.text, 'closing')) === 'yes'
}

export function buildTools(ctx: ToolCtx): StructuredToolInterface[] {
  const lead = () => getLead(ctx.leadId)!
  const op = operationSettings()

  return [
    tool(
      async () => {
        const { slots, sellerCount } = availableSlots(5, 10)
        if (!sellerCount) return 'Nenhum vendedor está cadastrado para reuniões. Diga ao cliente que um especialista entrará em contato e use chamar_atendente_humano.'
        if (!slots.length) return 'Sem horários livres nos próximos dias. Diga que um especialista entrará em contato e use chamar_atendente_humano.'
        return `Horários livres (Brasília), reuniões de ${op.meetingMinutes} min:\n${slots.map((s) => `- ${fmtBr(s.startTs)}  [inicio=${new Date(s.startTs - 3 * 3600_000).toISOString().slice(0, 16)}]`).join('\n')}\nOfereça 2 ou 3 opções ao cliente.`
      },
      { name: 'horarios_disponiveis', description: 'Lista os próximos horários livres de reunião com um vendedor.', schema: z.object({}) },
    ),

    tool(
      async (a: { inicio: string; assunto?: string }) => {
        const m = dayRe.exec(String(a.inicio ?? ''))
        if (!m) return 'Formato inválido. Use inicio no formato AAAA-MM-DDTHH:mm (horário de Brasília), como em horarios_disponiveis.'
        const startTs = brTs(m[1], m[2])
        const r = pickSeller(startTs)
        if (!r.ok) return `Não foi possível agendar: ${r.reason} Chame horarios_disponiveis e ofereça outro horário.`
        const old = meetingForConversation(ctx.conversationId)
        if (old) patchMeeting(old.id, { status: 'cancelled' })
        const l = lead()
        const meet = addMeeting({
          conversationId: ctx.conversationId,
          leadId: ctx.leadId,
          title: `Reunião SDR — ${l.name ?? l.phone}${a.assunto ? ` (${clip(a.assunto, 60)})` : ''}`,
          startTs,
          endTs: r.endTs,
          assigneeId: r.seller.id,
          notes: a.assunto ?? '',
        })
        ctx.pending.outcome = { outcome: 'success', kind: 'meeting', note: `Reunião em ${fmtBr(startTs)} com ${r.seller.name}` }
        logEvent('meeting', `Reunião agendada: ${fmtBr(startTs)} com ${r.seller.name}`, { conversationId: ctx.conversationId })
        return ok(`Reunião agendada para ${fmtBr(meet.startTs)} com ${r.seller.name}. Confirme ao cliente o dia, o horário e o nome do vendedor, agradeça e despeça-se. A conversa será encerrada como sucesso.`)
      },
      {
        name: 'agendar_reuniao',
        description: 'Agenda a reunião do cliente com um vendedor livre no horário escolhido. Use só depois de o cliente escolher um horário.',
        schema: z.object({ inicio: z.string().describe('Início no formato AAAA-MM-DDTHH:mm, horário de Brasília'), assunto: z.string().optional().describe('Assunto resumido da reunião') }),
      },
    ),

    tool(
      async (a: { cpf: string }) => {
        const cpf = validCpf(a.cpf)
        if (!cpf) return 'CPF inválido. Peça ao cliente para conferir e enviar novamente.'
        const l = lead()
        const said = listMessages(ctx.conversationId, 100)
          .filter((m) => m.direction === 'in' && m.author === 'lead')
          .flatMap((m) => findCpfs(m.text))
        // sigilo: só se consulta o CPF que o próprio cliente informou nesta conversa
        if (!said.includes(cpf) && l.cpf !== cpf) return 'Recusado: só é permitido consultar o CPF que o próprio cliente informou nesta conversa. Peça que ele envie o CPF dele.'
        if (l.cpf !== cpf) patchLead(l.id, { cpf })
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
        patchLead(ctx.leadId, { name: a.nome?.trim() || undefined, cpf: cpf ?? undefined, data: a.observacoes ? { observacoes: clip(a.observacoes, 400) } : undefined })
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
        patchConversation(ctx.conversationId, { stage: 'closing', closingSince: Date.now() })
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
        const raw = convRaw(ctx.conversationId)
        if (getConversation(ctx.conversationId)?.stage !== 'closing' || !raw?.closing_since) return 'Recusado: a confirmação não foi iniciada. Chame iniciar_confirmacao_fechamento e pergunte ao cliente primeiro.'
        if (!(await clientConfirmedClosing(ctx.conversationId, raw.closing_since))) return 'Recusado: o cliente ainda não confirmou claramente que quer fechar contrato. Pergunte e aguarde a resposta dele.'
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
        patchConversation(ctx.conversationId, { stage: 'engaged', closingSince: null })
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
        description: 'Use quando o cliente recusar, perder o interesse ou der qualquer resposta claramente negativa. Encerra a conversa sem enviar nada mais.',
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

    tool(async () => fmtBr(Date.now()), { name: 'data_hora_atual', description: 'Data e hora atuais (Brasília).', schema: z.object({}) }),
  ]
}
