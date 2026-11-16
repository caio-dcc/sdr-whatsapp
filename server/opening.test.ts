import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { defaultOpeningParts, formatDay, greeting, pickField } from '../shared/opening'

describe('abertura padrão', () => {
  const base = { saudacao: 'Boa tarde', nome: 'Andrea', agente: 'Ana', escritorio: 'Durão, Almeida e Pontes', empresa: '', audiencia: '19/11', responsavel: 'Dr. Bruno Durão', agenteGenero: 'f', clienteGenero: 'f' } as const
  it('monta as 2 mensagens do padrão', () => {
    const [a, b] = defaultOpeningParts({ ...base })!
    assert.equal(a, 'Boa tarde, Andrea. Sou advogada do escritório Durão, Almeida e Pontes (Dr. Bruno Durão).')
    assert.equal(b, 'Verifiquei que tem um processo contra sua empresa, com audiência marcada para o dia 19/11. A senhora já tem conhecimento?')
  })
  it('cita a empresa quando houver', () => {
    assert.match(defaultOpeningParts({ ...base, empresa: 'Salud Fisioterapia Ltda', clienteGenero: 'm' })![1], /contra a empresa Salud Fisioterapia Ltda.*O senhor já tem/)
  })
  it('sem dado do processo não afirma nada (ex.: webhook só com nome e telefone)', () => {
    assert.equal(defaultOpeningParts({ ...base, audiencia: '', empresa: '' }), null)
  })
  it('campos do card e datas', () => {
    assert.equal(pickField({ 'Data da Audiência': '2026-11-19' }, 'audiencia'), '2026-11-19')
    assert.equal(pickField({ Empresa: 'X', 'Empresa reclamada': 'Y' }, 'empresa'), 'Y')
    assert.equal(formatDay('2026-11-19', new Date('2026-11-16T12:00:00Z')), '19/11')
    assert.equal(formatDay('19/11/2027', new Date('2026-11-16T12:00:00Z')), '19/11/2027')
    assert.match(greeting(new Date('2026-11-16T15:00:00Z')), /^(Bom dia|Boa tarde|Boa noite)$/)
  })
})
