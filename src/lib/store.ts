'use client'

import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** estado só de interface (fora do servidor) */
interface UiState {
  selectedConversationId: string | null
  select: (id: string | null) => void
  /** quadrantes do dashboard fechados (aparecem como ícones na sidebar da direita) */
  hiddenPanels: string[]
  hidePanel: (id: string) => void
  showPanel: (id: string) => void
}

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      selectedConversationId: null,
      select: (id) => set({ selectedConversationId: id }),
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
