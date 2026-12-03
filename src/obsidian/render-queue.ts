/**
 * Serialize asynchronous preview renders and coalesce bursts without a timer.
 *
 * `MarkdownRenderer.render` empties and then asynchronously fills the preview
 * element. Starting two renders at once lets an older render append after a
 * newer one, so navigation can duplicate content. This queue starts the first
 * render immediately, runs at most one at a time, and folds any requests made
 * while a render is in flight into a single follow-up of the latest state.
 */
export class CoalescingRenderQueue {
  private queued = false;
  private running = false;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly render: () => Promise<void>,
    private readonly onError: (error: unknown) => void = () => {},
  ) {}

  /** Queue a render and resolve once every render queued so far has finished. */
  request(): Promise<void> {
    this.queued = true;
    if (this.running) return this.chain;
    this.running = true;
    this.chain = this.drain();
    return this.chain;
  }

  private async drain(): Promise<void> {
    try {
      while (this.queued) {
        this.queued = false;
        try {
          await this.render();
        } catch (error) {
          this.onError(error);
        }
      }
    } finally {
      this.running = false;
    }
  }
}
