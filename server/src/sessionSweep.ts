import type { Store } from './store.js'

export class SessionSweeper {
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly store: Store,
    private readonly intervalMs = 15_000,
  ) {}

  start(): void {
    void this.tick()
    this.timer = setInterval(() => void this.tick(), this.intervalMs)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private async tick(): Promise<void> {
    try {
      await this.store.sweepSessions()
    } catch {
      console.error('session sweep failed')
    }
  }
}
