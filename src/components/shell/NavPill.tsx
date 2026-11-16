'use client'

import { useEffect, useRef, type RefObject } from 'react'
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion'

/**
 * Seletor "RubberSegment" (React Bits) em duas dimensões: ao trocar de bloco as quatro bordas esticam
 * juntas até cobrir origem e destino; depois as bordas da frente assentam com mola e as de trás
 * relaxam com um pequeno "squash".
 */
const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1]
const DILATE = 0.19
const HANDOFF = 0.15
const SQUASH = 3

interface Box {
  l: number
  r: number
  t: number
  b: number
}

export function NavPill({ wrap, activeKey }: { wrap: RefObject<HTMLDivElement | null>; activeKey: string | null }) {
  const reduce = useReducedMotion()
  const L = useMotionValue(0)
  const R = useMotionValue(0)
  const T = useMotionValue(0)
  const B = useMotionValue(0)
  const width = useTransform(() => Math.max(0, R.get() - L.get()))
  const height = useTransform(() => Math.max(0, B.get() - T.get()))
  const visible = useMotionValue(0)
  const prev = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const gen = useRef(0)

  const slot = (key: string | null): Box | null => {
    const el = key ? wrap.current?.querySelector<HTMLElement>(`[data-nav="${CSS.escape(key)}"]`) : null
    return el ? { l: el.offsetLeft, r: el.offsetLeft + el.offsetWidth, t: el.offsetTop, b: el.offsetTop + el.offsetHeight } : null
  }

  const jump = (key: string | null) => {
    clearTimeout(timer.current)
    gen.current += 1
    const s = slot(key)
    visible.set(s ? 1 : 0)
    if (s) {
      L.jump(s.l)
      R.jump(s.r)
      T.jump(s.t)
      B.jump(s.b)
    }
  }

  const travel = (from: string, to: string) => {
    const a = slot(from)
    const b = slot(to)
    if (!a || !b) return jump(to)
    clearTimeout(timer.current)
    const g = ++gen.current
    const tween = { duration: DILATE, ease: EASE_OUT }
    animate(L, Math.min(a.l, b.l), tween)
    animate(R, Math.max(a.r, b.r), tween)
    animate(T, Math.min(a.t, b.t), tween)
    animate(B, Math.max(a.b, b.b), tween)
    timer.current = setTimeout(() => {
      if (gen.current !== g) return
      const spring = { type: 'spring' as const, duration: 0.3, bounce: 0 }
      const relax = { type: 'spring' as const, duration: 0.16, bounce: 0 }
      // por eixo: a borda da frente (na direção do movimento) vai ao destino; a de trás passa um pouco e volta
      const axis = (lead: typeof L, leadTo: number, trail: typeof L, trailTo: number, dir: number) => {
        animate(lead, leadTo, spring)
        if (dir === 0) {
          animate(trail, trailTo, spring)
          return
        }
        animate(trail, trailTo + dir * SQUASH, spring).then(() => {
          if (gen.current === g) animate(trail, trailTo, relax)
        })
      }
      const dx = Math.sign(b.l - a.l)
      const dy = Math.sign(b.t - a.t)
      if (dx >= 0) axis(R, b.r, L, b.l, dx)
      else axis(L, b.l, R, b.r, dx)
      if (dy >= 0) axis(B, b.b, T, b.t, dy)
      else axis(T, b.t, B, b.b, dy)
    }, HANDOFF * 1000)
  }

  // posição inicial (refs já ligados) e remedida ao redimensionar
  useEffect(() => {
    prev.current = prev.current ?? activeKey
    jump(prev.current)
    const ro = new ResizeObserver(() => jump(prev.current))
    if (wrap.current) ro.observe(wrap.current)
    return () => {
      ro.disconnect()
      clearTimeout(timer.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const from = prev.current
    prev.current = activeKey
    if (from === activeKey) return
    if (!activeKey) return jump(null)
    if (!from || reduce) return jump(activeKey)
    travel(from, activeKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey])

  return (
    <motion.div
      aria-hidden="true"
      className="pointer-events-none absolute rounded-md"
      style={{
        left: L,
        top: T,
        width,
        height,
        opacity: visible,
        background: 'color-mix(in srgb, var(--mantine-primary-color-filled) 35%, transparent)',
      }}
    />
  )
}
