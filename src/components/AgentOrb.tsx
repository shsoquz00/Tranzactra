'use client'

import { useEffect, useRef } from 'react'

export type OrbState = 'idle' | 'thinking' | 'ready' | 'error'

const PALETTE: Record<OrbState, { main: string; soft: string; glow: string }> = {
  idle: { main: '14,165,233', soft: '148,163,184', glow: '56,189,248' },
  thinking: { main: '99,102,241', soft: '56,189,248', glow: '129,140,248' },
  ready: { main: '22,163,74', soft: '74,222,128', glow: '34,197,94' },
  error: { main: '217,119,6', soft: '251,191,36', glow: '245,158,11' },
}

interface Node {
  x: number
  y: number
  z: number
}
interface Packet {
  edge: number
  t: number
  speed: number
}

const NODE_COUNT = 150
const NEIGHBOURS = 3
const RING_RADII = [1.35, 1.6, 1.85] as const
const RING_TILTS = [0.5, -0.9, 1.3] as const
const RING_POINTS = 96

/** Fibonacci sphere with a small deterministic wobble, so the shape reads as organic rather than a perfect globe. */
function buildNodes(): Node[] {
  const golden = Math.PI * (3 - Math.sqrt(5))
  return Array.from({ length: NODE_COUNT }, (_, i) => {
    const y = 1 - (i / (NODE_COUNT - 1)) * 2
    const r = Math.sqrt(1 - y * y)
    const a = i * golden
    const wobble = 1 + 0.07 * Math.sin(i * 12.9898)
    return { x: Math.cos(a) * r * wobble, y: y * wobble, z: Math.sin(a) * r * wobble }
  })
}

function buildEdges(nodes: Node[]): Array<[number, number]> {
  const seen = new Set<string>()
  const edges: Array<[number, number]> = []
  nodes.forEach((n, i) => {
    const nearest = nodes
      .map((m, j) => ({ j, d: (n.x - m.x) ** 2 + (n.y - m.y) ** 2 + (n.z - m.z) ** 2 }))
      .filter((o) => o.j !== i)
      .sort((a, b) => a.d - b.d)
      .slice(0, NEIGHBOURS)
    for (const { j } of nearest) {
      const key = i < j ? `${i}-${j}` : `${j}-${i}`
      if (!seen.has(key)) {
        seen.add(key)
        edges.push([i, j])
      }
    }
  })
  return edges
}

/**
 * A neural core drawn on a 2D canvas with real 3D projection: a node sphere with synaptic links, orbital rings and a
 * glowing core. It follows the cursor with depth parallax, pulses fast while the agent is thinking and glows green
 * when a transaction preview is ready. It pauses when the tab is hidden and draws one still frame for reduced motion.
 */
export function AgentOrb({ state }: { state: OrbState }) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stateRef = useRef<{ value: OrbState; since: number }>({ value: state, since: 0 })
  const redrawRef = useRef<(() => void) | undefined>(undefined)

  useEffect(() => {
    stateRef.current = { value: state, since: performance.now() }
    redrawRef.current?.()
  }, [state])

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!wrap || !canvas || !ctx) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const nodes = buildNodes()
    const edges = buildEdges(nodes)
    const s = {
      w: 0,
      h: 0,
      dpr: 1,
      time: 0,
      last: 0,
      frame: 0,
      yaw: 0,
      pitch: 0.25,
      px: 0,
      py: 0,
      tx: 0,
      ty: 0,
      speed: 1,
      pulse: 0,
      packets: [] as Packet[],
    }

    const resize = () => {
      const rect = wrap.getBoundingClientRect()
      s.dpr = Math.min(window.devicePixelRatio || 1, 2)
      s.w = Math.max(1, Math.floor(rect.width))
      s.h = Math.max(1, Math.floor(rect.height))
      canvas.width = Math.floor(s.w * s.dpr)
      canvas.height = Math.floor(s.h * s.dpr)
      canvas.style.width = `${s.w}px`
      canvas.style.height = `${s.h}px`
      ctx.setTransform(s.dpr, 0, 0, s.dpr, 0, 0)
    }

    const onPointer = (e: PointerEvent) => {
      const rect = wrap.getBoundingClientRect()
      s.tx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width - 0.5) * 2))
      s.ty = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height - 0.5) * 2))
    }

    // Rotate by yaw then pitch, then perspective-project. Returns screen x, y, scale and depth (-1 far .. 1 near).
    const project = (x: number, y: number, z: number, cx: number, cy: number, radius: number, parallax: number) => {
      const yaw = s.yaw + s.px * 0.5
      const cosY = Math.cos(yaw)
      const sinY = Math.sin(yaw)
      const x1 = x * cosY + z * sinY
      const z1 = -x * sinY + z * cosY
      const cosP = Math.cos(s.pitch)
      const sinP = Math.sin(s.pitch)
      const y2 = y * cosP - z1 * sinP
      const z2 = y * sinP + z1 * cosP
      const cam = 4.2
      const scale = cam / (cam - z2)
      return { sx: cx + x1 * scale * radius + s.px * parallax * z2, sy: cy + y2 * scale * radius + s.py * parallax * z2, scale, depth: z2 }
    }

    const draw = () => {
      const { value, since } = stateRef.current
      const pal = PALETTE[value]
      const radius = Math.min(s.w, s.h) * 0.27
      const cx = s.w / 2 + s.px * 18
      const cy = s.h / 2 + s.py * 12 + (reduced ? 0 : Math.sin(s.time * 0.9) * 6)
      ctx.clearRect(0, 0, s.w, s.h)

      // Soft halo behind everything
      const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * 2.6)
      halo.addColorStop(0, `rgba(${pal.glow},${value === 'thinking' ? 0.2 + 0.08 * Math.sin(s.time * 9) : 0.14})`)
      halo.addColorStop(1, `rgba(${pal.glow},0)`)
      ctx.fillStyle = halo
      ctx.fillRect(0, 0, s.w, s.h)

      // Links
      const proj = nodes.map((n) => project(n.x, n.y, n.z, cx, cy, radius, 14))
      ctx.lineWidth = 1
      for (const [a, b] of edges) {
        const p = proj[a]
        const q = proj[b]
        const depth = (p.depth + q.depth) / 2
        const alpha = 0.1 + 0.28 * ((depth + 1) / 2)
        ctx.strokeStyle = `rgba(${pal.main},${alpha})`
        ctx.beginPath()
        ctx.moveTo(p.sx, p.sy)
        ctx.lineTo(q.sx, q.sy)
        ctx.stroke()
      }

      // Synaptic pulses travelling along the links
      for (const pk of s.packets) {
        const [a, b] = edges[pk.edge]
        const p = proj[a]
        const q = proj[b]
        const x = p.sx + (q.sx - p.sx) * pk.t
        const y = p.sy + (q.sy - p.sy) * pk.t
        const g = ctx.createRadialGradient(x, y, 0, x, y, 9)
        g.addColorStop(0, `rgba(${pal.glow},0.95)`)
        g.addColorStop(1, `rgba(${pal.glow},0)`)
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(x, y, 9, 0, Math.PI * 2)
        ctx.fill()
      }

      // Nodes, far to near
      const order = proj.map((p, i) => ({ p, i })).sort((u, v) => u.p.depth - v.p.depth)
      for (const { p, i } of order) {
        const near = (p.depth + 1) / 2
        const r = (1.2 + 2.2 * near) * (i % 11 === 0 ? 1.7 : 1)
        ctx.fillStyle = i % 11 === 0 ? `rgba(${pal.glow},${0.55 + 0.4 * near})` : `rgba(${pal.main},${0.35 + 0.5 * near})`
        ctx.beginPath()
        ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2)
        ctx.fill()
      }

      // Core
      const core = radius * (0.34 + 0.05 * Math.sin(s.time * (value === 'thinking' ? 9 : 1.6)) + s.pulse * 0.12)
      const cg = ctx.createRadialGradient(cx, cy, 0, cx, cy, core * 2.4)
      cg.addColorStop(0, `rgba(255,255,255,0.95)`)
      cg.addColorStop(0.25, `rgba(${pal.glow},0.75)`)
      cg.addColorStop(1, `rgba(${pal.glow},0)`)
      ctx.fillStyle = cg
      ctx.beginPath()
      ctx.arc(cx, cy, core * 2.4, 0, Math.PI * 2)
      ctx.fill()

      // Orbital rings with a bead on each
      RING_RADII.forEach((rr, k) => {
        const tilt = RING_TILTS[k]
        ctx.beginPath()
        for (let i = 0; i <= RING_POINTS; i++) {
          const a = (i / RING_POINTS) * Math.PI * 2
          const x = Math.cos(a) * rr
          const y0 = Math.sin(a) * rr
          const p = project(x, y0 * Math.cos(tilt), y0 * Math.sin(tilt), cx, cy, radius, 26 + k * 10)
          if (i === 0) ctx.moveTo(p.sx, p.sy)
          else ctx.lineTo(p.sx, p.sy)
        }
        ctx.strokeStyle = `rgba(${k % 2 === 0 ? pal.soft : pal.main},${0.32 - k * 0.05})`
        ctx.lineWidth = 1.2
        ctx.stroke()
        const ba = s.time * (0.7 + k * 0.35) * (k % 2 === 0 ? 1 : -1) * (value === 'thinking' ? 2.6 : 1) + k * 2
        const bx = Math.cos(ba) * rr
        const by = Math.sin(ba) * rr
        const bead = project(bx, by * Math.cos(tilt), by * Math.sin(tilt), cx, cy, radius, 26 + k * 10)
        ctx.fillStyle = `rgba(${pal.glow},0.95)`
        ctx.beginPath()
        ctx.arc(bead.sx, bead.sy, 3.4 * bead.scale, 0, Math.PI * 2)
        ctx.fill()
      })

      // Verification ripple when a preview becomes ready
      const age = (performance.now() - since) / 1000
      if (value === 'ready' && age < 1.4 && !reduced) {
        ctx.strokeStyle = `rgba(${pal.glow},${0.7 * (1 - age / 1.4)})`
        ctx.lineWidth = 2.5
        ctx.beginPath()
        ctx.arc(cx, cy, radius * (1.05 + age * 1.2), 0, Math.PI * 2)
        ctx.stroke()
      }
    }

    const step = (now: number) => {
      const dt = Math.min(0.05, (now - s.last) / 1000 || 0.016)
      s.last = now
      const { value } = stateRef.current
      s.time += dt
      s.px += (s.tx - s.px) * Math.min(1, dt * 4)
      s.py += (s.ty - s.py) * Math.min(1, dt * 4)
      const targetSpeed = value === 'thinking' ? 3.4 : value === 'ready' ? 0.5 : 1
      s.speed += (targetSpeed - s.speed) * Math.min(1, dt * 3)
      s.yaw += dt * 0.28 * s.speed
      s.pitch = 0.25 + s.py * 0.35
      s.pulse = value === 'thinking' ? 0.5 + 0.5 * Math.sin(s.time * 9) : Math.max(0, s.pulse - dt * 2)

      const spawn = value === 'thinking' ? 0.55 : value === 'ready' ? 0.12 : 0.05
      if (s.packets.length < 26 && Math.random() < spawn) s.packets.push({ edge: Math.floor(Math.random() * edges.length), t: 0, speed: 0.6 + Math.random() * 1.2 })
      for (const pk of s.packets) pk.t += dt * pk.speed * (value === 'thinking' ? 2.4 : 1)
      s.packets = s.packets.filter((pk) => pk.t < 1)

      draw()
      s.frame = requestAnimationFrame(step)
    }

    resize()
    const observer = new ResizeObserver(() => {
      resize()
      draw()
    })
    observer.observe(wrap)
    redrawRef.current = () => {
      if (reduced) draw()
    }

    const start = () => {
      s.last = performance.now()
      s.frame = requestAnimationFrame(step)
    }
    const onVisibility = () => {
      if (document.hidden) cancelAnimationFrame(s.frame)
      else if (!reduced) start()
    }

    if (reduced) draw()
    else {
      window.addEventListener('pointermove', onPointer, { passive: true })
      document.addEventListener('visibilitychange', onVisibility)
      start()
    }
    return () => {
      cancelAnimationFrame(s.frame)
      observer.disconnect()
      window.removeEventListener('pointermove', onPointer)
      document.removeEventListener('visibilitychange', onVisibility)
      redrawRef.current = undefined
    }
  }, [])

  return (
    <div ref={wrapRef} className="relative h-72 w-full sm:h-80" role="img" aria-label={`AI agent core, ${state === 'thinking' ? 'reading your request' : state === 'ready' ? 'transaction preview ready' : state === 'error' ? 'needs attention' : 'idle'}`}>
      <canvas ref={canvasRef} className="absolute inset-0" aria-hidden />
    </div>
  )
}
