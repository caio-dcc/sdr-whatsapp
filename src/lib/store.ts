'use client'

import { create } from 'zustand'

/** estado só de interface (fora do servidor) */
interface UiState {
  selectedConversationId: string | null
  select: (id: string | null) => void
}

export const useUi = create<UiState>((set) => ({
  selectedConversationId: null,
  select: (id) => set({ selectedConversationId: id }),
}))
