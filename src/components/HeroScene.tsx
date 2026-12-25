'use client'

import { useEffect, useRef } from 'react'

const FACES = ['USDC', 'CCTP', 'ARC', 'V2', '{ }', '0x'] as const

// Fixed positions keep the scene deterministic between renders.
const DOTS: Array<{ left: string; top: string; delay: string }> = [
  { left: '6%', top: '16%', delay: '0s' },
  { left: '14%', top: '78%', delay: '0.8s' },
  { left: '27%', top: '9%', delay: '1.6s' },
  { left: '38%', top: '90%', delay: '2.2s' },
  { left: '55%', top: '14%', delay: '0.4s' },
  { left: '71%', top: '70%', delay: '1.2s' },
  { left: '84%', top: '22%', delay: '2.0s' },
  { left: '93%', top: '84%', delay: '2.8s' },
  { left: '63%', top: '44%', delay: '1.0s' },
  { left: '10%', top: '48%', delay: '2.5s' },
  { left: '47%', top: '60%', delay: '1.8s' },
  { left: '97%', top: '50%', delay: '0.6s' },
]

const CHIPS: Array<{ text: string; left: string; top: string; delay: string; tone: string }> = [
  { text: 'burn() -> attest -> mint()', left: '58%', top: '18%', delay: '0s', tone: 'text-sky-300' },
  { text: 'vault.lock(30d)', left: '76%', top: '34%', delay: '1.4s', tone: 'text-green-300' },
  { text: 'usdc: 1:1', left: '62%', top: '74%', delay: '0.7s', tone: 'text-violet-300' },
]

/**
 * Full-viewport decorative background: a spinning USDC wireframe cube, orbit ring, grid floor and floating
 * code chips. It is fixed behind the page content, ignores the pointer, and tilts toward the cursor.
 * `light` recolours it for the light theme (sky blue, cyan and silver on white).
 */
export function HeroScene({ light = false }: { light?: boolean }) {
  const tiltRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const x = e.clientX / window.innerWidth - 0.5
      const y = e.clientY / window.innerHeight - 0.5
      tiltRef.current?.style.setProperty('--rx', `${-12 - y * 26}deg`)
      tiltRef.current?.style.setProperty('--ry', `${18 + x * 40}deg`)
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => window.removeEventListener('pointermove', onMove)
  }, [])

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0 select-none overflow-hidden"
      style={
        light
          ? {
              background:
                'radial-gradient(60rem 36rem at 88% -6%, rgba(14,165,233,0.10), transparent 60%), radial-gradient(52rem 34rem at 4% 108%, rgba(148,163,184,0.16), transparent 60%)',
            }
          : undefined
      }
      aria-hidden
    >
      <div className={`hs-stage ${light ? 'hs-light' : ''} absolute inset-0 opacity-45 sm:opacity-65 lg:opacity-85`}>
        {DOTS.map((d) => (
          <span key={`${d.left}-${d.top}`} className="hs-dot" style={{ left: d.left, top: d.top, animationDelay: d.delay }} />
        ))}

        <div className="hs-offset">
          <div ref={tiltRef} className="hs-tilt">
            <div className="hs-floor" />
            <div className="hs-ring" />
            <div className="hs-cube">
              {FACES.map((label, i) => (
                <div key={label} className={`hs-face f${i + 1}`}>
                  {label}
                </div>
              ))}
            </div>
            <div className="hs-cube inner">
              {['$', '$', '$', '$', '$', '$'].map((glyph, i) => (
                <div key={i} className={`hs-face f${i + 1}`}>
                  {glyph}
                </div>
              ))}
            </div>
          </div>
        </div>

        {CHIPS.map((chip) => (
          <span key={chip.text} className={`hs-chip hidden sm:block ${light ? (chip.tone.includes('violet') ? 'silver' : '') : chip.tone}`} style={{ left: chip.left, top: chip.top, animationDelay: chip.delay }}>
            {chip.text}
          </span>
        ))}
      </div>

      {/* Scrim: keeps the headline and buttons readable over the wireframe */}
      <div
        className={`absolute inset-0 ${
          light
            ? 'bg-gradient-to-b from-white/35 via-white/40 to-white/70 lg:bg-gradient-to-r lg:from-white/90 lg:via-white/55 lg:to-transparent'
            : 'bg-gradient-to-b from-canvas/40 via-canvas/45 to-canvas/70 lg:bg-gradient-to-r lg:from-canvas/90 lg:via-canvas/55 lg:to-transparent'
        }`}
      />
    </div>
  )
}
