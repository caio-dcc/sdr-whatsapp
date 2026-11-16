'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ActionIcon, Badge, Button, Group, Paper, Progress, Text, Tooltip } from '@mantine/core'
import { IconChevronLeft, IconChevronRight, IconCheck, IconRoute, IconX } from '@tabler/icons-react'
import { useMe } from '@/lib/queries'
import { FlowRail } from './Flow'
import { TOUR_STEPS } from './steps'

const SEEN_KEY = 'op-tour-seen'
const CARD_W = 392
const GAP = 14
const PAD = 6
const MARGIN = 12

interface Box {
  x: number
  y: number
  w: number
  h: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function waitFor<T>(fn: () => T | null | undefined | false, ms: number, dead: () => boolean): Promise<T | null> {
  const end = Date.now() + ms
  for (;;) {
    if (dead()) return null
    const v = fn()
    if (v) return v
    if (Date.now() > end) return null
    await sleep(100)
  }
}
/** fecha os painéis laterais que o tour abriu (ou que estavam abertos) */
const closeDrawers = () => document.querySelectorAll<HTMLElement>('.mantine-Drawer-close').forEach((b) => b.click())

const seen = () => {
  try {
    return localStorage.getItem(SEEN_KEY) === '1'
  } catch {
    return true
  }
}
const markSeen = () => {
  try {
    localStorage.setItem(SEEN_KEY, '1')
  } catch {
    /* sem armazenamento */
  }
}

const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

/** escolhe, entre direita/esquerda/embaixo/em cima, o lugar do cartão que menos cobre o elemento destacado */
function place(target: Box | null, size: { w: number; h: number }, vw: number, vh: number): { left: number; top: number } {
  const w = Math.min(CARD_W, vw - MARGIN * 2)
  const clampX = (x: number) => Math.max(MARGIN, Math.min(x, vw - w - MARGIN))
  const clampY = (y: number) => Math.max(MARGIN, Math.min(y, vh - size.h - MARGIN))
  if (!target) return { left: clampX((vw - w) / 2), top: clampY((vh - size.h) / 2) }
  const t = { x: target.x - PAD, y: target.y - PAD, w: target.w + PAD * 2, h: target.h + PAD * 2 }
  const cx = t.x + t.w / 2 - w / 2
  const cy = t.y + t.h / 2 - size.h / 2
  const cands = [
    { left: clampX(t.x + t.w + GAP), top: clampY(cy) },
    { left: clampX(t.x - w - GAP), top: clampY(cy) },
    { left: clampX(cx), top: clampY(t.y + t.h + GAP) },
    { left: clampX(cx), top: clampY(t.y - size.h - GAP) },
    { left: vw - w - MARGIN, top: vh - size.h - MARGIN },
  ]
  let best = cands[0]
  let bestOv = Infinity
  for (const c of cands) {
    const ov = overlap({ x: c.left, y: c.top, w, h: size.h }, t)
    if (ov < bestOv) {
      best = c
      bestOv = ov
    }
  }
  return best
}

/** Tour guiado: ícone fixo no canto inferior direito; destaca cada parte da tela e explica o fluxo e a lógica */
export function GuidedTour() {
  const { data: me } = useMe()
  const router = useRouter()
  const steps = useMemo(() => TOUR_STEPS.filter((s) => !s.admin || me?.admin), [me?.admin])
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [rect, setRect] = useState<Box | null>(null)
  const [missing, setMissing] = useState(false)
  const [retry, setRetry] = useState(0)
  const [size, setSize] = useState({ w: CARD_W, h: 320 })
  const [view, setView] = useState({ w: 1280, h: 720 })
  const [firstTime, setFirstTime] = useState(false)
  const card = useRef<HTMLDivElement>(null)
  const retries = useRef(0)
  const step = steps[Math.min(index, steps.length - 1)]

  useEffect(() => setFirstTime(!seen()), [])
  useEffect(() => {
    const on = () => setView({ w: window.innerWidth, h: window.innerHeight })
    on()
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])

  const start = useCallback(() => {
    retries.current = 0
    setIndex(0)
    setRetry(0)
    setOpen(true)
  }, [])
  const stop = useCallback(() => {
    setOpen(false)
    setEl(null)
    setRect(null)
    closeDrawers()
    markSeen()
    setFirstTime(false)
  }, [])
  const go = useCallback(
    (to: number) => {
      retries.current = 0
      setRetry(0)
      setIndex(Math.max(0, Math.min(to, steps.length - 1)))
    },
    [steps.length],
  )

  // prepara o passo: vai para a tela, abre o painel se preciso e espera o elemento aparecer
  useEffect(() => {
    if (!open || !step) return
    let dead = false
    const isDead = () => dead
    setEl(null)
    setRect(null)
    setMissing(false)
    void (async () => {
      if (step.route && window.location.pathname !== step.route) {
        router.push(step.route)
        await waitFor(() => window.location.pathname === step.route, 5000, isDead)
        await sleep(300)
      }
      if (dead) return
      if (!step.keepDrawer) {
        closeDrawers()
        await sleep(280)
      }
      if (!step.target) return
      const find = () => document.querySelector<HTMLElement>(step.target!)
      let node = await waitFor(find, step.openWith ? 900 : 3500, isDead)
      if (!node && step.openWith) {
        document.querySelector<HTMLElement>(step.openWith)?.click()
        node = await waitFor(find, 3500, isDead)
      }
      if (dead) return
      if (!node) return setMissing(true)
      node.scrollIntoView({ block: 'center', inline: 'nearest' })
      setEl(node)
    })()
    return () => {
      dead = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, index, retry])

  // acompanha a posição do elemento (rolagem, animações, redimensionamento)
  useEffect(() => {
    if (!el) return
    let raf = 0
    let last = ''
    const tick = () => {
      if (!el.isConnected) {
        // o painel fechou no meio do caminho: tenta de novo (no máximo 2 vezes)
        if (retries.current < 2) {
          retries.current++
          setRetry((r) => r + 1)
        } else setMissing(true)
        setEl(null)
        setRect(null)
        return
      }
      const b = el.getBoundingClientRect()
      const k = `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.width)},${Math.round(b.height)}`
      if (k !== last) {
        last = k
        setRect({ x: b.x, y: b.y, w: b.width, h: b.height })
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [el])

  // altura real do cartão (muda a cada passo) para posicioná-lo sem cortar
  useLayoutEffect(() => {
    if (!open || !card.current) return
    const node = card.current
    const measure = () => setSize({ w: node.offsetWidth, h: node.offsetHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(node)
    return () => ro.disconnect()
  }, [open, index])

  // teclado: setas e Esc
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') stop()
      else if (e.key === 'ArrowRight') go(index + 1)
      else if (e.key === 'ArrowLeft') go(index - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, index, go, stop])

  const pos = useMemo(() => place(rect, size, view.w, view.h), [rect, size, view])

  if (!open) {
    return (
      <Tooltip label="Tour guiado: veja como a operação funciona" position="left" withArrow>
        <ActionIcon
          onClick={start}
          size={48}
          radius="xl"
          variant="filled"
          aria-label="Abrir o tour guiado"
          className={firstTime ? 'tour-pulse' : undefined}
          style={{ position: 'fixed', right: 18, bottom: 18, zIndex: 3000, boxShadow: '0 6px 20px rgba(0,0,0,.45)' }}
        >
          <IconRoute size={24} />
        </ActionIcon>
      </Tooltip>
    )
  }
  if (!step) return null

  const last = index >= steps.length - 1
  const centered = !rect
  const waiting = !!step.target && !rect && !missing

  return (
    <div role="dialog" aria-modal="true" aria-label="Tour guiado" style={{ position: 'fixed', inset: 0, zIndex: 3000 }}>
      {/* camada que bloqueia cliques na tela durante o tour (Esc ou X para sair) */}
      <div style={{ position: 'absolute', inset: 0, background: centered ? 'rgba(0,0,0,.62)' : 'transparent' }} onClick={(e) => e.stopPropagation()} />
      {rect && (
        <div
          style={{
            position: 'absolute',
            left: rect.x - PAD,
            top: rect.y - PAD,
            width: rect.w + PAD * 2,
            height: rect.h + PAD * 2,
            borderRadius: 10,
            boxShadow: '0 0 0 9999px rgba(0,0,0,.62), 0 0 0 2px var(--mantine-primary-color-filled)',
            transition: 'all .25s ease',
            pointerEvents: 'none',
          }}
        />
      )}

      <Paper
        ref={card}
        withBorder
        shadow="xl"
        radius="md"
        p="md"
        style={{ position: 'absolute', left: pos.left, top: pos.top, width: Math.min(CARD_W, view.w - MARGIN * 2), maxHeight: view.h - MARGIN * 2, overflowY: 'auto', transition: 'left .25s ease, top .25s ease' }}
      >
        <Group justify="space-between" wrap="nowrap" mb={6}>
          <Group gap={6} wrap="nowrap">
            <Badge size="xs" variant="light">
              {step.section}
            </Badge>
            <Text size="xs" c="dimmed">
              Passo {index + 1} de {steps.length}
            </Text>
          </Group>
          <ActionIcon size="sm" variant="subtle" color="gray" onClick={stop} aria-label="Sair do tour">
            <IconX size={14} />
          </ActionIcon>
        </Group>
        <Progress value={((index + 1) / steps.length) * 100} size={3} mb="sm" />

        <Text fw={700} size="sm" mb={8} lh={1.3}>
          {step.title}
        </Text>

        <div className="flex flex-col gap-2">
          {step.flow !== undefined && <FlowRail active={step.flow} />}
          {waiting && (
            <Text size="xs" c="dimmed">
              Abrindo a tela…
            </Text>
          )}
          {missing && (
            <Text size="xs" c="orange" lh={1.4}>
              {step.fallback ?? 'Não encontrei este item na tela agora. Siga para o próximo passo ou volte depois.'}
            </Text>
          )}
          {step.body}
        </div>

        <Group justify="space-between" mt="md" wrap="nowrap">
          <Button size="compact-sm" variant="subtle" color="gray" leftSection={<IconChevronLeft size={14} />} onClick={() => go(index - 1)} disabled={index === 0}>
            Voltar
          </Button>
          {last ? (
            <Button size="compact-sm" leftSection={<IconCheck size={14} />} onClick={stop}>
              Concluir
            </Button>
          ) : (
            <Button size="compact-sm" rightSection={<IconChevronRight size={14} />} onClick={() => go(index + 1)}>
              {index === 0 ? 'Começar' : 'Próximo'}
            </Button>
          )}
        </Group>
        <Text size="10px" c="dimmed" ta="center" mt={6}>
          ← → para navegar · Esc para sair
        </Text>
      </Paper>
    </div>
  )
}
