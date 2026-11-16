'use client'

import { useCallback } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { BitrixPipeline } from '@shared/types'
import { api } from './api'

/** "deal:C2:NEW" → "Funil de vendas — Prospectar"; sem a lista do Bitrix (ou sem permissão) devolve o código cru */
export function useStageLabel(enabled: boolean) {
  const deals = useQuery({ queryKey: ['bx-stage-labels', 'deal'], queryFn: () => api<BitrixPipeline[]>('/bitrix/pipelines?entity=deal'), enabled, retry: false, staleTime: 5 * 60_000 })
  const leads = useQuery({ queryKey: ['bx-stage-labels', 'lead'], queryFn: () => api<BitrixPipeline[]>('/bitrix/pipelines?entity=lead'), enabled, retry: false, staleTime: 5 * 60_000 })
  return useCallback(
    (stage: string): { funnel: string; stage: string } | null => {
      const raw = stage.trim()
      if (!raw) return null
      const m = /^(deal|lead):(.*)$/.exec(raw)
      const kind = m?.[1] ?? null
      const id = m ? m[2] : raw
      const lists: [string, BitrixPipeline[] | undefined][] = kind === 'lead' ? [['Lead', leads.data]] : kind === 'deal' ? [['Negócio', deals.data]] : [['Negócio', deals.data], ['Lead', leads.data]]
      for (const [, list] of lists) for (const p of list ?? []) for (const st of p.stages) if (st.id === id) return { funnel: p.name, stage: st.name }
      return { funnel: kind === 'lead' ? 'Lead' : kind === 'deal' ? 'Negócio' : 'Bitrix', stage: id }
    },
    [deals.data, leads.data],
  )
}
