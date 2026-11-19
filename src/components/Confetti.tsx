'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

/** tons da paleta do sistema (brand), lidos das variáveis CSS do Mantine */
const SHADES = [2, 3, 4, 5, 6, 7]
const brandColors = () => {
  const cs = getComputedStyle(document.documentElement)
  const found = SHADES.map((n) => cs.getPropertyValue(`--mantine-color-brand-${n}`).trim()).filter(Boolean)
  return found.length ? found : ['#c9a24d']
}

interface P { x: number; y: number; vx: number; vy: number; w: number; h: number; rot: number; vr: number; color: string }

/**
 * Chuva de confetes em tela cheia. Cada mudança de `fire` (> 0) solta confetes durante `durationMs` (0,5 s);
 * as peças já soltas terminam de cair e a camada se remove sozinha.
 */
export function Confetti({ fire, durationMs = 500 }: { fire: number; durationMs?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  useEffect(() => {
    const canvas = ref.current
    if (!fire || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = window.devicePixelRatio || 1
    const W = window.innerWidth
    const H = window.innerHeight
    canvas.width = W * dpr
    canvas.height = H * dpr
    ctx.scale(dpr, dpr)
    const colors = brandColors()
    const parts: P[] = []
    const start = performance.now()
    let last = start
    let raf = 0

    const spawn = (n: number) => {
      for (let i = 0; i < n; i++) {
        // dois canhões nas laterais de baixo, apontando para o centro
        const left = i % 2 === 0
        const a = (left ? -60 : -120) * (Math.PI / 180) + (Math.random() - 0.5) * 0.7
        const v = 9 + Math.random() * 9
        parts.push({ x: left ? W * 0.15 : W * 0.85, y: H * 0.85, vx: Math.cos(a) * v, vy: Math.sin(a) * v, w: 6 + Math.random() * 6, h: 4 + Math.random() * 5, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.4, color: colors[(Math.random() * colors.length) | 0] })
      }
    }

    const frame = (t: number) => {
      const dt = Math.min(2, (t - last) / 16.67)
      last = t
      if (t - start < durationMs) spawn(Math.round(10 * dt))
      ctx.clearRect(0, 0, W, H)
      let alive = 0
      for (const p of parts) {
        p.vy += 0.35 * dt
        p.vx *= 0.99
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.rot += p.vr * dt
        if (p.y > H + 20) continue
        alive++
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = p.color
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h)
        ctx.restore()
      }
      if (t - start < durationMs || alive > 0) raf = requestAnimationFrame(frame)
      else ctx.clearRect(0, 0, W, H)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [fire, durationMs])

  if (!mounted) return null
  return createPortal(<canvas ref={ref} style={{ position: 'fixed', inset: 0, width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: 10000 }} />, document.body)
}
