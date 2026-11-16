'use client'

import { keepPreviousData, useQuery, type QueryClient } from '@tanstack/react-query'
import type { AllSettings, Collaborator, ConversationDetail, DashboardData, Me, Meeting, ReportData, RealtimeMsg } from '@shared/types'
import { api, ApiError } from './api'

export const qk = {
  me: ['me'] as const,
  dashboard: ['dashboard'] as const,
  conversation: (id: string) => ['conversation', id] as const,
  meetings: (from: number, to: number) => ['meetings', from, to] as const,
  report: (from: number, to: number, instanceId?: string) => ['report', from, to, instanceId ?? ''] as const,
  collaborators: ['collaborators'] as const,
  settings: ['settings'] as const,
  docs: (id: string) => ['docs', id] as const,
}

const DEFAULT_ME: Me = { id: 'admin', name: 'Administrador', admin: true, canTakeover: true, canUploadDocs: true, canViewReports: true }

export const useMe = () =>
  useQuery({
    queryKey: qk.me,
    queryFn: () => api<Me>('/auth/me').catch(() => DEFAULT_ME),
    initialData: DEFAULT_ME,
    retry: false,
    staleTime: 5 * 60_000,
  })

/** o painel inteiro vem numa chamada só; cada quadrante usa `select` para só renderizar quando o seu pedaço muda */
export const useDashboard = <T = DashboardData>(select?: (d: DashboardData) => T) =>
  useQuery({ queryKey: qk.dashboard, queryFn: () => api<DashboardData>('/dashboard'), refetchInterval: 30_000, staleTime: 2000, select, structuralSharing: true })

export const useConversation = (id: string | null) =>
  useQuery({ queryKey: qk.conversation(id ?? ''), queryFn: () => api<ConversationDetail>(`/conversations/${id}`), enabled: !!id, placeholderData: keepPreviousData, refetchInterval: 20_000 })

export const useMeetings = (from: number, to: number) => useQuery({ queryKey: qk.meetings(from, to), queryFn: () => api<Meeting[]>(`/meetings?from=${from}&to=${to}`), placeholderData: keepPreviousData })

export const useReport = (from: number, to: number, instanceId?: string, enabled = true) =>
  useQuery({ queryKey: qk.report(from, to, instanceId), queryFn: () => api<ReportData>(`/report?from=${from}&to=${to}${instanceId ? `&instanceId=${instanceId}` : ''}`), enabled, placeholderData: keepPreviousData })

export interface ClientRow {
  id: string
  phone: string
  name: string | null
  status: string
  source: string
  createdAt: number
}

/** todos os clientes (leads); atualiza quando chega lead novo (o painel é invalidado junto) */
export const useClients = () => useQuery({ queryKey: ['clients'], queryFn: () => api<ClientRow[]>('/leads/all'), staleTime: 30_000, refetchInterval: 60_000 })

export const useCollaborators =(enabled = true) => useQuery({ queryKey: qk.collaborators, queryFn: () => api<Collaborator[]>('/collaborators'), enabled })
export const useSettings = (enabled = true) => useQuery({ queryKey: qk.settings, queryFn: () => api<AllSettings>('/settings'), enabled })

export const isUnauthorized = (e: unknown) => e instanceof ApiError && e.status === 401

/** o servidor avisa "algo mudou": invalida só o que precisa (rajadas já chegam agrupadas) */
export function onRealtime(client: QueryClient, batch: RealtimeMsg[]) {
  let dash = false
  const convs = new Set<string>()
  for (const m of batch) {
    if (m.type === 'instance' || m.type === 'lead' || m.type === 'conversation' || m.type === 'message') dash = true
    if (m.type === 'lead') void client.invalidateQueries({ queryKey: ['clients'] })
    if (m.type === 'conversation' || m.type === 'message') {
      convs.add(m.conversationId)
      void client.invalidateQueries({ queryKey: ['conv-search'] })
    }
    if (m.type === 'lead') void client.invalidateQueries({ queryKey: ['conv-search'] })
    if (m.type === 'meeting') void client.invalidateQueries({ queryKey: ['meetings'] })
    if (m.type === 'collaborator') void client.invalidateQueries({ queryKey: qk.collaborators })
    if (m.type === 'settings') void client.invalidateQueries({ queryKey: qk.settings })
    if (m.type === 'instance') void client.invalidateQueries({ queryKey: ['docs', m.instanceId] })
  }
  if (dash) void client.invalidateQueries({ queryKey: qk.dashboard })
  for (const id of convs) void client.invalidateQueries({ queryKey: qk.conversation(id) })
  if (batch.length) void client.invalidateQueries({ queryKey: ['report'] })
}
