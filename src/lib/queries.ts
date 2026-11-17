'use client'

import { keepPreviousData, useQuery, type QueryClient } from '@tanstack/react-query'
import type { Agent, AgentDossier, AgentRow, AgentQueue, AgentHookLink, AllSettings, SetupStatus, Collaborator, Conversation, ConversationDetail, DashboardData, InsightsData, Me, Meeting, ReportData, RealtimeMsg } from '@shared/types'
import type { JudgmentSettings } from '@shared/judgment'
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
  agents: ['agents'] as const,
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

export const useInsights = (from: number, to: number, enabled = true) =>
  useQuery({ queryKey: ['insights', from, to], queryFn: () => api<InsightsData>(`/insights?from=${from}&to=${to}`), enabled, placeholderData: keepPreviousData, staleTime: 30_000, refetchInterval: 120_000 })

/** clientes do Bitrix com conversa concluída/fracassada; atualiza a cada minuto */
export const useClients = () => useQuery({ queryKey: ['clients'], queryFn: () => api<Conversation[]>('/clients/finished'), staleTime: 30_000, refetchInterval: 60_000 })

/** webhooks em que o agente prospecta (participação, peso, funil/etapa) */
export const useAgentHooks = (agentId: string | null, enabled = true) =>
  useQuery({ queryKey: ['agent-hooks', agentId], queryFn: () => api<AgentHookLink[]>(`/agents/${agentId}/hooks`), enabled: !!agentId && enabled, staleTime: 10_000 })

/** dossiê do agente (identidade, números, webhooks, documentos, desempenho e comportamento) */
export const useDossier = (agentId: string | null) =>
  useQuery({ queryKey: ['dossier', agentId], queryFn: () => api<AgentDossier>(`/agents/${agentId}/dossier`), enabled: !!agentId, staleTime: 15_000, refetchInterval: 60_000 })

/** fila de disparos do agente (acompanhamento); atualiza a cada 10 s */
export const useAgentQueue = (agentId: string | null, enabled = true) =>
  useQuery({ queryKey: ['agent-queue', agentId], queryFn: () => api<AgentQueue>(`/agents/${agentId}/queue`), enabled: !!agentId && enabled, staleTime: 3000, refetchInterval: 10_000 })

/** tabela de agentes (resumo de números, treinamento e desempenho) */
export const useAgentsOverview = () => useQuery({ queryKey: ['agents-overview'], queryFn: () => api<AgentRow[]>('/agents/overview'), staleTime: 15_000, refetchInterval: 60_000 })

/** Controle de Julgamento (critérios de avaliação do lead) */
export const useJudgment = () => useQuery({ queryKey: ['judgment'], queryFn: () => api<JudgmentSettings>('/judgment'), staleTime: 60_000 })

export const useSetupStatus = (enabled = true) => useQuery({ queryKey: ['setup-status'], queryFn: () => api<SetupStatus>('/setup/status'), enabled, staleTime: 5_000 })

export const useAgents = () => useQuery({ queryKey: qk.agents, queryFn: () => api<Agent[]>('/agents'), staleTime: 30_000 })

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
    if (m.type === 'lead') void client.invalidateQueries({ queryKey: ['agent-queue'] })
    if (m.type === 'conversation' || m.type === 'message') {
      convs.add(m.conversationId)
      void client.invalidateQueries({ queryKey: ['conv-search'] })
    }
    if (m.type === 'lead') void client.invalidateQueries({ queryKey: ['conv-search'] })
    if (m.type === 'meeting') void client.invalidateQueries({ queryKey: ['meetings'] })
    if (m.type === 'collaborator') void client.invalidateQueries({ queryKey: qk.collaborators })
    if (m.type === 'settings') void client.invalidateQueries({ queryKey: qk.settings })
    if (m.type === 'agent') {
      dash = true
      void client.invalidateQueries({ queryKey: qk.agents })
      void client.invalidateQueries({ queryKey: ['docs'] })
      void client.invalidateQueries({ queryKey: ['dossier'] })
    }
  }
  if (dash) void client.invalidateQueries({ queryKey: qk.dashboard })
  for (const id of convs) void client.invalidateQueries({ queryKey: qk.conversation(id) })
  if (batch.length) void client.invalidateQueries({ queryKey: ['report'] })
}
