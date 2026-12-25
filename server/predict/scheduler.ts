import { ASSETS, DURATIONS_S } from './config'
import { sql } from './db'
import type { RoundSettlement } from './interfaces'

export async function isPaused(): Promise<boolean> {
  const rows = await sql`select value from predict_settings where key = 'round_creation_paused'`
  return rows[0]?.value === 'true'
}

export async function setPaused(paused: boolean): Promise<void> {
  await sql`
    insert into predict_settings (key, value, updated_at) values ('round_creation_paused', ${paused ? 'true' : 'false'}, now())
    on conflict (key) do update set value = excluded.value, updated_at = now()
  `
}

/**
 * The heartbeat. Every second it makes sure each of the six lanes (BTC and ETH, 5, 10 and 15 minutes) has a round open
 * for bets, locks rounds whose betting time is over, and settles rounds that have ended. Round times are aligned to the
 * server clock, so every client sees the same rounds. Catching up after downtime is safe: late steps either use the stored
 * price history or void and refund the round.
 */
export class Scheduler {
  private timer: ReturnType<typeof setInterval> | null = null
  private busy = false
  lastRunAt = 0
  lastError: string | null = null

  constructor(private readonly settlement: RoundSettlement) {}

  start(): void {
    void this.tick()
    this.timer = setInterval(() => void this.tick(), 1_000)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  async tick(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      const now = Date.now()
      await this.ensureRounds(now)
      const toLock = await sql`select id from predict_rounds where status = 'open' and locks_at <= ${new Date(now)} order by locks_at limit 50`
      for (const r of toLock) await this.settlement.lockRound(Number(r.id), now)
      const toSettle = await sql`select id from predict_rounds where status = 'locked' and ends_at <= ${new Date(now)} order by ends_at limit 50`
      for (const r of toSettle) await this.settlement.settleRound(Number(r.id), now)
      this.lastRunAt = now
      this.lastError = null
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e)
      console.error('[predict] scheduler error:', this.lastError)
    } finally {
      this.busy = false
    }
  }

  /** Creates the current round for each lane unless round creation is paused. Existing rounds keep running either way. */
  async ensureRounds(nowMs: number): Promise<void> {
    if (await isPaused()) return
    for (const asset of ASSETS) {
      for (const d of DURATIONS_S) {
        const len = d * 1000
        const idx = Math.floor(nowMs / len)
        await sql`
          insert into predict_rounds (asset, duration_s, idx, opens_at, locks_at, ends_at, status)
          values (${asset}, ${d}, ${idx}, ${new Date(idx * len)}, ${new Date((idx + 1) * len)}, ${new Date((idx + 2) * len)}, 'open')
          on conflict (asset, duration_s, idx) do nothing
        `
      }
    }
  }
}
