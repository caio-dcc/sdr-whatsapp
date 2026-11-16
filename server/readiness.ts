import type { ReadinessCheck } from '@shared/types'
import { hasLlm } from './agent/llm'
import { bitrixConfigured, testWebhook } from './bitrix'
import { PUBLIC_URL } from './config'
import { inBusinessHours } from './flows/converse'
import { bitrixSettings, hookStats, listHooks, listInstances, llmSettings, operationSettings, sellers } from './repo'
import { errMsg } from './util'

const ago = (ts: number) => {
  const m = Math.round((Date.now() - ts) / 60_000)
  return m < 1 ? 'agora há pouco' : m < 60 ? `há ${m} min` : m < 1440 ? `há ${Math.round(m / 60)} h` : `há ${Math.round(m / 1440)} d`
}

/**
 * O que precisa estar pronto para a prospecção AUTOMÁTICA quando um card cai na etapa do Bitrix.
 * Cada item diz o que está faltando e como resolver.
 */
export async function readiness(): Promise<ReadinessCheck[]> {
  const out: ReadinessCheck[] = []
  const add = (id: string, level: ReadinessCheck['level'], title: string, detail: string) => out.push({ id, level, title, detail })

  // 1. modelo de IA
  const llm = llmSettings()
  hasLlm() ? add('llm', 'ok', 'Modelo de IA', `${llm.provider} · ${llm.models[llm.provider]}`) : add('llm', 'error', 'Modelo de IA', 'Sem chave de API. Cadastre em Configurações → Modelos de IA; sem ela o agente não conversa.')

  // 2. conexão com o Bitrix (webhook de ENTRADA, para ler os cards)
  if (!bitrixConfigured()) add('bitrix', 'error', 'Conexão com o Bitrix24', 'Cole a URL do webhook de entrada (https://empresa.bitrix24.com.br/rest/1/token/) e salve. Sem ela o sistema não consegue ler o card que dispara o contato.')
  else {
    try {
      const who = await Promise.race([testWebhook(bitrixSettings().webhookUrl), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('o Bitrix demorou a responder')), 8000))])
      add('bitrix', 'ok', 'Conexão com o Bitrix24', `Conectado como ${who.name} (ID ${who.id}).`)
    } catch (e) {
      add('bitrix', 'error', 'Conexão com o Bitrix24', `O webhook salvo não respondeu: ${errMsg(e)}. Confira o token e as permissões (CRM, usuários, calendário, IM).`)
    }
  }

  // 3. endereço público (o Bitrix chama o nosso servidor)
  if (/^https:\/\/[^/]+/.test(PUBLIC_URL)) add('public', 'ok', 'Endereço público (HTTPS)', `${PUBLIC_URL} — o Bitrix consegue chamar o webhook de saída.`)
  else add('public', 'error', 'Endereço público (HTTPS)', PUBLIC_URL ? `PUBLIC_URL (${PUBLIC_URL}) não é https. O Bitrix só entrega webhook de saída em HTTPS.` : 'PUBLIC_URL não definido. O Bitrix24 (nuvem) precisa alcançar este servidor pela internet em HTTPS: suba na VPS com o domínio (docker compose --profile https) e defina PUBLIC_URL no .env. Em localhost o webhook de saída NUNCA chega.')

  // 4. webhooks configurados
  const hooks = listHooks()
  const armed = hooks.filter((h) => h.enabled && h.prospectStageId.trim())
  if (!armed.length) add('hooks', 'error', 'Webhook com funil e etapa', 'Nenhum webhook ativo com funil/etapa de disparo. Configure em Configurações → Bitrix24 → Webhooks (assistente em 4 passos).')
  else add('hooks', 'ok', 'Webhook com funil e etapa', armed.map((h) => `“${h.name}” (${h.prospectStageId})`).join(' · '))

  // 5. o Bitrix já chamou?
  const stats = hookStats()
  const last = armed.map((h) => ({ h, s: stats[h.id] })).filter((x) => x.s).sort((a, b) => b.s!.at - a.s!.at)[0]
  if (armed.length) {
    if (last) add('event', 'ok', 'Eventos do Bitrix', `Último evento ${ago(last.s!.at)} em “${last.h.name}”: ${last.s!.result}`)
    else add('event', 'warn', 'Eventos do Bitrix', 'Nenhum evento recebido ainda. No Bitrix24: Aplicativos → Recursos para desenvolvedores → Outro → Webhook de SAÍDA; em “URL do manipulador” cole a URL do webhook (Configurações → Bitrix24) e marque os eventos de criação e atualização de negócio (ou de lead). Depois mova um card para a etapa e use “Testar com um card”.')
  }

  // 6. números
  const inst = listInstances()
  const ready = inst.filter((i) => i.enabled && i.agent.enabled && i.status === 'open')
  if (!inst.length) add('numbers', 'error', 'Números de WhatsApp', 'Nenhum número cadastrado. Conecte um número (QR Code) no Dashboard.')
  else if (!ready.length) add('numbers', 'error', 'Números de WhatsApp', 'Nenhum número conectado com agente ligado. Os leads esperam na fila até um número ficar disponível.')
  else add('numbers', 'ok', 'Números de WhatsApp', `${ready.length} pronto(s): ${ready.map((i) => i.label).join(', ')}`)
  for (const h of armed) {
    const chosen = h.instanceIds ?? []
    if (chosen.length && !chosen.some((id) => ready.some((i) => i.id === id))) add(`numbers-${h.id}`, 'error', `Números do webhook “${h.name}”`, 'Nenhum dos números escolhidos neste webhook está conectado com agente ligado: os leads dele ficam esperando.')
  }

  // 7. quem recebe as reuniões
  const team = sellers()
  team.length ? add('sellers', 'ok', 'Advogados/vendedores', `${team.length} cadastrado(s) para receber reuniões.`) : add('sellers', 'warn', 'Advogados/vendedores', 'Ninguém marcado como vendedor em Permissões: a IA não consegue agendar reuniões e passa o lead a um atendente.')

  // 8. horário comercial
  const op = operationSettings()
  if (op.businessHours.enabled) add('hours', inBusinessHours() ? 'ok' : 'warn', 'Horário comercial', `${op.businessHours.start}–${op.businessHours.end}${inBusinessHours() ? '' : ' — fora do horário agora: os leads esperam até abrir'}.`)
  else add('hours', 'ok', 'Horário comercial', 'Desligado: a IA prospecta a qualquer hora (Configurações → Operação).')
  return out
}
