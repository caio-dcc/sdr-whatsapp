import { Separator, type LayoutStorage } from 'react-resizable-panels'

/** layout dos painéis guardado no navegador; falha em silêncio (modo privado / SSR) */
export const panelStorage: LayoutStorage = {
  getItem: (k) => {
    try {
      return localStorage.getItem(k)
    } catch {
      return null
    }
  },
  setItem: (k, v) => {
    try {
      localStorage.setItem(k, v)
    } catch {
      /* sem armazenamento */
    }
  },
}

/** alça de arrastar entre painéis (estilo em globals.css) */
export const Handle = ({ dir }: { dir: 'row' | 'col' }) => <Separator className={`resize-handle resize-handle--${dir}`} />
