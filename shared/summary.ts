/* títulos da síntese da conversa: Situação / Objeções e riscos / Próximo passo */

/** tira de um valor o título que o modelo repetiu dentro dele ("**Situação** – …") */
export const stripHeading = (v: string) => v.replace(/^\s*\*{0,2}(?:Situação|Objeções e riscos|Próximo passo)\*{0,2}\s*[–—:-]\s*/i, '').trim()

/** "**Situação** – **Situação** – texto" → "**Situação** – texto" (também limpa resumos já salvos) */
export const cleanSummary = (text: string) =>
  text
    .split('\n')
    .map((l) => l.replace(/^\s*\*{0,2}(Situação|Objeções e riscos|Próximo passo)\*{0,2}\s*[–—-]\s*(?:\*{0,2}\1\*{0,2}\s*[–—:-]\s*)+/i, '**$1** – '))
    .join('\n')
