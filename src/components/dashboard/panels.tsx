import type { ReactNode } from 'react'
import { IconBrandWhatsapp, IconCircleCheck, IconMessages, IconSend, IconUser } from '@tabler/icons-react'

/** quadrantes do dashboard que podem ser fechados e reabertos pela sidebar da direita */
export const DASH_PANELS: { id: string; label: string; caption: string; icon: ReactNode }[] = [
  { id: 'connections', label: 'Conexões de WhatsApp', caption: 'Conexões', icon: <IconBrandWhatsapp size={22} stroke={1.7} /> },
  { id: 'finished', label: 'Conversas concluídas', caption: 'Concluídas', icon: <IconCircleCheck size={22} stroke={1.7} /> },
  { id: 'running', label: 'Conversas rodando', caption: 'Rodando', icon: <IconMessages size={22} stroke={1.7} /> },
  { id: 'dispatch', label: 'Lista de disparos', caption: 'Disparos', icon: <IconSend size={22} stroke={1.7} /> },
  { id: 'chat', label: 'Conversa ativa', caption: 'Conversa', icon: <IconUser size={22} stroke={1.7} /> },
]
