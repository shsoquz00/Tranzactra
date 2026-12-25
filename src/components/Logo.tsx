'use client'

import { useId } from 'react'

/** The Tranzactra mark: a looping route around a cube, with motion lines. Gradient ids are unique per instance. */
export function Logo({ className = 'size-9', title = 'Tranzactra' }: { className?: string; title?: string }) {
  const uid = useId().replace(/:/g, '')
  const id = (name: string) => `tz-${name}-${uid}`
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label={title} className={className}>
      <defs>
        <linearGradient id={id('loop')} x1="1" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#22d3ee" />
          <stop offset="0.45" stopColor="#2563eb" />
          <stop offset="1" stopColor="#7c3aed" />
        </linearGradient>
        <linearGradient id={id('line')} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#2563eb" />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
        <linearGradient id={id('line2')} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#7c3aed" />
          <stop offset="1" stopColor="#38bdf8" />
        </linearGradient>
        <linearGradient id={id('left')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#38bdf8" />
          <stop offset="1" stopColor="#1d4ed8" />
        </linearGradient>
        <linearGradient id={id('right')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2563eb" />
          <stop offset="1" stopColor="#6d28d9" />
        </linearGradient>
      </defs>
      <rect x="30" y="35" width="56" height="30" rx="15" transform="rotate(-45 58 50)" fill="none" stroke={`url(#${id('loop')})`} strokeWidth="10" />
      <path d="M58 36 70 43 58 50 46 43Z" fill="#bae6fd" />
      <path d="M46 43 58 50 58 64 46 57Z" fill={`url(#${id('left')})`} />
      <path d="M58 50 70 43 70 57 58 64Z" fill={`url(#${id('right')})`} />
      <path d="M58 36 70 43 70 57 58 64 46 57 46 43Z" fill="none" stroke="#ffffff" strokeOpacity="0.55" strokeWidth="0.8" strokeLinejoin="round" />
      <g strokeLinecap="round" strokeWidth="3.4">
        <path d="M18 32h16" stroke={`url(#${id('line')})`} />
        <path d="M15 41h12" stroke={`url(#${id('line')})`} />
        <path d="M7 50h16" stroke={`url(#${id('line2')})`} />
      </g>
    </svg>
  )
}
