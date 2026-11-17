'use client'

import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** estado só de interface (fora do servidor) */
interface UiState {
  selectedConversationId: string | null
  select: (id: string | null) => void
  /** quadrantes do dashboard fechados (aparecem como ícones na sidebar da direita) */
  /** assistente de primeira configuração aberto (não persiste) */
  setupOpen: boolean
  setSetupOpen: (v: boolean) => void
  hiddenPanels: string[]
  hidePanel: (id: string) => void
  showPanel: (id: string) => void
}

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      selectedConversationId: null,
      // escolher uma conversa reabre o quadrante "Conversa ativa", se estiver fechado
      select: (id) => set((s) => ({ selectedConversationId: id, hiddenPanels: id && s.hiddenPanels.includes('chat') ? s.hiddenPanels.filter((p) => p !== 'chat') : s.hiddenPanels })),
      setupOpen: false,
      setSetupOpen: (v) => set({ setupOpen: v }),
      hiddenPanels: [],
      hidePanel: (id) => set((s) => (s.hiddenPanels.includes(id) ? s : { hiddenPanels: [...s.hiddenPanels, id] })),
      showPanel: (id) => set((s) => ({ hiddenPanels: s.hiddenPanels.filter((p) => p !== id) })),
    }),
    {
      name: 'op-ui',
      partialize: (s) => ({ hiddenPanels: s.hiddenPanels }),
      // lê o navegador só depois da hidratação (evita divergência com o HTML do servidor)
      skipHydration: true,
    },
  ),
)
