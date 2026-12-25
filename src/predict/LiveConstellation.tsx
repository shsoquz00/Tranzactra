'use client'

import { useEffect, useRef } from 'react'

interface GraphNode {
  x: number
  y: number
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
const LINK_DISTANCE = 96
const HUBS = 2

/**
 * The same drifting node-and-packet constellation used behind Bridge & Swap, sized to its parent instead of the
 * whole window. It fills the card of a running round, so the card reads as live. Decorative only: it never shows
 * a value. It pauses while the tab is hidden and draws one still frame when reduced motion is on.
 */
export function LiveConstellation() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const parent = canvas?.parentElement
    const ctx = canvas?.getContext('2d')
    if (!canvas || !parent || !ctx) return

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const scene = { width: 0, height: 0, nodes: [] as GraphNode[], packets: [] as Packet[] }
    const clock = { last: 0, frame: 0 }
    const pointer = { x: 0, y: 0, tx: 0, ty: 0 }

    const project = (n: GraphNode) => ({ x: n.x + pointer.x * (n.z - 0.5) * 24, y: n.y + pointer.y * (n.z - 0.5) * 24, scale: 0.6 + n.z * 0.8 })

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      scene.width = Math.max(1, parent.clientWidth)
      scene.height = Math.max(1, parent.clientHeight)
      canvas.width = Math.floor(scene.width * dpr)
      canvas.height = Math.floor(scene.height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const count = Math.max(8, Math.min(22, Math.round((scene.width * scene.height) / 9000)))
      scene.nodes = Array.from({ length: count }, (_, i) => ({
        x: Math.random() * scene.width,
        y: Math.random() * scene.height,
        z: Math.random(),
        vx: (Math.random() - 0.5) * 10,
        vy: (Math.random() - 0.5) * 10,
        vz: (Math.random() - 0.5) * 0.04,
        r: i < HUBS ? 4 : 1.6 + Math.random() * 1.6,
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
      scene.packets.push({ from, to: options[Math.floor(Math.random() * options.length)], t: 0, speed: 0.3 + Math.random() * 0.4 })
    }

    const draw = (dt: number) => {
      ctx.clearRect(0, 0, scene.width, scene.height)
      pointer.x += (pointer.tx - pointer.x) * 0.06
      pointer.y += (pointer.ty - pointer.y) * 0.06
      for (const n of scene.nodes) {
        const speed = 0.4 + n.z
        n.x += n.vx * dt * speed
        n.y += n.vy * dt * speed
        n.z += n.vz * dt
        if (n.z < 0 || n.z > 1) {
          n.vz *= -1
          n.z = Math.min(1, Math.max(0, n.z))
        }
        if (n.x < -10) n.x = scene.width + 10
        if (n.x > scene.width + 10) n.x = -10
        if (n.y < -10) n.y = scene.height + 10
        if (n.y > scene.height + 10) n.y = -10
      }
      const projected = scene.nodes.map(project)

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

      if (!reduceMotion && scene.packets.length < 6 && Math.random() < 0.06) spawnPacket()
      scene.packets = scene.packets.filter((p) => {
        p.t += p.speed * dt
        if (p.t >= 1) return false
        const a = projected[p.from]
        const b = projected[p.to]
        if (Math.hypot(a.x - b.x, a.y - b.y) > LINK_DISTANCE * 1.1) return false
        const x = a.x + (b.x - a.x) * p.t
        const y = a.y + (b.y - a.y) * p.t
        const tx = a.x + (b.x - a.x) * Math.max(0, p.t - 0.18)
        const ty = a.y + (b.y - a.y) * Math.max(0, p.t - 0.18)
        const grad = ctx.createLinearGradient(tx, ty, x, y)
        grad.addColorStop(0, `rgba(${SKY}, 0)`)
        grad.addColorStop(1, `rgba(${SKY}, 0.85)`)
        ctx.strokeStyle = grad
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.moveTo(tx, ty)
        ctx.lineTo(x, y)
        ctx.stroke()
        ctx.fillStyle = `rgba(${SKY}, 0.95)`
        ctx.beginPath()
        ctx.arc(x, y, 1.8, 0, Math.PI * 2)
        ctx.fill()
        return true
      })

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
        ctx.lineWidth = n.hub ? 1.6 : 1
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
      const rect = parent.getBoundingClientRect()
      pointer.tx = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5
      pointer.ty = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5
    }
    const onVisibility = () => (document.hidden ? cancelAnimationFrame(clock.frame) : start())

    resize()
    const observer = new ResizeObserver(() => {
      resize()
      if (reduceMotion) draw(0)
    })
    observer.observe(parent)
    if (reduceMotion) {
      draw(0)
    } else {
      start()
      parent.addEventListener('pointermove', onMove, { passive: true })
      document.addEventListener('visibilitychange', onVisibility)
    }
    return () => {
      cancelAnimationFrame(clock.frame)
      observer.disconnect()
      parent.removeEventListener('pointermove', onMove)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  return <canvas ref={canvasRef} aria-hidden className="pointer-events-none absolute inset-0 size-full opacity-70" />
}
