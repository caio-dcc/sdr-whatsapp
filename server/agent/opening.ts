import { defaultOpeningParts, firstNameOf, formatDay, greeting, guessGender, pickField, type OpeningData } from '@shared/opening'
import type { Instance, Lead } from '@shared/types'
import { cardOf, manualOf } from './prompt'

/** dados da abertura: formulário da prospecção → card do Bitrix → campos extras do webhook de saída do Bitrix */
export function openingData(inst: Instance, lead: Lead, now = new Date()): OpeningData {
  const manual = manualOf(lead)
  const strings = Object.fromEntries(Object.entries(lead.data).filter(([, v]) => typeof v === 'string'))
  const src = { ...strings, ...cardOf(lead) }
  const pick = (k: 'empresa' | 'audiencia' | 'responsavel') => manual?.vars?.[k]?.trim() || pickField(src, k)
  const nome = firstNameOf(lead.name)
  const agentFirst = firstNameOf(inst.agent.name)
  const audiencia = pick('audiencia')
  return {
    saudacao: greeting(now),
    nome,
    agente: inst.agent.name.trim() || 'Ana',
    escritorio: manual?.company?.trim() || inst.agent.company.trim(),
    empresa: pick('empresa'),
    audiencia: audiencia ? formatDay(audiencia, now) : '',
    responsavel: pick('responsavel'),
    agenteGenero: guessGender(agentFirst),
    clienteGenero: guessGender(nome),
  }
}

/** abertura padrão em 2 mensagens; null quando não há dado do processo (nada é afirmado sem base) */
export const defaultOpening = (inst: Instance, lead: Lead, now = new Date()) => defaultOpeningParts(openingData(inst, lead, now))
