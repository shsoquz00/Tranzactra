'use client'

import { useEffect, useRef } from 'react'

type Vec = [number, number, number]

const PHI = (1 + Math.sqrt(5)) / 2
const norm = (v: Vec): Vec => {
  const l = Math.hypot(v[0], v[1], v[2])
  return [v[0] / l, v[1] / l, v[2] / l]
}

// Icosahedron: 12 vertices, 30 edges (pairs at distance 2 before normalising), 20 triangular faces.
const RAW_ICO: Vec[] = [
  [0, 1, PHI], [0, -1, PHI], [0, 1, -PHI], [0, -1, -PHI],
  [1, PHI, 0], [-1, PHI, 0], [1, -PHI, 0], [-1, -PHI, 0],
  [PHI, 0, 1], [-PHI, 0, 1], [PHI, 0, -1], [-PHI, 0, -1],
]
const adjacent = (a: Vec, b: Vec) => Math.abs(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) - 2) < 1e-6
const ICO = RAW_ICO.map(norm)
const ICO_EDGES: Array<[number, number]> = []
const ICO_FACES: Array<[number, number, number]> = []
for (let i = 0; i < RAW_ICO.length; i++) {
  for (let j = i + 1; j < RAW_ICO.length; j++) {
    if (!adjacent(RAW_ICO[i], RAW_ICO[j])) continue
    ICO_EDGES.push([i, j])
    for (let k = j + 1; k < RAW_ICO.length; k++) {
      if (adjacent(RAW_ICO[i], RAW_ICO[k]) && adjacent(RAW_ICO[j], RAW_ICO[k])) ICO_FACES.push([i, j, k])
    }
  }
}

// Octahedron "core" nested inside the shield.
const OCT: Vec[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
const OCT_EDGES: Array<[number, number]> = []
for (let i = 0; i < OCT.length; i++) for (let j = i + 1; j < OCT.length; j++) if (i >> 1 !== j >> 1) OCT_EDGES.push([i, j])

const ring = (tilt: number, n = 72): Vec[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2
    return [Math.cos(a), Math.sin(a) * Math.cos(tilt), Math.sin(a) * Math.sin(tilt)] as Vec
  })

interface Particle {
  x: number
  y: number
  z: number
  speed: number
  phase: number
}

/**
 * Light-theme background for the Arc Vault: a slowly rotating crystalline shield (icosahedron) wrapped around
 * a geometric vault core, with two "lock" rings and soft particles rising like yield. Sky blue, cyan and silver
 * only. Pure canvas; pauses when the tab is hidden and draws a single still frame for reduced motion.
 */
export function VaultBackdrop() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const s = { w: 0, h: 0, dpr: 1, t: 0, last: 0, frame: 0, px: 0, py: 0, ex: 0, ey: 0, particles: [] as Particle[] }

    const spawn = (fresh: boolean): Particle => ({
      x: (Math.random() - 0.5) * 2.4,
      y: fresh ? (Math.random() - 0.5) * 3 : 1.6,
      z: (Math.random() - 0.5) * 2.4,
      speed: 0.12 + Math.random() * 0.22,
      phase: Math.random() * Math.PI * 2,
    })

    const resize = () => {
      s.dpr = Math.min(window.devicePixelRatio || 1, 2)
      s.w = window.innerWidth
      s.h = window.innerHeight
      canvas.width = Math.floor(s.w * s.dpr)
      canvas.height = Math.floor(s.h * s.dpr)
      ctx.setTransform(s.dpr, 0, 0, s.dpr, 0, 0)
      const count = s.w < 640 ? 22 : 40
      s.particles = Array.from({ length: count }, () => spawn(true))
    }

    const rotate = ([x, y, z]: Vec, yaw: number, pitch: number, roll: number): Vec => {
      const x1 = x * Math.cos(yaw) + z * Math.sin(yaw)
      const z1 = -x * Math.sin(yaw) + z * Math.cos(yaw)
      const y2 = y * Math.cos(pitch) - z1 * Math.sin(pitch)
      const z2 = y * Math.sin(pitch) + z1 * Math.cos(pitch)
      return [x1 * Math.cos(roll) - y2 * Math.sin(roll), x1 * Math.sin(roll) + y2 * Math.cos(roll), z2]
    }

    const draw = () => {
      const { w, h } = s
      ctx.clearRect(0, 0, w, h)
      const wide = w >= 1024
      const cx = w * (wide ? 0.74 : 0.5)
      const cy = h * (wide ? 0.5 : 0.42)
      const R = Math.min(w, h) * (wide ? 0.3 : 0.34)
      const cam = 3.4
      const yaw = s.t * 0.16 + s.ex * 0.5
      const pitch = 0.42 + Math.sin(s.t * 0.25) * 0.08 + s.ey * 0.35
      const roll = Math.sin(s.t * 0.17) * 0.06

      const project = (v: Vec, scale = 1) => {
        const [x, y, z] = rotate([v[0] * scale, v[1] * scale, v[2] * scale], yaw, pitch, roll)
        const f = cam / (cam - z)
        return { x: cx + x * R * f, y: cy - y * R * f, z, f }
      }

      // Soft aura behind the core
      const aura = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.9)
      aura.addColorStop(0, 'rgba(14,165,233,0.16)')
      aura.addColorStop(0.55, 'rgba(34,211,238,0.07)')
      aura.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = aura
      ctx.fillRect(0, 0, w, h)

      // Lock rings (silver) behind and in front of the shield
      for (const [tilt, speed, r] of [[0.0, 1, 1.55], [Math.PI / 2.6, -0.7, 1.35]] as const) {
        const pts = ring(tilt).map((p) => project(p, r))
        ctx.lineWidth = 1
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i]
          const b = pts[(i + 1) % pts.length]
          const depth = (a.z + b.z) / 2
          ctx.strokeStyle = `rgba(148,163,184,${0.18 + 0.3 * ((depth + 1.6) / 3.2)})`
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.stroke()
        }
        // a small sky-blue bead orbiting each ring
        const ang = s.t * 0.5 * speed
        const bead = project([Math.cos(ang), Math.sin(ang) * Math.cos(tilt), Math.sin(ang) * Math.sin(tilt)], r)
        ctx.fillStyle = 'rgba(14,165,233,0.9)'
        ctx.shadowColor = 'rgba(14,165,233,0.7)'
        ctx.shadowBlur = 10
        ctx.beginPath()
        ctx.arc(bead.x, bead.y, 3 * bead.f, 0, Math.PI * 2)
        ctx.fill()
        ctx.shadowBlur = 0
      }

      // Shield facets, back to front, shaded by how much they face the viewer
      const ico = ICO.map((v) => project(v))
      const faces = ICO_FACES.map((f) => ({ f, z: (ico[f[0]].z + ico[f[1]].z + ico[f[2]].z) / 3 })).sort((a, b) => a.z - b.z)
      for (const { f, z } of faces) {
        const k = (z + 1) / 2
        ctx.fillStyle = `rgba(${k > 0.6 ? '34,211,238' : '14,165,233'},${0.03 + 0.1 * k})`
        ctx.beginPath()
        ctx.moveTo(ico[f[0]].x, ico[f[0]].y)
        ctx.lineTo(ico[f[1]].x, ico[f[1]].y)
        ctx.lineTo(ico[f[2]].x, ico[f[2]].y)
        ctx.closePath()
        ctx.fill()
      }
      ctx.lineWidth = 1.2
      for (const [a, b] of ICO_EDGES) {
        const depth = (ico[a].z + ico[b].z) / 2
        ctx.strokeStyle = `rgba(14,165,233,${0.16 + 0.5 * ((depth + 1) / 2)})`
        ctx.beginPath()
        ctx.moveTo(ico[a].x, ico[a].y)
        ctx.lineTo(ico[b].x, ico[b].y)
        ctx.stroke()
      }
      for (const p of ico) {
        ctx.fillStyle = `rgba(255,255,255,${0.7 + 0.3 * ((p.z + 1) / 2)})`
        ctx.strokeStyle = 'rgba(14,165,233,0.85)'
        ctx.beginPath()
        ctx.arc(p.x, p.y, 3 * p.f, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }

      // Vault core: counter-rotating octahedron, translucent cyan
      const coreYaw = -s.t * 0.4
      const core = OCT.map((v) => {
        const [x, y, z] = rotate([v[0] * 0.5, v[1] * 0.5, v[2] * 0.5], yaw + coreYaw, pitch, roll)
        const f = cam / (cam - z)
        return { x: cx + x * R * f, y: cy - y * R * f, z }
      })
      ctx.lineWidth = 1.4
      for (const [a, b] of OCT_EDGES) {
        ctx.strokeStyle = 'rgba(34,211,238,0.85)'
        ctx.beginPath()
        ctx.moveTo(core[a].x, core[a].y)
        ctx.lineTo(core[b].x, core[b].y)
        ctx.stroke()
      }
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.42)
      glow.addColorStop(0, 'rgba(34,211,238,0.35)')
      glow.addColorStop(1, 'rgba(34,211,238,0)')
      ctx.fillStyle = glow
      ctx.beginPath()
      ctx.arc(cx, cy, R * 0.42, 0, Math.PI * 2)
      ctx.fill()

      // Yield particles drifting upward around the shield
      for (const p of s.particles) {
        const q = project([p.x + Math.sin(s.t * 0.6 + p.phase) * 0.08, p.y, p.z])
        const fade = Math.max(0, Math.min(1, 1 - Math.abs(p.y) / 1.7))
        ctx.fillStyle = `rgba(14,165,233,${0.55 * fade})`
        ctx.beginPath()
        ctx.arc(q.x, q.y, 1.8 * q.f, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = `rgba(148,163,184,${0.3 * fade})`
        ctx.beginPath()
        ctx.moveTo(q.x, q.y)
        ctx.lineTo(q.x, q.y + 10 * q.f)
        ctx.stroke()
      }
    }

    const step = (dt: number) => {
      s.t += dt
      s.ex += (s.px - s.ex) * Math.min(1, dt * 3)
      s.ey += (s.py - s.ey) * Math.min(1, dt * 3)
      for (let i = 0; i < s.particles.length; i++) {
        const p = s.particles[i]
        p.y += p.speed * dt
        if (p.y > 1.7) s.particles[i] = spawn(false)
      }
    }

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - s.last) / 1000)
      s.last = now
      step(dt)
      draw()
      s.frame = requestAnimationFrame(loop)
    }
    const start = () => {
      s.last = performance.now()
      s.frame = requestAnimationFrame(loop)
    }
    const onPointer = (e: PointerEvent) => {
      s.px = (e.clientX / window.innerWidth - 0.5) * 2
      s.py = (e.clientY / window.innerHeight - 0.5) * 2
    }
    const onVisibility = () => (document.hidden ? cancelAnimationFrame(s.frame) : start())

    resize()
    window.addEventListener('resize', resize)
    if (reduceMotion) {
      s.t = 2
      draw()
    } else {
      window.addEventListener('pointermove', onPointer)
      document.addEventListener('visibilitychange', onVisibility)
      start()
    }
    return () => {
      cancelAnimationFrame(s.frame)
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', onPointer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0"
      style={{
        background:
          'radial-gradient(60rem 36rem at 90% -8%, rgba(14,165,233,0.10), transparent 60%), radial-gradient(52rem 34rem at 2% 108%, rgba(148,163,184,0.16), transparent 60%)',
      }}
      aria-hidden
    >
      <canvas ref={ref} className="h-full w-full opacity-70 sm:opacity-90" />
    </div>
  )
}
