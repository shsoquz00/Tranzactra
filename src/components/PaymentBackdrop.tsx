'use client'

import { useEffect, useRef } from 'react'

interface Recipient {
  x: number
  y: number
  z: number
  /** 0..1 pulse that lights up when a payment packet arrives */
  pulse: number
}
interface Packet {
  to: number
  t: number
  speed: number
}
interface Mote {
  x: number
  y: number
  vy: number
  r: number
  silver: boolean
}

/**
 * Light-theme background for the payment page: one hub node fanning payments out to a rotating shell
 * of recipient nodes, with packets travelling hub to recipient and soft particles drifting upward.
 * Pure canvas in sky blue, cyan and silver. Pauses when the tab is hidden; one still frame for reduced motion.
 */
export function PaymentBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const s = {
      w: 0,
      h: 0,
      t: 0,
      frame: 0,
      last: 0,
      px: 0,
      py: 0,
      tx: 0,
      ty: 0,
      nodes: [] as Recipient[],
      packets: [] as Packet[],
      motes: [] as Mote[],
    }

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      s.w = window.innerWidth
      s.h = window.innerHeight
      canvas.width = Math.floor(s.w * dpr)
      canvas.height = Math.floor(s.h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      // Fibonacci sphere: evenly spread recipient nodes on a shell around the hub.
      const count = s.w < 700 ? 22 : 34
      s.nodes = Array.from({ length: count }, (_, i) => {
        const y = 1 - (i / (count - 1)) * 2
        const radius = Math.sqrt(1 - y * y)
        const theta = i * Math.PI * (3 - Math.sqrt(5))
        return { x: Math.cos(theta) * radius, y, z: Math.sin(theta) * radius, pulse: 0 }
      })
      s.packets = []
      s.motes = Array.from({ length: s.w < 700 ? 18 : 34 }, (_, i) => ({
        x: Math.random() * s.w,
        y: Math.random() * s.h,
        vy: 8 + Math.random() * 16,
        r: 1 + Math.random() * 1.8,
        silver: i % 3 === 0,
      }))
    }

    const draw = (dt: number) => {
      ctx.clearRect(0, 0, s.w, s.h)
      s.px += (s.tx - s.px) * 0.05
      s.py += (s.ty - s.py) * 0.05
      s.t += dt

      const wide = s.w >= 1024
      const cx = s.w * (wide ? 0.74 : 0.5)
      const cy = s.h * 0.48
      const R = Math.min(s.w, s.h) * (wide ? 0.34 : 0.3)
      const yaw = s.t * 0.14 + s.px * 0.35
      const pitch = 0.42 + s.py * 0.2
      const cosY = Math.cos(yaw)
      const sinY = Math.sin(yaw)
      const cosP = Math.cos(pitch)
      const sinP = Math.sin(pitch)

      // soft halo behind the hub
      const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.5)
      halo.addColorStop(0, 'rgba(14,165,233,0.16)')
      halo.addColorStop(1, 'rgba(14,165,233,0)')
      ctx.fillStyle = halo
      ctx.fillRect(0, 0, s.w, s.h)

      // drifting particles
      for (const m of s.motes) {
        m.y -= m.vy * dt
        if (m.y < -10) {
          m.y = s.h + 10
          m.x = Math.random() * s.w
        }
        ctx.beginPath()
        ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2)
        ctx.fillStyle = m.silver ? 'rgba(148,163,184,0.5)' : 'rgba(56,189,248,0.45)'
        ctx.fill()
      }

      // project the recipient shell
      const pts = s.nodes.map((n) => {
        const x1 = n.x * cosY + n.z * sinY
        const z1 = -n.x * sinY + n.z * cosY
        const y2 = n.y * cosP - z1 * sinP
        const z2 = n.y * sinP + z1 * cosP
        const scale = 3 / (3 - z2)
        return { sx: cx + x1 * scale * R, sy: cy + y2 * scale * R, z: z2, scale }
      })

      // links from the hub, drawn first so nodes sit on top
      for (const p of pts) {
        const depth = (p.z + 1) / 2
        ctx.beginPath()
        ctx.moveTo(cx, cy)
        ctx.lineTo(p.sx, p.sy)
        ctx.strokeStyle = `rgba(14,165,233,${0.06 + depth * 0.16})`
        ctx.lineWidth = 1
        ctx.stroke()
      }

      // orbit ring around the hub
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(-0.35)
      ctx.beginPath()
      ctx.ellipse(0, 0, R * 0.42, R * 0.42 * Math.abs(Math.cos(pitch + 0.5)), 0, 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(148,163,184,0.45)'
      ctx.setLineDash([4, 6])
      ctx.stroke()
      ctx.restore()

      // packets travelling hub to recipient
      if (!reduceMotion && s.packets.length < 16 && Math.random() < 0.12) {
        s.packets.push({ to: Math.floor(Math.random() * s.nodes.length), t: 0, speed: 0.35 + Math.random() * 0.4 })
      }
      s.packets = s.packets.filter((pk) => {
        pk.t += pk.speed * dt
        const target = pts[pk.to]
        if (pk.t >= 1) {
          s.nodes[pk.to].pulse = 1
          return false
        }
        const x = cx + (target.sx - cx) * pk.t
        const y = cy + (target.sy - cy) * pk.t
        const trail = Math.max(0, pk.t - 0.12)
        ctx.beginPath()
        ctx.moveTo(cx + (target.sx - cx) * trail, cy + (target.sy - cy) * trail)
        ctx.lineTo(x, y)
        ctx.strokeStyle = 'rgba(14,165,233,0.55)'
        ctx.lineWidth = 1.5
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(x, y, 2.6, 0, Math.PI * 2)
        ctx.fillStyle = '#0ea5e9'
        ctx.shadowColor = 'rgba(14,165,233,0.8)'
        ctx.shadowBlur = 8
        ctx.fill()
        ctx.shadowBlur = 0
        return true
      })

      // recipient nodes, far to near
      const order = pts.map((_, i) => i).sort((a, b) => pts[a].z - pts[b].z)
      for (const i of order) {
        const p = pts[i]
        const n = s.nodes[i]
        n.pulse = Math.max(0, n.pulse - dt * 1.4)
        const depth = (p.z + 1) / 2
        const r = (2.6 + depth * 3) * p.scale
        if (n.pulse > 0) {
          ctx.beginPath()
          ctx.arc(p.sx, p.sy, r + (1 - n.pulse) * 14, 0, Math.PI * 2)
          ctx.strokeStyle = `rgba(14,165,233,${n.pulse * 0.5})`
          ctx.stroke()
        }
        ctx.beginPath()
        ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(255,255,255,${0.6 + depth * 0.35})`
        ctx.strokeStyle = depth > 0.55 ? 'rgba(14,165,233,0.8)' : 'rgba(148,163,184,0.7)'
        ctx.lineWidth = 1.2
        ctx.fill()
        ctx.stroke()
      }

      // the hub
      ctx.beginPath()
      ctx.arc(cx, cy, 15, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(255,255,255,0.92)'
      ctx.strokeStyle = '#0ea5e9'
      ctx.lineWidth = 2
      ctx.shadowColor = 'rgba(14,165,233,0.55)'
      ctx.shadowBlur = 18
      ctx.fill()
      ctx.stroke()
      ctx.shadowBlur = 0
      ctx.beginPath()
      ctx.arc(cx, cy, 5.5, 0, Math.PI * 2)
      ctx.fillStyle = '#38bdf8'
      ctx.fill()
    }

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - s.last) / 1000)
      s.last = now
      draw(dt)
      s.frame = requestAnimationFrame(loop)
    }
    const start = () => {
      s.last = performance.now()
      s.frame = requestAnimationFrame(loop)
    }

    const onPointer = (e: PointerEvent) => {
      s.tx = (e.clientX / window.innerWidth - 0.5) * 2
      s.ty = (e.clientY / window.innerHeight - 0.5) * 2
    }
    const onResize = () => {
      resize()
      if (reduceMotion) draw(0)
    }
    const onVisibility = () => (document.hidden ? cancelAnimationFrame(s.frame) : start())

    resize()
    if (reduceMotion) {
      draw(0)
    } else {
      start()
      window.addEventListener('pointermove', onPointer, { passive: true })
      document.addEventListener('visibilitychange', onVisibility)
    }
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(s.frame)
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0"
      style={{
        background:
          'radial-gradient(60rem 36rem at 90% -8%, rgba(14,165,233,0.10), transparent 60%), radial-gradient(50rem 34rem at 0% 110%, rgba(148,163,184,0.16), transparent 60%)',
      }}
      aria-hidden
    >
      <canvas ref={canvasRef} className="h-full w-full opacity-80" />
    </div>
  )
}
