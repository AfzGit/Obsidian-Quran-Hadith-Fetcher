/**
 * Serialize asynchronous preview renders and coalesce bursts.
 *
 * `MarkdownRenderer.render` empties and then asynchronously fills the preview
 * element. Starting two renders at once lets an older render append after a
 * newer one, so navigation can duplicate content. This queue starts the first
 * render immediately, runs at most one at a time, and folds any requests made
 * while a render is in flight or during the cooldown into a single follow-up of
 * the latest state.
 *
 * A positive `minIntervalMs` throttles the follow-up renders so a stream of
 * arrivals (for example one Hadith every few hundred milliseconds) redraws a few
 * times per second instead of once per arrival. The first render and the final
 * queued state are never delayed away.
 */
export class CoalescingRenderQueue {
  private queued = false;
  private running = false;
  private chain: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastRenderAt = 0;

  constructor(
    private readonly render: () => Promise<void>,
    private readonly onError: (error: unknown) => void = () => {},
    private readonly minIntervalMs = 0,
  ) {}

  /** Queue a render and resolve once every render queued so far has finished. */
  request(): Promise<void> {
    this.queued = true;
    if (this.running || this.timer !== undefined) return this.chain;
    const remaining = Math.max(0, this.lastRenderAt + this.minIntervalMs - Date.now());
    this.running = true;
    this.chain = remaining > 0 ? this.delayThenDrain(remaining) : this.drain();
    return this.chain;
  }

  private async delayThenDrain(delay: number): Promise<void> {
    await new Promise<void>(resolve => {
      this.timer = setTimeout(resolve, delay);
    });
    this.timer = undefined;
    await this.drain();
  }

  private async drain(): Promise<void> {
    try {
      while (this.queued) {
        this.queued = false;
        this.lastRenderAt = Date.now();
        try {
          await this.render();
        } catch (error) {
          this.onError(error);
        }
        if (this.queued && this.minIntervalMs > 0) {
          // Keep follow-up renders at least one interval apart. Requests that
          // arrive during this wait are folded into the single next render.
          const remaining = this.lastRenderAt + this.minIntervalMs - Date.now();
          if (remaining > 0) await new Promise<void>(resolve => setTimeout(resolve, remaining));
        }
      }
    } finally {
      this.running = false;
    }
  }
}
