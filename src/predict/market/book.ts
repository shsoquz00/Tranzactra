import type { BookLevel } from './types'

/** Running total of size from the first level outward. */
export function cumulate(levels: BookLevel[]): (BookLevel & { total: number })[] {
  const out: (BookLevel & { total: number })[] = []
  let total = 0
  for (const level of levels) {
    total += level.size
    out.push({ ...level, total })
  }
  return out
}
