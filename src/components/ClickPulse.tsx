'use client'

import { useEffect } from 'react'

/**
 * Pulso de clique: um círculo que cresce rápido (até 10px) no ponto clicado em qualquer elemento clicável.
 * "Clicável" = o cursor calculado é `pointer` (o CSS global marca botões, abas, linhas, links etc.) e o elemento não está desabilitado.
 */
function clickable(start: EventTarget | null) {
  for (let el = start instanceof Element ? start : null; el && el !== document.body; el = el.parentElement) {
    if (el.matches(':disabled, [aria-disabled="true"], [data-disabled]')) return false
    if (getComputedStyle(el).cursor === 'pointer') return true
  }
  return false
}

export function ClickPulse() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !clickable(e.target)) return
      const dot = document.createElement('span')
      dot.className = 'click-pulse'
      dot.style.left = `${e.clientX}px`
      dot.style.top = `${e.clientY}px`
      dot.addEventListener('animationend', () => dot.remove(), { once: true })
      document.body.appendChild(dot)
    }
    document.addEventListener('pointerdown', onDown, { passive: true, capture: true })
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [])
  return null
}
