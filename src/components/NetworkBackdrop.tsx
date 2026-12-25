'use client'

import { useEffect, useRef } from 'react'

interface GraphNode {
  x: number
  y: number
  /** Depth 0 (far) to 1 (near): drives size, speed, opacity and pointer parallax. */
  z: number
  vx: number
  vy: number
  vz: number
  r: number
  hub: boolean
}

interface Packet {
  from: number
  to: number
  t: number
  speed: number
}

const SKY = '14, 165, 233'
const SILVER = '148, 163, 184'
const LINK_DISTANCE = 190
const HUBS = 6

/**
 * Light-theme background: drifting network nodes with depth, soft links between neighbours, and small
 * sky-blue packets travelling along those links like cross-chain transfers. Pure canvas, no dependencies.
 * Pauses while the tab is hidden and renders a single still frame when reduced motion is requested.
 */
export function NetworkBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const scene = { width: 0, height: 0, nodes: [] as GraphNode[], packets: [] as Packet[] }
    const clock = { last: 0, frame: 0 }
    const pointer = { x: 0, y: 0, tx: 0, ty: 0 }

    const project = (n: GraphNode) => {
      const scale = 0.55 + n.z * 0.9
      return { x: n.x + pointer.x * (n.z - 0.5) * 60, y: n.y + pointer.y * (n.z - 0.5) * 60, scale }
    }

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      scene.width = window.innerWidth
      scene.height = window.innerHeight
      canvas.width = Math.floor(scene.width * dpr)
      canvas.height = Math.floor(scene.height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const count = Math.max(18, Math.min(44, Math.round((scene.width * scene.height) / 30000)))
      scene.nodes = Array.from({ length: count }, (_, i) => ({
        x: Math.random() * scene.width,
        y: Math.random() * scene.height,
        z: Math.random(),
        vx: (Math.random() - 0.5) * 14,
        vy: (Math.random() - 0.5) * 14,
        vz: (Math.random() - 0.5) * 0.04,
        r: i < HUBS ? 5.5 : 2 + Math.random() * 2,
        hub: i < HUBS,
      }))
      scene.packets = []
    }

    const neighbours = (index: number): number[] => {
      const a = project(scene.nodes[index])
      const found: number[] = []
      for (let j = 0; j < scene.nodes.length; j++) {
        if (j === index) continue
        const b = project(scene.nodes[j])
        if (Math.hypot(a.x - b.x, a.y - b.y) < LINK_DISTANCE) found.push(j)
      }
      return found
    }

    const spawnPacket = () => {
      const from = Math.floor(Math.random() * scene.nodes.length)
      const options = neighbours(from)
      if (options.length === 0) return
      scene.packets.push({ from, to: options[Math.floor(Math.random() * options.length)], t: 0, speed: 0.25 + Math.random() * 0.35 })
    }

    const draw = (dt: number) => {
      ctx.clearRect(0, 0, scene.width, scene.height)
      pointer.x += (pointer.tx - pointer.x) * 0.05
      pointer.y += (pointer.ty - pointer.y) * 0.05

      for (const n of scene.nodes) {
        const speed = 0.4 + n.z
        n.x += n.vx * dt * speed
        n.y += n.vy * dt * speed
        n.z += n.vz * dt
        if (n.z < 0 || n.z > 1) {
          n.vz *= -1
          n.z = Math.min(1, Math.max(0, n.z))
        }
        if (n.x < -40) n.x = scene.width + 40
        if (n.x > scene.width + 40) n.x = -40
        if (n.y < -40) n.y = scene.height + 40
        if (n.y > scene.height + 40) n.y = -40
      }

      const projected = scene.nodes.map(project)

      // Links
      for (let i = 0; i < scene.nodes.length; i++) {
        for (let j = i + 1; j < scene.nodes.length; j++) {
          const a = projected[i]
          const b = projected[j]
          const d = Math.hypot(a.x - b.x, a.y - b.y)
          if (d > LINK_DISTANCE) continue
          const depth = (scene.nodes[i].z + scene.nodes[j].z) / 2
          const strength = (1 - d / LINK_DISTANCE) * (0.25 + depth * 0.5)
          const bridge = scene.nodes[i].hub || scene.nodes[j].hub
          ctx.strokeStyle = `rgba(${bridge ? SKY : SILVER}, ${(bridge ? strength * 0.9 : strength * 0.7).toFixed(3)})`
          ctx.lineWidth = bridge ? 1.1 : 0.8
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.stroke()
        }
      }

      // Packets travelling along links
      if (!reduceMotion && scene.packets.length < 14 && Math.random() < 0.08) spawnPacket()
      scene.packets = scene.packets.filter((p) => {
        p.t += p.speed * dt
        if (p.t >= 1) return false
        const a = projected[p.from]
        const b = projected[p.to]
        if (Math.hypot(a.x - b.x, a.y - b.y) > LINK_DISTANCE * 1.1) return false
        const x = a.x + (b.x - a.x) * p.t
        const y = a.y + (b.y - a.y) * p.t
        const tx = a.x + (b.x - a.x) * Math.max(0, p.t - 0.16)
        const ty = a.y + (b.y - a.y) * Math.max(0, p.t - 0.16)
        const grad = ctx.createLinearGradient(tx, ty, x, y)
        grad.addColorStop(0, `rgba(${SKY}, 0)`)
        grad.addColorStop(1, `rgba(${SKY}, 0.85)`)
        ctx.strokeStyle = grad
        ctx.lineWidth = 1.6
        ctx.beginPath()
        ctx.moveTo(tx, ty)
        ctx.lineTo(x, y)
        ctx.stroke()
        ctx.fillStyle = `rgba(${SKY}, 0.95)`
        ctx.beginPath()
        ctx.arc(x, y, 2, 0, Math.PI * 2)
        ctx.fill()
        return true
      })

      // Nodes, far to near
      const order = scene.nodes.map((_, i) => i).sort((i, j) => scene.nodes[i].z - scene.nodes[j].z)
      for (const i of order) {
        const n = scene.nodes[i]
        const { x, y, scale } = projected[i]
        const radius = n.r * scale
        const alpha = 0.35 + n.z * 0.6
        if (n.hub) {
          ctx.fillStyle = `rgba(${SKY}, ${(alpha * 0.12).toFixed(3)})`
          ctx.beginPath()
          ctx.arc(x, y, radius * 2.6, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(1, alpha + 0.2).toFixed(3)})`
        ctx.strokeStyle = `rgba(${n.hub ? SKY : SILVER}, ${alpha.toFixed(3)})`
        ctx.lineWidth = n.hub ? 1.8 : 1.2
        ctx.beginPath()
        ctx.arc(x, y, radius, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
        if (n.hub) {
          ctx.fillStyle = `rgba(${SKY}, ${alpha.toFixed(3)})`
          ctx.beginPath()
          ctx.arc(x, y, radius * 0.38, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - clock.last) / 1000)
      clock.last = now
      draw(dt)
      clock.frame = requestAnimationFrame(loop)
    }

    const start = () => {
      cancelAnimationFrame(clock.frame)
      clock.last = performance.now()
      clock.frame = requestAnimationFrame(loop)
    }

    const onMove = (e: PointerEvent) => {
      pointer.tx = e.clientX / window.innerWidth - 0.5
      pointer.ty = e.clientY / window.innerHeight - 0.5
    }
    const onVisibility = () => (document.hidden ? cancelAnimationFrame(clock.frame) : start())
    const onResize = () => {
      resize()
      if (reduceMotion) draw(0)
    }

    resize()
    if (reduceMotion) {
      draw(0)
    } else {
      start()
      window.addEventListener('pointermove', onMove, { passive: true })
      document.addEventListener('visibilitychange', onVisibility)
    }
    window.addEventListener('resize', onResize)

    return () => {
      cancelAnimationFrame(clock.frame)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0"
      style={{
        background:
          'radial-gradient(60rem 36rem at 88% -6%, rgba(14,165,233,0.10), transparent 60%), radial-gradient(52rem 34rem at 4% 108%, rgba(148,163,184,0.16), transparent 60%)',
      }}
      aria-hidden
    >
      <canvas ref={canvasRef} className="h-full w-full" />
    </div>
  )
}
